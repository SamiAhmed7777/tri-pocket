import { validAddress, quote, uri } from './payments.js';
import { resolveTriEns, recheckTriEns } from './ens.js';

function units(value) {
    return BigInt(quote(value, '1').replace('.', ''));
}
function decimal(n) {
    return String(n / 1000000n) + '.' + String(n % 1000000n).padStart(6, '0');
}

export async function checkout(address, lines) {
    if (!lines.length || lines.length > 50) throw Error('Enter 1 to 50 prices.');
    const total = decimal(lines.reduce((n, price) => n + units(price), 0n));
    const link = await uri(address, total);
    return { total, link, donation: '<a href="' + link + '">Donate ' + total + ' TRI</a>' };
}

// Session only. A pinned ENS destination must be rechecked before creating a QR.
export class Contacts {
    #entries = new Map();
    async preview(label, address, options) {
        if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,62}$/.test(label) || label.trim() !== label)
            throw Error('Use a short name without surrounding spaces.');
        const lookup = /\.eth$/i.test(label);
        if (lookup && address) throw Error('Do not override an ENS record.');
        if (lookup && !options) throw Error('ENS requires a configured resolver. Offline lookup unavailable.');
        const record = lookup ? await resolveTriEns(label, options) : null;
        const destination = record?.address ?? address;
        if (!await validAddress(destination)) throw Error('Check the TRI address.');
        return Object.freeze({ label, address: destination, record });
    }
    save(entry) {
        const key = entry.label.toLowerCase();
        if (this.#entries.has(key)) throw Error('Name already saved.');
        this.#entries.set(key, entry);
        return key;
    }
    remove(key) { this.#entries.delete(key); }
    async destination(key, options) {
        const entry = this.#entries.get(key);
        if (!entry) throw Error('Choose a saved contact.');
        if (entry.record) await recheckTriEns(entry.record, options);
        if (this.#entries.get(key) !== entry) throw Error('Contact removed.');
        return entry.address;
    }
}

// TRI7 src/stake.rs stake_reward, using effective TRI-days, excluding fees.
export function stakeSummary({ enabled, staking, weight, days, history }) {
    if (typeof enabled !== 'boolean' || typeof staking !== 'boolean' ||
        !Number.isSafeInteger(weight) || weight < 0 ||
        (staking && (!enabled || !weight))) throw Error('Check staking flags and weight.');
    const age = days === '0' ? 0n : units(days);
    const estimate = decimal(age * 330000n / 365n / 1000000n);
    if (!Array.isArray(history) || history.length > 100) throw Error('Use up to 100 reward rows.');
    const seen = new Set();
    let earned = 0n;
    const rows = history.map(({ id, date, reward }) => {
        if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || seen.has(id) ||
            typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
            throw Error('Check reward dates and unique IDs.');
        seen.add(id);
        earned += units(reward);
        return date + '   +' + quote(reward, '1') + ' TRI';
    });
    const diagnosis = !enabled ? 'Staking disabled' : !weight ? 'No eligible weight reported' :
        staking ? 'Staking active' : 'Idle · check sync and wallet lock';
    return { diagnosis, estimate, earned: decimal(earned), rows };
}

// No persistent grants. Pin both the HTTPS origin and the exact top-level document.
export async function prepareShare(api, address) {
    if (!await validAddress(address)) throw Error('Check the public TRI address.');
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const url = new URL(tab.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Choose an HTTPS page.');
    const [page] = await api.scripting.executeScript({
        target: { tabId: tab.id }, func: () => location.origin
    });
    if (!page?.documentId || page.frameId !== 0 || page.result !== url.origin)
        throw Error('Page changed. Try again.');
    let used = false;
    return { origin: url.origin, address, async approve() {
        if (used) throw Error('Approval expired.');
        used = true;
        const [active] = await api.tabs.query({ active: true, currentWindow: true });
        if (active?.id !== tab.id || new URL(active.url).origin !== url.origin)
            throw Error('Active site changed.');
        const [sent] = await api.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [page.documentId] },
            args: [url.origin, address],
            func: (origin, publicAddress) => {
                if (location.origin !== origin || window !== window.top) return false;
                window.postMessage({ type: 'tri:address', address: publicAddress }, origin);
                return true;
            }
        });
        if (!sent?.result) throw Error('Address was not shared.');
    } };
}
