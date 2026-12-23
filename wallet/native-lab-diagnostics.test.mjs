import assert from 'node:assert/strict';
import test from 'node:test';
import { createFixtureRpc } from './native-lab.mjs';

test('fixture RPC includes only validated HTTP and RPC codes, without repeating the send', async () => {
    let calls=0;
    const rpc=createFixtureRpc({port:19349,password:'fixture-sensitive-value',request:async()=>{
        calls++;
        return Response.json({id:'pocket-fixture',error:{code:-6,message:'sensitive response'},result:null},{status:500});
    }});
    await assert.rejects(rpc('sendtoaddress','sensitive address',1.5),
        {message:'Native fixture RPC failed: sendtoaddress (HTTP 500, RPC -6)'});
    assert.equal(calls,1);
});

test('fixture RPC does not echo invalid JSON, mismatched error envelopes or nonnumeric codes', async () => {
    for(const [response,detail] of [
        [new Response('sensitive HTML',{status:502}),'HTTP 502, invalid JSON'],
        [Response.json({id:'wrong',error:{code:-6}},{status:500}),'HTTP 500'],
        [Response.json({id:'pocket-fixture',error:{code:'sensitive code'}},{status:500}),'HTTP 500']
    ]){
        const rpc=createFixtureRpc({port:19349,password:'fixture',request:async()=>response});
        await assert.rejects(rpc('sendtoaddress'),{message:`Native fixture RPC failed: sendtoaddress (${detail})`});
    }
});

test('fixture funding returns fixed wallet error categories without printing wallet messages', async () => {
    for(const [message,category] of [
        ['Insufficient funds','insufficient-funds'],
        ['Error: Transaction creation failed  ','creation-failed'],
        ['Error: This transaction requires a transaction fee of at least 9.999999 because of its amount, complexity, or use of recently received funds','fee-required'],
        ['private wallet detail','wallet-error']
    ]){
        const rpc=createFixtureRpc({port:19349,password:'fixture',request:async()=>
            Response.json({id:'pocket-fixture',error:{code:-4,message}},{status:500})});
        await assert.rejects(rpc('sendtoaddress'),{message:`Native fixture RPC failed: sendtoaddress (HTTP 500, RPC -4, ${category})`});
    }
});
