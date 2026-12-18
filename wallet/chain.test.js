import test from 'node:test';
import assert from 'node:assert/strict';
import { readChain } from './chain.js';
import { derive } from './keys.js';
import { words,address,recipient,txid,fixture } from './chain-fixture.js';
const base='/rest/address/'+address;
function run(data=fixture(),change) {
    let n=0;
    return readChain(address,{request:async (path,options)=>{
        assert.equal(options.method,'GET');
        assert.equal(options.credentials,'omit');
        assert.equal(options.redirect,'error');
        assert.equal(options.cache,'no-store');
        assert(data.has(path));
        const body=change?.(path,++n,data.get(path)) ?? data.get(path);
        const raw=typeof body==='string';
        return new Response(raw?body:JSON.stringify(body),{headers:{'content-type':raw?'text/plain':'application/json'}});
    }});
}
test('connected snapshot binds exact raw outputs, excludes previously spent siblings and signs locally',async()=>{
    const result=await run();
    assert.equal(result.balance,'1.500000');
    assert.equal(result.height,98);
    assert.equal(result.transactionCount,1);
    assert.deepEqual(result.batch.outputs,[{ref:txid+':0',index:0,amount:'1.500000',confirmations:9}]);
    assert.throws(()=>result.batch.totals([txid+':1']),/absent/);
    const leaf=derive(words,'',2223,0);
    try {
        const plan=result.batch.review(leaf,[txid+':0'],recipient,'1.25');
        assert.equal(plan.change,'0.249900');
        const signed=plan.sign();
        assert.match(signed.txid,/^[0-9a-f]{64}$/);
        assert.match(signed.raw,/^01000000/);
        assert.throws(()=>plan.sign());
    } finally { leaf.key.fill(0); }
});
test('empty wallet is distinct from unavailable data',async()=>{
    const data=fixture();
    Object.assign(data.get(base+'/balance'),{balance:0,received:0});
    data.set(base+'/utxos',[]);data.set(base+'/txids',[]);
    data.delete('/rest/tx/'+txid+'.hex');
    const result=await run(data);
    assert.equal(result.balance,'0.000000');assert.equal(result.batch,undefined);
});
for (const [name,mutate,pattern] of [
    ['wrong chain',d=>d.get('/rest/chaininfo').chain='test',/identity/],
    ['stale index',d=>d.get(base+'/balance').index_height=1,/stale/],
    ['incomplete index',d=>d.get(base+'/balance').index_complete=false,/incomplete/],
    ['false balance',d=>d.get(base+'/balance').balance=1400000,/differ/],
    ['foreign script',d=>d.get(base+'/utxos')[0].script='00',/Invalid/],
    ['unconfirmed',d=>d.get(base+'/utxos')[0].height=0,/unconfirmed/],
    ['duplicate output',d=>d.get(base+'/utxos').push(d.get(base+'/utxos')[0]),/Duplicate/],
    ['missing history',d=>d.set(base+'/txids',[]),/Invalid/],
    ['raw tampering',d=>d.set('/rest/tx/'+txid+'.hex','00'),/hash mismatch/],
    ['false value',d=>{d.get(base+'/balance').balance=1;d.get(base+'/utxos')[0].satoshis=1;},/does not match/],
]) test('rejects '+name,async()=>{
    const data=fixture();mutate(data);await assert.rejects(run(data),pattern);
});
test('rejects same-height reorganization and changing index anchor',async()=>{
    await assert.rejects(run(fixture(),(p,n,v)=>p==='/rest/chaininfo'&&n>1?{...v,bestblockhash:'2'.repeat(64)}:v),/changed/);
    await assert.rejects(run(fixture(),(p,n,v)=>p===base+'/balance'&&n>2?{...v,received:v.received+1}:v),/changed/);
});
test('expired snapshot cannot yield a signature',async t=>{
    t.mock.method(Date,'now',()=>1700000000000);
    const result=await run();
    const leaf=derive(words,'',2223,0);
    try {
        const plan=result.batch.review(leaf,[txid+':0'],recipient,'1.25');
        Date.now.mock.mockImplementation(()=>1700000060001);
        assert.throws(()=>plan.sign(),/Refresh/);
    } finally {leaf.key.fill(0);}
});
