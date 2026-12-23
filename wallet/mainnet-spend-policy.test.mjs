import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { scriptFor } from './keys.js';
import { createSpendPolicy } from './mainnet-spend-policy.mjs';

const source = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
const TEST_RECIPIENT = 'TBJZfB8YUHdo1iXSa1TRtoycL8rHAmiUPk'; // public fixture
const bestBlock = 'a'.repeat(64), time = 1760000000;
const approvalId = '12'.repeat(16);
const outpoint = 'ab'.repeat(32) + ':0';
const sourceScript = Buffer.from(scriptFor(source, 'main'));
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const at = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const output = (n, script) => Buffer.concat([at(n), Buffer.from([script.length]), script]);

function fixture(secondAddress, edit = {}) {
    const destination = Buffer.from(scriptFor(secondAddress, 'main'));
    const raw = Buffer.concat([u32(1), u32(time), Buffer.from([1]), Buffer.from('ab'.repeat(32), 'hex'),
        u32(0), Buffer.from([1, 1]), u32(0xffffffff), Buffer.from([2]), output(700000, destination),
        output(299900, sourceScript), u32(0)]);
    const txid = createHash('sha256').update(createHash('sha256').update(raw).digest()).digest().reverse().toString('hex');
    const approval = { approvalId, source, recipient: secondAddress, amount: '0.700000', change: '0.299900',
        fee: '0.000100', txid, bestBlock, time, outpoints: [outpoint], ...edit.approval };
    const data = { chain: 'main', bestBlock, minFeeAtoms: '100', inputs: [{
        outpoint, script: sourceScript.toString('hex'), atoms: '1000000', unspent: true, pendingSpend: false,
        coinbase: false, coinstake: false, confirmations: 4, ...edit.coin
    }], ...edit.data };
    const seen = [];
    const verify = createSpendPolicy({ approval, maxFeeAtoms: '200', now: () => time * 1000 + (edit.age ?? 0),
        readOutpoints: async query => { seen.push(query); return data; } });
    return { verify, request: { approvalId, hex: raw.toString('hex'), txid, bestBlock }, seen };
}

test('exact reviewed recipient, inputs, change and fee are checked against native evidence', async () => {
    const { verify, request, seen } = fixture(TEST_RECIPIENT);
    assert.deepEqual(await verify(request), { approved: true, approvalId, txid: request.txid, bestBlock });
    assert.deepEqual(seen[0].outpoints, [outpoint]);
    assert.equal(seen[0].txBytes, request.hex.length / 2);
});

test('wrong review or stale approval never queries native inputs', async () => {
    for (const edit of [{ approval: { amount: '0.800000' } }, { approval: { outpoints: ['cd'.repeat(32) + ':0'] } },
        { approval: { approvalId: '34'.repeat(16) } }, { age: 120001 }]) {
        const { verify, request, seen } = fixture(TEST_RECIPIENT, edit);
        await assert.rejects(verify(request));
        assert.equal(seen.length, 0);
    }
});

test('wrong chain, missing output, pending spend, reward output and changed fees fail closed', async () => {
    for (const edit of [{ data: { chain: 'test' } }, { data: { bestBlock: 'b'.repeat(64) } },
        { data: { inputs: [] } }, { coin: { pendingSpend: true } }, { coin: { coinbase: true } },
        { coin: { coinstake: true } }, { coin: { confirmations: 0 } }, { coin: { atoms: '1000001' } },
        { data: { minFeeAtoms: '101' } }]) {
        const { verify, request } = fixture(TEST_RECIPIENT, edit);
        await assert.rejects(verify(request), /fresh verified review/);
    }
});
