import assert from 'node:assert/strict';
import test from 'node:test';
import { createClassicOutpointReader } from './classic-relay.mjs';

const tip = 'a'.repeat(64);
const outpoints = ['b'.repeat(64) + ':0', 'c'.repeat(64) + ':1'];
const input = { outpoints, bestBlock: tip, txBytes: 208 };
const coin = { atoms: '500001', script: '76a914' + '11'.repeat(20) + '88ac',
    unspent: true, pendingSpend: false, coinbase: false, coinstake: false, confirmations: 2 };
const snapshot = { chain: 'main', bestBlock: tip, minFeeAtoms: '100',
    inputs: outpoints.map(outpoint => ({ ...coin, outpoint })) };

function reader(result, hit = () => {}) {
    return createClassicOutpointReader({ port: 19121, username: 'fixture',
        password: 'disposable-test-value-not-a-secret', request: async (url, options) => {
            hit();
            assert.equal(url, 'http://127.0.0.1:19121/');
            assert.equal(options.redirect, 'error');
            assert.match(options.headers.Authorization, /^Basic /);
            const body = JSON.parse(options.body);
            assert.equal(body.method, 'getoutpointsnapshot');
            assert.deepEqual(body.params, [outpoints, 208, tip]);
            return Response.json({ id: body.id, error: null, result });
        } });
}

test('Classic input provider requests exact ordered outpoints, size and tip without sending', async () => {
    const evidence = await reader(snapshot)(input);
    assert.deepEqual(evidence, snapshot);
    assert.ok(Object.isFrozen(evidence.inputs[0]));
    const pending = structuredClone(snapshot);
    pending.inputs[0].pendingSpend = true;
    assert.equal((await reader(pending)(input)).inputs[0].pendingSpend, true);
});

test('Classic input provider rejects malformed queries before RPC and invalid evidence before policy', async () => {
    const never = reader(snapshot, () => assert.fail('unexpected RPC'));
    for (const bad of [{ outpoints: [outpoints[0], outpoints[0]] }, { outpoints: ['b'.repeat(64) + ':4294967295'] },
        { txBytes: 2501 }, { bestBlock: '0'.repeat(64) }])
        await assert.rejects(never({ ...input, ...bad }), /reviewed inputs/);
    for (const bad of [{ chain: 'test' }, { bestBlock: 'd'.repeat(64) }, { minFeeAtoms: 100 },
        { inputs: [...snapshot.inputs].reverse() }, { inputs: [] },
        { inputs: [{ ...snapshot.inputs[0], pendingSpend: 'false' }, snapshot.inputs[1]] }])
        await assert.rejects(reader({ ...snapshot, ...bad })(input), /reviewed inputs/);
});
