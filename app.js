import QRCode from 'qrcode';
import { checkout, Contacts, prepareShare, stakeSummary } from './tools.js';
import { inspect } from './verify.js';

const el = id => document.getElementById(id);
const result = document.querySelector('section');
let revision = 0;
let timer;
function reset() {
    clearInterval(timer);
    revision++;
    result.replaceChildren();
    result.hidden = true;
}
const contacts = new Contacts();
const views = { receive: 'request', exchange: 'trade', sale: 'register', people: 'book',
    stake: 'staking', site: 'connect' };
const extension = location.protocol === 'chrome-extension:' && globalThis.chrome?.runtime?.getManifest().permissions?.includes('scripting');
el('site').hidden = !extension;
function switchView(view) {
    reset();
    for (const [button, form] of Object.entries(views)) {
        el(form).hidden = button !== view;
        el(button).setAttribute('aria-pressed', String(button === view));
    }
    el('warning').textContent = view === 'exchange'
        ? 'Signatures cannot prove identity, funds, asset authenticity or settlement. No messages are sent.'
        : 'Never enter recovery words or keys. No funds move here.';
}
for (const key of Object.keys(views)) el(key).onclick = () => switchView(key);
document.addEventListener('reset', reset);
document.addEventListener('change', event => {
    if (event.target === el('saved')) reset();
});
function action(title, callback) {
    const button = document.createElement('button');
    button.textContent = title;
    const current = revision;
    button.onclick = async () => {
        if (current !== revision || button.disabled) return;
        button.disabled = true;
        try {
            const message = await callback();
            if (current === revision) result.textContent = message;
        } catch (error) {
            if (current === revision) result.textContent = error.message;
        }
    };
    return button;
}
el('forget').onclick = () => {
    reset();
    const list = el('saved');
    if (!list.value) return;
    contacts.remove(list.value);
    list.remove(list.selectedIndex);
    list.selectedIndex = 0;
};
el('use').onclick = async () => {
    reset();
    const current = revision;
    try {
        const destination = await contacts.destination(el('saved').value);
        if (current !== revision) return;
        el('address').value = destination;
        el('amount').value = '';
        switchView('receive');
    } catch (error) {
        if (current !== revision) return;
        result.textContent = error.message;
        result.hidden = false;
    }
};
function field(title, value) {
    const label = document.createElement('label');
    label.textContent = title;
    const box = document.createElement('textarea');
    box.readOnly = true;
    box.value = value;
    box.onclick = () => box.select();
    label.append(box);
    return label;
}
document.addEventListener('input', reset);
document.addEventListener('submit', async event => {
    event.preventDefault();
    reset();
    const current = revision;
    let nodes;
    try {
        if (event.target === el('request') || event.target === el('register')) {
            const sale = event.target === el('register');
            const recipient = el(sale ? 'merchant' : 'address').value;
            const prices = sale ? el('prices').value.trim().split('\n') : [el('amount').value];
            const { link, donation, total } = await checkout(recipient, prices);
            const heading = document.createElement('strong');
            heading.textContent = total + ' TRI';
            nodes = [heading, 'Preview only · Unverified · Do not pay\n' + recipient + '\n',
                await QRCode.toCanvas(link, { width: 224 }), field('Payment link', link)];
            if (!sale) nodes.push(field('Donation button HTML', donation));
        } else if (event.target === el('book')) {
            const entry = await contacts.preview(el('label').value, el('recipient').value);
            nodes = [entry.label + '\n' + entry.address, action('Save for this session', () => {
                const key = contacts.save(entry);
                el('saved').add(new Option(entry.label, key, false, true));
                el('label').value = el('recipient').value = '';
                return 'Contact saved.';
            })];
        } else if (event.target === el('connect') && extension) {
            const grant = await prepareShare(chrome, el('publicAddress').value);
            nodes = ['Share with ' + grant.origin + '?\n' + grant.address, action('Share once', async () => {
                await grant.approve();
                return 'Address sent to ' + grant.origin;
            })];
        } else if (event.target === el('staking')) {
            const mode = el('mode').value;
            const stats = stakeSummary({
                enabled: mode !== 'off', staking: mode === 'on',
                weight: el('weight').valueAsNumber, days: el('days').value,
                history: JSON.parse(el('snapshot').value)
            });
            nodes = [[stats.diagnosis, 'Estimated subsidy before fees · ' + stats.estimate + ' TRI',
                'Reported rewards · ' + stats.earned + ' TRI', ...stats.rows,
                'Illustration only. No prediction of block selection or future earnings.'].join('\n')];
        } else if (event.target === el('trade')) {
            const t = await inspect(el('offer').value, el('reply').value);
            if (revision !== current) return;
            nodes = [
                t.taker ? 'Both signatures match' : 'Maker signature matches',
                'Offer ' + t.id, 'Maker gives ' + t.gives, 'Maker wants ' + t.wants,
                'Maker · ' + t.maker, ...(t.taker ? ['Responder · ' + t.taker] : []),
                'Expires ' + new Date(t.expires * 1000).toISOString()
            ].join('\n');
            nodes = [nodes];
            timer = setInterval(() => {
                if (Date.now() >= t.expires * 1000) {
                    reset();
                    result.textContent = 'Offer expired.';
                    result.hidden = false;
                }
            }, 500);
        }
    } catch (error) {
        nodes = [error.message];
    }
    if (current !== revision) return;
    result.replaceChildren(...nodes);
    result.hidden = false;
    result.scrollIntoView({ block: 'nearest' });
});
