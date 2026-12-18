import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, ECDH, verify } from 'node:crypto';
import { derive, scriptFor } from './keys.js';
import { discover } from './spend.js';

const leaf = derive('abandon '.repeat(11)+'about','',2223,0);
const dest = 'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy';
const script = Buffer.from(scriptFor(leaf.address));
const sha = value => createHash('sha256').update(value).digest();
const txHash = value => sha(sha(value));
const count = n => Buffer.of(n);
const le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const scalar = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
function prev(tag,outputs,parent=Buffer.alloc(32,tag)) {
    return Buffer.concat([le(1),le(100000000),count(1),parent,le(0),count(0),le(0xffffffff),
        count(outputs.length),...outputs.flatMap(([value,where=script])=>[scalar(value),count(25),where]),le(0)]);
}
const first = prev(1,[[1000000n],[55n,scriptFor(dest)],[2000000n]]);
const second = prev(2,[[500000n]]);
const scan = (...txs) => discover(leaf.address,txs.map(tx=>tx.toString('hex')));
const refs = batch => batch.outputs.map(x=>x.ref);

test('discovers only matching outputs, filters spends regardless of order and rejects duplicates', () => {
    const batch = scan(first,second);
    assert.deepEqual(batch.outputs.map(x=>x.index),[0,2,0]);
    assert.deepEqual(batch.totals(refs(batch)),{input:'3.500000',fee:'0.000100',max:'3.499900'});
    const child = prev(0,[[1n,scriptFor(dest)]],txHash(first));
    for (const list of [[first,child],[child,first]])
        assert.deepEqual(scan(...list).outputs.map(x=>x.index),[2]);
    assert.throws(()=>scan(first,first),/Duplicate/);
    assert.throws(()=>scan(first,prev(1,[[2n]])),/Conflicting/);
    assert.throws(()=>batch.review(leaf,refs(batch).fill(refs(batch)[0]),dest,'0.1'),/Duplicate/);
    assert.throws(()=>batch.review(leaf,['unknown'],dest,'0.1'),/Unknown/);
    assert.throws(()=>batch.review(leaf,[],dest,'0.1'));
    assert.throws(()=>scan(first,second.subarray(0,-1)));
    assert.throws(()=>scan(prev(1,[[2222222000000n]]),second).totals(
        refs(scan(prev(1,[[2222222000000n]]),second))),/limit/);
});

test('independent OpenSSL verification binds every input to all outpoints and both outputs', () => {
    const batch = scan(first,second);
    const selection = refs(batch);
    const plan = batch.review(leaf,selection,dest,'3.25');
    selection.reverse();
    assert.equal(plan.change,'0.249900');
    const {raw,txid} = plan.sign();
    const tx = Buffer.from(raw,'hex');
    assert.equal(txid,txHash(tx).reverse().toString('hex'));
    const header = Buffer.concat([le(1),le(plan.time),count(3)]);
    const ends = [[first,0],[first,2],[second,0]].map(([parent,n])=>Buffer.concat([txHash(parent),le(n)]));
    const outputs = Buffer.concat([count(2),scalar(3250000n),count(25),scriptFor(dest),
        scalar(249900n),count(25),script,le(0)]);
    assert.deepEqual(tx.subarray(0,9),header);
    const pub = ECDH.convertKey(leaf.publicKey,'secp256k1',undefined,undefined,'uncompressed');
    const key = createPublicKey({key:Buffer.concat([
        Buffer.from('3056301006072a8648ce3d020106052b8104000a034200','hex'),pub]),type:'spki',format:'der'});
    let pos = 9;
    for (let i=0;i<3;i++) {
        assert.deepEqual(tx.subarray(pos,pos+36),ends[i]);
        pos += 36;
        const size = tx[pos++];
        const unlock = tx.subarray(pos,pos+size);
        pos += size;
        assert.equal(tx.readUInt32LE(pos),0xffffffff);
        pos += 4;
        assert.equal(unlock[unlock[0]],1);
        assert.equal(unlock[unlock[0]+1],33);
        assert.deepEqual(unlock.subarray(-33),Buffer.from(leaf.publicKey));
        const signature = unlock.subarray(1,unlock[0]);
        const preimage = Buffer.concat([header,...ends.flatMap((ref,n)=>[
            ref,n === i ? Buffer.concat([count(25),script]) : count(0),le(0xffffffff)
        ]),outputs,le(1)]);
        assert(verify('sha256',sha(preimage),key,signature));
        for (const offset of [i === 0 ? 9+41+25 : 9,preimage.length-34]) {
            const altered = Buffer.from(preimage);
            altered[offset] ^= 1;
            assert(!verify('sha256',sha(altered),key,signature));
        }
    }
    assert.deepEqual(tx.subarray(pos),outputs);
    assert.throws(()=>plan.sign());
});

test('size bands, send maximum, excess inputs and insufficient amount', () => {
    const batch = scan(prev(3,Array.from({length:17},()=>[100000n])));
    for (const [n,fee] of [[1,100],[6,100],[7,200],[12,200],[13,300],[16,300]]) {
        const subset = refs(batch).slice(0,n);
        const totals = batch.totals(subset);
        assert.equal(totals.fee,'0.'+String(fee).padStart(6,'0'));
        const plan = batch.review(leaf,subset,dest,totals.max);
        assert.equal(plan.change,'0.000000');
        const tx = Buffer.from(plan.sign().raw,'hex');
        assert.equal(tx[8],n);
        assert(fee >= 100*(1+Math.floor(tx.length/1000)));
        assert.throws(()=>batch.review(leaf,subset,dest,totals.input),/insufficient/);
    }
    assert.throws(()=>batch.totals(refs(batch)),/16/);
});
