// Narrow TRI v1 P2PKH signer. No chain, RPC, relay or automatic submission.
import { secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { concatBytes as join, bytesToHex as hex, hexToBytes } from '@noble/hashes/utils';
import { scriptFor } from './keys.js';

const hash = x => sha256(sha256(x));
const bytes = (...args) => Uint8Array.of(...args);
const MAX = 2222222000000n;
const fee = 100n;
const now = () => Math.floor(Date.now()/1000);
function u32(n) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0,n,true);
    return out;
}
function output(value, script) {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setBigUint64(0,value,true);
    return join(out,bytes(script.length),script);
}
function decimal(n) {
    return String(n/1000000n) + '.' + String(n%1000000n).padStart(6,'0');
}
function parsePrevious(raw, index, mine, time) {
    if (typeof raw !== 'string' || raw.length > 200000 || raw.length%2 || !/^[0-9a-f]+$/i.test(raw))
        throw Error('Provide a complete previous TRI transaction in hex.');
    const tx = hexToBytes(raw);
    let offset = 0;
    const take = n => {
        if (offset+n > tx.length) throw Error('Truncated previous transaction.');
        const part = tx.subarray(offset,offset+n);
        offset += n;
        return part;
    };
    const number = n => {
        const a = take(n);
        return new DataView(a.buffer,a.byteOffset,n);
    };
    const size = () => {
        const tag = take(1)[0];
        if (tag < 253) return tag;
        if (tag !== 253) throw Error('Unsupported previous transaction size.');
        const n = number(2).getUint16(0,true);
        if (n < 253) throw Error('Noncanonical size.');
        return n;
    };
    if (number(4).getUint32(0,true) !== 1 || number(4).getUint32(0,true) > time)
        throw Error('Unsupported version or future timestamp.');
    const inputs = size();
    if (!inputs) throw Error('Missing previous inputs.');
    for (let i=0; i<inputs; i++) {
        take(36);
        take(size());
        take(4);
    }
    const count = size();
    if (!Number.isInteger(index) || index < 0 || index >= count) throw Error('Unknown output index.');
    let total = 0n, value;
    for (let i=0; i<count; i++) {
        const n = number(8).getBigUint64(0,true);
        total += n;
        if (total > MAX) throw Error('Invalid previous value.');
        const script = take(size());
        if (i === index) {
            if (!n || hex(script) !== hex(mine)) throw Error('Output does not belong to this address.');
            value = n;
        }
    }
    take(4);
    if (offset !== tx.length) throw Error('Unexpected trailing bytes.');
    return {id:hash(tx), value};
}

export function review(leaf, raw, index, recipient, amount) {
    const time = now();
    if (recipient === leaf.address) throw Error('Use a different recipient.');
    const mine = scriptFor(leaf.address), target = scriptFor(recipient);
    const {id,value} = parsePrevious(raw,index,mine,time);
    if (typeof amount !== 'string' || !/^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$/.test(amount))
        throw Error('Use a positive TRI amount with at most six decimals.');
    const [whole, frac=''] = amount.split('.');
    const pay = BigInt(whole)*1000000n + BigInt(frac.padEnd(6,'0'));
    const change = value - pay - fee;
    if (pay <= 0n || change < 0n) throw Error('Invalid amount or insufficient input for fee.');
    const outputs = [output(pay,target)];
    if (change) outputs.push(output(change,mine));
    const serialize = script => join(u32(1),u32(time),bytes(1),id,u32(index),
        bytes(script.length),script,u32(0xffffffff),bytes(outputs.length),...outputs,u32(0));
    const digest = hash(join(serialize(mine),u32(1)));
    let done = false;
    return Object.freeze({
        recipient, amount:decimal(pay), fee:decimal(fee), change:decimal(change),
        source:leaf.address, input:decimal(value), outpoint:hex(id.slice().reverse()) + ':' + index,
        time,
        sign() {
            if (done || now() < time || now()-time > 120) throw Error('Review the transaction again.');
            done = true;
            const sig = secp256k1.sign(digest,leaf.key,{lowS:true,prehash:false});
            if (!secp256k1.verify(sig,digest,leaf.publicKey,{lowS:true,prehash:false}))
                throw Error('Signature check failed.');
            const der = sig.toBytes('der');
            const raw = serialize(join(bytes(der.length+1),der,bytes(1,33),leaf.publicKey));
            return {txid:hex(hash(raw).reverse()), raw:hex(raw)};
        }
    });
}
