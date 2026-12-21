// Read-only staging service for the connected Pocket wallet. Never use the
// testnet relay gateway to expose a mainnet daemon or forward wallet RPC.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { scriptFor } from './keys.js';

const hash = /^[0-9a-f]{64}$/;
const chainInfo = '/rest/chaininfo';
const limits = { json: 524288, raw: 200002 };
const json = 'application/json', plain = 'text/plain';

function route(path) {
    if (path === chainInfo) return 'chain';
    if (/^\/rest\/tx\/[0-9a-f]{64}\.hex$/.test(path)) return 'raw';
    const match = /^\/rest\/address\/([1-9A-HJ-NP-Za-km-z]{26,35})\/(balance|utxos|txids)$/.exec(path);
    if (!match) return null;
    try { scriptFor(match[1], 'main'); } catch { return null; }
    return match[2];
}

async function readBody(response, type, limit) {
    if (!response.ok || !response.body ||
        response.headers.get('content-type')?.split(';')[0].trim() !== type) {
        if (response.body) await response.body.cancel();
        throw Error('Chain response unavailable.');
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
            size += value.byteLength;
            if (size > limit) throw Error('Chain response too large.');
            chunks.push(value);
        }
    } finally {
        await reader.cancel();
        reader.releaseLock();
    }
}

const fields = (value, names) => Object.fromEntries(names.map(name => [name, value[name]]));
const txHash = raw => createHash('sha256').update(createHash('sha256').update(Buffer.from(raw, 'hex')).digest())
    .digest().reverse().toString('hex');

export function createChainGateway({ indexPort, classicPort, request = fetch }) {
    const portOK = port => Number.isInteger(port) && port >= 1 && port <= 65535;
    if (!portOK(indexPort) || !portOK(classicPort) || indexPort === classicPort)
        throw Error('Configure separate loopback address-index adapter and Classic REST ports.');
    const upstream = async (port, path, type = json) => {
        const response = await request('http://127.0.0.1:' + port + path, {
            method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000)
        });
        return readBody(response, type, type === json ? limits.json : limits.raw);
    };
    const verify = async () => {
        const [index, classic] = (await Promise.all([upstream(indexPort, chainInfo), upstream(classicPort, chainInfo)]))
            .map(body => JSON.parse(body));
        for (const item of [index, classic]) {
            if (item?.chain !== 'main' || !Number.isInteger(item.blocks) || item.blocks < 1 ||
                item.blocks > 0xffffffff || typeof item.bestblockhash !== 'string' || !hash.test(item.bestblockhash))
                throw Error('Unexpected TRI chain.');
        }
        if (index.blocks !== classic.blocks || index.bestblockhash !== classic.bestblockhash)
            throw Error('Node tips do not agree.');
        return fields(index, ['chain', 'blocks', 'bestblockhash']);
    };
    let active = 0;
    const server = createServer({ maxHeaderSize: 8192 }, async (req, res) => {
        const reply = (status, body, type = json) => {
            if (!res.destroyed)
                res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
                    'Cross-Origin-Resource-Policy': 'same-origin' }).end(body);
        };
        const reject = status => reply(status, '{"error":"Pocket chain service unavailable"}');
        const kind = route(req.url ?? '');
        if (req.method !== 'GET') return reject(405);
        if (!kind) return reject(404);
        if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return reject(403);
        if (active >= 24) return reject(503);
        active++;
        try {
            const before = await verify();
            if (kind === 'chain') return reply(200, JSON.stringify(before));
            if (kind === 'raw') {
                const raw = (await upstream(classicPort, req.url, plain)).trim();
                if (!/^(?:[0-9a-fA-F]{2})+$/.test(raw) || txHash(raw) !== req.url.slice(9, -4))
                    return reject(503);
                if ((await verify()).bestblockhash !== before.bestblockhash) return reject(503);
                return reply(200, raw, plain);
            }
            const value = JSON.parse(await upstream(indexPort, req.url));
            const allowed = kind === 'balance' ? fields(value, ['balance', 'received', 'index_complete', 'chain_tip', 'index_height'])
                : kind === 'utxos' ? value.map(row => fields(row, ['address', 'script', 'txid', 'outputIndex', 'satoshis', 'height']))
                : value;
            if (kind === 'txids' && (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !hash.test(id))))
                return reject(503);
            if ((await verify()).bestblockhash !== before.bestblockhash) return reject(503);
            return reply(200, JSON.stringify(allowed));
        } catch { return reject(503); }
        finally { active--; }
    });
    server.requestTimeout = 15000;
    return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [indexPort, classicPort, listenPort] = process.argv.slice(2).map(Number);
    if (process.argv.length !== 5 || !Number.isInteger(listenPort) || listenPort < 1024 || listenPort > 65535 ||
        listenPort === indexPort || listenPort === classicPort)
        throw Error('Usage: node wallet/chain-gateway.mjs <address-index adapter port> <Classic REST port> <staging listen port>');
    createChainGateway({ indexPort, classicPort }).listen(listenPort, '127.0.0.1');
}
