import assert from 'node:assert/strict';
const example = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
const demo = 'public-fixture-password';

export async function createProfile(page) {
    page.setDefaultTimeout(10000);
    await page.click('#watch');
    await page.click('#watchExample');
    await page.fill('#watchPassword', demo);
    await page.fill('#watchRepeat', demo);
    await page.click('#watchSubmit');
    await page.getByText('Profile locked.').waitFor();
    assert.equal(await page.inputValue('#watchPassword'), '');
    assert.equal(await page.inputValue('#watchAddress'), '');
    const stored = await page.evaluate(async () => {
        const db = await new Promise(resolve => {
            const req = indexedDB.open('tri-pocket-watch');
            req.onsuccess = () => resolve(req.result);
        });
        const read = db.transaction('profiles').objectStore('profiles').get('watch');
        const record = await new Promise(resolve => { read.onsuccess = () => resolve(read.result); });
        db.close();
        return [Object.keys(record).sort(), record.data.length, new TextDecoder().decode(record.data)];
    });
    assert.deepEqual(stored[0], ['data','iv','salt','version']);
    assert.equal(stored[1], 50);
    assert(!stored[2].includes(example));
    assert(!stored[2].includes(demo));
}

export async function reopenProfile(page) {
    page.setDefaultTimeout(10000);
    await page.click('#watch');
    await page.getByText('Profile locked.').waitFor();
    assert.equal(await page.textContent('#watchPublic'), '');
    await page.fill('#watchPassword', demo + '-wrong');
    await page.click('#watchSubmit');
    await page.getByText(/Cannot unlock/).waitFor();
    assert.equal(await page.textContent('#watchPublic'), '');
    await page.fill('#watchPassword', demo);
    await page.click('#watchSubmit');
    await page.waitForSelector('#watchOpen');
    assert.equal(await page.textContent('#watchPublic'), example);
    await page.click('#sampleRows');
    await page.click('#watchSum');
    await page.getByText('1.000001 TRI · Unverified snapshot').waitFor();
    await page.fill('#watchRows', '[]');
    assert.equal(await page.textContent('#watchTotal'), '');
    await page.click('#receive');
    assert.equal(await page.textContent('#watchPublic'), '');
    assert.equal(await page.inputValue('#watchRows'), '');
    await page.click('#watch');
    await page.getByText('Profile locked.').waitFor();
    await page.fill('#watchPassword', demo);
    await page.click('#watchSubmit');
    await page.click('#watchLock');
    await page.getByText('Profile locked.').waitFor();
    assert.equal(await page.textContent('#watchPublic'), '');
    await page.fill('#watchPassword', demo);
    await page.click('#watchSubmit');
    page.once('dialog', dialog => dialog.accept());
    await page.click('#watchRemove');
    await page.getByText('No saved profile on this device.').waitFor();
    assert.equal(await page.textContent('#watchPublic'), '');
}
