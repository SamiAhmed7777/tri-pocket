import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertLoopback, assertNode } from './native-lab.mjs';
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
