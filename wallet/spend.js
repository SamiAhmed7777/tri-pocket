// Narrow TRI v1 P2PKH signer. No chain, RPC, relay or automatic submission.
import { secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { concatBytes as join, bytesToHex as hex, hexToBytes } from '@noble/hashes/utils';
import { scriptFor } from './keys.js';

const hash = x => sha256(sha256(x));
const bytes = (...args) => Uint8Array.of(...args);
const MAX = 2222222000000n;
// TRI7 get_min_fee charges 100 millionths per started 1000-byte band.
// Bound low-S compressed P2PKH inputs by 148 bytes and reserve two outputs.
function feeFor(count) {
    const bound = 14 + count * 148 + 2 * 34;
    return 100n * BigInt(1 + Math.floor(bound / 1000));
}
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
function parsePrevious(raw, mine, time) {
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
    const spent = [];
    for (let i=0; i<inputs; i++) {
        spent.push(hex(take(32).slice().reverse()) + ':' + number(4).getUint32(0,true));
        take(size());
        take(4);
    }
    const count = size();
    if (!count) throw Error('Missing previous outputs.');
    const matches = [];
    let total = 0n;
    for (let i=0; i<count; i++) {
        const n = number(8).getBigUint64(0,true);
        total += n;
        if (total > MAX) throw Error('Invalid previous value.');
        const script = take(size());
        if (n && script.length === mine.length && hex(script) === hex(mine))
            matches.push({index:i, value:n});
    }
    take(4);
    if (offset !== tx.length) throw Error('Unexpected trailing bytes.');
    return {id:hash(tx), matches, spent};
}

// Bind the review to parsed bytes. Never trust values supplied by a UI row.
export function discover(address, transactions, network = 'main') {
    if (!Array.isArray(transactions) || !transactions.length || transactions.length > 16)
        throw Error('Provide 1–16 previous transactions.');
    const mine = scriptFor(address,network);
    const found = new Map(), used = new Set(), seen = new Set();
    const time = now();
    for (const raw of transactions) {
        const {id,matches,spent} = parsePrevious(raw,mine,time);
        const txid = hex(id.slice().reverse());
        if (seen.has(txid)) throw Error('Duplicate transaction.');
        seen.add(txid);
        for (const ref of spent) {
            // Coinbase transactions use a shared null outpoint.
            if (ref === '0'.repeat(64) + ':4294967295') continue;
            if (used.has(ref)) throw Error('Conflicting previous transactions.');
            used.add(ref);
        }
        for (const {index,value} of matches) {
            if (found.size >= 100) throw Error('Too many matching outputs. Import fewer transactions.');
            const ref = txid + ':' + index;
            found.set(ref, {ref,id,index,value});
        }
    }
    for (const ref of used) found.delete(ref);
    if (!found.size) throw Error('No matching outputs remain in this batch.');
    function select(refs) {
        if (!Array.isArray(refs) || !refs.length || refs.length > 16)
            throw Error('Select 1–16 outputs.');
        if (new Set(refs).size !== refs.length) throw Error('Duplicate output.');
        const inputs = Array.from(refs, ref => {
            if (!found.has(ref)) throw Error('Unknown output.');
            return found.get(ref);
        });
        const value = inputs.reduce((sum,item) => sum + item.value, 0n);
        if (value > MAX) throw Error('Input total exceeds the TRI limit.');
        return {inputs,value,fee:feeFor(inputs.length)};
    }
    return Object.freeze({
        outputs:Object.freeze(Array.from(found.values(), ({ref,index,value}) =>
            Object.freeze({ref,index,amount:decimal(value)}))),
        totals(refs) {
            const {value,fee} = select(refs);
            return {input:decimal(value),fee:decimal(fee),max:value > fee ? decimal(value-fee) : null};
        },
        review(leaf, refs, recipient, amount) {
            if (leaf.address !== address) throw Error('The active address changed.');
            return prepare(leaf,select(refs),recipient,amount,network);
        }
    });
}

export function review(leaf,raw,index,recipient,amount) {
    const batch = discover(leaf.address,[raw]);
    const item = batch.outputs.find(x => x.index === index);
    if (!item) throw Error('Unknown output for this address.');
    return batch.review(leaf,[item.ref],recipient,amount);
}

function prepare(leaf,{inputs,value,fee},recipient,amount,network) {
    const time = now();
    if (recipient === leaf.address) throw Error('Use a different recipient.');
    const mine = scriptFor(leaf.address,network), target = scriptFor(recipient,network);
    if (typeof amount !== 'string' || !/^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$/.test(amount))
        throw Error('Use a positive TRI amount with at most six decimals.');
    const [whole, frac=''] = amount.split('.');
    const pay = BigInt(whole)*1000000n + BigInt(frac.padEnd(6,'0'));
    const change = value - pay - fee;
    if (pay <= 0n || change < 0n) throw Error('Invalid amount or insufficient input for fee.');
    const outputs = [output(pay,target)];
    if (change) outputs.push(output(change,mine));
    const serialize = scripts => join(u32(1),u32(time),bytes(inputs.length),
        ...inputs.map(({id,index},i) => {
            const script = scripts[i] ?? bytes();
            return join(id,u32(index),bytes(script.length),script,u32(0xffffffff));
        }),bytes(outputs.length),...outputs,u32(0));
    // SIGHASH_ALL signs every outpoint and output. Only the current input
    // carries the previous P2PKH script in its signature preimage.
    const digests = inputs.map((_,i) => hash(join(serialize({[i]:mine}),u32(1))));
    let done = false;
    return Object.freeze({
        recipient, amount:decimal(pay), fee:decimal(fee), change:decimal(change),
        source:leaf.address, input:decimal(value), outpoint:inputs[0].ref,
        outpoints:Object.freeze(inputs.map(item=>item.ref)), time,
        sign() {
            if (done || now() < time || now()-time > 120) throw Error('Review the transaction again.');
            done = true;
            const scripts = digests.map(digest => {
                const sig = secp256k1.sign(digest,leaf.key,{lowS:true,prehash:false});
                if (!secp256k1.verify(sig,digest,leaf.publicKey,{lowS:true,prehash:false}))
                    throw Error('Signature check failed.');
                const der = sig.toBytes('der');
                return join(bytes(der.length+1),der,bytes(1,33),leaf.publicKey);
            });
            const raw = serialize(scripts);
            if (fee < 100n * BigInt(1 + Math.floor(raw.length/1000))) throw Error('Fee below size minimum.');
            return {txid:hex(hash(raw).reverse()), raw:hex(raw)};
        }
    });
}

// A practice parent with an empty coinbase script is deliberately invalid.
// It can never supply a spendable output. Do not mix practice and imported data.
export function practice(address) {
    const mine = scriptFor(address);
    const raw = hex(join(u32(1),u32(100000000),bytes(1),new Uint8Array(32),
        u32(0xffffffff),bytes(0),u32(0xffffffff),bytes(2),
        output(1000000n,mine),output(500000n,mine),u32(0)));
    return discover(address,[raw]);
}
