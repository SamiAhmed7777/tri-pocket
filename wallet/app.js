import QRCode from 'qrcode';
import { generate, derive, seal, unlock } from './keys.js';
import { review } from './spend.js';

const el = id => document.getElementById(id);
const form = document.querySelector('form');
const views = ['home','backup','setup','locked','open'];
let record, leaf, expected, plan, timer, epoch = 0;

function storage(value) {
    return new Promise((resolve,reject) => {
        const fail = () => reject(Error('Storage unavailable or occupied. Reload without clearing data.'));
        const request = indexedDB.open('tri-pocket-signer',1);
        request.onupgradeneeded = () => request.result.createObjectStore('wallet');
        request.onerror = request.onblocked = fail;
        request.onsuccess = () => {
            const db = request.result;
            try {
                const tx = db.transaction('wallet',value ? 'readwrite' : 'readonly');
                const store = tx.objectStore('wallet');
                const op = value ? store.add(value,'main') : store.get('main');
                tx.oncomplete = () => resolve(op.result);
                tx.onabort = fail;
            } catch { fail(); } finally { db.close(); }
        };
    });
}
function cancelPlan() {
    plan = undefined;
    el('approval').hidden = el('signed').hidden = true;
    el('terms').textContent = el('txid').textContent = el('hex').value = '';
}
function show(name) {
    for (const id of views) el(id).hidden = id !== name;
    el('close').hidden = !['backup','setup','open'].includes(name);
    el('close').textContent = name === 'open' ? 'Lock now' : 'Cancel';
    el('message').textContent = '';
    window.scrollTo(0,0);
}
function clear() {
    epoch++;
    clearTimeout(timer);
    leaf?.key.fill(0);
    leaf = expected = undefined;
    cancelPlan();
    form.reset();
    for (const id of ['words','first','address','qr','path']) el(id).replaceChildren();
    el('payment').open = false;
    show(null);
}
function error(message) {
    el('message').textContent = message;
    el('message').scrollIntoView({block:'nearest'});
}
async function start() {
    clear();
    const id = epoch;
    try {
        if (!isSecureContext || !crypto.subtle || window.top !== window.self ||
            !['http:','https:'].includes(location.protocol))
            throw Error('Open the isolated wallet on localhost or a secure origin.');
        const saved = await storage();
        if (id !== epoch) return;
        record = saved;
        show(saved === undefined ? 'home' : 'locked');
    } catch (e) { if (id === epoch) error(e.message); }
}
function action(id, callback) {
    el(id).onclick = async () => {
        const token = epoch;
        el(id).disabled = true;
        el('message').textContent = '';
        try { await callback(token); }
        catch (e) { if (token === epoch) error(e.message); }
        finally { el(id).disabled = false; }
    };
}
form.onsubmit = event => event.preventDefault();
form.oninput = cancelPlan;
action('create', () => {
    const words = generate();
    const first = derive(words,'',2223,0);
    first.key.fill(0);
    expected = first.address;
    el('first').textContent = first.path + ' · ' + expected;
    for (const word of words.split(' ')) {
        const li = document.createElement('li');
        li.textContent = word;
        el('words').append(li);
    }
    show('backup');
    timer = setTimeout(start, 300000);
});
action('recorded', () => {
    el('words').replaceChildren();
    el('first').replaceChildren();
    el('paths').hidden = true;
    el('setupTitle').textContent = 'Re-enter all 24 words';
    show('setup');
});
action('restore', () => {
    el('paths').hidden = false;
    el('setupTitle').textContent = 'Restore and verify';
    show('setup');
    timer = setTimeout(start, 300000);
});
action('save', async token => {
    if (el('password').value !== el('repeat').value) throw Error('Passwords differ.');
    const words = el('seed').value.trim().split(/\s+/).join(' ');
    const value = await seal(words,expected ? '' : el('phrase').value,
        expected ? 2223 : Number(el('coin').value), expected ? 0 : el('index').valueAsNumber,
        expected ?? el('expected').value, el('password').value);
    if (token !== epoch) return;
    await storage(value);
    if (token === epoch) await start();
});
action('unlock', async token => {
    if (!el('selected').validity.valid) throw Error('Use a whole index from 0 to 99999.');
    const selected = el('selected').value === '' ? undefined : el('selected').valueAsNumber;
    const request = unlock(record,el('unlockPassword').value,el('unlockPhrase').value,selected);
    el('unlockPassword').value = el('unlockPhrase').value = '';
    const result = await request;
    try {
        if (token !== epoch) return;
        const qr = await QRCode.toCanvas(result.address,{width:224});
        if (token !== epoch) return;
        el('qr').replaceChildren(qr);
        el('address').textContent = result.address;
        el('path').textContent = result.path;
        leaf = result;
        show('open');
        timer = setTimeout(start,120000);
    } finally { if (leaf !== result) result.key.fill(0); }
});
action('review', () => {
    cancelPlan();
    plan = review(leaf,el('previous').value,el('vout').valueAsNumber,
        el('destination').value,el('amount').value);
    el('terms').textContent = [
        'Send ' + plan.amount + ' TRI', 'To ' + plan.recipient, 'Fee ' + plan.fee + ' TRI',
        'Change ' + plan.change + ' TRI to ' + plan.source,
        'Input ' + plan.input + ' TRI', plan.outpoint,
        new Date(plan.time*1000).toISOString()
    ].join('\n');
    el('approval').hidden = false;
    el('terms').scrollIntoView();
});
action('sign', () => {
    const approved = plan;
    cancelPlan();
    if (!approved) throw Error('Review the transaction first.');
    const signed = approved.sign();
    el('txid').textContent = signed.txid;
    el('hex').value = signed.raw;
    el('signed').hidden = false;
    el('signed').scrollIntoView();
});
el('close').onclick = start;
window.addEventListener('pagehide',clear);
window.addEventListener('pageshow',start);
document.addEventListener('visibilitychange', () => document.hidden ? clear() : start());
