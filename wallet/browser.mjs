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
    await c.click('summary');
    await c.fill('#previous','0100000000e1f50501'+'55'.repeat(32)+'0000000000ffffffff0140420f00000000001976a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac00000000');
    await c.fill('#destination','TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy');
    await c.fill('#amount','0.5');
    await c.click('#review');
    await c.getByText(/Change 0.499900/).waitFor();
    assert.equal(await c.inputValue('#hex'),'');
    await c.fill('#amount','0.4');
    assert(!await c.isVisible('#sign'));
    await c.click('#review');
    await c.click('#sign');
    await c.waitForSelector('#signed');
    assert.match(await c.inputValue('#hex'),/^01000000[0-9a-f]+$/);
    await c.click('#close');
    assert.equal(await c.inputValue('#hex'),'');
    assert.deepEqual(errors,[]);
    console.log('Mobile offline review, invalidation, explicit signature and lock passed');
} finally {
    await browser.close();
    server.close();
}
