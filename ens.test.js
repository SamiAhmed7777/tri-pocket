import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { decodeTriEnsRecord, resolveTriEns, recheckTriEns, TRI_ENS_COIN_TYPE } from './ens.js';

const P2PKH = '0x76a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac';
const P2SH = '0xa914000102030405060708090a0b0c0d0e0f1011121387';
const ADDRESS = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
const SCRIPT_ADDRESS = 'CGTun4vhDQ21E6xykS3MAwGSiowvr8QjBH';
const BLOCK = { number: 123n, hash: '0x' + '12'.repeat(32) };
const normalize = name => name.toLowerCase();

function fixture(record = P2PKH) {
    const calls = [];
    const client = {
        chain: { id: 1 }, ccipRead: false, cacheTime: 0,
        async getChainId() { calls.push(['chain']); return 1; },
        async getBlock(params) { calls.push(['block', params]); return BLOCK; },
        async getEnsAddress(params) { calls.push(['ens', params]); return record; },
    };
    return { client, normalize, calls };
}

test('native TRI coin type and both exact public address vectors', async () => {
    assert.equal(TRI_ENS_COIN_TYPE, 2223);
    assert.equal(await decodeTriEnsRecord(P2PKH), ADDRESS);
    assert.equal(await decodeTriEnsRecord(P2SH), SCRIPT_ADDRESS);
    assert.equal(await decodeTriEnsRecord(P2PKH.toUpperCase()), ADDRESS);
    assert.equal(await decodeTriEnsRecord('0x76a9142a91c3ab2010e32be5c9076822c59aca191a189688ac'),
        'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy');
});

test('round-trip agrees with independent Node crypto and Base58 implementation', async () => {
    const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const sha = bytes => createHash('sha256').update(bytes).digest();
    for (const version of [65, 28]) {
        for (let i = 0; i < 128; i++) {
            const hash = sha('TRI ENS synthetic ' + i).subarray(0, 20);
            const payload = Buffer.concat([Buffer.of(version), hash]);
            const full = Buffer.concat([payload, sha(sha(payload)).subarray(0, 4)]);
            let n = BigInt('0x' + full.toString('hex'));
            let expected = '';
            while (n) {
                expected = alphabet[Number(n % 58n)] + expected;
                n /= 58n;
            }
            const h = hash.toString('hex');
            const script = version === 65 ? '0x76a914' + h + '88ac' : '0xa914' + h + '87';
            assert.equal(await decodeTriEnsRecord(script), expected);
        }
    }
});

test('rejects empty, Ethereum, unsupported and malformed script records', async () => {
    for (const bad of [
        null, undefined, {}, 22, '', '0x', '0x' + '00'.repeat(20),
        '0x' + 'ab'.repeat(20), ADDRESS, '0x0014' + '11'.repeat(20),
        P2PKH + '00', P2SH.slice(0, -2), P2PKH.replace('76a914', '76a913'),
        P2SH.replace('a914', 'a915'), P2PKH.slice(0, -2) + 'ad',
        P2PKH.replace('88ac', '87ac'), P2SH.slice(0, -2) + '88',
        P2PKH.replace('e5', 'zz'), P2PKH + '\n', ' ' + P2SH, '0x' + 'ab'.repeat(5000),
    ]) await assert.rejects(decodeTriEnsRecord(bad));
});

test('explicit coin type, safe block, normalized name and canonical recheck', async () => {
    const opt = fixture();
    const candidate = await resolveTriEns('Alice.ETH', opt);
    assert.deepEqual(candidate, {
        name: 'alice.eth', address: ADDRESS, coinType: 2223, chainId: 1,
        blockNumber: 123n, blockHash: BLOCK.hash, record: P2PKH,
    });
    assert.ok(Object.isFrozen(candidate));
    assert.deepEqual(opt.calls, [
        ['chain'], ['block', { blockTag: 'safe' }],
        ['ens', { name: 'alice.eth', coinType: 2223n, blockNumber: 123n, strict: true }],
        ['block', { blockNumber: 123n }], ['chain'],
    ]);
    assert.equal((await recheckTriEns(candidate, opt)).address, ADDRESS);
    assert.equal(opt.calls.filter(c => c[0] === 'ens').length, 2);
});

