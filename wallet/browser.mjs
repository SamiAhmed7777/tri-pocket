import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const types = {html:'text/html',css:'text/css',js:'text/javascript',png:'image/png',
    webmanifest:'application/manifest+json',txt:'text/plain'};
const server = createServer((req,res) => {
    const file = req.url.match(/^\/([a-zA-Z0-9-]+\.([a-z]+))$/);
    if (!file || !Object.hasOwn(types,file[2])) return res.writeHead(404).end();
    try {
        const data = readFileSync('dist/wallet/' + file[1]);
        res.writeHead(200,{'Content-Type':types[file[2]]}).end(data);
    } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0,'127.0.0.1',done));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch(process.env.TRI_CHROME ?
    {executablePath:process.env.TRI_CHROME, args:['--disable-gpu']} : {channel:'chrome'});
const password = 'disposable-test-only';
const errors = [];
async function fresh(width) {
    const p = await browser.newPage({viewport:{width,height:740},hasTouch:true,isMobile:true});
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.name));
    p.on('request',r=>{ if (new URL(r.url()).origin !== origin) errors.push('remote request'); });
    await p.goto(origin+'/index.html');
    await p.getByText('Available offline').waitFor();
    assert(await p.locator('header img').evaluate(img=>img.complete && img.naturalWidth===2169));
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await p.context().setOffline(true);
    return p;
}
async function save(p,words) {
    await p.fill('#seed',words);
    await p.fill('#password',password);
    await p.fill('#repeat',password);
    await p.click('#save');
}
async function open(p,address) {
    await p.fill('#unlockPassword',password);
    await p.click('#unlock');
    await p.waitForSelector('#qr canvas');
    assert(await p.textContent('#address') === address);
    assert.equal(await p.inputValue('#seed'),'');
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),p.viewportSize().width);
}
try {
    const a = await fresh(320);
    await a.click('#create');
    const words = (await a.locator('#words li').allTextContents()).join(' ');
    assert.equal(words.split(' ').length,24);
    const first = (await a.textContent('#first')).split(' · ')[1];
    await a.click('#recorded');
    await save(a,words);
    await a.waitForSelector('#unlock');
    const response = await a.reload();
    assert(response.fromServiceWorker());
    await open(a,first);
    await a.click('#sendTab');
    await a.click('#practice');
    assert(await a.isDisabled('#previous'));
    const samples = a.locator('#coins input');
    await samples.first().check();
    await samples.last().check();
    await a.click('#review');
    await a.getByText(/Practice only · Send 1.250000/).waitFor();
    assert.match(await a.textContent('#terms'),/Change 0.249900/);
    await a.click('#sign');
    await a.getByText('Practice signed · No funds moved').waitFor();
    await a.click('#practice');
    assert.equal(await a.inputValue('#hex'),'');
    assert.equal(await a.inputValue('#destination'),'');
    assert(await a.isEnabled('#previous'));
    await a.click('#close');
    assert.equal(await a.textContent('#address'),'');
    await a.close();

    const b = await fresh(390);
    await b.click('#restore');
    await b.fill('#expected',first);
    await b.selectOption('#coin','2222');
    await save(b,words);
    await b.getByText(/Address mismatch/).waitFor();
    await b.selectOption('#coin','2223');
    await save(b,words);
    await open(b,first);
    await b.close();
    console.log('New 24-word wallet, offline reopen and separate profile restore passed');

    const c = await fresh(360);
    const publicAddress = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
    await c.click('#restore');
    await c.fill('#expected',publicAddress);
    await save(c,'abandon '.repeat(11)+'about');
    await open(c,publicAddress);
    await c.click('#close');
    await c.fill('#selected','1');
    await open(c,'TBJZfB8YUHdo1iXSa1TRtoycL8rHAmiUPk');
    await c.click('#close');
    await open(c,publicAddress);
    await c.fill('#requestAmount','1.25');
    await c.click('#makeLink');
    await c.waitForSelector('#requestQr canvas');
    assert.equal(await c.inputValue('#requestLink'),'Triangles:'+publicAddress+'?amount=1.250000');
    await c.fill('#requestAmount','0');
    assert.equal(await c.inputValue('#requestLink'),'');
    await c.click('#sendTab');
    const previous = '0100000000e1f50501'+'55'.repeat(32)+'0000000000ffffffff0140420f00000000001976a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac00000000';
    const other = previous.replace('55'.repeat(32),'66'.repeat(32));
    await c.fill('#previous',previous+'\n'+other);
    await c.click('#scan');
    const boxes = c.locator('#coins input');
    assert.equal(await boxes.count(),2);
    await boxes.first().check();
    await c.click('#max');
    assert.equal(await c.inputValue('#amount'),'0.999900');
    const dest = 'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy';
    const link = 'Triangles:'+dest+'?amount=1.5';
    await c.fill('#payLink',link+'&amount=0.1');
    await c.click('#applyLink');
    assert.equal(await c.inputValue('#destination'),'');
    await c.fill('#payLink',link);
    await c.click('#applyLink');
    await c.waitForFunction(()=>document.getElementById('amount').value === '1.500000');
    assert.equal(await c.inputValue('#destination'),dest);
    await c.click('#review');
    await c.getByText(/insufficient input/).waitFor();
    await boxes.last().check();
    await c.click('#review');
    await c.getByText(/Change 0.499900/).waitFor();
    assert.equal(await c.inputValue('#hex'),'');
    await boxes.first().uncheck();
    assert(!await c.isVisible('#sign'));
    await boxes.first().check();
    await c.click('#review');
    await c.fill('#amount','1.4');
    assert(!await c.isVisible('#sign'));
    await c.click('#review');
    assert.equal(await c.evaluate(()=>document.documentElement.scrollWidth),360);
    await c.click('#sign');
    await c.waitForSelector('#signed');
    assert.match(await c.inputValue('#hex'),/^01000000[0-9a-f]{8}02[0-9a-f]+$/);
    await c.fill('#previous',previous);
    assert.equal(await boxes.count(),0);
    assert.equal(await c.inputValue('#hex'),'');
    await c.click('#close');
    assert.equal(await c.inputValue('#hex'),'');
    assert.deepEqual(errors,[]);
    console.log('Mobile payment links, multi-input review, invalidation, signing and lock passed');
} finally {
    await browser.close();
    server.close();
}
