// Operator-side transport only. This module exposes no HTTP routes and cannot
// be imported by the browser wallet. The caller must implement and review
// the spendability, fee and request authorization policy before deployment.
import { createHash } from 'node:crypto';
import { validApprovalId } from './submission-journal.mjs';

const hash = /^[0-9a-f]{64}$/;
const pathTxid = hex => createHash('sha256')
    .update(createHash('sha256').update(Buffer.from(hex, 'hex')).digest()).digest().reverse().toString('hex');
export const unknownOutcome = 'Submission outcome unknown. Check the transaction ID; do not resend this payment.';

async function envelope(response) {
    const stream = response.body?.getReader();
    if (!stream) throw Error('Missing Classic reply.');
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await stream.read();
            if (done) break;
            size += value.byteLength;
            if (size > 32768) throw Error('Classic reply exceeds limit.');
            chunks.push(value);
        }
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } finally {
        await stream.cancel();
        stream.releaseLock();
    }
}

export function createClassicRelay({ port, username, password, verifySpend, journal, request = fetch }) {
    if (!Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof username !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(username) ||
        typeof password !== 'string' || password.length < 24 || password.length > 256 ||
        typeof verifySpend !== 'function' ||
        typeof journal?.reserve !== 'function' || typeof journal.markAccepted !== 'function')
        throw Error('Explicit private Classic RPC credentials, a spend policy and a durable journal are required.');
    const authorization = 'Basic ' + Buffer.from(username + ':' + password, 'utf8').toString('base64');
    async function rpc(method, params, signal) {
        const reply = await request('http://127.0.0.1:' + port + '/', {
            method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
            headers: { 'Content-Type': 'application/json', Authorization: authorization },
            body: JSON.stringify({ jsonrpc: '1.0', id: 'pocket', method, params })
        });
        const decoded = await envelope(reply);
        if (!reply.ok || decoded?.id !== 'pocket' || decoded.error !== null || !Object.hasOwn(decoded, 'result'))
            throw Error('Classic RPC did not confirm the request.');
        return decoded.result;
    }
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
