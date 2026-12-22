// Local failure rehearsal with controlled replies and dummy transaction bytes.
// Never connects to a native or public endpoint; not a mainnet payment test.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scriptFor } from './keys.js';
import { initializeOperatorApprovalStore } from './operator-approval-store.mjs';
import { openPrivateOperatorRuntime } from './private-operator-runtime.mjs';
import { initializeSubmissionJournal, openSubmissionJournal } from './submission-journal.mjs';

const genesis = '7e7a6e4dd5fe895106fca912dfbacaeaf2a89e76c6a588df8ff96e0e18b96021';
const tip = 'a'.repeat(64);
const mined = 'c'.repeat(64);
const source = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6', recipient = 'TBJZfB8YUHdo1iXSa1TRtoycL8rHAmiUPk';
const parent = 'ab'.repeat(32);
const u32 = n => { const buffer = Buffer.alloc(4); buffer.writeUInt32LE(n); return buffer; };
const output = (atoms, address) => {
    const value = Buffer.alloc(8);
    value.writeBigUInt64LE(BigInt(atoms));
    return Buffer.concat([value, Buffer.from([25]), Buffer.from(scriptFor(address, 'main'))]);
};
const sha = bytes => createHash('sha256').update(bytes).digest();

function payment() {
    const time = Math.floor(Date.now() / 1000);
    const raw = Buffer.concat([u32(1), u32(time), Buffer.from([1]), Buffer.from(parent, 'hex'),
        u32(0), Buffer.from([1, 1]), u32(0xffffffff), Buffer.from([2]), output(700000, recipient),
        output(299900, source), u32(0)]);
    const review = { txid: sha(sha(raw)).reverse().toString('hex'), bestBlock: tip, time, source, recipient,
        amount: '0.700000', change: '0.299900', fee: '0.000100', outpoints: [parent + ':0'] };
    return { hex: raw.toString('hex'), review };
}

async function localFixture(t, rpc) {
    const directory = mkdtempSync(join(tmpdir(), 'pocket-restart-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const approvals = join(directory, 'approval.sqlite'), journal = join(directory, 'attempts.sqlite');
    initializeOperatorApprovalStore(approvals);
    initializeSubmissionJournal(journal);
    const path = join(directory, 'operator.json');

    async function start(role) {
        const username = role, password = 'disposable-only-rehearsal-' + role;
        const auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
        const server = createServer(async (req, res) => {
            try {
                assert.equal(req.headers.authorization, auth);
                const chunks = [];
                for await (const chunk of req) chunks.push(chunk);
                const { id, method, params } = JSON.parse(Buffer.concat(chunks));
                const result = rpc(role, method, params);
                if (result === undefined) return; // a deliberate interrupted response
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ id, result, error: null }));
            } catch { res.writeHead(500); res.end(); }
        }).listen(0, '127.0.0.1');
        t.after(() => { server.closeAllConnections(); server.close(); });
        await once(server, 'listening');
        return { username, password, port: server.address().port };
    }
    const primary = await start('primary'), validator = await start('validator');
    writeFileSync(path, JSON.stringify({ primary, validator, approvals, journal, maxFeeAtoms: '200' }), { mode: 0o600 });
    return { path, journal };
}

function childOperation(t, path, method, approvalId, credential) {
    const runtime = new URL('./private-operator-runtime.mjs', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
        import { readFileSync } from 'node:fs';
        import { openPrivateOperatorRuntime } from ${JSON.stringify(runtime)};
        const [path, method, approval] = process.argv.slice(1);
        const runtime = openPrivateOperatorRuntime(path);
        const credential = readFileSync(0, 'utf8');
        try {
            const result = await runtime.operator[method](approval, credential);
            process.stdout.write(JSON.stringify({ result }));
        } catch (error) {
            process.stdout.write(JSON.stringify({ error: error.message }));
        } finally { runtime.close(); }
    `, path, method, approvalId], { stdio: ['pipe', 'pipe', 'ignore'] });
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
    child.stdin.end(credential);
    let output = '';
    child.stdout.on('data', bytes => { output += bytes; });
    return { child, done: once(child, 'close').then(([code, signal]) => ({ code, signal, output })) };
}

test('an interrupted attempt survives a real process restart without replay; a reorg makes its receipt unknown',
    { timeout: 15000, skip: !(process.getuid?.() > 0) }, async t => {
        const { hex, review } = payment();
        let sends = 0, canonical = true, receiptAvailable = false;
        const attempted = Promise.withResolvers();
        const fixture = await localFixture(t, (role, method, params) => {
            if (method === 'getblockchaininfo') return {
                chain: 'main', blocks: 100, bestblockhash: tip, errors: '', connections: 1
            };
            if (method === 'getblockhash') return params[0] === 0 ? genesis :
                params[0] === 99 ? (canonical ? mined : 'd'.repeat(64)) : tip;
            if (method === 'getblockheader' && role === 'validator') return { hash: tip, height: 100, time: review.time };
            assert.equal(role, 'primary');
            if (method === 'getoutpointsnapshot') {
                assert.deepEqual(params, [review.outpoints, hex.length / 2, tip]);
                return { chain: 'main', bestBlock: tip, minFeeAtoms: '100', inputs: [{
                    outpoint: review.outpoints[0], script: Buffer.from(scriptFor(source, 'main')).toString('hex'),
                    atoms: '1000000', unspent: true, pendingSpend: false, coinbase: false, coinstake: false, confirmations: 4
                }] };
            }
            if (method === 'sendrawtransaction') {
                assert.deepEqual(params, [hex]);
                sends++;
                attempted.resolve();
                return undefined;
            }
            if (method === 'getrawtransaction') return receiptAvailable ? { txid: review.txid, hex, blockhash: mined } : null;
            if (method === 'getblock') return { hash: mined, height: 99, tx: [review.txid] };
            throw Error('Unexpected fixture method');
        });
        const host = openPrivateOperatorRuntime(fixture.path);
        const credential = host.trustedHost.issueSession('rehearsal-owner');
        const id = host.trustedHost.authorizePayment({ credential, review, hex });
        host.close();

        const first = childOperation(t, fixture.path, 'submit', id, credential);
        await Promise.race([attempted.promise, first.done.then(result => { throw Error('First process did not send: ' + result.output); })]);
        first.child.kill('SIGKILL');
        assert.equal((await first.done).signal, 'SIGKILL');

        const journal = openSubmissionJournal(fixture.journal);
        assert.deepEqual(journal.read(id), { state: 'unknown', txid: review.txid });
        journal.close();
        const run = async method => JSON.parse((await childOperation(t, fixture.path, method, id, credential).done).output);
        assert.match((await run('submit')).error, /already attempted/i);
        assert.equal(sends, 1);
        assert.equal((await run('receipt')).result.state, 'unknown');
        receiptAvailable = true;
        assert.equal((await run('receipt')).result.state, 'confirmed');
        canonical = false;
        assert.equal((await run('receipt')).result.state, 'unknown');
        assert.match((await run('submit')).error, /already attempted/i);
        assert.equal(sends, 1);
    });
