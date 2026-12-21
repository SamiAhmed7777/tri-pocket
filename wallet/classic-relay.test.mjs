import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createClassicRelay, unknownOutcome } from './classic-relay.mjs';

const hex = '0100'; // synthetic bytes: no live node is contacted.
const txid = createHash('sha256').update(createHash('sha256').update(Buffer.from(hex, 'hex')).digest())
    .digest().reverse().toString('hex');
const tip = 'a'.repeat(64);
const input = { hex, txid, reviewedTip: tip };
const credentials = { port: 19121, username: 'fixture', password: 'disposable-test-value-not-a-secret' };

function fake({ deny = false, wrongChain = false, moves = false, sendError = false } = {}) {
    const calls = [];
    let tips = 0;
    const relay = createClassicRelay({ ...credentials,
        verifySpend: async ({ txid: id, bestBlock }) => ({ approved: !deny, txid: id, bestBlock }),
        request: async (url, opts) => {
            assert.equal(url, 'http://127.0.0.1:19121/');
            assert.equal(opts.method, 'POST');
            assert.equal(opts.redirect, 'error');
            assert.match(opts.headers.Authorization, /^Basic /);
            const req = JSON.parse(opts.body);
            calls.push(req.method);
            if (req.method === 'getblockchaininfo') {
                assert.deepEqual(req.params, []);
                tips++;
                return Response.json({ id: req.id, error: null, result: {
                    chain: wrongChain ? 'test' : 'main', blocks: 100, headers: 100, connections: 1, errors: '',
                    bestblockhash: moves && tips > 1 ? 'b'.repeat(64) : tip
                } });
            }
            assert.equal(req.method, 'sendrawtransaction');
            assert.deepEqual(req.params, [hex]);
            if (sendError) throw Error('synthetic timeout');
            return Response.json({ id: req.id, error: null, result: txid });
        }
    });
    return { relay, calls };
}

test('only an explicit verified payment is handed to Classic once', async () => {
    const { relay, calls } = fake();
    const submission = relay.prepare(input);
    assert.deepEqual(calls, []);
    assert.deepEqual(await submission.submit(), { state: 'accepted', txid });
    await assert.rejects(submission.submit(), /already attempted/);
    assert.deepEqual(calls, ['getblockchaininfo', 'getblockchaininfo', 'sendrawtransaction']);
});

test('missing policy, different bytes, wrong chain, and moving tip do not relay', async () => {
    assert.throws(() => createClassicRelay(credentials), /spend policy/);
    for (const flags of [{ deny: true }, { wrongChain: true }, { moves: true }]) {
        const { relay, calls } = fake(flags);
        assert.throws(() => relay.prepare({ ...input, hex: '0200' }), /Invalid/);
        await assert.rejects(relay.prepare(input).submit());
        assert.equal(calls.includes('sendrawtransaction'), false);
    }
});

test('after an ambiguous send there is no automatic retry', async () => {
    const { relay, calls } = fake({ sendError: true });
    const submission = relay.prepare(input);
    await assert.rejects(submission.submit(), error => error.message === unknownOutcome);
    await assert.rejects(submission.submit(), /already attempted/);
    assert.equal(calls.filter(name => name === 'sendrawtransaction').length, 1);
});
