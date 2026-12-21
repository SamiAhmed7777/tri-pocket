// Private operator-side policy. The approval must come from the authenticated
// approval store, never directly from a request body. readOutpoints must use
// an authoritative native chain+mempool snapshot, not an address index.
import { createHash } from 'node:crypto';
import { scriptFor } from './keys.js';
import { validApprovalId } from './submission-journal.mjs';

const hash = /^[0-9a-f]{64}$/;
const maxAtoms = 2222222000000n;
const fail = () => { throw Error('Mainnet payment requires a fresh verified review.'); };
const need = ok => { if (!ok) fail(); };
const descriptor = text => {
    need(typeof text === 'string' && /^(0|[1-9][0-9]{0,12})$/.test(text));
    const amount = BigInt(text);
    need(amount <= maxAtoms);
    return amount;
};
const tri = text => {
    need(typeof text === 'string' && /^(0|[1-9][0-9]{0,6})\.[0-9]{6}$/.test(text));
    return descriptor(text.replace('.', '').replace(/^0+(?=\d)/, ''));
};
const scriptHex = address => Buffer.from(scriptFor(address, 'main')).toString('hex');

function decode(hex) {
    need(typeof hex === 'string' && hex.length <= 5000 && /^(?:[0-9a-f]{2})+$/.test(hex));
    const raw = Buffer.from(hex, 'hex');
    const digest = createHash('sha256').update(createHash('sha256').update(raw).digest()).digest()
        .reverse().toString('hex');
    let offset = 0;
    function take(size) {
        need(offset + size <= raw.length);
        const bytes = raw.subarray(offset, offset + size);
        offset += size;
        return bytes;
    }
    const u32 = () => take(4).readUInt32LE();
    const u8 = () => take(1)[0];
    need(u32() === 1);
    const time = u32(), count = u8();
    need(count >= 1 && count <= 16);
    const outpoints = [];
    for (let index = 0; index < count; index++) {
        const id = Buffer.from(take(32)).reverse().toString('hex');
        need(id !== '0'.repeat(64));
        outpoints.push(id + ':' + u32());
        const scriptSize = u8();
        need(scriptSize > 0 && scriptSize <= 108);
        take(scriptSize);
        need(u32() === 0xffffffff);
    }
    need(new Set(outpoints).size === count);
    const outputCount = u8();
    need(outputCount === 1 || outputCount === 2);
    const outputs = [];
    for (let i = 0; i < outputCount; i++) {
        const atoms = take(8).readBigUInt64LE();
        need(atoms > 0n && atoms <= maxAtoms && u8() === 25);
        outputs.push({ atoms, script: take(25).toString('hex') });
    }
    need(u32() === 0 && offset === raw.length);
    return { digest, time, outpoints, outputs, bytes: raw.length };
}

export function createSpendPolicy({ approval, readOutpoints, maxFeeAtoms, now = Date.now }) {
    need(typeof readOutpoints === 'function' && validApprovalId(approval?.approvalId) && typeof approval.txid === 'string' && hash.test(approval.txid));
    need(typeof approval.bestBlock === 'string' && hash.test(approval.bestBlock));
    need(Number.isSafeInteger(approval.time) && approval.time > 0);
    need(Array.isArray(approval.outpoints) && approval.outpoints.length > 0 && approval.outpoints.length <= 16);
    const reviewed = Object.freeze({ ...approval, outpoints: Object.freeze([...approval.outpoints]) });
    const source = scriptHex(reviewed.source), recipient = scriptHex(reviewed.recipient);
    const payment = tri(reviewed.amount), change = tri(reviewed.change), approvedFee = tri(reviewed.fee);
    const cap = descriptor(maxFeeAtoms);
    need(source !== recipient && payment > 0n && approvedFee > 0n && approvedFee <= cap);
    const fresh = () => {
        const age = now() - reviewed.time * 1000;
        need(Number.isFinite(age) && age >= 0 && age <= 120000);
    };
    return async ({ approvalId, hex, txid, bestBlock, signal }) => {
        fresh();
        const tx = decode(hex);
        need(approvalId === reviewed.approvalId && txid === reviewed.txid && tx.digest === txid && bestBlock === reviewed.bestBlock &&
            tx.time === reviewed.time && tx.outpoints.length === reviewed.outpoints.length &&
            tx.outpoints.every((ref, index) => ref === reviewed.outpoints[index]));
        need(tx.outputs.length === (change ? 2 : 1) && tx.outputs[0].atoms === payment &&
            tx.outputs[0].script === recipient);
        if (change) need(tx.outputs[1].atoms === change && tx.outputs[1].script === source);
        signal?.throwIfAborted();
        const evidence = await readOutpoints({ outpoints: [...tx.outpoints], txBytes: tx.bytes, bestBlock, signal });
        signal?.throwIfAborted();
        need(evidence?.chain === 'main' && evidence.bestBlock === bestBlock &&
            Array.isArray(evidence.inputs) && evidence.inputs.length === tx.outpoints.length);
        let value = 0n;
        for (const [index, coin] of evidence.inputs.entries()) {
            need(coin?.outpoint === tx.outpoints[index] && coin.script === source && coin.unspent === true &&
                coin.pendingSpend === false && coin.coinbase === false && coin.coinstake === false &&
                Number.isSafeInteger(coin.confirmations) && coin.confirmations >= 1);
            const atoms = descriptor(coin.atoms);
            need(atoms > 0n);
            value += atoms;
            need(value <= maxAtoms);
        }
        const minimumFee = descriptor(evidence.minFeeAtoms);
        need(minimumFee > 0n && value - payment - change === approvedFee && approvedFee >= minimumFee);
        fresh();
        return Object.freeze({ approved: true, approvalId, txid, bestBlock });
    };
}
