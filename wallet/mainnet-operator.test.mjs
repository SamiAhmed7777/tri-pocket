import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scriptFor } from './keys.js';
import { createMainnetOperator } from './mainnet-operator.mjs';
import { initializeOperatorApprovalStore, openOperatorApprovalStore } from './operator-approval-store.mjs';
import { initializeSubmissionJournal, openSubmissionJournal } from './submission-journal.mjs';

const approvalId = '12'.repeat(16), bestBlock = 'a'.repeat(64), time = 1_760_000_000;
const source = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6', recipient = 'TBJZfB8YUHdo1iXSa1TRtoycL8rHAmiUPk';
const outpoint = 'ab'.repeat(32) + ':0';
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const out = (atoms, address) => {
    const value = Buffer.alloc(8);
    value.writeBigUInt64LE(BigInt(atoms));
    return Buffer.concat([value, Buffer.from([25]), Buffer.from(scriptFor(address, 'main'))]);
};
const raw = Buffer.concat([u32(1), u32(time), Buffer.from([1]), Buffer.from('ab'.repeat(32), 'hex'),
    u32(0), Buffer.from([1, 1]), u32(0xffffffff), Buffer.from([2]), out(700000, recipient), out(299900, source), u32(0)]);
const txid = createHash('sha256').update(createHash('sha256').update(raw).digest()).digest().reverse().toString('hex');

function fixture(t, flags = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'operator-fixture-'));
    const file = join(dir, 'attempts.sqlite');
    initializeSubmissionJournal(file);
    const journal = openSubmissionJournal(file);
    t.after(() => { journal.close(); rmSync(dir, { recursive: true, force: true }); });
    const methods = [];
    const review = { approvalId, txid, bestBlock, time, source, recipient, amount: '0.700000', change: '0.299900',
        fee: '0.000100', outpoints: [outpoint] };
    let reads = 0, auth = 0;
    const operator = createMainnetOperator({ port: 19121, username: 'lab', password: 'disposable-test-value-not-a-secret',
        now: () => time * 1000 + 1000, maxFeeAtoms: '200', journal,
        authenticate: async ({ credential }) => {
            auth++;
            if (flags.revoked && auth > 1) return null;
            return { principal: credential === 'guest' ? 'guest' : 'owner',
                binding: credential === 'new-session' ? 'new-session' : 'authorized-session', expiresAt: time * 1000 + 60000 };
        },
        readApproval: async () => {
            reads++;
            return { approvalId, owner: flags.otherOwner ? 'other' : 'owner', binding: 'authorized-session',
                approvedAt: time * 1000, expiresAt: time * 1000 + (flags.expired ? 100 : 60000), state: 'approved',
                hex: raw.toString('hex'),
                review: { approvalId, txid, bestBlock, time, source, recipient, amount: '0.700000', change: '0.299900',
                    fee: flags.changed && reads > 1 ? '0.000101' : '0.000100', outpoints: [outpoint] } };
        },
        ...(flags.store && { authenticate: flags.store.authenticate, readApproval: flags.store.readApproval }),
        readAnchor: async () => ({ chain: 'main', height: 100, bestBlock, observedAt: time * 1000 + 1000 }),
        request: async (_url, { body }) => {
            const { id, method, params } = JSON.parse(body);
            methods.push(method);
            if (method === 'getblockchaininfo') return Response.json({ id, error: null, result: {
                chain: 'main', blocks: 100, errors: '', connections: 1, bestblockhash: bestBlock
            } });
            if (method === 'getblockhash') return Response.json({ id, error: null, result: bestBlock });
            if (method === 'getoutpointsnapshot') {
                assert.deepEqual(params, [[outpoint], raw.length, bestBlock]);
                if (flags.unavailable) return Response.json({ id, error: { code: -5 }, result: null }, { status: 500 });
                return Response.json({ id, error: null, result: { chain: 'main', bestBlock, minFeeAtoms: '100', inputs: [{
                    outpoint, script: Buffer.from(scriptFor(source, 'main')).toString('hex'), atoms: '1000000',
                    unspent: true, pendingSpend: Boolean(flags.pendingSpend), coinbase: false, coinstake: false,
                    confirmations: 4
                }] } });
            }
            if (method === 'getrawtransaction') return Response.json({ id, error: { code: -5 }, result: null }, { status: 500 });
            assert.equal(method, 'sendrawtransaction');
            assert.deepEqual(params, [raw.toString('hex')]);
            return Response.json({ id, error: null, result: txid });
        }
    });
    return { operator, journal, methods, review };
}

