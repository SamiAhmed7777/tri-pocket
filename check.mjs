import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { secp256k1 } from '@noble/curves/secp256k1';
import { inspect } from './verify.js';

const hash = value => createHash('sha256').update(value).digest();
const double = value => hash(hash(value));
function address(key) {
    const pub = secp256k1.getPublicKey(key, true);
    const body = Buffer.concat([Buffer.of(65), createHash('ripemd160').update(hash(pub)).digest()]);
    let n = BigInt('0x' + Buffer.concat([body, double(body).subarray(0, 4)]).toString('hex'));
    let s = '';
    while (n) {
        s = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + s;
        n /= 58n;
    }
    return s;
}
function sign(key, digest) {
    const sig = secp256k1.sign(digest, key);
    return (sig.recovery + 31).toString(16) + sig.toCompactHex();
}
const now = Math.floor(Date.now() / 1000);
function makeOffer(value = '1.2300', time = now + 600, key = 1n) {
    const terms = [value, 'TRI', '0.00000001', 'BTC', address(1n), time, 'demo'];
    const digest = double(['SWAP/1', 'OFFER', ...terms].join('|'));
    const id = digest.toString('hex').slice(0, 16);
    return ['SWAP/1', 'OFFER', id, ...terms, sign(key, digest)].join(' ');
}
const offer = makeOffer();
const id = offer.split(' ')[2];
function reply(key = 2n, target = id, signer = key) {
    const terms = ['SWAP/1', 'ACCEPT', target, address(key)];
    return [...terms, sign(signer, double(terms.join('|')))].join(' ');
}
assert.equal((await inspect(offer)).gives, '1.2300 TRI');
assert.equal((await inspect(offer, reply())).taker, address(2n));
const invalid = [
    makeOffer('0'), makeOffer('1.0000001'), makeOffer('1e3'), makeOffer('2222223'),
    makeOffer('1', now), makeOffer('1', now + 31 * 86400), makeOffer('1', now + 60, 2n),
    offer.replace('1.2300', '1.23'), offer.replace(id, '0123456789abcdef'),
    offer.replace(address(1n), 'T'), offer + '|', offer + '\n', offer.slice(0, -1),
    offer.replace('BTC', 'TRI'), offer.replace(/ [a-f0-9]{130}$/, ' ' + '0'.repeat(130))
];
for (const bad of invalid) await assert.rejects(inspect(bad));
for (const bad of [reply(1n), reply(2n, 'aaaaaaaaaaaaaaaa'), reply(2n, id, 3n), 'bad']) {
    await assert.rejects(inspect(offer, bad));
}
console.log('Verified offer and reply, rejected', invalid.length + 4, 'invalid cases');

const manifest = dir => JSON.parse(readFileSync('dist/' + dir + '/manifest.json', 'utf8'));
assert.equal(manifest('extension').permissions, undefined);
assert.deepEqual(manifest('connect').permissions, ['activeTab', 'scripting']);
assert.equal(manifest('connect').host_permissions, undefined);
const browser = await chromium.launch(process.env.TRI_CHROME ?
    { executablePath: process.env.TRI_CHROME, args: ['--disable-gpu'] } : { channel: 'chrome' });
try {
    for (const [file, width] of [['TRI-Pocket.html', 320], ['extension/index.html', 380], ['TRI-Pocket.html', 768]]) {
        const page = await browser.newPage({ viewport: { width, height: 600 }, offline: true });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('request', req => { if (!req.url().startsWith('file:') && req.url() !== 'data:image/png;base64,'+readFileSync('brand/triangles.png').toString('base64') && req.url() !== 'data:image/png;base64,'+readFileSync('brand/pocket-gray-outline.png').toString('base64')) errors.push(req.url()); });
        page.setDefaultTimeout(4000);
        await page.goto(pathToFileURL('dist/' + file).href);
        assert(await page.locator('header img').evaluate(img=>img.complete && img.naturalWidth===2169));
        await page.click('#recover');
        assert.equal(await page.locator('#recovery input, #recovery textarea').count(), 0);
        await page.click('#recovery button');
        await page.getByText('6 of 6 public fixtures matched').waitFor();
        assert.equal(await page.locator('section details').count(), 6);
        await page.locator('section summary').last().click();
        assert.equal(await page.locator('section code').last().innerText(), 'TSp4ApzLKoZ3SdHCHT6nTL6WP4Nhxdnpds');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.click('#receive');
        assert.equal(await page.locator('section details').count(), 0);
        await page.fill('#address', address(1n));
        await page.fill('#amount', '0.000001');
        await page.click('#request button');
        await page.waitForSelector('canvas');
        const link = 'Triangles:' + address(1n) + '?amount=0.000001';
        assert.equal(await page.locator('section textarea').first().inputValue(), link);
        assert.equal(await page.locator('section textarea').last().inputValue(), '<a href="' + link + '">Donate 0.000001 TRI</a>');
        await page.fill('#amount', '0');
        assert.equal(await page.locator('canvas').count(), 0);
        await page.click('#request button');
        await page.getByText('Amount must be positive.').waitFor();
        assert.equal(await page.isVisible('#site'), false);
        await page.click('#people');
        await page.fill('#label', 'Museum');
        await page.fill('#recipient', address(1n));
        await page.click('#book button[type=submit], #book button:not([type])');
        await page.click('section button');
        await page.click('#use');
        assert.equal(await page.inputValue('#address'), address(1n));
        assert.equal(await page.inputValue('#amount'), '');
        await page.click('#sale');
        await page.fill('#merchant', address(1n));
        await page.fill('#prices', '0.1\n0.2\n0.000001');
        await page.click('#register button:not([type])');
        await page.waitForSelector('canvas');
        assert.equal(await page.inputValue('section textarea'), 'Triangles:' + address(1n) + '?amount=0.300001');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.click('#register button[type=reset]');
        assert.equal(await page.locator('canvas').count(), 0);
        await page.click('#stake');
        await page.click('#staking button');
        await page.getByText(/0.330000 TRI/).waitFor();
        assert.match(await page.textContent('section'), /0.050000 TRI/);
        await page.click('#exchange');
        await page.fill('#offer', offer);
        await page.fill('#reply', reply());
        await page.click('#trade button');
        await page.getByText('Both signatures match').waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.fill('#reply', reply(2n, id, 3n));
        await page.click('#trade button');
        await page.getByText('Signature does not match').waitFor();
        assert.deepEqual(errors, []);
        console.log('Offline browser passed:', file);
        await page.close();
    }
} finally {
    await browser.close();
}
