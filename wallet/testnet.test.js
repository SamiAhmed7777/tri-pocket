import test from 'node:test';
import assert from 'node:assert/strict';
import { derive,scriptFor,seal,unlock } from './keys.js';
import { readLabChain,prepareSubmission,readReceipt,requireLoopback } from './testnet-relay.js';
import { address,recipient,words,root,parent,block,data,txhash } from './testnet-fixture.js';
const origin='http://127.0.0.1:3333';
function lab(d=data()){
    let post=0;let raw,postReply;
    const options={origin,request:async(path,opts)=>{
        if(opts.method==='POST'){
            assert.equal(path,'/rest/tx/send');assert.equal(opts.credentials,'omit');
            post++;raw=JSON.parse(opts.body).hex;
            return new Response(JSON.stringify(postReply??txhash(raw)),{headers:{'content-type':'application/json'}});
        }
        assert.equal(opts.method,'GET');
        if(!d.has(path))return new Response('{}',{status:404,headers:{'content-type':'application/json'}});
        const v=d.get(path),isRaw=path.endsWith('.hex');
        return new Response(isRaw?v:JSON.stringify(v),{headers:{'content-type':isRaw?'text/plain':'application/json'}});
    }};
    return {options,d,get posts(){return post},get raw(){return raw},set reply(v){postReply=v}};
}
async function signed(l){
    const result=await readLabChain(address,l.options);
    const leaf=derive(words,'',1,0,'test');
    try{
        const plan=result.batch.review(leaf,[parent+':0'],recipient,'1.25');
        return {plan,signed:plan.sign()};
    }finally{leaf.key.fill(0);}
}
test('testnet derivation and encrypted vault are separated from mainnet',async()=>{
    const leaf=derive(words,'',1,0,'test');
    try {
        assert.match(leaf.address,/^[mn]/);
        assert.throws(()=>scriptFor(leaf.address),/address/i);
        const record=await seal(words,'',1,0,leaf.address,'disposable-test-only','test');
        const restored=await unlock(record,'disposable-test-only','',undefined,'test');
        assert.equal(restored.address,leaf.address);restored.key.fill(0);
        await assert.rejects(unlock(record,'disposable-test-only',''),/Unlock failed/);
        assert.throws(()=>derive(words,'',2223,0,'test'),/path/);
        for(const url of ['https://example.com','http://localhost:1234','http://127.0.0.1'])
            assert.throws(()=>requireLoopback(url),/loopback/);
    }finally{leaf.key.fill(0);}
});
test('one explicit submission with exact signed txid; no retry after response',async()=>{
    const l=lab(),v=await signed(l),pending=prepareSubmission(v.plan,v.signed,l.options);
    assert.equal(l.posts,0);
    assert.deepEqual(await pending.submit(),{state:'accepted',txid:v.signed.txid});
    assert.equal(l.raw,v.signed.raw);assert.equal(l.posts,1);
    await assert.rejects(pending.submit(),/already attempted/);assert.equal(l.posts,1);
});
test('wrong network, missing isolation, spent inputs, expired or cancelled review block POST',async()=>{
    for(const change of [
        l=>l.d.get('/rest/chaininfo').chain='main',
        l=>l.d.get('/pocket-lab/identity').isolated=false,
        l=>{l.d.get(root+'/balance').balance=0;l.d.set(root+'/utxos',[]);},
    ]){
        const l=lab(),v=await signed(l),p=prepareSubmission(v.plan,v.signed,l.options);change(l);
        await assert.rejects(p.submit());assert.equal(l.posts,0);
    }
    const l=lab(),v=await signed(l);
    const p=prepareSubmission({...v.plan,time:v.plan.time-121},v.signed,l.options);
    await assert.rejects(p.submit(),/Review/);assert.equal(l.posts,0);
    const cancelled=prepareSubmission(v.plan,v.signed,l.options),c=new AbortController();c.abort();
    await assert.rejects(cancelled.submit(c.signal));assert.equal(l.posts,0);
});
test('rejects same-height chain change immediately before POST',async()=>{
    const l=lab(),v=await signed(l);
    const original=l.options.request;let chainReads=0;
    l.options.request=async(path,opts)=>{
        if(path==='/rest/chaininfo'&&++chainReads===3)l.d.get(path).bestblockhash='3'.repeat(64);
        return original(path,opts);
    };
    const p=prepareSubmission(v.plan,v.signed,l.options);
    await assert.rejects(p.submit(),/Chain changed before submission/);assert.equal(l.posts,0);
});
test('wrong txid reply is unknown and cannot be retried automatically',async()=>{
    const l=lab(),v=await signed(l),p=prepareSubmission(v.plan,v.signed,l.options);
    l.reply='0'.repeat(64);
    await assert.rejects(p.submit(),/outcome unknown/);
    await assert.rejects(p.submit(),/already attempted/);assert.equal(l.posts,1);
});
test('receipt status verifies bytes, canonical block and reorg, never interprets absence as failure',async()=>{
    const l=lab(),v=await signed(l),id=v.signed.txid;
    assert.equal((await readReceipt(id,l.options)).state,'unknown');
    l.d.set('/rest/tx/'+id,{txid:id});l.d.set('/rest/tx/'+id+'.hex',v.signed.raw);
    assert.equal((await readReceipt(id,l.options)).state,'seen');
    l.d.set('/rest/tx/'+id,{txid:id,confirmations:3,blockhash:block});
    l.d.set('/rest/blockhashbyheight/98',{height:98,hash:block});
    assert.deepEqual(await readReceipt(id,l.options),{state:'confirmed',txid:id,confirmations:3,height:98});
    // Classic TRI REST returns only {blockhash}; accept that shape too.
    l.d.set('/rest/blockhashbyheight/98',{blockhash:block});
    assert.deepEqual(await readReceipt(id,l.options),{state:'confirmed',txid:id,confirmations:3,height:98});
    l.d.set('/rest/blockhashbyheight/98',{blockhash:'3'.repeat(64)});
    await assert.rejects(readReceipt(id,l.options),/block is not verified/);
    l.d.set('/rest/blockhashbyheight/98',{height:99,hash:block});
    await assert.rejects(readReceipt(id,l.options),/block is not verified/);
    l.d.set('/rest/blockhashbyheight/98',{height:98,hash:block});
    l.d.get('/rest/blockhashbyheight/98').hash='3'.repeat(64);
    await assert.rejects(readReceipt(id,l.options),/block is not verified/);
    l.d.set('/rest/tx/'+id,{txid:id,confirmations:0,blockhash:block});
    assert.equal((await readReceipt(id,l.options)).state,'seen');
    l.d.set('/rest/tx/'+id+'.hex','00');
    await assert.rejects(readReceipt(id,l.options),/bytes mismatch/);
});
