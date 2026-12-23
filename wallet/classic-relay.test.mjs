import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClassicRelay, unknownOutcome } from './classic-relay.mjs';
import { initializeSubmissionJournal, openSubmissionJournal } from './submission-journal.mjs';

const hex = '0100'; // synthetic bytes: no live node is contacted.
const txid = createHash('sha256').update(createHash('sha256').update(Buffer.from(hex, 'hex')).digest())
    .digest().reverse().toString('hex');
const tip = 'a'.repeat(64);
const approvalId = '12'.repeat(16);
const input = { approvalId, hex, txid, reviewedTip: tip };
const credentials = { port: 19121, username: 'fixture', password: 'disposable-test-value-not-a-secret' };

function setup(t) {
    const dir = mkdtempSync(join(tmpdir(), 'pocket-journal-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'attempts.sqlite');
    initializeSubmissionJournal(path);
    return path;
}

function fake(journal, { deny = false, wrongChain = false, moves = false, sendError = false, stale = false, revoked = false } = {}) {
    const calls = [];
    let tips = 0;
    const relay = createClassicRelay({ ...credentials, journal, now: () => 1_800_000_000_000,
        readAnchor: async () => ({ chain: 'main', height: 100, bestBlock: tip,
            observedAt: stale ? 1_799_999_969_999 : 1_800_000_000_000 }),
        authorizeAttempt: async () => !revoked,
        verifySpend: async ({ approvalId, txid: id, bestBlock }) => ({ approved: !deny, approvalId, txid: id, bestBlock }),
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
            if (req.method === 'getblockhash') {
                assert.deepEqual(req.params, [100]);
                return Response.json({ id: req.id, error: null, result: tip });
            }
            assert.equal(req.method, 'sendrawtransaction');
            assert.deepEqual(req.params, [hex]);
            if (sendError) throw Error('synthetic timeout');
            return Response.json({ id: req.id, error: null, result: txid });
        }
    });
    return { relay, calls };
}

test('only an explicit verified payment is handed to Classic once', async t => {
    const journal = openSubmissionJournal(setup(t));
    t.after(() => journal.close());
    const { relay, calls } = fake(journal);
    const submission = relay.prepare(input);
    assert.deepEqual(calls, []);
    assert.deepEqual(await submission.submit(), { state: 'accepted', txid });
    assert.deepEqual(journal.read(approvalId), { state: 'accepted', txid });
    await assert.rejects(submission.submit(), /already attempted/);
    assert.deepEqual(calls, ['getblockchaininfo', 'getblockhash', 'getblockchaininfo', 'getblockhash', 'sendrawtransaction']);
});

test('missing policy, different bytes, wrong chain, and moving tip do not relay', async t => {
    const journal = openSubmissionJournal(setup(t));
    t.after(() => journal.close());
    assert.throws(() => createClassicRelay(credentials), /spend policy/);
    for (const flags of [{ deny: true }, { wrongChain: true }, { moves: true }, { stale: true }, { revoked: true }]) {
        const { relay, calls } = fake(journal, flags);
        assert.throws(() => relay.prepare({ ...input, hex: '0200' }), /Invalid/);
        await assert.rejects(relay.prepare(input).submit());
        assert.equal(calls.includes('sendrawtransaction'), false);
        assert.equal(journal.read(approvalId), null);
    }
});

test('ambiguous send cannot replay after reopening the journal', async t => {
    const path = setup(t);
    const before = openSubmissionJournal(path);
    try {
        const { relay, calls } = fake(before, { sendError: true });
        await assert.rejects(relay.prepare(input).submit(), error => error.message === unknownOutcome);
        assert.equal(calls.filter(name => name === 'sendrawtransaction').length, 1);
    } finally {
        before.close();
    }
    const after = openSubmissionJournal(path);
    t.after(() => after.close());
    assert.deepEqual(after.read(approvalId), { state: 'unknown', txid });
    const { relay, calls } = fake(after);
    await assert.rejects(relay.prepare(input).submit(), /already attempted/);
    // A different valid approval identifier cannot replay the same signed bytes.
    await assert.rejects(relay.prepare({ ...input, approvalId: '34'.repeat(16) }).submit(), /already attempted/);
    assert.equal(calls.includes('sendrawtransaction'), false);
});

test('an abruptly exited writer leaves exactly one durable attempt', t => {
    const path = setup(t);
    const journalModule = new URL('./submission-journal.mjs', import.meta.url);
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { openSubmissionJournal } from ${JSON.stringify(journalModule.href)};
        const journal = openSubmissionJournal(${JSON.stringify(path)});
        if (!journal.reserve(${JSON.stringify(approvalId)}, ${JSON.stringify(txid)})) process.exit(1);
        process.kill(process.pid, 'SIGKILL');
    `], { timeout: 4000, encoding: 'utf8' });
    assert.equal(child.signal, 'SIGKILL', child.stderr);
    const journal = openSubmissionJournal(path);
    t.after(() => journal.close());
    assert.deepEqual(journal.read(approvalId), { state: 'unknown', txid });
    assert.equal(journal.reserve(approvalId, 'c'.repeat(64)), false);
    assert.throws(() => initializeSubmissionJournal(path), /EEXIST/);
});

test('concurrent relay instances share a single attempt boundary', async t => {
    const path = setup(t);
    const a = openSubmissionJournal(path), b = openSubmissionJournal(path);
    t.after(() => { a.close(); b.close(); });
    const one = fake(a), two = fake(b);
    const results = await Promise.allSettled([one.relay.prepare(input).submit(), two.relay.prepare(input).submit()]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal([...one.calls, ...two.calls].filter(name => name === 'sendrawtransaction').length, 1);
});

test('missing or non-private journal cannot silently start accepting payments', t => {
    const path = setup(t);
    assert.throws(() => openSubmissionJournal(path + '.missing'), /ENOENT/);
    chmodSync(path, 0o644);
    assert.throws(() => openSubmissionJournal(path), /private local/);
});

test('failed acknowledgement write retains an unknown attempt and does not replay', async t => {
    const path = setup(t);
    const journal = openSubmissionJournal(path);
    t.after(() => journal.close());
    const first = fake({ reserve: journal.reserve, markAccepted: () => { throw Error('write failed'); } });
    await assert.rejects(first.relay.prepare(input).submit(), error => error.message === unknownOutcome);
    assert.deepEqual(journal.read(approvalId), { state: 'unknown', txid });
    const second = fake(journal);
    await assert.rejects(second.relay.prepare(input).submit(), /already attempted/);
    assert.equal(first.calls.filter(name => name === 'sendrawtransaction').length, 1);
    assert.equal(second.calls.includes('sendrawtransaction'), false);
});
