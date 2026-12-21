import assert from 'node:assert/strict';
import test from 'node:test';
import { createIndependentClassicAnchor } from './classic-relay.mjs';

const tip = 'a'.repeat(64), other = 'b'.repeat(64);
const genesis = '7e7a6e4dd5fe895106fca912dfbacaeaf2a89e76c6a588df8ff96e0e18b96021';
const now = 1_800_000_000_000;
const credentials = { primaryPort: 19120, port: 19121, username: 'fixture', password: 'disposable-test-value-not-a-secret' };

function fixture(flags = {}) {
    const methods = [];
    let tips = 0;
    const read = createIndependentClassicAnchor({ ...credentials, now: () => now,
        request: async (url, options) => {
            assert.equal(url, 'http://127.0.0.1:19121/');
            assert.equal(options.redirect, 'error');
            assert.match(options.headers.Authorization, /^Basic /);
            const { id, method, params } = JSON.parse(options.body);
            methods.push([method, params]);
            let result;
            if (method === 'getblockchaininfo') {
                result = { chain: flags.wrongNetwork ? 'test' : 'main', blocks: 100, headers: 100,
                    connections: flags.noPeers ? 0 : 1, errors: '', bestblockhash: ++tips > 1 && flags.moves ? other : tip };
            } else if (method === 'getblockhash') {
                result = params[0] === 0 ? (flags.wrongGenesis ? other : genesis) : tip;
            } else {
                assert.equal(method, 'getblockheader');
                assert.deepEqual(params, [tip, true]);
                result = { hash: tip, height: 100, time: now / 1000 - (flags.stale ? 3601 : 30) };
            }
            return Response.json({ id, error: null, result });
        }
    });
    return { read, methods };
}

test('independent Classic anchor verifies network, canonical tip and recent header through bounded read RPC', async () => {
    const { read, methods } = fixture();
    assert.deepEqual(await read(), { chain: 'main', height: 100, bestBlock: tip, observedAt: now });
    assert.deepEqual(methods, [
        ['getblockchaininfo', []], ['getblockhash', [0]], ['getblockhash', [100]],
        ['getblockheader', [tip, true]], ['getblockchaininfo', []]
    ]);
});

test('unhealthy or changing source fails closed even when Classic reports blocks equal headers', async () => {
    for (const flag of ['wrongNetwork', 'noPeers', 'wrongGenesis', 'moves', 'stale']) {
        const { read } = fixture({ [flag]: true });
        await assert.rejects(read(), /Independent Classic source/, flag);
    }
    assert.throws(() => createIndependentClassicAnchor({ ...credentials, primaryPort: credentials.port }), /different loopback/);
});
