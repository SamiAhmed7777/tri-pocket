import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readChain } from './chain.js';
import { createChainGateway } from './chain-gateway.mjs';

const address = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6'; // public fixture
const balance = '/rest/address/' + address + '/balance';
const raw = '0100';
const txid = createHash('sha256').update(createHash('sha256').update(Buffer.from(raw, 'hex')).digest())
    .digest().reverse().toString('hex');

async function fixture(t, behavior = {}) {
    const observed = [];
    const server = createChainGateway({ indexPort: 5001, classicPort: 5002, request: async (url, opts) => {
        const { port, pathname } = new URL(url);
        observed.push({ port, pathname, opts });
        assert.equal(opts.method, 'GET');
        assert.equal(opts.redirect, 'error');
        assert.equal(opts.credentials, 'omit');
        if (pathname === '/rest/chaininfo') {
            return Response.json({ chain: port === '5002' && behavior.testnet ? 'test' : 'main',
                blocks: 32, bestblockhash: (port === '5002' && behavior.tipMismatch ? 'b' : 'a').repeat(64) });
        }
        if (pathname.endsWith('.hex')) {
            assert.equal(port, '5002');
            return new Response(behavior.badHex ? '0200' : raw, { headers: { 'Content-Type': 'text/plain' } });
        }
        assert.equal(port, '5001');
        if (pathname === balance)
            return Response.json({ balance: 0, received: 0, index_complete: true, chain_tip: 32, index_height: 32,
                ignored: 'must not pass through' });
        return Response.json([]);
    } });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = 'http://127.0.0.1:' + server.address().port;
    return { call: (path, init) => fetch(url + path, init), observed };
}

test('connected wallet consumes bounded same-origin chain evidence', async t => {
    const { call } = await fixture(t);
    const view = await readChain(address, { request: call });
    assert.equal(view.balance, '0.000000');
    assert.equal(view.batch, undefined);
    const res = await call(balance);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.balance, 0);
    assert.equal(Object.hasOwn(body, 'ignored'), false);
    const parent = await call('/rest/tx/' + txid + '.hex');
    assert.equal(parent.status, 200);
    assert.equal(await parent.text(), raw);
    assert.equal(parent.headers.get('Cache-Control'), 'no-store');
});

test('rejects unrelated routes and write requests before touching either daemon', async t => {
    const { call, observed } = await fixture(t);
    const results = await Promise.all([
        call('/rest/tx/send', { method: 'POST', body: raw }),
        call('/rest/chaininfo?extra=1'),
        call('/rest/address/invalid/balance'),
        call('/rest/chaininfo', { headers: { 'Sec-Fetch-Site': 'cross-site' } }),
    ]);
    assert.deepEqual(results.map(response => response.status), [405, 404, 404, 403]);
    assert.deepEqual(observed, []);
});

test('blocks testnet, disagreeing mainnet tips, and mismatched raw data', async t => {
    for (const behavior of [{ testnet: true }, { tipMismatch: true }, { badHex: true }]) {
        const { call } = await fixture(t, behavior);
        assert.equal((await call('/rest/tx/' + txid + '.hex')).status, 503);
    }
});
