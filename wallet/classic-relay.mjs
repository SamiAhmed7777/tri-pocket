// Operator-side transport only. This module exposes no HTTP routes and cannot
// be imported by the browser wallet. The caller must implement and review
// the spendability, fee and request authorization policy before deployment.
import { createHash } from 'node:crypto';
import { validApprovalId } from './submission-journal.mjs';

const hash = /^[0-9a-f]{64}$/;
const pathTxid = hex => createHash('sha256')
    .update(createHash('sha256').update(Buffer.from(hex, 'hex')).digest()).digest().reverse().toString('hex');
export const unknownOutcome = 'Submission outcome unknown. Check the transaction ID; do not resend this payment.';

async function envelope(response, limit) {
    const stream = response.body?.getReader();
    if (!stream) throw Error('Missing Classic reply.');
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await stream.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) throw Error('Classic reply exceeds limit.');
            chunks.push(value);
        }
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } finally {
        await stream.cancel();
        stream.releaseLock();
    }
}

function privateRPC({ port, username, password, request = fetch }) {
    if (!Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof username !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(username) ||
        typeof password !== 'string' || password.length < 24 || password.length > 256 ||
        typeof request !== 'function')
        throw Error('Explicit private Classic RPC credentials are required.');
    const authorization = 'Basic ' + Buffer.from(username + ':' + password, 'utf8').toString('base64');
    return async (method, params, signal, limit = 32768) => {
        const reply = await request('http://127.0.0.1:' + port + '/', {
            method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
            headers: { 'Content-Type': 'application/json', Authorization: authorization },
            body: JSON.stringify({ jsonrpc: '1.0', id: 'pocket', method, params })
        });
        const decoded = await envelope(reply, limit);
        if (!reply.ok || decoded?.id !== 'pocket' || decoded.error !== null || !Object.hasOwn(decoded, 'result'))
            throw Error('Classic RPC did not confirm the request.');
        return decoded.result;
    };
}

const isHash = value => typeof value === 'string' && hash.test(value);
const isHeight = value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff;
const genesis = '7e7a6e4dd5fe895106fca912dfbacaeaf2a89e76c6a588df8ff96e0e18b96021';

function usableTip(node) {
    return node?.chain === 'main' && isHeight(node.blocks) && isHash(node.bestblockhash) &&
        node.errors === '' && Number.isSafeInteger(node.connections) && node.connections > 0;
}

// The operator must configure an independently administered, synchronized,
// read-only source. A different local port alone is not proof of independence.
export function createIndependentClassicAnchor({ primaryPort, port, now = Date.now, ...options }) {
    if (!Number.isInteger(primaryPort) || primaryPort < 1 || primaryPort > 65535 || primaryPort === port)
        throw Error('The independent Classic source must use a different loopback endpoint.');
    const rpc = privateRPC({ ...options, port });
    return async ({ signal } = {}) => {
        const deadline = AbortSignal.timeout(5000);
        const abort = signal ? AbortSignal.any([deadline, signal]) : deadline;
        abort.throwIfAborted();
        const node = await rpc('getblockchaininfo', [], abort);
        if (!usableTip(node) || await rpc('getblockhash', [0], abort) !== genesis ||
            await rpc('getblockhash', [node.blocks], abort) !== node.bestblockhash)
            throw Error('Independent Classic source did not verify the mainnet tip.');
        const header = await rpc('getblockheader', [node.bestblockhash, true], abort);
        const after = await rpc('getblockchaininfo', [], abort);
        const observedAt = now();
        const age = observedAt - header?.time * 1000;
        abort.throwIfAborted();
        if (header?.hash !== node.bestblockhash || header?.height !== node.blocks ||
            !Number.isSafeInteger(header?.time) || !Number.isSafeInteger(observedAt) ||
            age < -120000 || age > 3600000 ||
            !usableTip(after) || after.blocks !== node.blocks || after.bestblockhash !== node.bestblockhash)
            throw Error('Independent Classic source reported a stale or changing tip.');
        return Object.freeze({ chain: 'main', height: node.blocks, bestBlock: node.bestblockhash, observedAt });
    };
}

async function anchoredTip(rpc, readAnchor, now, signal) {
    const { chain, height, bestBlock, observedAt } = (await readAnchor({ signal })) ?? {};
    signal.throwIfAborted();
    const checkAge = () => {
        const age = now() - observedAt;
        return Number.isFinite(age) && age >= 0 && age <= 30000;
    };
    if (chain !== 'main' || !isHeight(height) || !isHash(bestBlock) ||
        !Number.isSafeInteger(observedAt) || !checkAge())
        throw Error('Stale or invalid independently anchored tip.');
    const node = await rpc('getblockchaininfo', [], signal);
    if (!usableTip(node) || node.blocks !== height || node.bestblockhash !== bestBlock ||
        await rpc('getblockhash', [height], signal) !== bestBlock || !checkAge())
        throw Error('Classic and the trusted tip disagree.');
    signal.throwIfAborted();
    return { height, bestBlock, observedAt };
}

