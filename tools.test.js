import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout, Contacts, prepareShare, stakeSummary } from './tools.js';

const address = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
test('six-decimal register and donation link', async () => {
    const invoice = await checkout(address, ['0.000001','0.1','0.2']);
    assert.equal(invoice.link, 'Triangles:' + address + '?amount=0.300001');
    assert.equal(invoice.donation, '<a href="' + invoice.link + '">Donate 0.300001 TRI</a>');
    for (const lines of [[], ['0'], ['1e2'], ['0.0000001'], ['2222222','0.000001'], Array(51).fill('1')])
        await assert.rejects(checkout(address, lines));
    await assert.rejects(checkout(address + '"', ['1']));
});
test('session-only contacts, duplicate and ENS change checks', async () => {
    const book = new Contacts();
    const key = book.save(await book.preview('Ada', address));
    assert.equal(await book.destination(key), address);
    const dupe = await book.preview('ADA', address);
    assert.throws(() => book.save(dupe));
    book.remove(key);
    await assert.rejects(book.destination(key));
    await assert.rejects(book.preview('ada.eth', address));
    await assert.rejects(book.preview('ada.eth', ''));
    let record = '0x76a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac';
    const opts = { normalize: x => x.toLowerCase(), client: {
        chain: { id: 1 }, ccipRead: false, cacheTime: 0,
        getChainId: async () => 1, getBlock: async () => ({ number: 2n, hash: '0x' + '22'.repeat(32) }),
        getEnsAddress: async ({coinType}) => { assert.equal(coinType,2223n); return record; }
    }};
    const ens = book.save(await book.preview('ada.eth', '', opts));
    assert.equal(await book.destination(ens, opts), address);
    record = '0x76a914' + '01'.repeat(20) + '88ac';
    await assert.rejects(book.destination(ens, opts), /changed/);
});
test('TRI7 subsidy truncation, diagnostics and unique net reward rows', () => {
    const row = { id: 'a', reward: '0.001', date: '2026-12-01' };
    const data = { enabled: true, staking: false, weight: 0, days: '365', history: [row] };
    const stats = stakeSummary(data);
    assert.equal(stats.estimate, '0.330000');
    assert.equal(stats.earned, '0.001000');
    assert.match(stats.diagnosis, /No eligible/);
    assert.equal(stakeSummary({...data, days: '1'}).estimate, '0.000904');
    assert.throws(() => stakeSummary({...data, staking: true}));
    assert.throws(() => stakeSummary({...data, history: [row,row]}));
});
test('approval pins HTTPS site and document, sends only once', async () => {
    const tab = { id: 1, url: 'https://shop.example/order' };
    const calls = [];
    const api = { tabs: { query: async () => [tab] }, scripting: {
        executeScript: async call => {
            calls.push(call);
            return [{ frameId: 0, documentId: 'doc', result: call.args ? true : 'https://shop.example' }];
        }
    }};
    const grant = await prepareShare(api, address);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].args, undefined);
    await grant.approve();
    assert.deepEqual(calls[1].args, ['https://shop.example', address]);
    assert.deepEqual(calls[1].target, { tabId: 1, documentIds: ['doc'] });
    await assert.rejects(grant.approve());
    const moved = await prepareShare(api, address);
    tab.url = 'https://other.example/';
    await assert.rejects(moved.approve());
    tab.url = 'http://shop.example/';
    await assert.rejects(prepareShare(api, address));
    assert.equal(calls.length, 3);
});
