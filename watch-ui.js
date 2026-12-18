import { sealAddress, openAddress, snapshotTotal } from './watch.js';

const sample = {
    address: 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6', txid: 'ab'.repeat(32), outputIndex: 0,
    height: 10, script: '76a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac', satoshis: 1000001
};

function store(operation, record) {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open('tri-pocket-watch', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('profiles');
        req.onerror = () => reject(Error('Profile storage unavailable.'));
        req.onsuccess = () => {
            const db = req.result;
            try {
                const tx = db.transaction('profiles', operation === 'get' ? 'readonly' : 'readwrite');
                const profiles = tx.objectStore('profiles');
                const request = operation === 'add' ? profiles.add(record, 'watch') : profiles.get('watch');
                if (operation === 'remove') request.onsuccess = () => {
                    // Never remove a different profile created by another tab.
                    if (request.result?.salt?.toString() !== record.salt.toString()) tx.abort();
                    else profiles.delete('watch');
                };
                tx.oncomplete = () => resolve(request.result);
                tx.onabort = () => reject(Error('Storage failed or changed. Reopen Watch and try again.'));
            } catch {
                reject(Error('Profile storage unavailable.'));
            } finally { db.close(); }
        };
    });
}

export function watchPanel() {
    const el = id => document.getElementById(id);
    const form = el('watchForm');
    const status = el('watchStatus');
    const submit = el('watchSubmit');
    const password = el('watchPassword');
    const address = el('watchAddress');
    const rows = el('watchRows');
    let revision = 0, timer, current;
    function clear() {
        revision++;
        clearTimeout(timer);
        current = undefined;
        password.value = address.value = rows.value = el('watchRepeat').value = '';
        el('watchPublic').textContent = el('watchTotal').textContent = status.textContent = '';
        el('watchAccess').hidden = el('watchOpen').hidden = true;
    }
    async function enter() {
        clear();
        const id = revision;
        try {
            const record = await store('get');
            if (id !== revision) return;
            current = record;
            const create = record === undefined;
            el('watchNew').hidden = el('repeatLabel').hidden = !create;
            address.disabled = el('watchRepeat').disabled = !create;
            submit.disabled = false;
            submit.textContent = create ? 'Save encrypted profile' : 'Unlock profile';
            el('watchAccess').hidden = false;
            status.textContent = create ? 'No saved profile on this device.' : 'Profile locked.';
        } catch (error) {
            if (id === revision) status.textContent = error.message;
        }
    }
    form.onsubmit = async event => {
        event.preventDefault();
        event.stopPropagation();
        if (submit.disabled || el('watchAccess').hidden) return;
        submit.disabled = true;
        const id = revision;
        const secret = password.value;
        const matches = secret === el('watchRepeat').value;
        password.value = el('watchRepeat').value = '';
        try {
            if (current === undefined) {
                if (!matches) throw Error('Demo passwords do not match.');
                const record = await sealAddress(address.value, secret);
                if (id !== revision) return;
                await store('add', record);
                if (id === revision) await enter();
            } else {
                const value = await openAddress(current, secret);
                if (id !== revision) return;
                el('watchPublic').textContent = value;
                el('watchAccess').hidden = true;
                el('watchOpen').hidden = false;
                el('sampleRows').hidden = value !== sample.address;
                status.textContent = 'Locks after two minutes or when you leave.';
                timer = setTimeout(enter, 120000);
            }
        } catch (error) {
            if (id === revision) status.textContent = error.message;
        } finally {
            if (id === revision) submit.disabled = false;
        }
    };
    el('watchExample').onclick = () => { address.value = sample.address; };
    el('watchLock').onclick = enter;
    el('watchRemove').onclick = async () => {
        if (el('watchOpen').hidden || !confirm('Remove the local watch-only profile?')) return;
        const id = revision;
        try {
            await store('remove', current);
            if (id === revision) await enter();
        } catch (error) {
            if (id === revision) status.textContent = error.message;
        }
    };
    let calculation = 0;
    rows.oninput = () => { calculation++; el('watchTotal').textContent = ''; };
    el('sampleRows').onclick = () => {
        rows.value = JSON.stringify([sample], null, 2);
        rows.oninput();
    };
    el('watchSum').onclick = async () => {
        const id = revision, task = ++calculation;
        const output = el('watchTotal');
        output.textContent = '';
        try {
            const total = await snapshotTotal(el('watchPublic').textContent, JSON.parse(rows.value));
            if (id === revision && task === calculation) output.textContent = total + ' TRI · Unverified snapshot';
        } catch {
            if (id === revision && task === calculation) output.textContent = 'Check the output data and address.';
        }
    };
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', () => { if (!form.hidden) enter(); });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) clear();
        else if (!form.hidden) enter();
    });
    return active => active ? enter() : clear();
}