// Operator startup probe: read-only, no approvals, journal writes or relay.
export function createClassicPreflight({ readAnchor, now = Date.now, ...options }) {
    if (typeof readAnchor !== 'function') throw Error('A trusted Classic anchor is required.');
    const rpc = privateRPC(options);
    return async signal => {
        const deadline = AbortSignal.timeout(5000);
        const abort = signal ? AbortSignal.any([deadline, signal]) : deadline;
        abort.throwIfAborted();
        if (await rpc('getblockhash', [0], abort) !== genesis) throw Error('Primary Classic genesis is incorrect.');
        return anchoredTip(rpc, readAnchor, now, abort);
    };
}

// Read-only snapshot from the primary Classic operator node. The relay still
// checks an independent tip before and after this read. This does not grant a
// reservation or make a later send atomic with the snapshot.
export function createClassicOutpointReader(options) {
    const rpc = privateRPC(options);
    const outpoint = /^(?!0{64}:)[0-9a-f]{64}:(0|[1-9][0-9]{0,9})$/;
    const atoms = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,12})$/.test(value);
    const invalid = () => Error('Classic did not verify the reviewed inputs.');
    return async ({ outpoints, txBytes, bestBlock, signal }) => {
        if (!Array.isArray(outpoints) || outpoints.length < 1 || outpoints.length > 16 ||
            !Number.isSafeInteger(txBytes) || txBytes < 1 || txBytes > 2500 ||
            !isHash(bestBlock) || bestBlock === '0'.repeat(64)) throw invalid();
        const refs = [...outpoints];
        if (new Set(refs).size !== refs.length || !refs.every(ref =>
            typeof ref === 'string' && outpoint.test(ref) && Number(ref.slice(65)) < 0xffffffff)) throw invalid();
        const deadline = AbortSignal.timeout(5000);
        const abort = signal ? AbortSignal.any([deadline, signal]) : deadline;
        abort.throwIfAborted();
        const result = await rpc('getoutpointsnapshot', [refs, txBytes, bestBlock], abort, 8192);
        abort.throwIfAborted();
        if (result?.chain !== 'main' || result.bestBlock !== bestBlock || !atoms(result.minFeeAtoms) ||
            !Array.isArray(result.inputs) || result.inputs.length !== refs.length) throw invalid();
        const inputs = result.inputs.map((coin, i) => {
            if (coin?.outpoint !== refs[i] || !atoms(coin.atoms) ||
                typeof coin.script !== 'string' || !/^76a914[0-9a-f]{40}88ac$/.test(coin.script) ||
                !isHeight(coin.confirmations) ||
                [coin.unspent, coin.pendingSpend, coin.coinbase, coin.coinstake].some(flag => typeof flag !== 'boolean'))
                throw invalid();
            return Object.freeze({ outpoint: coin.outpoint, atoms: coin.atoms, script: coin.script,
                unspent: coin.unspent, pendingSpend: coin.pendingSpend, coinbase: coin.coinbase,
                coinstake: coin.coinstake, confirmations: coin.confirmations });
        });
        return Object.freeze({ chain: 'main', bestBlock, minFeeAtoms: result.minFeeAtoms, inputs: Object.freeze(inputs) });
    };
}

