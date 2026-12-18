import QRCode from 'qrcode';
import { generate, derive, seal, unlock } from './keys.js';
import { discover, practice } from './spend.js';
import { readChain } from './chain.js';
import { readLabChain, prepareSubmission, readReceipt, requireLoopback } from './testnet-relay.js';
const network=__TRI_TESTNET__?'test':'main';
const defaultCoin=__TRI_TESTNET__?1:2223;
import { uri, parseUri } from '../payments.js';

const el = id => document.getElementById(id);
const form = document.querySelector('form');
const views = ['home','backup','setup','locked','open'];
let record, leaf, expected, plan, timer, batch, chainRequest, chainTimer, submission, relayRequest, receiptRequest, epoch = 0, revision = 0;

function storage(value) {
    return new Promise((resolve,reject) => {
        const fail = () => reject(Error('Storage unavailable or occupied. Reload without clearing data.'));
        const request = indexedDB.open(__TRI_TESTNET__?'tri-pocket-testnet-lab':'tri-pocket-signer',1);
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
    if (__TRI_TESTNET__) {
        const hadSubmission=!!submission;
        submission=undefined;
        if (relayRequest) {
            relayRequest.abort();
            relayRequest=undefined;
            clearBatch();
            el('receiptStatus').textContent='Submission interrupted. Outcome unknown; check the transaction ID before another payment.';
        } else if (hadSubmission) {
            el('receiptStatus').textContent='Signed approval cleared; not submitted.';
        }
        el('receiptInput').disabled=el('checkReceipt').disabled=false;
        el('submitTx').hidden=true;
    }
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
    if (__TRI_TESTNET__) {receiptRequest?.abort();receiptRequest=undefined;}
    leaf?.key.fill(0);
    leaf = expected = undefined;
    cancelPlan();
    if (__TRI_TESTNET__) el('receiptStatus').textContent='';
    form.reset();
    for (const id of ['words','first','address','qr','path']) el(id).replaceChildren();
    clearBatch();
    resetRequest();
    switchTab(false);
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
        if (__TRI_TESTNET__) requireLoopback(location.origin);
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
form.oninput = event => {
    if (__TRI_TESTNET__ && event.target.id==='receiptInput') {
        receiptRequest?.abort();receiptRequest=undefined;el('receiptStatus').textContent='';return;
    }
    revision++;
    cancelPlan();
    el('message').textContent = '';
    const id = event.target.id;
    if (id === 'previous') clearBatch();
    if (id === 'requestAmount') resetRequest();
    if (id === 'payLink') el('destination').value = el('amount').value = '';
    if (id === 'destination' || id === 'amount') el('payLink').value = '';
    if (event.target.type === 'checkbox') updateTotals();
};
action('create', () => {
    const words = generate();
    const first = derive(words,'',defaultCoin,0,network);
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
        expected ? defaultCoin : Number(el('coin').value), expected ? 0 : el('index').valueAsNumber,
        expected ?? el('expected').value, el('password').value,network);
    if (token !== epoch) return;
    await storage(value);
    if (token === epoch) await start();
});
action('unlock', async token => {
    if (!el('selected').validity.valid) throw Error('Use a whole index from 0 to 99999.');
    const selected = el('selected').value === '' ? undefined : el('selected').valueAsNumber;
    const request = unlock(record,el('unlockPassword').value,el('unlockPhrase').value,selected,network);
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
function switchTab(send) {
    revision++;
    cancelPlan();
    el('receiveTab').setAttribute('aria-pressed',String(!send));
    el('sendTab').setAttribute('aria-pressed',String(send));
    el('receivePanel').hidden = send;
    el('sendPanel').hidden = !send;
    el('message').textContent = '';
}
el('receiveTab').onclick = () => switchTab(false);
el('sendTab').onclick = () => switchTab(true);
function resetRequest() {
    el('qr').hidden = false;
    el('requestQr').replaceChildren();
    el('requestResult').hidden = true;
    el('requestLink').value = '';
}
el('resetLink').onclick = () => {
    revision++;
    el('requestAmount').value = '';
    resetRequest();
};
action('makeLink', async token => {
    resetRequest();
    const current = ++revision;
    const link = await uri(leaf.address,el('requestAmount').value);
    const qr = await QRCode.toCanvas(link,{width:224});
    if (token !== epoch || current !== revision) return;
    el('qr').hidden = true;
    el('requestQr').replaceChildren(qr);
    el('requestLink').value = link;
    el('requestResult').hidden = false;
    el('requestResult').scrollIntoView({block:'nearest'});
});
action('applyLink', async token => {
    cancelPlan();
    const current = ++revision;
    el('destination').value = el('amount').value = '';
    const {address,amount} = await parseUri(el('payLink').value);
    if (token !== epoch || current !== revision) return;
    if (address === leaf.address) throw Error('Use a different recipient.');
    el('destination').value = address;
    el('amount').value = amount;
    el('payLink').value = '';
});
function clearBatch() {
    chainRequest?.abort();
    chainRequest = undefined;
    clearTimeout(chainTimer);
    el('chainStatus').textContent = '';
    batch = undefined;
    el('practiceNotice').hidden = true;
    el('practice').textContent = 'Try a practice payment';
    el('previous').disabled = el('scan').disabled = false;
    el('coins').replaceChildren();
    el('matches').hidden = el('max').disabled = true;
    el('totals').textContent = '';
}
if (__TRI_CONNECTED__) {
    el('chainPanel').hidden = false;
    action('refreshChain',async token => {
        revision++;
        cancelPlan();
        clearBatch();
        el('previous').value = '';
        const controller = new AbortController();
        chainRequest = controller;
        el('chainStatus').textContent = 'Checking reported chain data…';
        try {
            const result = __TRI_TESTNET__ ? await readLabChain(leaf.address,{origin:location.origin,signal:controller.signal}) :
                await readChain(leaf.address,{signal:controller.signal});
            if (token !== epoch || chainRequest !== controller) return;
            batch = result.batch;
            el('chainStatus').textContent = result.balance + ' TRI reported · ' +
                result.transactionCount + (__TRI_TESTNET__?' transactions · Reported height ':' transactions · Indexed height ') + result.height + ' / ' + result.tip +
                ' · Not a spendability or maturity guarantee.';
            if (batch) renderOutputs();
            chainTimer=setTimeout(()=>{
                cancelPlan();
                clearBatch();
                el('chainStatus').textContent = 'Chain view expired. Refresh before signing.';
            },60000);
        } catch (e) {
            if (token === epoch && chainRequest === controller) {
                clearBatch();
                throw Error('Chain view unavailable: '+e.message);
            }
        }
    });
}
function selection() {
    return Array.from(el('coins').querySelectorAll('input:checked'), box => box.value);
}
function updateTotals() {
    el('max').disabled = true;
    const refs = selection();
    if (!refs.length || refs.length > 16) {
        el('totals').textContent = 'Choose 1–16 outputs, after checking them independently.';
        return;
    }
    try {
        const {input,fee,max} = batch.totals(refs);
        el('max').disabled = !max;
        el('totals').textContent = refs.length + ' selected · ' + input + ' TRI · Fee ' + fee +
            ' TRI · ' + (max ? 'Maximum ' + max + ' TRI' : 'Insufficient for fee');
    } catch (e) { el('totals').textContent = e.message; }
}
action('scan', () => {
    if (__TRI_TESTNET__) throw Error('Testnet lab requires chain-discovered outputs.');
    cancelPlan();
    clearBatch();
    batch = discover(leaf.address,el('previous').value.trim().split(/\s+/));
    renderOutputs();
});
action('practice', () => {
    if (__TRI_TESTNET__) throw Error('Use the isolated testnet gateway.');
    revision++;
    cancelPlan();
    const active = !el('practiceNotice').hidden;
    if (!active && (el('previous').value || el('amount').value || el('destination').value || el('payLink').value) &&
        !confirm('Clear the payment fields and start a practice payment?')) return;
    clearBatch();
    el('previous').value = el('payLink').value = el('destination').value = el('amount').value = '';
    if (active) return;
    batch = practice(leaf.address);
    el('previous').disabled = el('scan').disabled = true;
    el('practice').textContent = 'End practice';
    el('practiceNotice').hidden = false;
    const fixture = 'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy';
    el('destination').value = leaf.address === fixture ? 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6' : fixture;
    el('amount').value = '1.25';
    renderOutputs();
});
function renderOutputs() {
    for (const item of batch.outputs) {
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.value = item.ref;
        const body = document.createElement('span');
        const ref = document.createElement('code');
        ref.textContent = item.ref;
        body.append(item.amount + ' TRI' + (item.confirmations === undefined ? '' : ' · '+item.confirmations+' indexed confirmations'),ref);
        label.append(box,body);
        el('coins').append(label);
    }
    el('matches').hidden = false;
    updateTotals();
}
action('max', () => {
    cancelPlan();
    revision++;
    el('payLink').value = '';
    el('amount').value = batch.totals(selection()).max ?? '';
});
action('review', () => {
    cancelPlan();
    revision++;
    if (el('payLink').value) throw Error('Apply or clear the payment link first.');
    if (!batch) throw Error('Find and select your outputs first.');
    plan = batch.review(leaf,selection(),el('destination').value,el('amount').value);
    el('terms').textContent = [
        (el('practiceNotice').hidden ? 'Send ' : 'Practice only · Send ') + plan.amount + ' TRI', 'To ' + plan.recipient, 'Fee ' + plan.fee + ' TRI',
        'Change ' + plan.change + ' TRI to ' + plan.source,
        'Total input ' + plan.input + ' TRI · ' + plan.outpoints.length + ' selected',
        ...plan.outpoints,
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
    if (__TRI_TESTNET__) {
        submission=prepareSubmission(approved,signed,{origin:location.origin});
        el('submitTx').hidden=false;
        el('receiptInput').value=signed.txid;
        el('receiptStatus').textContent='Signed only. Not submitted.';
    }
    el('signedTitle').textContent = el('practiceNotice').hidden ? 'Signed · Not sent' : 'Practice signed · No funds moved';
    el('txid').textContent = signed.txid;
    el('hex').value = signed.raw;
    el('signed').hidden = false;
    el('signed').scrollIntoView();
});
if (__TRI_TESTNET__) {
    el('receiptPanel').hidden=false;
    action('submitTx', async token=>{
        const pending=submission;
        if (!pending) throw Error('Review and sign a testnet payment first.');
        submission=undefined;
        el('submitTx').hidden=true;
        const controller=new AbortController();
        relayRequest=controller;
        receiptRequest?.abort();receiptRequest=undefined;
        el('receiptInput').disabled=el('checkReceipt').disabled=true;
        const active=()=>token===epoch && relayRequest===controller;
        el('receiptInput').value=pending.txid;
        el('receiptStatus').textContent='Checking inputs. Submission is not yet verified.';
        try {
            await pending.submit(controller.signal);
            if (!active())return;
            el('receiptStatus').textContent='Testnet node accepted the transaction. Confirmations not yet verified.';
        } catch(e) {
            if (!active())return;
            el('receiptStatus').textContent=e.message;
        } finally {
            if(active()) {relayRequest=undefined;cancelPlan();clearBatch();el('receiptPanel').scrollIntoView({block:'nearest'});}
        }
    });
    action('checkReceipt',async token=>{
        const txid=el('receiptInput').value.trim();
        receiptRequest?.abort();
        const controller=new AbortController();
        receiptRequest=controller;
        el('receiptStatus').textContent='Checking reported transaction status…';
        try {
            const result=await readReceipt(txid,{origin:location.origin,signal:controller.signal});
            if (token!==epoch || receiptRequest!==controller)return;
            el('receiptStatus').textContent=result.state==='confirmed' ?
                result.confirmations+' testnet node-reported confirmation(s) · Block '+result.height :
                result.state==='seen'?'Seen by testnet node · No verified block confirmation.':
                'Unknown to testnet node · Do not assume rejected or retry automatically.';
        } catch(e) {
            if(token===epoch&&receiptRequest===controller)el('receiptStatus').textContent='Status unavailable: '+e.message;
        } finally {if(receiptRequest===controller)receiptRequest=undefined;}
    });
}
el('close').onclick = start;
window.addEventListener('pagehide',clear);
window.addEventListener('pageshow',start);
document.addEventListener('visibilitychange', () => document.hidden ? clear() : start());
