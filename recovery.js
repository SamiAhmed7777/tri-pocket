// Fixed public compatibility checks only. Never accept mnemonic or key input.
// TRI7 292cb41 src/wallet.rs seed_tests and triangles-sdk f8db142 python/test_triangles.py.
import { decodeTriEnsRecord } from './ens.js';
import { validAddress } from './payments.js';

const reference = [
    [2223, 0, 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6'],
    [2223, 1, 'TBJZfB8YUHdo1iXSa1TRtoycL8rHAmiUPk'],
    [2223, 2, 'TVV38ypCEuAZVcvbE3WFMgKcqdUxAzSnVr'],
    [2222, 0, 'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy'],
    [2222, 1, 'TTnL9domAvoj5jbEdFdWegx3J9GpguXeKs'],
    [2222, 2, 'TSp4ApzLKoZ3SdHCHT6nTL6WP4Nhxdnpds']
];
const hard = 0x80000000;
const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const encode = s => new TextEncoder().encode(s);
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const integer = bytes => BigInt('0x' + hex(bytes));
async function mac(key, data) {
    const hmac = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', hmac, data));
}
async function fixtureRoot(withPassphrase) {
    const words = encode('abandon '.repeat(11) + 'about');
    const input = await crypto.subtle.importKey('raw', words, 'PBKDF2', false, ['deriveBits']);
    const salt = encode(withPassphrase ? 'mnemonic25th word' : 'mnemonic');
    const seed = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512',
        salt, iterations: 2048 }, input, 512);
    return mac(encode('Bitcoin seed'), seed);
}

// BIP32 test harness. Invalid children fail the exact path instead of advancing.
async function child(parent, index, compressed) {
    const key = parent.subarray(0, 32);
    const k = integer(key);
    if (!k || k >= order) throw Error('Invalid fixture parent.');
    const input = new Uint8Array(37);
    if (index >= hard) input.set(key, 1);
    else input.set(compressed(key));
    new DataView(input.buffer).setUint32(33, index, false);
    const node = await mac(parent.subarray(32), input);
    const tweak = integer(node.subarray(0, 32));
    let next = (k + tweak) % order;
    if (tweak >= order || !next) throw Error('Invalid fixture child.');
    for (let i = 31; i >= 0; i--) {
        node[i] = Number(next & 255n);
        next >>= 8n;
    }
    return node;
}

// Browser and Node tests supply independent secp256k1 and HASH160 implementations.
export async function checkRecovery({ compressed, hash160 }) {
    if (!globalThis.crypto?.subtle) throw Error('Recovery check requires Web Crypto.');
    const roots = await Promise.all([fixtureRoot(false), fixtureRoot(true)]);
    const rows = [];
    for (const [coin, index, expected] of reference) {
        const passphrase = index === 2;
        const path = "m/44'/" + coin + "'/0'/0/" + index;
        let node = roots[Number(passphrase)];
        for (const step of [hard + 44, hard + coin, hard, 0, index])
            node = await child(node, step, compressed);
        const digest = hash160(compressed(node.subarray(0, 32)));
        const address = await decodeTriEnsRecord('0x76a914' + hex(digest) + '88ac');
        if (address !== expected || !await validAddress(address))
            throw Error('Fixture mismatch at ' + path + '. Check stopped.');
        rows.push({ path, address, passphrase });
    }
    return rows;
}
