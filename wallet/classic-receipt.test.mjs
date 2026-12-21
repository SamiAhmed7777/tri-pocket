import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createClassicReceiptReader } from './classic-relay.mjs';

const hex = '0100';
const txid = createHash('sha256').update(createHash('sha256').update(Buffer.from(hex, 'hex')).digest())
    .digest().reverse().toString('hex');
const approvalId = '12'.repeat(16);
const tip = 'a'.repeat(64), blockhash = 'b'.repeat(64), other = 'c'.repeat(64);
const time = 1_800_000_000_000;
const credentials = { port: 19121, username: 'fixture', password: 'disposable-test-value-not-a-secret' };

function fixture(flags = {}) {
    const calls = [];
    let anchors = 0;
    const receipt = createClassicReceiptReader({ ...credentials, now: () => time,
        journal: { read(id) {
            assert.equal(id, approvalId);
            return flags.unrecorded ? null : { state: flags.accepted ? 'accepted' : 'unknown', txid };
        } },
        readAnchor: async () => ({ chain: 'main', height: 100, observedAt: flags.stale ? time - 30001 : time,
            bestBlock: ++anchors > 1 && flags.tipMoves ? other : tip }),
        request: async (url, opts) => {
            assert.equal(url, 'http://127.0.0.1:19121/');
            assert.equal(opts.method, 'POST');
            assert.equal(opts.redirect, 'error');
            assert.match(opts.headers.Authorization, /^Basic /);
            const { id, method, params } = JSON.parse(opts.body);
            calls.push([method, params]);
            let result;
            if (method === 'getblockchaininfo') {
                result = { chain: flags.testnet ? 'test' : 'main', blocks: 100, connections: 1, errors: '',
                    bestblockhash: anchors > 1 && flags.tipMoves ? other : tip };
            } else if (method === 'getblockhash') {
                result = params[0] === 100 ? (anchors > 1 && flags.tipMoves ? other : tip) : (flags.orphan ? other : blockhash);
            } else if (method === 'getrawtransaction') {
                if (flags.missing) return Response.json({ id, error: { code: -5 }, result: null }, { status: 500 });
                result = { txid, hex: flags.wrongBytes ? '0200' : hex, confirmations: 999,
                    blockhash: flags.mempool ? undefined : blockhash };
            } else {
                assert.equal(method, 'getblock');
                result = { height: 98, hash: blockhash, tx: flags.missingMember ? [other] : [other, txid] };
            }
            return Response.json({ id, error: null, result });
        }
    });
    return { receipt, calls };
}

test('receipt verifies exact bytes and canonical block membership at a stable independently anchored tip', async () => {
    const { receipt, calls } = fixture();
    assert.deepEqual(await receipt.lookup(approvalId),
        { state: 'confirmed', txid, blockhash, height: 98, bestBlock: tip, confirmations: 3 });
    assert.deepEqual(calls, [
        ['getblockchaininfo', []], ['getblockhash', [100]], ['getrawtransaction', [txid, 1]],
        ['getblock', [blockhash, 1]], ['getblockhash', [98]], ['getblockchaininfo', []], ['getblockhash', [100]]
    ]);
});

test('unavailable, noncanonical, moving or unanchored evidence never clears an attempted payment', async () => {
    for (const flag of ['stale', 'testnet', 'missing', 'mempool', 'wrongBytes', 'missingMember', 'orphan', 'tipMoves']) {
        const { receipt, calls } = fixture({ accepted: true, [flag]: true });
        assert.deepEqual(await receipt.lookup(approvalId), { state: 'unknown', txid }, flag);
        assert.equal(calls.some(([method]) => method === 'sendrawtransaction'), false);
    }
    assert.throws(() => createClassicReceiptReader(credentials), /trusted tip/);
});

test('an unrecorded or canceled lookup makes no node requests', async () => {
    const empty = fixture({ unrecorded: true }), canceled = fixture();
    assert.deepEqual(await empty.receipt.lookup(approvalId), { state: 'unrecorded' });
    assert.deepEqual(await canceled.receipt.lookup(approvalId, AbortSignal.abort()), { state: 'unknown', txid });
    assert.deepEqual([...empty.calls, ...canceled.calls], []);
});
