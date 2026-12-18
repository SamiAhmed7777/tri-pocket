// Public disposable synthetic fixtures. No transaction here is a native
// chain transaction; mock responses deliberately model classic REST shapes.
import { createHash } from 'node:crypto';
import { derive,scriptFor } from './keys.js';
export const words='abandon '.repeat(11)+'about';
const addressAt=index=>{const key=derive(words,'',1,index,'test');key.key.fill(0);return key.address;};
export const address=addressAt(0);
export const recipient=addressAt(1);
const script=Buffer.from(scriptFor(address,'test'));
const le=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const amount=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(n);return b;};
export const txhash=raw=>{const sha=x=>createHash('sha256').update(x).digest();return sha(sha(Buffer.from(raw,'hex'))).reverse().toString('hex');};
export const previous=Buffer.concat([le(1),le(100000000),Buffer.of(1),Buffer.alloc(32,1),le(0),
    Buffer.of(0),le(0xffffffff),Buffer.of(1),amount(1500000n),Buffer.of(25),script,le(0)]).toString('hex');
export const parent=txhash(previous);
export const root='/rest/address/'+address;
export const block='2'.repeat(64);
export function data(){
    return new Map([['/pocket-lab/identity',{network:'test',isolated:true,protocol:1}],
        ['/rest/chaininfo',{chain:'test',blocks:100,bestblockhash:'1'.repeat(64)}],
        [root+'/balance',{balance:1500000}],
        [root+'/utxos',[{address,height:90,outputIndex:0,satoshis:1500000,txid:parent}]],
        [root+'/txids',[parent]],['/rest/tx/'+parent+'.hex',previous]]);
}
