import { HDKey } from '@scure/bip32';
import { generateMnemonic, validateMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { createBase58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha256';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { concatBytes } from '@noble/hashes/utils';

const base = createBase58check(sha256);
const enc = new TextEncoder();
const networkVersion = network => {
    if (network === 'main') return 65;
    if (network === 'test') return 111;
    throw Error('Unsupported wallet network.');
};
const aad = network => enc.encode('TRI-Pocket/seed/'+(network === 'main' ? 'mainnet' : 'testnet')+'/v1');
export const generate = () => generateMnemonic(wordlist, 256);

export function scriptFor(address, network = 'main') {
    const version=networkVersion(network);
    if (typeof address !== 'string' || !(network === 'main' ? /^T[1-9A-HJ-NP-Za-km-z]{33}$/ : /^[mn][1-9A-HJ-NP-Za-km-z]{25,34}$/).test(address))
        throw Error('Expected a TRI receiving address.');
    let raw;
    try { raw = base.decode(address); } catch { throw Error('Address checksum failed.'); }
    if (raw.length !== 21 || raw[0] !== version) throw Error('Wrong address network.');
    return concatBytes(Uint8Array.of(0x76,0xa9,20), raw.slice(1), Uint8Array.of(0x88,0xac));
}

export function derive(words, phrase, coin, index, network = 'main') {
    const version=networkVersion(network);
    if (typeof words !== 'string' || ![12,15,18,21,24].includes(words.split(' ').length) ||
        !/^[a-z]+( [a-z]+)*$/.test(words) || !validateMnemonic(words, wordlist))
        throw Error('Check the English words, spacing and checksum.');
    if (typeof phrase !== 'string' || !/^[ -~]{0,128}$/.test(phrase))
        throw Error('Only exact printable ASCII passphrases are supported.');
    if (!(network === 'main' ? [2223,2222] : [1]).includes(coin) || !Number.isInteger(index) || index < 0 || index > 99999)
        throw Error('Unsupported receiving path.');
    const seed = mnemonicToSeedSync(words, phrase);
    let node;
    try {
        node = HDKey.fromMasterSeed(seed);
        for (const step of [0x80000000 + 44, 0x80000000 + coin, 0x80000000, 0, index]) {
            const child = node.deriveChild(step);
            node.wipePrivateData();
            node = child;
            if (node.index !== step) throw Error('Unexpected derivation index.');
        }
        const publicKey = node.publicKey.slice();
        const address = base.encode(concatBytes(Uint8Array.of(version), ripemd160(sha256(publicKey))));
        return {address, path: "m/44'/" + coin + "'/0'/0/" + index, publicKey,
            key: node.privateKey.slice()};
    } finally {
        seed.fill(0);
        node?.wipePrivateData();
    }
}

async function passwordKey(password, salt) {
    if (typeof password !== 'string' || password.trim().length < 14 || password.length > 128)
        throw Error('Choose a separate local password of 14–128 characters.');
    const bytes = enc.encode(password);
    try {
        const input = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
        return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
            input,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    } finally { bytes.fill(0); }
}

// Save only after verifying an independently supplied receiving address.
// A recovery passphrase is needed again at unlock and is never saved.
export async function seal(words, phrase, coin, index, expected, password, network = 'main') {
    const leaf = derive(words, phrase, coin, index, network);
    leaf.key.fill(0);
    if (leaf.address !== expected) throw Error('Address mismatch. Check words, passphrase, path and index.');
    if (password === words || password === phrase) throw Error('Use a separate local password.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await passwordKey(password,salt);
    const plain = enc.encode(JSON.stringify({words,coin,index,expected}));
    try {
        const data = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:aad(network)},key,plain);
        return {version:1,salt,iv,data:new Uint8Array(data)};
    } finally { plain.fill(0); }
}
export async function unlock(record, password, phrase, selectedIndex, network = 'main') {
    networkVersion(network);
    let plain, leaf;
    try {
        if (record.version !== 1 || !(record.data instanceof Uint8Array) || record.data.length > 1024 ||
            !(record.salt instanceof Uint8Array) || record.salt.length !== 16 ||
            !(record.iv instanceof Uint8Array) || record.iv.length !== 12) throw Error();
        const key = await passwordKey(password,record.salt);
        plain = new Uint8Array(await crypto.subtle.decrypt(
            {name:'AES-GCM',iv:record.iv,additionalData:aad(network)},key,record.data));
        const {words,coin,index,expected} = JSON.parse(new TextDecoder().decode(plain));
        leaf = derive(words,phrase,coin,index,network);
        if (leaf.address !== expected) throw Error();
        if (selectedIndex !== undefined && selectedIndex !== index) {
            leaf.key.fill(0);
            leaf = derive(words,phrase,coin,selectedIndex,network);
        }
        return leaf;
    } catch {
        leaf?.key.fill(0);
        throw Error('Unlock failed. Check password, recovery passphrase and saved data.');
    } finally { plain?.fill(0); }
}
