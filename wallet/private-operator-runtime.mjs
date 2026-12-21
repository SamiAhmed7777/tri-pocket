// Private host composition. No socket listener, browser integration, or automatic send.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClassicPreflight, createIndependentClassicAnchor } from './classic-relay.mjs';
import { createMainnetOperator } from './mainnet-operator.mjs';
import { openOperatorApprovalStore } from './operator-approval-store.mjs';
import { openSubmissionJournal } from './submission-journal.mjs';

const error = () => Error('A private Pocket operator configuration is required.');
const keys = (value, expected) =>
    value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));

function config(path) {
    const uid = process.getuid?.();
    if (!(uid > 0) || typeof path !== 'string' || !isAbsolute(path)) throw error();
    const directory = dirname(path);
    const parent = lstatSync(directory);
    if (!parent.isDirectory() || parent.uid !== uid || (parent.mode & 0o077) || realpathSync(directory) !== directory)
        throw error();
    const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = fstatSync(file);
        if (!stat.isFile() || stat.uid !== uid || stat.nlink !== 1 || (stat.mode & 0o077) || stat.size > 8192) throw error();
        const bytes = Buffer.alloc(8193);
        let size = 0;
        while (size < bytes.length) {
            const count = readSync(file, bytes, size, bytes.length - size, null);
            if (!count) break;
            size += count;
        }
        if (size > 8192) throw error();
        const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
        const rpcKeys = ['port', 'username', 'password'];
        if (!keys(value, ['primary', 'validator', 'approvals', 'journal', 'maxFeeAtoms']) ||
            !keys(value.primary, rpcKeys) || !keys(value.validator, rpcKeys) ||
            typeof value.approvals !== 'string' || !isAbsolute(value.approvals) ||
            typeof value.journal !== 'string' || !isAbsolute(value.journal) || value.approvals === value.journal ||
            typeof value.maxFeeAtoms !== 'string' || !/^[1-9][0-9]{0,8}$/.test(value.maxFeeAtoms) ||
            value.primary.password === value.validator.password) throw error();
        return value;
    } finally {
        closeSync(file);
    }
}

export function openPrivateOperatorRuntime(configPath) {
    const settings = config(configPath);
    const readAnchor = createIndependentClassicAnchor({ ...settings.validator, primaryPort: settings.primary.port });
    const preflight = createClassicPreflight({ ...settings.primary, readAnchor });
    const approvals = openOperatorApprovalStore(settings.approvals);
    let journal;
    try {
        journal = openSubmissionJournal(settings.journal);
        const operator = createMainnetOperator({ ...settings.primary, readAnchor, journal, maxFeeAtoms: settings.maxFeeAtoms,
            authenticate: approvals.authenticate, readApproval: approvals.readApproval });
        return Object.freeze({
            preflight, operator,
            // Invoke these only after host identity verification and explicit review.
            trustedHost: Object.freeze({ issueSession: approvals.issueSession, authorizePayment: approvals.authorizePayment,
                revokeSession: approvals.revokeSession, revokePayment: approvals.revokePayment, scrubExpired: approvals.scrubExpired }),
            close() { try { journal.close(); } finally { approvals.close(); } }
        });
    } catch (cause) {
        try { journal?.close(); } finally { approvals.close(); }
        throw cause;
    }
}

// A read-only command: no identity issuance, approval, transaction input or relay.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let host;
    try {
        if (process.argv.length !== 4 || process.argv[2] !== 'check') throw error();
        host = openPrivateOperatorRuntime(process.argv[3]);
        const { height, bestBlock } = await host.preflight();
        process.stdout.write(JSON.stringify({ primaryAndValidatorAgree: true, height, bestBlock }) + '\n');
    } catch {
        process.stderr.write('Pocket operator check failed. Verify private storage and both node configurations.\n');
        process.exitCode = 1;
    } finally {
        host?.close();
    }
}
