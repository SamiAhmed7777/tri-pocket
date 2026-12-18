import test from 'node:test';
import assert from 'node:assert/strict';
import {sealAddress, openAddress, snapshotTotal} from './watch.js';

const address = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
const legacy = 'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy';
const demo = 'public-fixture-only';
const output = {address, txid:'ab'.repeat(32), outputIndex:0, height:10,
    script:'76a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac', satoshis:1000001};

test('current and legacy public profiles reopen with fresh salt and IV', async () => {
    const a = await sealAddress(address, demo);
    const b = await sealAddress(address, demo);
    assert.notDeepEqual(a.salt, b.salt);
    assert.notDeepEqual(a.iv, b.iv);
    assert.notDeepEqual(a.data, b.data);
    assert.equal(await openAddress(structuredClone(a), demo), address);
    assert.equal(await openAddress(await sealAddress(legacy, demo), demo), legacy);
    await assert.rejects(sealAddress(address, 'short'));
    await assert.rejects(sealAddress(address + 'x', demo));
});

test('reject incorrect password, altered metadata, ciphertext and truncated profiles', async () => {
    const a = await sealAddress(address, demo);
    await assert.rejects(openAddress(a, demo + '!'), /Cannot unlock/);
    for (const key of ['data','salt','iv']) {
        const copy = structuredClone(a);
        copy[key][0] ^= 1;
        await assert.rejects(openAddress(copy, demo), /Cannot unlock/);
    }
    for (const bad of [null, {...a,version:2}, {...a,data:a.data.slice(1)}, {...a, extra:true}])
        await assert.rejects(openAddress(bad, demo), /Cannot unlock/);
});

test('snapshot uses millionths, rejects duplicates and mismatched P2PKH scripts', async () => {
    assert.equal(await snapshotTotal(address, []), '0.000000');
    assert.equal(await snapshotTotal(address, [output, {...output,outputIndex:1,satoshis:2}]), '1.000003');
    await assert.rejects(snapshotTotal(address, [output,output]), /Duplicate/);
    for (const patch of [{address:legacy},{script:'76a914'+'00'.repeat(20)+'88ac'}, {height:0},
        {outputIndex:-1},{txid:'abc'},{satoshis:-1},{satoshis:0.5},{satoshis:2222222000001}])
        await assert.rejects(snapshotTotal(address,[{...output,...patch}]));
});
