// Local acceptance controller. Never connect to an existing daemon or wallet.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm, realpath, stat, readFile } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClassicOutpointReader } from './classic-relay.mjs';
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function assertLoopback(interfaces, names) {
    assert.deepEqual(names.sort(),['lo'],'Native acceptance requires a network namespace with only loopback.');
    const addresses = Object.entries(interfaces).flatMap(([name, items])=>items.map(item=>({name,...item})));
    assert(addresses.some(a=>a.name==='lo' && a.address==='127.0.0.1' && a.internal),'Loopback must be up.');
    assert(addresses.every(a=>a.name==='lo' && a.internal),'Refusing a non-loopback interface.');
}
async function assertIsolation() {
    let names, interfaces;
    try {
        names=(await readFile('/proc/net/dev','utf8')).split('\n').slice(2).filter(line=>line.includes(':')).map(line=>line.split(':')[0].trim());
        interfaces=networkInterfaces();
    } catch { throw Error('Cannot verify OS network isolation; refusing to start the native daemon.'); }
    assertLoopback(interfaces,names);
}
async function choosePort(){
    const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
    const port=server.address().port;await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));return port;
}
export function assertNode(info){
    assert.equal(info?.testnet,true,'Refusing a non-testnet daemon.');
    assert.equal(info?.connections,0,'Refusing a daemon with peers.');
}
// Fixed categories from the pinned Classic wallet; never emit the native text.
function fundingFailure(message){
    if(typeof message!=='string'||message.length>512)return 'wallet-error';
    switch(message.trim()){
        case 'Insufficient funds': return 'insufficient-funds';
        case 'Error: Transaction creation failed': return 'creation-failed';
        case 'Error: The transaction was rejected.  This might happen if some of the coins in your wallet were already spent, such as if you used a copy of wallet.dat and coins were spent in the copy but not marked as spent here.':
            return 'commit-rejected';
        case 'Error: Wallet locked, unable to create transaction':
        case 'Error: Wallet unlocked for staking only, unable to create transaction.': return 'wallet-unavailable';
        default: return /^Error: This transaction requires a transaction fee of at least [0-9.]+ because of its amount, complexity, or use of recently received funds$/.test(message.trim())?'fee-required':'wallet-error';
    }
}
// Use typed JSON-RPC rather than the standalone CLI's heuristic parsing:
// a valid hex txid beginning with 6e351... can overflow as a JSON number.
export function createFixtureRpc({port,password,request=fetch}){
    assert(Number.isInteger(port)&&port>0&&port<=65535);
    const authorization='Basic '+Buffer.from('lab:'+password).toString('base64');
    return async (method,...params)=>{
        const response=await request('http://127.0.0.1:'+port+'/',{
            method:'POST',redirect:'error',headers:{Authorization:authorization,'Content-Type':'application/json'},
            body:JSON.stringify({jsonrpc:'1.0',id:'pocket-fixture',method,params}),
            signal:AbortSignal.timeout(300000)
        });
        // Never print native messages, request parameters, auth, or response bodies.
        const name=typeof method==='string'&&/^[a-z0-9_]{1,64}$/.test(method)?method:'unknown';
        const status=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:'unknown';
        let payload;
        try{payload=await response.json();}catch{throw Error(`Native fixture RPC failed: ${name} (HTTP ${status}, invalid JSON)`);}
        if(!response.ok||payload?.id!=='pocket-fixture'||payload?.error!==null||!Object.hasOwn(payload,'result')){
            const code=payload?.id==='pocket-fixture'?payload?.error?.code:null;
            const detail=Number.isInteger(code)&&code>=-2147483648&&code<=2147483647?`, RPC ${code}`:'';
            const category=name==='sendtoaddress'&&code===-4?', '+fundingFailure(payload.error.message):'';
            throw Error(`Native fixture RPC failed: ${name} (HTTP ${status}${detail}${category})`);
        }
        return payload.result;
    };
}
export async function createNativeLab({daemon,cli}) {
    await assertIsolation();
    for(const binary of [daemon,cli]) {
        assert(typeof binary==='string' && isAbsolute(binary),'Set absolute TRI_TESTNET_DAEMON and TRI_TESTNET_CLI paths.');
        assert((await stat(await realpath(binary))).isFile(),'Expected a native executable file.');
    }
    const dir=await mkdtemp(join(tmpdir(),'tri-pocket-isolated-'));
    const conf=join(dir,'triangles.conf');
    const port=await choosePort();
    const password=randomBytes(32).toString('hex');
    await writeFile(join(dir,'.tri-isolated-testnet'),'TRI_ISOLATED_TESTNET_V1\n',{mode:0o600,flag:'wx'});
    await writeFile(conf,`rpcuser=lab\nrpcpassword=${password}\n`,{mode:0o600,flag:'wx'});
    const common=[`-datadir=${dir}`,`-conf=${conf}`,'-testnet=1','-isolatedtestnet=1',`-rpcport=${port}`];
    const flags=['-daemon=0','-server=1','-rpcbind=127.0.0.1','-notor=1','-recovery-mode=1','-i2p=0','-listen=0','-upnp=0','-nobootstrap=1','-snapshot=0','-staking=0','-keypool=50','-txindex=1','-noseedurl=1','-onionseed=0','-dnsseed=0','-rest=1','-restratelimit=0'];
    let child;
    const rpc=createFixtureRpc({port,password});
    async function guard(){await assertIsolation();assertNode(await rpc('getinfo'));const status=await rpc('testnetstatus');assert.equal(status?.isolated,true);assert.equal(status?.testnet,true);}
    async function start({index=true,outpointSnapshot=false}={}){
        await assertIsolation();assert(!child,'Daemon already running.');
        child=spawn(daemon,[...common,...flags,`-addressindex=${index?1:0}`,`-rpcoutpointsnapshot=${outpointSnapshot?1:0}`],{stdio:'ignore'});
        let spawnError;child.once('error',error=>{spawnError=error;});
        let ready=false;
        for(let attempt=0;attempt<120;attempt++){
            if(spawnError||child.exitCode!==null||child.signalCode!==null)throw Error('Native daemon failed to start.');
            try{assertNode(await rpc('getinfo'));ready=true;break;}catch(error){if(error instanceof assert.AssertionError)throw error;}
            await sleep(1000);
        }
        if(!ready)throw Error('Native daemon startup timed out.');
        await guard();
    }
    async function stop(){
        if(!child)return;
        const process=child;child=undefined;
        if(process.exitCode!==null||process.signalCode!==null||!process.pid)return;
        const done=once(process,'exit');
        try{await rpc('stop');}catch{process.kill('SIGTERM');}
        const clean=await Promise.race([done.then(()=>true),sleep(90000, false,{ref:false})]);
        if(!clean){process.kill('SIGKILL');await done;throw Error('Native daemon did not stop cleanly.');}
    }
    async function mine(count){
        await guard();assert(Number.isInteger(count)&&count>0&&count<=32,'Invalid mining count.');
        const before=await rpc('getblockcount');const blocks=await rpc('testnetgenerate',count);
        assert(Array.isArray(blocks)&&blocks.length===count&&blocks.every(hash),'Native test mining RPC did not return all block hashes.');
        assert.equal(await rpc('getblockcount'),before+count);assert.equal(await rpc('getblockhash',before+count),blocks.at(-1));
        await guard();return blocks;
    }
    async function fund(address,amount){
        await guard();assert(/^[mn][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address));assert(amount===1.5,'Only fixed disposable fixture amount permitted.');
        const validated=await rpc('validateaddress',address);assert.equal(validated.isvalid,true);
        const id=await rpc('sendtoaddress',address,amount);assert(hash(id));await mine(1);return id;
    }
    async function fork(depth){
        await guard();assert(Number.isInteger(depth)&&depth>0&&depth<=16,'Invalid fork depth.');
        const before=await rpc('getblockcount');const branch=await rpc('testnetfork',depth);
        assert(Array.isArray(branch)&&branch.length>=1&&branch.length<=depth+10&&branch.every(hash),'Invalid native fork evidence.');
        const height=before-depth+branch.length;assert.equal(await rpc('getblockcount'),height);assert.equal(await rpc('getblockhash',height),branch.at(-1));
        await guard();return branch;
    }
    async function readMainnetOutpoints(query) {
        await guard();
        // Test the unchanged production reader against genuine testnet evidence;
        // use the real private HTTP transport and never forge the chain field.
        return createClassicOutpointReader({port,username:'lab',password})(query);
    }
    async function close(){try{await stop();}finally{await rm(dir,{recursive:true,force:true});}}
    return {port,start,stop,close,guard,mine,fund,fork,rpc,readMainnetOutpoints};
}