test('unsupported names and client configurations fail before ENS lookup', async () => {
    for (const name of ['', 'eth', 'alice.eth.', ' alice.eth', 'alice.eth\n',
        '-alice.eth', 'alice-.eth', 'a..eth', 'xn--foo.eth', 'аlice.eth',
        'alice.com', 'a'.repeat(64) + '.eth', 'a.'.repeat(127) + 'eth', null]) {
        const opt = fixture();
        await assert.rejects(resolveTriEns(name, opt));
        assert.equal(opt.calls.length, 0);
    }
    for (const overrides of [{ chain: { id: 11155111 } }, { ccipRead: undefined },
        { ccipRead: true }, { cacheTime: 1000 }, { getEnsAddress: null }]) {
        const opt = fixture();
        Object.assign(opt.client, overrides);
        await assert.rejects(resolveTriEns('alice.eth', opt));
        assert.equal(opt.calls.length, 0);
    }
    const opt = fixture();
    await assert.rejects(resolveTriEns('alice.eth', { ...opt, normalize: () => 'bob.eth' }));
    assert.equal(opt.calls.length, 0);
});

test('wrong actual chain, missing TRI record, provider errors, reorg fail closed', async () => {
    const wrong = fixture();
    wrong.client.getChainId = async () => 11155111;
    await assert.rejects(resolveTriEns('alice.eth', wrong), /mainnet/);
    assert.equal(wrong.calls.length, 0);
    const switched = fixture();
    let chainCalls = 0;
    switched.client.getChainId = async () => ++chainCalls === 1 ? 1 : 11155111;
    await assert.rejects(resolveTriEns('alice.eth', switched), /mainnet/);
    await assert.rejects(resolveTriEns('alice.eth', fixture(null)));
    const unavailable = fixture();
    unavailable.client.getEnsAddress = async () => { throw new Error('provider unavailable'); };
    await assert.rejects(resolveTriEns('alice.eth', unavailable), /provider unavailable/);
    const reorg = fixture();
    reorg.client.getBlock = async params => params.blockTag ? BLOCK :
        { ...BLOCK, hash: '0x' + 'ab'.repeat(32) };
    await assert.rejects(resolveTriEns('alice.eth', reorg), /block changed/);
    for (const block of [null, {}, { number: 1, hash: BLOCK.hash },
        { number: -1n, hash: BLOCK.hash }, { number: 3n, hash: 'wrong' },
        { number: 3n, hash: '0x' + '00'.repeat(32) },
        { number: 3n, hash: BLOCK.hash + '\n' }]) {
        const opt = fixture();
        opt.client.getBlock = async () => block;
        await assert.rejects(resolveTriEns('alice.eth', opt), /block reference/);
    }
});

test('changed recipient and invalid confirmation candidate require a new confirmation', async () => {
    const candidate = await resolveTriEns('alice.eth', fixture());
    await assert.rejects(recheckTriEns(candidate, fixture(P2SH)), /changed/);
    await assert.rejects(recheckTriEns({ ...candidate, record: P2SH }, fixture()), /changed/);
    await assert.rejects(recheckTriEns({ ...candidate, address: SCRIPT_ADDRESS }, fixture()), /changed/);
    await assert.rejects(recheckTriEns({ ...candidate, coinType: 2222 }, fixture()), /candidate/);
    await assert.rejects(recheckTriEns(null, fixture()), /candidate/);
    const backward = fixture();
    backward.client.getBlock = async () => ({ ...BLOCK, number: 122n });
    await assert.rejects(recheckTriEns(candidate, backward), /backwards/);
    const reorg = fixture();
    reorg.client.getBlock = async () => ({ ...BLOCK, hash: '0x' + 'ab'.repeat(32) });
    await assert.rejects(recheckTriEns(candidate, reorg), /block changed/);
    const forward = fixture();
    forward.client.getBlock = async () => ({ ...BLOCK, number: 124n });
    assert.equal((await recheckTriEns(candidate, forward)).blockNumber, 124n);
});

test('missing Web Crypto fails closed', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
        Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
        await assert.rejects(decodeTriEnsRecord(P2PKH), /Web Crypto/);
    } finally {
        if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
        else delete globalThis.crypto;
    }
});
