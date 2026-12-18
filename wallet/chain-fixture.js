// Public synthetic vectors; never broadcast the signed result.
import { createHash } from 'node:crypto';
import { scriptFor } from './keys.js';
export const words='abandon '.repeat(11)+'about';
export const address='TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
export const recipient='TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy';
const script=Buffer.from(scriptFor(address));
const sha=x=>createHash('sha256').update(x).digest();
const le=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const amount=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(n);return b;};
const raw=Buffer.concat([le(1),le(100000000),Buffer.of(1),Buffer.alloc(32,1),le(0),
    Buffer.of(0),le(0xffffffff),Buffer.of(2),amount(1500000n),Buffer.of(25),script,
    amount(2500000n),Buffer.of(25),script,le(0)]);
export const txid=sha(sha(raw)).reverse().toString('hex');
export function fixture() {
    const base='/rest/address/'+address;
    return new Map([
        ['/rest/chaininfo',{chain:'main',blocks:100,bestblockhash:'1'.repeat(64)}],
        [base+'/balance',{balance:1500000,received:4000000,chain_tip:100,index_height:98,index_complete:true}],
        [base+'/utxos',[{address,height:90,outputIndex:0,satoshis:1500000,script:script.toString('hex'),txid}]],
        [base+'/txids',[txid]],
        ['/rest/tx/'+txid+'.hex',raw.toString('hex')]
    ]);
}