test('operator submits only stored signed bytes after revalidating the same authenticated approval', async t => {
    const { operator, journal, methods } = fixture(t);
    assert.deepEqual(await operator.submit(approvalId, 'owner'), { state: 'accepted', txid });
    assert.deepEqual(journal.read(approvalId), { state: 'accepted', txid });
    assert.deepEqual(await operator.receipt(approvalId, 'new-session'), { state: 'unknown', txid });
    await assert.rejects(operator.receipt(approvalId, 'guest'), /authorized Pocket approval/);
    assert.equal(methods.filter(method => method === 'getoutpointsnapshot').length, 1);
    assert.equal(methods.filter(method => method === 'sendrawtransaction').length, 1);
});

test('cross-owner, cross-session, expired, revoked and reassigned approvals never reach the journal or send', async t => {
    for (const [flags, credential] of [
        [{ otherOwner: true }, 'owner'], [{}, 'new-session'], [{}, 'guest'], [{ expired: true }, 'owner'],
        [{ revoked: true }, 'owner'], [{ changed: true }, 'owner']
    ]) {
        const { operator, journal, methods } = fixture(t, flags);
        await assert.rejects(operator.submit(approvalId, credential), /approval/);
        assert.equal(journal.read(approvalId), null);
        assert.equal(methods.includes('sendrawtransaction'), false);
    }
});

test('native pending spend or unavailable snapshot blocks the journal and send', async t => {
    for (const flags of [{ pendingSpend: true }, { unavailable: true }]) {
        const { operator, journal, methods } = fixture(t, flags);
        await assert.rejects(operator.submit(approvalId, 'owner'));
        assert.equal(methods.filter(method => method === 'getoutpointsnapshot').length, 1);
        assert.equal(journal.read(approvalId), null);
        assert.equal(methods.includes('sendrawtransaction'), false);
    }
});


test('private host store scopes exact bytes to a session, persists ownership, and expires approval material', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'pocket-private-approval-'));
    let store;
    t.after(() => { store?.close(); rmSync(directory, { recursive: true, force: true }); });
    const filename = join(directory, 'approvals.sqlite');
    let wallTime = time * 1000;
    const open = () => openOperatorApprovalStore(filename, { now: () => wallTime });
    initializeOperatorApprovalStore(filename);
    assert.throws(() => initializeOperatorApprovalStore(filename));
    chmodSync(filename, 0o644);
    assert.throws(open, /private local Pocket/);
    chmodSync(filename, 0o600);
    symlinkSync(filename, join(directory, 'linked.sqlite'));
    assert.throws(() => openOperatorApprovalStore(join(directory, 'linked.sqlite')), /private local Pocket/);
    store = open();

    const revokedSession = store.issueSession('owner');
    store.revokeSession(revokedSession);
    assert.equal(store.authenticate({ credential: revokedSession }), null);
    const owner = store.issueSession('owner'), otherSession = store.issueSession('owner'), other = store.issueSession('guest');
    const { operator, journal, methods, review } = fixture(t, { store });
    assert.throws(() => store.authorizePayment({ credential: revokedSession, hex: raw.toString('hex'), review }));
    const id = store.authorizePayment({ credential: owner, hex: raw.toString('hex'), review });
    const revoked = store.authorizePayment({ credential: owner, hex: raw.toString('hex'), review });
    store.revokePayment(revoked, 'owner');
    for (const [approval, credential] of [[id, other], [id, otherSession], [revoked, owner]]) {
        await assert.rejects(operator.submit(approval, credential), /authorized Pocket approval/);
        assert.equal(journal.read(approval), null);
    }
    assert.deepEqual(methods, []);
    assert.deepEqual(await operator.submit(id, owner), { state: 'accepted', txid });
    assert.equal(methods.filter(x => x === 'sendrawtransaction').length, 1);
    await assert.rejects(operator.submit(id, owner));
    assert.equal(methods.filter(x => x === 'sendrawtransaction').length, 1);

    store.close();
    store = undefined;
    wallTime += 121000;
    store = open();
    store.scrubExpired();
    assert.deepEqual(Object.keys(store.readApproval({ approvalId: id, principal: 'owner' })).sort(),
        ['approvalId', 'binding', 'owner', 'state']);
    assert.equal(store.readApproval({ approvalId: id, principal: 'guest' }), null);
    const recovered = fixture(t, { store });
    await assert.rejects(recovered.operator.submit(id, owner), /authorized Pocket approval/);
    assert.equal(recovered.journal.read(id), null);
    assert.deepEqual(recovered.methods, []);
});
