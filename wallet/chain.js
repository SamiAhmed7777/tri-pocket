// Same-origin read-only TRI adapter. Node reports are not proofs of consensus,
// maturity, or spendability. Never send wallet material or signed transactions.
import { scriptFor } from './keys.js';
import { discover } from './spend.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { sha256 } from '@noble/hashes/sha256';

const MAX = 2222222000000;
const hash = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const int = (x,max=MAX) => Number.isSafeInteger(x) && x >= 0 && x <= max;
const fail = reason => { throw Error(reason); };
export const decimal = n => (BigInt(n)/1000000n).toString()+'.'+(BigInt(n)%1000000n).toString().padStart(6,'0');
export async function get(path,signal,request,raw=false,allowMissing=false) {
    const r = await request(path,{method:'GET',credentials:'omit',cache:'no-store',redirect:'error',signal});
    if (allowMissing && r.status===404) return null;
    if (!r.ok) fail('Chain service unavailable.');
    const type = r.headers.get('content-type')?.split(';')[0].trim();
    if (type !== (raw ? 'text/plain' : 'application/json')) fail('Unexpected chain response type.');
    const limit = raw ? 200002 : 524288;
    if (!r.body) fail('Missing chain response.');
    const reader = r.body.getReader();
    const decoder = new TextDecoder('utf-8',{fatal:true});
    let body='', total=0;
    try {
        while (true) {
            const {value,done}=await reader.read();
            if (done) break;
            total+=value.length;
            if (total > limit) fail('Chain response exceeds preview limit.');
            body+=decoder.decode(value,{stream:true});
        }
        body+=decoder.decode();
    } finally { await reader.cancel(); reader.releaseLock(); }
    return raw ? body.trim() : JSON.parse(body);
}
export function tip(x,network='main') {
    if (!x || x.chain!==network || !int(x.blocks,0xffffffff) || !x.blocks ||
        !hash(x.bestblockhash)) fail('Unexpected TRI chain identity.');
    return [x.blocks,x.bestblockhash];
}
function anchor(x,height) {
    if (!x || x.index_complete!==true || x.chain_tip!==height ||
        !int(x.index_height,height) || height-x.index_height>10 ||
        !int(x.balance) || !int(x.received,Number.MAX_SAFE_INTEGER) || x.received<x.balance)
        fail('Address index is incomplete or stale.');
    return [x.index_height,x.balance,x.received];
}
export async function readChain(address,{signal,request=fetch,network='main'}={}) {
    const mine=bytesToHex(scriptFor(address,network)); // validates the requested address
    const root='/rest/address/'+address;
    const timeout=AbortSignal.timeout(25000);
    const abort=signal ? AbortSignal.any([timeout,signal]) : timeout;
    const read=(path,raw=false)=>get(path,abort,request,raw);
    const before=tip(await read('/rest/chaininfo'),network);
    // Classic testnet's native index provides balance only, not TRI7's
    // independent index height. Report node evidence, never an index proof.
    const observe=x=>{
        if(network==='main') return anchor(x,before[0]);
        if (!x || !int(x.balance)) fail('Invalid classic testnet balance.');
        return [before[0],x.balance,null];
    };
    const first=observe(await read(root+'/balance'));
    const [utxos,history]=await Promise.all([read(root+'/utxos'),read(root+'/txids')]);
    if (!Array.isArray(history) || history.some(x=>!hash(x)) || new Set(history).size!==history.length ||
        !Array.isArray(utxos) || utxos.length>100) fail('Unsupported chain response.');
    const ids=new Set(history), selected=new Map(), parents=new Set();
    let sum=0;
    for (const u of utxos) {
        if (!u || u.address!==address || (network==='main' ? u.script!==mine : u.script!==undefined && u.script!==mine) || !hash(u.txid) ||
            !ids.has(u.txid) || !int(u.outputIndex,0xffffffff) || !int(u.satoshis) ||
            !u.satoshis || !int(u.height,first[0]) || !u.height)
            fail('Invalid or unconfirmed output.');
        const ref=u.txid+':'+u.outputIndex;
        if (selected.has(ref)) fail('Duplicate output.');
        sum+=u.satoshis;
        selected.set(ref,{amount:decimal(u.satoshis),confirmations:first[0]-u.height+1});
        parents.add(u.txid);
    }
    if (sum!==first[1]) fail('Reported balance and outputs differ.');
    if (parents.size>16) fail('Too many previous transactions for this preview.');
    const raws=await Promise.all([...parents].map(async txid=>{
        const raw=await read('/rest/tx/'+txid+'.hex',true);
        if (!/^(?:[0-9a-fA-F]{2})+$/.test(raw) ||
            bytesToHex(sha256(sha256(hexToBytes(raw))).reverse())!==txid)
            fail('Previous transaction hash mismatch.');
        return raw;
    }));
    const last=observe(await read(root+'/balance'));
    const after=tip(await read('/rest/chaininfo'),network);
    if (String(first)!==String(last) || String(before)!==String(after))
        fail('Chain changed during refresh. Try again.');
    const source=raws.length ? discover(address,raws,network) : null;
    const outputs=[];
    for (const [ref,item] of selected) {
        const match=source?.outputs.find(o=>o.ref===ref && o.amount===item.amount);
        if (!match) fail('Reported output does not match previous transaction.');
        outputs.push(Object.freeze({...match,confirmations:item.confirmations}));
    }
    const observed=Date.now();
    function fresh(refs) {
        if (Date.now()<observed || Date.now()-observed>60000) fail('Refresh chain view before signing.');
        if (!Array.isArray(refs) || refs.some(ref=>!selected.has(ref))) fail('Output absent from chain view.');
    }
    const batch=source ? Object.freeze({
        outputs:Object.freeze(outputs),
        totals(refs) { fresh(refs); return source.totals(refs); },
        review(leaf,refs,recipient,amount) {
            fresh(refs);
            const plan=source.review(leaf,refs,recipient,amount);
            return Object.freeze({...plan,sign(){ fresh(refs); return plan.sign(); }});
        }
    }) : undefined;
    return Object.freeze({balance:decimal(sum),height:first[0],tip:before[0],
        transactionCount:history.length,bestBlock:before[1],batch});
}
