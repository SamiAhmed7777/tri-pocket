// Private host only. The host must establish identity and obtain explicit review consent
// before issuing a session or recording approval. Neither method belongs on a relay route.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validApprovalId } from './submission-journal.mjs';

const appId = 1414687057;
const error = () => Error('A private local Pocket approval store is required.');
const subject = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const randomId = bytes => randomBytes(bytes).toString('hex');
const digest = credential => createHash('sha256').update(credential).digest('hex');
const fields = ['txid', 'bestBlock', 'time', 'source', 'recipient', 'amount', 'change', 'fee'];

function assertPath(path, existing) {
    const uid = process.getuid?.();
    if (uid === undefined || typeof path !== 'string' || !isAbsolute(path)) throw error();
    const parent = dirname(path);
    const dir = lstatSync(parent);
    if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077) || realpathSync(parent) !== parent) throw error();
    if (!existing) return;
    const file = lstatSync(path);
    if (!file.isFile() || file.uid !== uid || file.nlink !== 1 || (file.mode & 0o077)) throw error();
}

export function initializeOperatorApprovalStore(path) {
    assertPath(path, false);
    closeSync(openSync(path, 'wx', 0o600));
    const db = new DatabaseSync(path);
    try {
        db.exec(`
            PRAGMA synchronous = EXTRA;
            BEGIN IMMEDIATE;
            CREATE TABLE sessions (
                digest TEXT PRIMARY KEY, principal TEXT NOT NULL,
                binding TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
            ) STRICT;
            CREATE TABLE approvals (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, binding TEXT NOT NULL,
                approved INTEGER NOT NULL, expires INTEGER NOT NULL,
                review TEXT, hex TEXT,
                CHECK ((review IS NULL) = (hex IS NULL))
            ) STRICT;
            CREATE INDEX approvals_expiry ON approvals(expires) WHERE hex IS NOT NULL;
            PRAGMA application_id = ${appId};
            PRAGMA user_version = 1;
            COMMIT;
        `);
    } finally {
        db.close();
    }
}

export function openOperatorApprovalStore(path, { now = Date.now } = {}) {
    assertPath(path, true);
    const db = new DatabaseSync(path);
    try {
        db.exec('PRAGMA busy_timeout=500; PRAGMA synchronous=EXTRA; PRAGMA secure_delete=ON;');
        if (db.prepare('PRAGMA application_id').get().application_id !== appId ||
            db.prepare('PRAGMA user_version').get().user_version !== 1 ||
            db.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') throw error();
        const addSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)');
        const readSession = db.prepare('SELECT principal, binding, expires FROM sessions WHERE digest = ? AND expires > ?');
        const dropSession = db.prepare('DELETE FROM sessions WHERE digest = ?');
        const addApproval = db.prepare(`INSERT INTO approvals
            SELECT ?, principal, binding, ?, min(expires, ?), ?, ?
            FROM sessions WHERE digest = ? AND expires > ?`);
        const dropApproval = db.prepare('UPDATE approvals SET hex=NULL, review=NULL WHERE id=? AND owner=?');
        const readApproval = db.prepare('SELECT * FROM approvals WHERE id=? AND owner=?');
        const purge = db.prepare('UPDATE approvals SET hex=NULL, review=NULL WHERE expires <= ? AND hex IS NOT NULL');
        const purgeSessions = db.prepare('DELETE FROM sessions WHERE expires <= ?');
        function time() {
            const value = now();
            if (!Number.isSafeInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER - 900000) throw error();
            return value;
        }
        function scrub(at) {
            purge.run(at);
            purgeSessions.run(at);
        }
        return Object.freeze({
            issueSession(principal, lifetimeMs = 300000) {
                if (!subject(principal) || !Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1 || lifetimeMs > 900000)
                    throw error();
                const at = time();
                scrub(at);
                const credential = randomId(32);
                addSession.run(digest(credential), principal, randomId(16), at + lifetimeMs);
                return credential;
            },
            revokeSession(credential) {
                if (!hash(credential)) throw error();
                dropSession.run(digest(credential));
            },
            authorizePayment({ credential, hex, review }) {
                if (!hash(credential) || typeof hex !== 'string' || hex.length > 5000 || !/^(?:[0-9a-f]{2})+$/.test(hex) ||
                    !hash(review?.txid) || !hash(review.bestBlock) || !Number.isSafeInteger(review.time) ||
                    !Array.isArray(review.outpoints) || review.outpoints.length < 1 || review.outpoints.length > 16 ||
                    review.outpoints.some(x => typeof x !== 'string' || !/^[0-9a-f]{64}:[0-9]{1,10}$/.test(x)) ||
                    fields.slice(3).some(key => typeof review[key] !== 'string' || !review[key] || review[key].length > 128))
                    throw error();
                const at = time();
                scrub(at);
                const approvalId = randomId(16);
                const data = Object.fromEntries(fields.map(key => [key, review[key]]));
                const result = addApproval.run(approvalId, at, at + 120000,
                    JSON.stringify({ ...data, approvalId, outpoints: [...review.outpoints] }), hex, digest(credential), at);
                if (result.changes !== 1) throw error();
                return approvalId;
            },
            revokePayment(approvalId, principal) {
                if (!validApprovalId(approvalId) || !subject(principal)) throw error();
                dropApproval.run(approvalId, principal);
            },
            authenticate({ credential, signal }) {
                signal?.throwIfAborted();
                if (!hash(credential)) return null;
                const row = readSession.get(digest(credential), time());
                return row ? { principal: row.principal, binding: row.binding, expiresAt: row.expires } : null;
            },
            readApproval({ approvalId, principal, signal }) {
                signal?.throwIfAborted();
                if (!validApprovalId(approvalId) || !subject(principal)) return null;
                const at = time();
                const row = readApproval.get(approvalId, principal);
                if (!row) return null;
                const identity = { approvalId, owner: row.owner, binding: row.binding };
                if (row.expires <= at) {
                    if (row.hex !== null) dropApproval.run(approvalId, principal);
                    return { ...identity, state: 'expired' };
                }
                if (row.hex === null) return { ...identity, state: 'revoked' };
                return { ...identity, state: 'approved', approvedAt: row.approved, expiresAt: row.expires,
                    hex: row.hex, review: JSON.parse(row.review) };
            },
            scrubExpired: () => scrub(time()),
            close: () => db.close()
        });
    } catch (cause) {
        db.close();
        throw cause;
    }
}
