// Read-only ENS recipient lookup for TRI mainnet (EIP-2304).
// No wallet keys, transactions, name registration, automatic sends or defaults
// to a public RPC provider. Use an ENSv2-ready, explicitly configured client.
export const TRI_ENS_COIN_TYPE = 2223;

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const HASH = /^0x[0-9a-f]{64}$/i;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function canonicalName(input, normalize) {
    if (typeof input !== 'string' || input.length > 253 ||
        !/^[A-Za-z0-9.-]+$/.test(input) || typeof normalize !== 'function') {
        throw new RangeError('Expected an ASCII .eth name and ENS normalizer.');
    }
    const expected = input.toLowerCase();
    const labels = expected.split('.');
    if (labels.length < 2 || labels.at(-1) !== 'eth' ||
        labels.some(label => !LABEL.test(label) || label.startsWith('xn--'))) {
        throw new RangeError('Unsupported ENS name.');
    }
    // Intentionally limited to an ASCII subset for this first wallet adapter.
    // Still delegate validation to the current ENSIP-15 library.
    if (normalize(input) !== expected) {
        throw new RangeError('Unexpected ENS name normalization.');
    }
    return expected;
}

/** Decode an exact raw EIP-2304 TRI script (hex, with 0x prefix). */
export async function decodeTriEnsRecord(record) {
    if (typeof record !== 'string' || (record.length !== 52 && record.length !== 48) ||
        !/^0x[0-9a-f]+$/i.test(record)) {
        throw new RangeError('No supported TRI script record.');
    }
    const h = record.slice(2).toLowerCase();
    let version;
    let hash;
    if (h.length === 50 && h.startsWith('76a914') && h.endsWith('88ac')) {
        version = 65;
        hash = h.slice(6, 46);
    } else if (h.length === 46 && h.startsWith('a914') && h.endsWith('87')) {
        version = 28;
        hash = h.slice(4, 44);
    } else {
        throw new RangeError('No supported TRI script record.');
    }

    const payload = new Uint8Array(21);
    payload[0] = version;
    for (let i = 0; i < 20; i++) {
        payload[i + 1] = Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16);
    }
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error('Web Crypto is required.');
    const first = await subtle.digest('SHA-256', payload);
    const second = new Uint8Array(await subtle.digest('SHA-256', first));
    const bytes = new Uint8Array(25);
    bytes.set(payload);
    bytes.set(second.subarray(0, 4), 21);
    // Both mainnet versions are nonzero; no leading zero bytes.
    let n = 0n;
    for (const byte of bytes) n = (n << 8n) | BigInt(byte);
    let out = '';
    while (n > 0n) {
        out = ALPHABET[Number(n % 58n)] + out;
        n /= 58n;
    }
    return out;
}

function requireBlock(block) {
    if (!block || typeof block.number !== 'bigint' || block.number < 0n ||
        typeof block.hash !== 'string' || block.hash.length !== 66 || !HASH.test(block.hash) ||
        /^0x0{64}$/i.test(block.hash)) {
        throw new Error('Invalid Ethereum block reference.');
    }
    return { number: block.number, hash: block.hash.toLowerCase() };
}

function requireClient(client) {
    // No offchain redirects/gateways, implicit network choice or client caching.
    if (!client || client.chain?.id !== 1 || client.ccipRead !== false ||
        client.cacheTime !== 0 || typeof client.getChainId !== 'function' ||
        typeof client.getBlock !== 'function' || typeof client.getEnsAddress !== 'function') {
        throw new Error('Explicit uncached Ethereum mainnet public client with CCIP Read disabled required.');
    }
}

async function requireMainnet(client) {
    if (await client.getChainId() !== 1) {
        throw new Error('Ethereum mainnet required for TRI ENS lookup.');
    }
}

/**
 * Read only the 2223 record using a trusted ENSv2-ready public client.
 * The returned candidate is not authorization to send. Safe block reads may
 * lag latest; a provider can still lie, and name owners can change records.
 */
export async function resolveTriEns(name, { client, normalize } = {}) {
    const normalized = canonicalName(name, normalize);
    requireClient(client);
    await requireMainnet(client);

    const before = requireBlock(await client.getBlock({ blockTag: 'safe' }));
    const record = await client.getEnsAddress({
        name: normalized,
        coinType: BigInt(TRI_ENS_COIN_TYPE),
        blockNumber: before.number,
        strict: true,
    });
    const address = await decodeTriEnsRecord(record);

    const after = requireBlock(await client.getBlock({ blockNumber: before.number }));
    if (before.number !== after.number || before.hash !== after.hash) {
        throw new Error('Ethereum block changed during lookup. Retry.');
    }
    await requireMainnet(client);
    return Object.freeze({
        name: normalized,
        address,
        coinType: TRI_ENS_COIN_TYPE,
        chainId: 1,
        blockNumber: before.number,
        blockHash: before.hash,
        record: record.toLowerCase(),
    });
}

/**
 * Recheck an already displayed candidate after explicit user confirmation.
 * A change fails closed; do not silently substitute a new recipient.
 * The wallet must still validate the returned address and display the final
 * destination through its ordinary confirmation/signing flow.
 */
export async function recheckTriEns(candidate, options) {
    if (!candidate || candidate.coinType !== TRI_ENS_COIN_TYPE || candidate.chainId !== 1 ||
        typeof candidate.name !== 'string' || typeof candidate.address !== 'string' ||
        typeof candidate.record !== 'string') {
        throw new Error('An ENS recipient candidate is required.');
    }
    const previous = requireBlock({ number: candidate.blockNumber, hash: candidate.blockHash });
    const fresh = await resolveTriEns(candidate.name, options);
    if (fresh.blockNumber < previous.number ||
        (fresh.blockNumber === previous.number && fresh.blockHash !== previous.hash)) {
        throw new Error('ENS lookup block changed or went backwards. Resolve and confirm again.');
    }
    if (fresh.name !== candidate.name || fresh.address !== candidate.address ||
        fresh.record !== candidate.record) {
        throw new Error('ENS recipient changed. Resolve and confirm again.');
    }
    return fresh;
}
