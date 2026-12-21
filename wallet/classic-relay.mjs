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

export function createClassicRelay({ verifySpend, journal, ...options }) {
    if (typeof verifySpend !== 'function' || typeof journal?.reserve !== 'function' ||
        typeof journal.markAccepted !== 'function')
        throw Error('A spend policy and a durable journal are required.');
    const rpc = privateRPC(options);
    async function currentTip(signal) {
        const node = await rpc('getblockchaininfo', [], signal);
        if (node?.chain !== 'main' || !Number.isSafeInteger(node.blocks) || node.blocks < 1 ||
            node.headers !== node.blocks || !Number.isSafeInteger(node.connections) || node.connections < 1 ||
            node.errors !== '' || typeof node.bestblockhash !== 'string' || !hash.test(node.bestblockhash))
            throw Error('Classic mainnet node is not ready.');
        return node.bestblockhash;
    }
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
                    if (before !== reviewedTip) throw Error('Chain changed. Review the payment again.');
                    // This required dependency must verify actual inputs, maturity, fee,
                    // request authorization and recipient against independently reviewed data.
                    const proof = await verifySpend({ approvalId, hex, txid, bestBlock: before, signal: abort });
                    if (proof?.approved !== true || proof.approvalId !== approvalId || proof.txid !== txid || proof.bestBlock !== before)
                        throw Error('Spendability and fee were not verified.');
                    if (await currentTip(abort) !== before) throw Error('Chain changed. Review the payment again.');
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
    const isHash = value => typeof value === 'string' && hash.test(value);
    const isHeight = value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff;
    async function tip(signal) {
        const anchor = await readAnchor({ signal });
        signal.throwIfAborted();
        const age = now() - anchor?.observedAt;
        if (anchor?.chain !== 'main' || !isHeight(anchor.height) || !isHash(anchor.bestBlock) ||
            !Number.isSafeInteger(anchor.observedAt) || !Number.isFinite(age) || age < 0 || age > 30000)
            throw Error('Stale or invalid independently anchored tip.');
        const node = await rpc('getblockchaininfo', [], signal);
        if (node?.chain !== 'main' || node.blocks !== anchor.height || node.bestblockhash !== anchor.bestBlock ||
            node.errors !== '' || await rpc('getblockhash', [anchor.height], signal) !== anchor.bestBlock)
            throw Error('Classic and the trusted tip disagree.');
        return { height: anchor.height, bestBlock: anchor.bestBlock, observedAt: anchor.observedAt };
    }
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
