import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createHash } from 'node:crypto';
import { checkRecovery } from './recovery.js';

const native = {
    compressed(key) {
        const point = createECDH('secp256k1');
        point.setPrivateKey(key);
        return point.getPublicKey(undefined, 'compressed');
    },
    hash160(bytes) {
        return createHash('ripemd160').update(createHash('sha256').update(bytes).digest()).digest();
    }
};

test('TRI7 public fixtures match exact paths, indexes and passphrase variants', async () => {
    const rows = await checkRecovery(native);
    assert.equal(rows.length, 6);
    assert.equal(new Set(rows.map(x => x.address)).size, 6);
    for (const [i, row] of rows.entries()) {
        assert.equal(row.path, "m/44'/" + (i < 3 ? 2223 : 2222) + "'/0'/0/" + i % 3);
        assert.equal(row.passphrase, i % 3 === 2);
        assert.deepEqual(Object.keys(row), ['path','address','passphrase']);
    }
    assert.equal(rows[2].address, 'TVV38ypCEuAZVcvbE3WFMgKcqdUxAzSnVr');
    assert.equal(rows[5].address, 'TSp4ApzLKoZ3SdHCHT6nTL6WP4Nhxdnpds');
    assert.deepEqual(await checkRecovery(native), rows);
});

test('a mismatch on the last legacy fixture rejects the entire report', async () => {
    let count = 0;
    await assert.rejects(checkRecovery({ ...native, hash160(bytes) {
        const value = native.hash160(bytes);
        if (++count === 6) value[0] ^= 1;
        return value;
    }}), /mismatch at m\/44'\/2222'\/0'\/0\/2/);
    assert.equal(count, 6);
});

test('recovery requires Web Crypto', async t => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor));
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    await assert.rejects(checkRecovery(native), /Web Crypto/);
});
