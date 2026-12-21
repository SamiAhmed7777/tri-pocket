import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertLoopback, assertNode, createFixtureRpc } from './native-lab.mjs';
const loop={lo:[{address:'127.0.0.1',internal:true}]};
test('native harness rejects external interfaces, even if down',()=>{
    assert.doesNotThrow(()=>assertLoopback(loop,['lo']));
    assert.throws(()=>assertLoopback(loop,['lo','eth0']),/only loopback/);
    assert.throws(()=>assertLoopback({lo:[{address:'127.0.0.1',internal:false}]},['lo']));
    assert.throws(()=>assertLoopback({},['lo']));
});
test('native harness refuses mainnet and testnet peers',()=>{
    assert.doesNotThrow(()=>assertNode({testnet:true,connections:0}));
    assert.throws(()=>assertNode({testnet:false,connections:0}),/non-testnet/);
    assert.throws(()=>assertNode({testnet:true,connections:1}),/peers/);
    assert.throws(()=>assertNode({testnet:true}),/peers/);
});

test('native RPC preserves txid strings and numeric arguments',async()=>{
    const txid='6e351c25f9a49c1b85c29c0678cf7597959ab0c9e4ecf9c89bae4e83dca62dd2';
    let seen;
    const rpc=createFixtureRpc({port:19112,password:'disposable',request:async(url,options)=>{
        seen=JSON.parse(options.body);
        assert.equal(url,'http://127.0.0.1:19112/');
        assert.equal(options.redirect,'error');
        assert.equal(options.headers.Authorization,'Basic '+Buffer.from('lab:disposable').toString('base64'));
        return {ok:true,json:async()=>({id:'pocket-fixture',error:null,result:{txid}})};
    }});
    assert.deepEqual(await rpc('getrawtransaction',txid,1),{txid});
    assert.deepEqual(seen.params,[txid,1]);
});
test('native RPC rejects HTTP failures and malformed error envelopes',async()=>{
    for(const reply of [{ok:false,json:async()=>({id:'pocket-fixture',error:null,result:0})},
        {ok:true,json:async()=>({id:'wrong',error:null,result:0})},
        {ok:true,json:async()=>({id:'pocket-fixture',error:{code:-1},result:null})}]){
        const rpc=createFixtureRpc({port:19112,password:'disposable',request:async()=>reply});
        await assert.rejects(rpc('getblockcount'),/Native fixture RPC failed/);
    }
});
