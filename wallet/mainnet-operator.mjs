// Operator-side orchestration only; no listener, session middleware or approval store is installed.
// authenticate/readApproval must be supplied by the trusted host, never by request data.
import { createClassicOutpointReader, createClassicReceiptReader, createClassicRelay } from './classic-relay.mjs';
import { createSpendPolicy } from './mainnet-spend-policy.mjs';
import { validApprovalId } from './submission-journal.mjs';

const subject = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const refusal = () => Error('No authorized Pocket approval is available.');

export function createMainnetOperator({ authenticate, readApproval, readOutpoints, maxFeeAtoms,
    journal, readAnchor, now = Date.now, ...rpc }) {
    if ([authenticate, readApproval, readAnchor].some(fn => typeof fn !== 'function') ||
        (readOutpoints !== undefined && typeof readOutpoints !== 'function'))
        throw Error('Pocket needs trusted session, approval, native evidence and chain providers.');
    const transport = { ...rpc, journal, readAnchor, now };
    const receipts = createClassicReceiptReader(transport);
    const nativeOutpoints = readOutpoints ?? createClassicOutpointReader(rpc);

    async function scoped(approvalId, credential, purpose, signal) {
        if (!validApprovalId(approvalId)) throw refusal();
        signal?.throwIfAborted();
        const actor = await authenticate({ credential, purpose, signal });
        const { principal, binding, expiresAt } = actor ?? {};
        const time = now();
        if (!subject(principal) || !subject(binding) || !Number.isSafeInteger(time) ||
            !Number.isSafeInteger(expiresAt) || time >= expiresAt) throw refusal();
        const record = await readApproval({ approvalId, principal, signal });
        signal?.throwIfAborted();
        if (record?.approvalId !== approvalId || record.owner !== principal || now() >= expiresAt) throw refusal();
        return { record, principal, binding };
    }

    async function payment(approvalId, credential, signal) {
        const { record, principal, binding } = await scoped(approvalId, credential, 'submit', signal);
        const { review, approvedAt, expiresAt, hex } = record;
        const time = now();
        if (record.state !== 'approved' || record.binding !== binding ||
            !Number.isSafeInteger(approvedAt) || approvedAt > time ||
            !Number.isSafeInteger(expiresAt) || expiresAt <= time || expiresAt - approvedAt > 120000 ||
            review?.approvalId !== approvalId || !hash(review.txid) || !hash(review.bestBlock) ||
            typeof hex !== 'string' || hex.length < 2 || hex.length > 5000 ||
            !/^(?:[0-9a-f]{2})+$/.test(hex) ||
            !Array.isArray(review.outpoints) || !review.outpoints.length || review.outpoints.length > 16)
            throw refusal();

        const approved = { approvalId, txid: review.txid, bestBlock: review.bestBlock, time: review.time,
            source: review.source, recipient: review.recipient, amount: review.amount, change: review.change,
            fee: review.fee, outpoints: [...review.outpoints] };
        return { review: approved, hex, fingerprint: JSON.stringify({ principal, binding, approvedAt, expiresAt, approved, hex }) };
    }

    return Object.freeze({
        async submit(approvalId, credential, signal) {
            const approved = await payment(approvalId, credential, signal);
            const relay = createClassicRelay({ ...transport,
                verifySpend: createSpendPolicy({ approval: approved.review, readOutpoints: nativeOutpoints, maxFeeAtoms, now }),
                authorizeAttempt: async context => {
                    const current = await payment(approvalId, credential, context.signal);
                    return current.fingerprint === approved.fingerprint;
                }
            });
            return relay.prepare({
                approvalId, txid: approved.review.txid, reviewedTip: approved.review.bestBlock, hex: approved.hex
            }).submit(signal);
        },
        async receipt(approvalId, credential, signal) {
            const initial = await scoped(approvalId, credential, 'receipt', signal);
            const result = await receipts.lookup(approvalId, signal);
            const current = await scoped(approvalId, credential, 'receipt', signal);
            if (initial.principal !== current.principal || initial.binding !== current.binding) throw refusal();
            return result;
        }
    });
}
