import { secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { quote, validAddress } from './payments.js';

function requireField(ok, message = 'Invalid TRI7 message.') {
    if (!ok) throw new Error(message);
}

function fields(text, kind, count) {
    requireField(typeof text === 'string' && /^[ -~]{1,512}$/.test(text) && !text.includes('|'));
    const parts = text.split(' ');
    requireField(parts.length === count && parts[0] === 'SWAP/1' && parts[1] === kind);
    return parts;
}

function digest(parts) {
    return sha256(sha256(new TextEncoder().encode(parts.join('|'))));
}

async function checkSigner(address, sig, hash) {
    requireField(await validAddress(address), 'Expected a mainnet TRI address.');
    requireField(/^[0-9a-fA-F]{130}$/.test(sig));
    const bytes = hexToBytes(sig);
    requireField(bytes[0] >= 31 && bytes[0] <= 34);
    let pub;
    try {
        pub = secp256k1.Signature.fromCompact(bytes.slice(1))
            .addRecoveryBit(bytes[0] - 31).recoverPublicKey(hash).toRawBytes(true);
    } catch {
        throw new Error('Invalid compact signature.');
    }
    // The SDK already checked the version, length and checksum.
    let n = 0n;
    for (const c of address) {
        n = n * 58n + BigInt('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(c));
    }
    requireField(n.toString(16).slice(2, 42) === bytesToHex(ripemd160(sha256(pub))),
        'Signature does not match the address.');
}

function amount(value, asset) {
    requireField(/^[A-Z0-9]{1,16}$/.test(asset) && value.length <= 32 &&
        /^[0-9]+(\.[0-9]{1,8})?$/.test(value) && /[1-9]/.test(value), 'Invalid amount or asset.');
    if (asset === 'TRI') quote(value, '1');
    return value + ' ' + asset;
}

// Strict subset of tri7/src/swap.rs. Never normalize signed decimal strings.
export async function inspect(offer, acceptance = '') {
    const parts = fields(offer, 'OFFER', 11);
    const [, , id, give, a, want, b, maker, timestamp, nonce, sig] = parts;
    requireField((a === 'TRI') !== (b === 'TRI'), 'Expected one TRI side.');
    const gives = amount(give, a);
    const wants = amount(want, b);
    requireField(/^[1-9][0-9]{0,10}$/.test(timestamp) && nonce.length > 0 && nonce.length <= 32);
    const expires = Number(timestamp);
    const hash = digest(['SWAP/1', 'OFFER', ...parts.slice(3, 10)]);
    requireField(bytesToHex(hash.slice(0, 8)) === id, 'Offer ID mismatch.');
    await checkSigner(maker, sig, hash);
    let taker;
    if (acceptance) {
        const reply = fields(acceptance, 'ACCEPT', 5);
        taker = reply[3];
        requireField(reply[2] === id && maker !== taker, 'Expected a separate signer replying to this offer.');
        await checkSigner(taker, reply[4], digest(reply.slice(0, 4)));
    }
    const now = Math.floor(Date.now() / 1000);
    requireField(expires > now && expires <= now + 30 * 86400, 'Offer expired or beyond 30 days.');
    return { id, gives, wants, maker, taker, expires };
}
