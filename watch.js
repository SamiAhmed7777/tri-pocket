import { validAddress } from './payments.js';
import { decodeTriEnsRecord } from './ens.js';

// This format contains one public address only. It is never a key store.
const encoder = new TextEncoder();
const context = encoder.encode('tri-pocket:mainnet:watch-only:v1');
const invalid = 'Cannot unlock. Check the demo password and saved profile.';
async function derive(password, salt) {
    if (typeof password !== 'string' || password.trim().length < 12 || password.length > 128)
        throw Error('Use a separate demo password of 12–128 characters.');
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000},
        material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}

export async function sealAddress(address, password) {
    if (!await validAddress(address)) throw Error('Expected a public TRI receiving address.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await derive(password, salt);
    const ciphertext = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: context},
        key, encoder.encode(address));
    return {version: 1, salt, iv, data: new Uint8Array(ciphertext)};
}

export async function openAddress(record, password) {
    try {
        if (record?.version !== 1 || Object.keys(record).length !== 4 ||
            ![[record.salt,16],[record.iv,12],[record.data,50]].every(
                ([bytes, size]) => bytes instanceof Uint8Array && bytes.length === size)) throw Error();
        const key = await derive(password, record.salt);
        const bytes = await crypto.subtle.decrypt({name: 'AES-GCM', iv: record.iv, additionalData: context},
            key, record.data);
        const address = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        if (!await validAddress(address)) throw Error();
        return address;
    } catch {
        throw Error(invalid);
    }
}

// Offline subset of TRI7 src/light_wallet.rs RestUtxo. No chain or settlement claims.
export async function snapshotTotal(address, outputs) {
    if (!await validAddress(address) || !Array.isArray(outputs) || outputs.length > 500)
        throw Error('Expected a public address and up to 500 output rows.');
    const seen = new Set();
    let total = 0n;
    for (const row of outputs) {
        if (!row || row.address !== address || typeof row.txid !== 'string' ||
            !/^[0-9a-f]{64}$/.test(row.txid) || !Number.isSafeInteger(row.height) || row.height < 1 ||
            !Number.isSafeInteger(row.outputIndex) || row.outputIndex < 0 || row.outputIndex > 0xffffffff ||
            !Number.isSafeInteger(row.satoshis) || row.satoshis < 0 ||
            typeof row.script !== 'string' || !/^76a914[0-9a-f]{40}88ac$/.test(row.script) ||
            await decodeTriEnsRecord('0x' + row.script) !== address)
            throw Error('Invalid output or destination mismatch.');
        const id = row.txid + ':' + row.outputIndex;
        if (seen.has(id)) throw Error('Duplicate output.');
        seen.add(id);
        total += BigInt(row.satoshis);
        if (total > 2222222n * 1000000n) throw Error('Total exceeds the TRI preview limit.');
    }
    return String(total / 1000000n) + '.' + String(total % 1000000n).padStart(6, '0');
}
