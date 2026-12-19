// Testnet lab only. This module is removed from both mainnet bundles.
// The same-origin loopback service must be a disposable, isolated testnet
// gateway. No automatic submission, automatic retry, or mainnet route.
import { get, readChain, tip } from './chain.js';
import { scriptFor } from './keys.js';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

const validId = id => typeof id==='string' && /^[0-9a-f]{64}$/.test(id);
const check = (value,message) => { if (!value) throw Error(message); };
const digest = raw => bytesToHex(sha256(sha256(hexToBytes(raw))).reverse());
export function requireLoopback(origin) {
    const url=new URL(origin);
    check(url.protocol==='http:' && url.hostname==='127.0.0.1' && url.port &&
        url.origin===origin,'Testnet lab requires a dedicated HTTP loopback origin.');
}
function context({origin,signal,request=fetch}) {
    requireLoopback(origin);
    const timeout=AbortSignal.timeout(25000);
    const abort=signal ? AbortSignal.any([timeout,signal]) : timeout;
    return {request,abort,read:(path,raw=false,missing=false)=>get(path,abort,request,raw,missing)};
}
async function identity(read) {
    const v=await read('/pocket-lab/identity');
    check(v?.network==='test' && v.isolated===true && v.protocol===1,
        'An isolated testnet gateway is required.');
}
export async function readLabChain(address,options) {
    const {read,abort,request}=context(options);
    await identity(read);
    return readChain(address,{signal:abort,request,network:'test'});
}
// Held in memory only. The app supplies the reviewed plan and its own signer
// output, never a pasted transaction. Consume on first explicit submission.
export function prepareSubmission(plan,signed,options) {
    requireLoopback(options.origin);
    scriptFor(plan.source,'test');scriptFor(plan.recipient,'test');
    check(validId(signed.txid) && typeof signed.raw==='string' && signed.raw.length<=200000 &&
        /^(?:[0-9a-f]{2})+$/.test(signed.raw) && digest(signed.raw)===signed.txid,
        'Signed transaction mismatch.');
    const refs=Object.freeze([...plan.outpoints]);
    const {source,input,fee,time}=plan;
    const {txid,raw}=signed;
    let used=false;
    const fresh=()=>check(Date.now()>=time*1000 && Date.now()-time*1000<=120000,'Review the transaction again.');
    return Object.freeze({
        txid,
        async submit(signal) {
            check(!used,'Submission already attempted. Look up the transaction.');
            used=true;fresh();
            const {read,abort,request}=context({...options,signal});
            await identity(read);
            const current=await readChain(source,{signal:abort,request,network:'test'});
            check(current.batch,'Reviewed outputs no longer available.');
            const totals=current.batch.totals(refs);
            check(totals.input===input && totals.fee===fee,'Reviewed input or fee changed.');
            await identity(read);
            const last=tip(await read('/rest/chaininfo'),'test');
            check(last[0]===current.tip && last[1]===current.bestBlock,'Chain changed before submission. Refresh and review.');
            fresh();abort.throwIfAborted();
            // After POST starts the outcome may be unknown, even on timeout.
            try {
                const res=await request('/rest/tx/send',{method:'POST',credentials:'omit',
                    cache:'no-store',redirect:'error',signal:abort,
                    headers:{'Content-Type':'application/json'},body:JSON.stringify({hex:raw})});
                check(res.ok && res.headers.get('content-type')?.split(';')[0].trim()==='application/json',
                    'Unexpected response.');
                const reader=res.body?.getReader();
                check(reader,'Missing response.');
                let n=0;const parts=[];
                try {
                    while(true){
                        const {value,done}=await reader.read();
                        if(done)break;
                        n+=value.length;check(n<=1024,'Submission response too large.');parts.push(value);
                    }
                }finally{await reader.cancel();reader.releaseLock();}
                const bytes=new Uint8Array(n);let offset=0;
                for(const part of parts){bytes.set(part,offset);offset+=part.length;}
                check(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))===txid,'Wrong transaction ID.');
                return {state:'accepted',txid};
            } catch {
                throw Error('Submission outcome unknown. Check the transaction ID before attempting another payment.');
            }
        }
    });
}
export async function readReceipt(txid,options) {
    check(validId(txid),'Enter a lowercase 64-character transaction ID.');
    const {read}=context(options);
    await identity(read);
    const before=tip(await read('/rest/chaininfo'),'test');
    const tx=await read('/rest/tx/'+txid,false,true);
    let result={state:'unknown',txid,confirmations:0};
    if(tx!==null) {
        check(tx?.txid===txid,'Transaction ID mismatch.');
        const raw=await read('/rest/tx/'+txid+'.hex',true);
        check(/^(?:[0-9a-fA-F]{2})+$/.test(raw) && digest(raw)===txid,'Transaction bytes mismatch.');
        const count=tx.confirmations ?? 0;
        check(Number.isSafeInteger(count) && count>=0 && count<=before[0]+1,'Invalid confirmation count.');
        result={state:'seen',txid,confirmations:0};
        if(count>0) {
            const height=before[0]-count+1;
            const block=await read('/rest/blockhashbyheight/'+height);
            const blockHash=block?.hash ?? block?.blockhash;
            check(validId(tx.blockhash) && blockHash===tx.blockhash &&
                (block?.height===undefined || block.height===height),
                'Transaction block is not verified at the reported height.');
            result={state:'confirmed',txid,confirmations:count,height};
        }
    }
    const after=tip(await read('/rest/chaininfo'),'test');
    check(String(before)===String(after),'Chain changed during status check. Try again.');
    return Object.freeze(result);
}
