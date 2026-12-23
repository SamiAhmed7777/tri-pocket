import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { address,recipient,words,fixture,txid } from './chain-fixture.js';

const types={html:'text/html',css:'text/css',js:'text/javascript',png:'image/png',
    webmanifest:'application/manifest+json',txt:'text/plain'};
const data=fixture();
const requests=[];
const server=createServer((req,res)=>{
    requests.push([req.method,req.url]);
    if(req.method!=='GET') return res.writeHead(405).end();
    if(data.has(req.url)){
        const body=data.get(req.url);
        const raw=typeof body==='string';
        return res.writeHead(200,{'content-type':raw?'text/plain':'application/json','cache-control':'no-store'})
            .end(raw?body:JSON.stringify(body));
    }
    const file=req.url.match(/^\/([a-zA-Z0-9-]+\.([a-z]+))$/);
    if(!file||!Object.hasOwn(types,file[2]))return res.writeHead(404).end();
    try {res.writeHead(200,{'content-type':types[file[2]]}).end(readFileSync('dist/wallet-connected/'+file[1]));}
    catch {res.writeHead(404).end();}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
    browser=await chromium.launch(process.env.TRI_CHROME?
        {executablePath:process.env.TRI_CHROME,args:['--disable-gpu']}:{channel:'chrome'});
    const p=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true});
    p.setDefaultTimeout(8000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(new URL(r.url()).origin!==origin)errors.push('remote request');});
    await p.goto(origin+'/index.html');
    assert(await p.locator('header img').evaluate(img=>img.complete && img.naturalWidth===2169));
    await p.click('#restore');
    await p.fill('#seed',words);
    await p.fill('#expected',address);
    await p.fill('#password','disposable-test-only');
    await p.fill('#repeat','disposable-test-only');
    await p.click('#save');
    await p.fill('#unlockPassword','disposable-test-only');
    await p.click('#unlock');
    await p.click('#refreshChain');
    await p.getByText(/1.500000 TRI reported/).waitFor();
    await p.click('#sendTab');
    assert.equal(await p.locator('#coins input').count(),1);
    assert.match(await p.textContent('#coins'),/9 indexed confirmations/);
    await p.locator('#coins input').check();
    await p.fill('#destination',recipient);
    await p.fill('#amount','1.25');
    await p.click('#review');
    await p.getByText(/Change 0.249900/).waitFor();
    await p.click('#sign');
    await p.getByText('Signed · Not sent').waitFor();
    assert.match(await p.inputValue('#hex'),/^01000000/);
    // A suspect response must invalidate the old signature and selection.
    data.set('/rest/tx/'+txid+'.hex','00');
    await p.click('#refreshChain');
    await p.getByText(/hash mismatch/).waitFor();
    assert.equal(await p.locator('#coins input').count(),0);
    assert.equal(await p.inputValue('#hex'),'');
    assert.match(await p.textContent('#chainStatus'),/^$/);
    await p.click('#close');
    assert.equal(await p.textContent('#address'),'');
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),360);
    assert.deepEqual(errors,[]);
    assert(requests.every(([method,path])=>method==='GET'&&(!path.startsWith('/rest/')||data.has(path))));
    console.log('Connected mobile browser: restore, chain refresh, verified input selection, local sign, failed refresh invalidation, lock; GET only.');
} finally {await browser?.close();server.close();}
