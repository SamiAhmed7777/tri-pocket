import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash,createPublicKey,ECDH,verify } from 'node:crypto';
import assert from 'node:assert/strict';
import { createLabGateway } from './testnet-gateway.mjs';
import { address,recipient,words,data,root,parent,block,txhash } from './testnet-fixture.js';
import { scriptFor,derive } from './keys.js';
// Independent serialization and signature verification of the specific
// synthetic spend accepted by the mock classic daemon.
const sha=x=>createHash('sha256').update(x).digest();
const values=data();let posts=0,submitted;
const fixtureKey=derive(words,'',1,0,'test');
const pub=ECDH.convertKey(fixtureKey.publicKey,'secp256k1',undefined,undefined,'uncompressed');
fixtureKey.key.fill(0);
const pk=createPublicKey({key:Buffer.concat([Buffer.from('3056301006072a8648ce3d020106052b8104000a034200','hex'),Buffer.from(pub)]),type:'spki',format:'der'});
function assertSpend(raw){
    const tx=Buffer.from(raw,'hex');
    assert.equal(tx.readUInt32LE(0),1);assert.equal(tx[8],1);
    assert.equal(tx.subarray(9,41).reverse().toString('hex'),parent);
    // reverse() mutated the view; restore before reconstructing preimage.
    tx.subarray(9,41).reverse();
    assert.equal(tx.readUInt32LE(41),0);
    const length=tx[45],sig=tx.subarray(46,46+length);
    assert.equal(sig[sig[0]],1);assert.equal(sig[sig[0]+1],33);
    assert.deepEqual(sig.subarray(-33),Buffer.from(fixtureKey.publicKey));
    const pos=46+length;
    assert.equal(tx.readUInt32LE(pos),0xffffffff);
    const out=tx.subarray(pos+4);
    assert.equal(out[0],2);
    assert.equal(out.readBigUInt64LE(1),1250000n);
    assert.equal(out[9],25);
    assert.deepEqual(out.subarray(10,35),Buffer.from(scriptFor(recipient,'test')));
    assert.equal(out.readBigUInt64LE(35),249900n);
    assert.equal(out[43],25);
    assert.deepEqual(out.subarray(44,69),Buffer.from(scriptFor(address,'test')));
    assert.equal(out.readUInt32LE(69),0);assert.equal(out.length,73);
    const preimage=Buffer.concat([tx.subarray(0,45),Buffer.of(25),Buffer.from(scriptFor(address,'test')),
        tx.subarray(pos),Buffer.from('01000000','hex')]);
    assert(verify('sha256',sha(preimage),pk,sig.subarray(1,sig[0])));
}
const upstream=createServer(async(req,res)=>{
    function reply(status,body,raw=false){res.writeHead(status,{'Content-Type':raw?'text/plain':'application/json'}).end(raw?body:JSON.stringify(body));}
    if(req.method==='POST'&&req.url==='/rest/tx/send'){
        try{
            let text='';for await(const chunk of req)text+=chunk;
            const {hex}=JSON.parse(text);assertSpend(hex);
            submitted=txhash(hex);posts++;
            values.set('/rest/tx/'+submitted,{txid:submitted});
            values.set('/rest/tx/'+submitted+'.hex',hex);
            values.set(root+'/balance',{balance:0});values.set(root+'/utxos',[]);
            return reply(200,submitted);
        }catch(e){return reply(500,{error:e.message});}
    }
    if(req.method==='GET'&&values.has(req.url)&&req.url!=='/pocket-lab/identity')return reply(200,values.get(req.url),req.url.endsWith('.hex'));
    return reply(404,{error:'not found'});
});
await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
const gateway=createLabGateway({nodePort:upstream.address().port,isolated:true});
await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+gateway.address().port;
let browser;
try {
    // Non-testnet builds must never contain the relay URL or identity route.
    for(const dir of ['wallet','wallet-connected']){
        const code=readFileSync('dist/'+dir+'/app.js','utf8');
        assert(!code.includes('/rest/tx/send'));assert(!code.includes('/pocket-lab/identity'));
    }
    // Gateway is closed to cross-origin requests, unrelated endpoints, and
    // mainnet responses even if the localhost operator points it there.
    assert.equal((await fetch(origin+'/rest/wallet/info')).status,404);
    assert.equal((await fetch(origin+'/rest/tx/send',{method:'POST',headers:{'Origin':'http://example.test','Content-Type':'application/json'},body:'{}'})).status,403);
    values.get('/rest/chaininfo').chain='main';
    assert.equal((await fetch(origin+'/pocket-lab/identity')).status,503);
    assert.equal((await fetch(origin+'/rest/tx/send',{method:'POST',headers:{'Origin':origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json'},body:'{"hex":"00"}'})).status,503);
    assert.equal(posts,0);
    values.get('/rest/chaininfo').chain='test';
    browser=await chromium.launch(process.env.TRI_CHROME?
        {executablePath:process.env.TRI_CHROME,args:['--disable-gpu']}:{channel:'chrome'});
    const p=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true});
    p.setDefaultTimeout(10000);
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(new URL(r.url()).origin!==origin)errors.push('remote request');});
    await p.goto(origin+'/index.html');
    await p.click('#restore');await p.fill('#seed',words);await p.fill('#expected',address);
    await p.fill('#password','disposable-test-only');await p.fill('#repeat','disposable-test-only');
    await p.click('#save');await p.fill('#unlockPassword','disposable-test-only');await p.click('#unlock');
    await p.getByText(address,{exact:true}).waitFor();
    await p.click('#refreshChain');await p.getByText(/1.500000 TRI reported/).waitFor();
    await p.click('#sendTab');
    assert(await p.isHidden('#practice'));assert(await p.isHidden('#scan'));
    await p.locator('#coins input').check();await p.fill('#destination',recipient);await p.fill('#amount','1.25');
    await p.click('#review');await p.getByText(/Change 0.249900/).waitFor();
    await p.click('#sign');await p.getByText('Signed only. Not submitted.').waitFor();
    assert.equal(posts,0);
    await p.fill('#amount','1.20');assert(await p.isHidden('#submitTx'));assert.equal(posts,0);
    await p.fill('#amount','1.25');await p.click('#review');await p.click('#sign');
    await p.getByText('Signed only. Not submitted.').waitFor();
    const id=await p.inputValue('#receiptInput');
    await p.click('#submitTx');await p.getByText(/Testnet node accepted/).waitFor();
    assert.equal(posts,1);assert.equal(id,submitted);
    assert(await p.isHidden('#submitTx'));assert.equal(await p.inputValue('#hex'),'');
    await p.click('#checkReceipt');await p.getByText(/No verified block confirmation/).waitFor();
    values.set('/rest/tx/'+id,{txid:id,confirmations:3,blockhash:block});
    values.set('/rest/blockhashbyheight/98',{height:98,hash:block});
    await p.click('#checkReceipt');await p.getByText(/3 testnet node-reported confirmation/).waitFor();
    // Restart and restore the public ID manually. Signed bytes never persist.
    await p.reload();await p.fill('#unlockPassword','disposable-test-only');await p.click('#unlock');
    await p.click('#sendTab');await p.fill('#receiptInput',id);await p.click('#checkReceipt');
    await p.getByText(/3 testnet node-reported confirmation/).waitFor();
    values.set('/rest/tx/'+id,{txid:id,confirmations:0,blockhash:block});
    await p.click('#checkReceipt');await p.getByText(/No verified block confirmation/).waitFor();
    assert.equal(posts,1);assert.deepEqual(errors,[]);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),360);
    console.log('Isolated classic REST mock + real browser: restore, review, local sign, explicit submit, independent signature, receipt, restart and reorg passed; no external requests.');
}finally{await browser?.close();gateway.close();upstream.close();}
