import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { initializeOperatorApprovalStore } from './operator-approval-store.mjs';
import { openPrivateOperatorRuntime } from './private-operator-runtime.mjs';
import { initializeSubmissionJournal } from './submission-journal.mjs';

const script = fileURLToPath(new URL('./private-operator-runtime.mjs', import.meta.url));
const genesis = '7e7a6e4dd5fe895106fca912dfbacaeaf2a89e76c6a588df8ff96e0e18b96021';
const tip = 'a'.repeat(64);
const nonRoot = process.getuid?.() > 0;

async function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), 'pocket-runtime-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const approvals = join(directory, 'approval.sqlite'), journal = join(directory, 'attempts.sqlite');
    initializeOperatorApprovalStore(approvals);
    initializeSubmissionJournal(journal);
    const path = join(directory, 'operator.json');
    const calls = [];
    let validatorTip = tip;
    async function node(role) {
        const username = role, password = 'disposable-test-fixture-' + role;
        const auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
        const server = createServer(async (req, res) => {
            try {
                assert.equal(req.headers.authorization, auth);
                const chunks = [];
                for await (const chunk of req) chunks.push(chunk);
                const { id, method, params } = JSON.parse(Buffer.concat(chunks));
                calls.push([role, method]);
                const bestBlock = role === 'validator' ? validatorTip : tip;
                let result;
                if (method === 'getblockchaininfo') result = {
                    chain: 'main', blocks: 100, bestblockhash: bestBlock, errors: '', connections: 1
                };
                else if (method === 'getblockhash') result = params[0] === 0 ? genesis : bestBlock;
                else if (method === 'getblockheader' && role === 'validator')
                    result = { hash: bestBlock, height: 100, time: Math.floor(Date.now() / 1000) - 30 };
                else throw Error('Unexpected method');
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ id, error: null, result }));
            } catch { res.writeHead(500); res.end(); }
        }).listen(0, '127.0.0.1');
        t.after(() => server.close());
        await once(server, 'listening');
        return { port: server.address().port, username, password };
    }
    const primary = await node('primary'), validator = await node('validator');
    const configuration = { primary, validator, approvals, journal, maxFeeAtoms: '200' };
    const save = settings => writeFileSync(path, JSON.stringify(settings), { mode: 0o600 });
    save(configuration);
    return { path, calls, configuration, save, disagree: () => { validatorTip = 'b'.repeat(64); } };
}

test('private host command checks both configured endpoints and refuses disagreement, without relay', { skip: !nonRoot }, async t => {
    const { path, calls, disagree } = await fixture(t);
    const run = promisify(execFile);
    const good = await run(process.execPath, [script, 'check', path]);
    assert.deepEqual(JSON.parse(good.stdout), { primaryAndValidatorAgree: true, height: 100, bestBlock: tip });
    const host = openPrivateOperatorRuntime(path);
    try {
        const credential = host.trustedHost.issueSession('fixture-owner');
        assert.match(credential, /^[0-9a-f]{64}$/);
        await assert.rejects(host.operator.submit('a'.repeat(32), credential), /authorized Pocket approval/);
    } finally { host.close(); }
    disagree();
    await assert.rejects(run(process.execPath, [script, 'check', path]), failure => {
        assert.equal(failure.stdout, '');
        assert(!failure.stderr.includes('disposable-test-fixture'));
        return failure.code === 1;
    });
    assert(calls.every(([, method]) => ['getblockchaininfo', 'getblockhash', 'getblockheader'].includes(method)));
});

test('private runtime refuses a permissive or linked file, shared credentials, one port and missing storage', { skip: !nonRoot }, async t => {
    const { path, configuration, save, calls } = await fixture(t);
    const link = path + '.link';
    symlinkSync(path, link);
    assert.throws(() => openPrivateOperatorRuntime(link));
    chmodSync(path, 0o644);
    assert.throws(() => openPrivateOperatorRuntime(path));
    chmodSync(path, 0o600);
    for (const config of [
        { ...configuration, validator: { ...configuration.validator, port: configuration.primary.port } },
        { ...configuration, validator: { ...configuration.validator, password: configuration.primary.password } },
        { ...configuration, journal: configuration.journal + '.missing' },
        { ...configuration, primary: { ...configuration.primary, request: 'override' } }
    ]) {
        save(config);
        assert.throws(() => openPrivateOperatorRuntime(path));
    }
    assert.deepEqual(calls, []);
});
