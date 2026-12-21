// Operator-only durable, fail-closed record. No key, signed bytes, or address is stored.
import { closeSync, lstatSync, openSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const appId = 1414687056;
const uid = process.getuid?.();
const idPattern = /^[0-9a-f]{32}$/;
const txPattern = /^[0-9a-f]{64}$/;
const journalError = () => Error('A private local Pocket submission journal is required.');
export const validApprovalId = id => typeof id === 'string' && idPattern.test(id);
function valid(approvalId, txid) {
    if (!validApprovalId(approvalId) || typeof txid !== 'string' || !txPattern.test(txid))
        throw Error('Invalid submission journal reference.');
}

function privateParent(path) {
    if (uid === undefined || typeof path !== 'string' || !isAbsolute(path)) throw journalError();
    const parent = dirname(path);
    const dir = lstatSync(parent);
    if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077) !== 0 || realpathSync(parent) !== parent)
        throw journalError();
}

// Explicit one-time setup. Refuses to replace a journal, even an empty one.
export function initializeSubmissionJournal(path) {
    privateParent(path);
    closeSync(openSync(path, 'wx', 0o600));
    const db = new DatabaseSync(path);
    try {
        db.exec(`
            PRAGMA synchronous = EXTRA;
            BEGIN IMMEDIATE;
            CREATE TABLE attempts (
                approval_id TEXT PRIMARY KEY,
                txid TEXT UNIQUE NOT NULL,
                state TEXT NOT NULL CHECK (state IN ('unknown', 'accepted'))
            ) STRICT;
            PRAGMA application_id = ${appId};
            PRAGMA user_version = 1;
            COMMIT;
        `);
    } finally {
        db.close();
    }
}

export function openSubmissionJournal(path) {
    privateParent(path);
    const file = lstatSync(path); // A missing file is not initialized on relay startup.
    if (!file.isFile() || file.uid !== uid || file.nlink !== 1 || (file.mode & 0o077) !== 0) throw journalError();
    const db = new DatabaseSync(path);
    try {
        db.exec('PRAGMA busy_timeout = 500; PRAGMA synchronous = EXTRA;');
        if (db.prepare('PRAGMA application_id').get().application_id !== appId ||
            db.prepare('PRAGMA user_version').get().user_version !== 1 ||
            db.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') throw journalError();
        const reserve = db.prepare(
            "INSERT INTO attempts (approval_id, txid, state) VALUES (?, ?, 'unknown') ON CONFLICT DO NOTHING"
        );
        const accepted = db.prepare(
            "UPDATE attempts SET state = 'accepted' WHERE approval_id = ? AND txid = ? AND state = 'unknown'"
        );
        const read = db.prepare('SELECT txid, state FROM attempts WHERE approval_id = ?');
        return Object.freeze({
            reserve(approvalId, txid) {
                valid(approvalId, txid);
                return reserve.run(approvalId, txid).changes === 1;
            },
            markAccepted(approvalId, txid) {
                valid(approvalId, txid);
                if (accepted.run(approvalId, txid).changes !== 1) throw journalError();
            },
            read(approvalId) {
                if (!validApprovalId(approvalId)) throw Error('Invalid submission journal reference.');
                const row = read.get(approvalId);
                return row ? Object.freeze({ state: row.state, txid: row.txid }) : null;
            },
            close: () => db.close()
        });
    } catch (error) {
        db.close();
        throw error;
    }
}
