import { createProfile, reopenProfile } from './watch-browser.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';

const types = { html: 'text/html', js: 'text/javascript', css: 'text/css',
    webmanifest: 'application/manifest+json', png: 'image/png', txt: 'text/plain' };
const server = createServer((req, res) => {
    const file = req.url.match(/^\/pocket\/([a-zA-Z0-9-]+\.([a-z]+))$/);
    if (!file || !Object.hasOwn(types,file[2])) return res.writeHead(404).end();
    try {
        const data = readFileSync('dist/web/' + file[1]);
        res.writeHead(200, {'Content-Type': types[file[2]]}).end(data);
    } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = 'http://127.0.0.1:' + server.address().port + '/pocket/';
const browser = await chromium.launch(process.env.TRI_CHROME ?
    { executablePath: process.env.TRI_CHROME } : { channel: 'chrome' });
try {
    const page = await browser.newPage({ viewport: {width: 360, height: 720}, hasTouch: true });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + 'index.html');
    await page.getByText('Available offline').waitFor();
    assert(await page.locator('header img').evaluate(img=>img.complete && img.naturalWidth===2169));
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const manifest = JSON.parse(readFileSync('dist/web/manifest.webmanifest'));
    assert.equal(manifest.display,'standalone');
    assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192','512x512']);
    await page.fill('#address','TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6');
    await page.fill('#amount','0.000001');
    await page.click('#request button');
    await page.waitForSelector('canvas');
    await createProfile(page);
    await page.context().setOffline(true);
    server.close();
    await page.goto(new URL(manifest.start_url, base).href + '#offline');
    const response = await page.reload();
    assert.equal(response.fromServiceWorker(), true);
    await page.getByText('Available offline').waitFor();
    assert(await page.locator('header img').evaluate(img=>img.complete && img.naturalWidth===2169));
    assert.equal(await page.inputValue('#address'), '');
    assert.equal(await page.locator('canvas').count(), 0);
    await page.click('#recover');
    await page.click('#recovery button');
    await page.getByText('6 of 6 public fixtures matched').waitFor();
    await page.click('#stake');
    await page.click('#staking button');
    await page.getByText(/0.330000 TRI/).waitFor();
    await reopenProfile(page);
    console.log('Encrypted Watch reopened offline');
    assert.deepEqual(errors, []);
    console.log('Offline restart passed with loopback server stopped');
} finally {
    if (server.listening) server.close();
    await browser.close();
}

// Optional CI test loads both real unpacked builds in disposable profiles.
// No merchant site is contacted and no address is shared.
if (process.env.TRI_EXTENSION_TEST === '1') {
    for (const dir of ['extension','connect']) {
        const path = resolve('dist',dir);
        const id = createHash('sha256').update(path).digest('hex').slice(0,32)
            .replace(/./g, ch => String.fromCharCode(97 + parseInt(ch,16)));
        const profile = mkdtempSync(join(tmpdir(),'pocket-'));
        let context;
        try {
            const launch = () => chromium.launchPersistentContext(profile, {
                channel: 'chromium', headless: true,
                args: ['--disable-extensions-except=' + path, '--load-extension=' + path]
            });
            context = await launch();
            const page = await context.newPage();
            await page.goto('chrome-extension://' + id + '/index.html');
            assert.equal(await page.evaluate(() => chrome.runtime.id), id);
            assert.equal(await page.isVisible('#site'), dir === 'connect');
            await page.click('#recover', {timeout:5000});
            await page.click('#recovery button');
            await page.getByText('6 of 6 public fixtures matched').waitFor({timeout:5000});
            await page.click('#stake', { timeout: 5000 });
            await page.click('#staking button');
            await page.getByText(/0.330000 TRI/).waitFor({timeout:5000});
            await createProfile(page);
            await context.close();
            context = await launch();
            const reopened = await context.newPage();
            await reopened.goto('chrome-extension://' + id + '/index.html');
            await reopenProfile(reopened);
            console.log('Unpacked extension loaded and Watch passed browser restart:', dir);
        } finally {
            await context?.close();
            rmSync(profile,{recursive:true, force:true});
        }
    }
}