export function createClassicRelay({ verifySpend, authorizeAttempt, journal, readAnchor, now = Date.now, ...options }) {
    if (typeof verifySpend !== 'function' || typeof authorizeAttempt !== 'function' || typeof journal?.reserve !== 'function' ||
        typeof journal.markAccepted !== 'function' || typeof readAnchor !== 'function')
        throw Error('A spend policy, attempt authorization, durable journal and independent trusted tip are required.');
    const rpc = privateRPC(options);
    const currentTip = signal => anchoredTip(rpc, readAnchor, now, signal);
    return Object.freeze({
        prepare({ approvalId, hex, txid, reviewedTip }) {
            if (!validApprovalId(approvalId) ||
                typeof hex !== 'string' || hex.length > 200000 || !/^(?:[0-9a-f]{2})+$/.test(hex) ||
                typeof txid !== 'string' || !hash.test(txid) || pathTxid(hex) !== txid ||
                typeof reviewedTip !== 'string' || !hash.test(reviewedTip))
                throw Error('Invalid reviewed transaction or chain tip.');
            let attempted = false;
            return Object.freeze({
                txid,
                async submit(signal) {
                    if (attempted) throw Error('Submission already attempted. Look up the transaction.');
                    attempted = true;
                    const timeout = AbortSignal.timeout(15000);
                    const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
                    abort.throwIfAborted();
                    const before = await currentTip(abort);
                    if (before.bestBlock !== reviewedTip) throw Error('Chain changed. Review the payment again.');
                    // This required dependency must verify actual inputs, maturity, fee,
                    // request authorization and recipient against independently reviewed data.
                    const proof = await verifySpend({ approvalId, hex, txid, bestBlock: before.bestBlock, signal: abort });
                    if (proof?.approved !== true || proof.approvalId !== approvalId || proof.txid !== txid || proof.bestBlock !== before.bestBlock)
                        throw Error('Spendability and fee were not verified.');
                    const after = await currentTip(abort);
                    if (after.bestBlock !== before.bestBlock || after.height !== before.height ||
                        after.observedAt < before.observedAt) throw Error('Chain changed. Review the payment again.');
                    abort.throwIfAborted();
                    if (await authorizeAttempt({ approvalId, txid, bestBlock: after.bestBlock, signal: abort }) !== true)
                        throw Error('Payment approval is no longer valid.');
                    abort.throwIfAborted();
                    // Persist the irreversible submit boundary before doing I/O. A crash
                    // after this point is ambiguous even if the request never reached Classic.
                    if (journal.reserve(approvalId, txid) !== true)
                        throw Error('Submission already attempted. Reconcile the recorded transaction.');
                    try {
                        abort.throwIfAborted();
                        if (await rpc('sendrawtransaction', [hex], abort) !== txid) throw Error('Wrong transaction ID.');
                        journal.markAccepted(approvalId, txid);
                        return Object.freeze({ state: 'accepted', txid });
                    } catch {
                        throw Error(unknownOutcome);
                    }
                }
            });
        }
    });
}

// Operator only. The independently trusted tip must be supplied by the host,
// never obtained from this Classic endpoint or asserted by a browser.
export function createClassicReceiptReader({ journal, readAnchor, now = Date.now, ...options }) {
    if (typeof journal?.read !== 'function' || typeof readAnchor !== 'function')
        throw Error('Receipt lookup requires a submission journal and an independent trusted tip.');
    const rpc = privateRPC(options);
    const tip = signal => anchoredTip(rpc, readAnchor, now, signal);
    return Object.freeze({
        async lookup(approvalId, signal) {
            if (!validApprovalId(approvalId)) throw Error('Invalid receipt approval reference.');
            const entry = journal.read(approvalId);
            if (entry === null) return Object.freeze({ state: 'unrecorded' });
            if (!['unknown', 'accepted'].includes(entry?.state) || !isHash(entry?.txid))
                throw Error('Invalid receipt journal record.');
            const { txid } = entry;
            const unknown = Object.freeze({ state: 'unknown', txid });
            const timeout = AbortSignal.timeout(15000);
            const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
            try {
                abort.throwIfAborted();
                const before = await tip(abort);
                const tx = await rpc('getrawtransaction', [txid, 1], abort, 1048576);
                if (tx?.txid !== txid || typeof tx.hex !== 'string' || tx.hex.length > 200000 ||
                    !/^(?:[0-9a-f]{2})+$/.test(tx.hex) || pathTxid(tx.hex) !== txid || !isHash(tx.blockhash))
                    return unknown;
                const block = await rpc('getblock', [tx.blockhash, 1], abort, 1048576);
                if (block?.hash !== tx.blockhash || !isHeight(block.height) || block.height > before.height ||
                    !Array.isArray(block.tx) || block.tx.some(id => !isHash(id)) ||
                    block.tx.filter(id => id === txid).length !== 1 ||
                    await rpc('getblockhash', [block.height], abort) !== tx.blockhash)
                    return unknown;
                const after = await tip(abort);
                abort.throwIfAborted();
                if (after.bestBlock !== before.bestBlock || after.height !== before.height ||
                    after.observedAt < before.observedAt) return unknown;
                return Object.freeze({ state: 'confirmed', txid, blockhash: tx.blockhash, height: block.height,
                    bestBlock: after.bestBlock, confirmations: after.height - block.height + 1 });
            } catch {
                // Missing index, timeout, reorg and bad replies are not evidence of
                // failure. No lookup outcome mutates the journal or authorizes replay.
                return unknown;
            }
        }
    });
}
