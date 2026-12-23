// Opt-in native acceptance; never part of mock/synthetic preview tests.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createNativeLab } from './native-lab.mjs';
import { createLabGateway } from './testnet-gateway.mjs';
import { derive, generate, scriptFor } from './keys.js';
import { discover } from './spend.js';
const hash = bytes => createHash('sha256').update(bytes).digest();
const txid = hex => hash(hash(Buffer.from(hex,'hex'))).reverse().toString('hex');
const validId = /^[0-9a-f]{64}$/;
const password=randomBytes(24).toString('hex');
const lab=await createNativeLab({daemon:process.env.TRI_TESTNET_DAEMON,cli:process.env.TRI_TESTNET_CLI});
let browser,gateway;
try {
    // No native acceptance unless the build-only RPC and isolated identity work.
    await lab.start({outpointSnapshot:true});await lab.guard();
    assert.equal(await lab.rpc('getblockcount'),0,'Expected a brand-new chain.');
    const version=(await lab.rpc('getinfo')).version;
    await lab.mine(24); // Native testnet coinbase maturity is ten blocks.
    assert((await lab.rpc('getbalance'))>=2,'Native coinbase did not mature.');
    const words=generate(), leaf=derive(words,'',1,0,'test'), recipientLeaf=derive(words,'',1,1,'test');
    const address=leaf.address,recipient=recipientLeaf.address;
    leaf.key.fill(0);recipientLeaf.key.fill(0);
    const funding=await lab.fund(address,1.5);
    gateway=createLabGateway({nodePort:lab.port,isolated:true});gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
    const origin='http://127.0.0.1:'+gateway.address().port;
    const get=async path=>{const response=await fetch(origin+path);assert.equal(response.status,200);return response.json();};
    async function balance(a){return (await get('/rest/address/'+a+'/balance')).balance;}
    assert.equal(await balance(address),1500000);
    for(const dir of ['wallet','wallet-connected']){
        const code=readFileSync('dist/'+dir+'/app.js','utf8');
        assert(!code.includes('/rest/tx/send'));assert(!code.includes('/pocket-lab/identity'));
        assert(!code.includes('getoutpointsnapshot'));
    }
    browser=await chromium.launch(process.env.TRI_CHROME?{executablePath:process.env.TRI_CHROME,args:['--disable-gpu']}:{channel:'chrome'});
    const page=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(15000);const errors=[];let posts=0;
    page.on('pageerror',()=>errors.push('browser error'));
    page.on('request',r=>{if(new URL(r.url()).origin!==origin)errors.push('remote request');if(r.method()==='POST'&&r.url()===origin+'/rest/tx/send')posts++;});
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin+'/index.html');await page.click('#restore');await page.fill('#seed',words);await page.fill('#expected',address);
    await page.fill('#password',password);await page.fill('#repeat',password);await page.click('#save');
    async function unlock(){await page.fill('#unlockPassword',password);await page.click('#unlock');await page.getByText(address,{exact:true}).waitFor();}
    await unlock();await page.click('#refreshChain');await page.getByText(/1\.500000 TRI reported/).waitFor();await page.click('#sendTab');
    assert(await page.isHidden('#practice'));assert(await page.isHidden('#scan'));
    await page.locator('#coins input').check();await page.fill('#destination',recipient);await page.fill('#amount','1.25');
    await page.click('#review');await page.getByText(/Change 0\.249900/).waitFor();await page.click('#sign');
    await page.getByText('Signed only. Not submitted.').waitFor();assert.equal(posts,0);
    const id=await page.inputValue('#receiptInput');assert(validId.test(id));
    const signed=await page.inputValue('#hex');assert.equal(txid(signed),id);
    const fundedTx=await lab.rpc('getrawtransaction',funding,1);
    const fundedOutput=fundedTx.vout.find(out=>out.scriptPubKey.addresses?.includes(address));
    assert(fundedOutput);
    const outpoint=funding+':'+fundedOutput.n;
    const bestBlock=await lab.rpc('getbestblockhash'),txBytes=signed.length/2;
    const snapshot=()=>lab.rpc('getoutpointsnapshot',[outpoint],txBytes,bestBlock);
    const quote=await snapshot();
    assert.deepEqual(quote,{chain:'test',bestBlock,minFeeAtoms:'100',inputs:[{
        outpoint,script:Buffer.from(scriptFor(address,'test')).toString('hex'),atoms:'1500000',
        unspent:true,pendingSpend:false,coinbase:false,coinstake:false,confirmations:1
    }]});
    await assert.rejects(lab.readMainnetOutpoints({outpoints:[outpoint],txBytes,bestBlock}),
        /Classic did not verify the reviewed inputs/);
    assert.equal(posts,0,'The operator reader must not relay testnet bytes.');
    await page.click('#submitTx');await page.getByText(/Testnet node accepted/).waitFor();assert.equal(posts,1);
    assert.equal((await snapshot()).inputs[0].pendingSpend,true);
    console.log('PASS: Pocket checked exact native testnet input and fee, refused it in the mainnet reader, and observed its pending spend');
    assert(await page.isHidden('#submitTx'));assert.equal(await page.inputValue('#hex'),'');
    await page.click('#checkReceipt');await page.getByText(/No verified block confirmation/).waitFor();
    const submitted=await lab.rpc('getrawtransaction',id,1);assert.equal(submitted.txid,id);assert.equal(submitted.hex,signed);
    assert.equal(submitted.vin.length,1);assert.equal(submitted.vin[0].txid,funding);
    const value=(target)=>submitted.vout.filter(out=>out.scriptPubKey.addresses?.includes(target)).reduce((sum,out)=>sum+Math.round(out.value*1e6),0);
    assert.equal(submitted.vout.length,2);assert.equal(value(recipient),1250000);assert.equal(value(address),249900);assert.equal(1500000-value(recipient)-value(address),100);
    const inclusion=(await lab.mine(1))[0];await lab.mine(2);
    await assert.rejects(lab.rpc('getoutpointsnapshot',[outpoint],txBytes,await lab.rpc('getbestblockhash')),
        /Native fixture RPC failed/);
    const settled=await lab.rpc('getrawtransaction',id,1);assert.equal(settled.blockhash,inclusion);assert.equal(settled.confirmations,3);
    await page.click('#checkReceipt');await page.getByText(/3 testnet node-reported confirmation/).waitFor();
    assert.equal(await balance(recipient),1250000);assert.equal(await balance(address),249900);
    // Native daemon outage then restart; same browser origin retains only encrypted vault.
    await lab.stop();await page.click('#checkReceipt');await page.getByText(/Status unavailable/).waitFor();assert.equal(posts,1);
    await lab.start();await page.reload();await unlock();await page.click('#sendTab');await page.fill('#receiptInput',id);
    await page.click('#checkReceipt');await page.getByText(/3 testnet node-reported confirmation/).waitFor();
    // Stale-input guard: sign a second transaction in the browser, then spend that
    // exact output through the independent local wallet module and mine it first.
    await page.click('#receiveTab');await page.click('#refreshChain');await page.getByText(/0\.249900 TRI reported/).waitFor();await page.click('#sendTab');
    await page.locator('#coins input').check();await page.fill('#destination',recipient);await page.fill('#amount','0.1');await page.click('#review');await page.click('#sign');
    await page.getByText('Signed only. Not submitted.').waitFor();
    const stale=await page.inputValue('#receiptInput');
    const alternateLeaf=derive(words,'',1,0,'test');
    let alternative;
    try {
        const batch=discover(address,[submitted.hex],'test');assert.equal(batch.outputs.length,1);
        alternative=batch.review(alternateLeaf,[batch.outputs[0].ref],recipient,'0.11').sign();
    } finally {alternateLeaf.key.fill(0);}
    assert.notEqual(alternative.txid,stale);assert.equal(await lab.rpc('sendrawtransaction',alternative.raw),alternative.txid);
    await lab.mine(1);await page.click('#submitTx');
    await page.getByText(/Reviewed outputs no longer available|Output absent from chain view|Reviewed input or fee changed/).waitFor();assert.equal(posts,1,'Stale payment must not POST.');
    assert(await page.isHidden('#submitTx'));
    // Mine an accepted competing branch and prove canonical removal.
    const before=await lab.rpc('getblockcount'),height=before-3;
    assert.equal(await lab.rpc('getblockhash',height),inclusion);
    const branch=await lab.fork(4);assert.notEqual(await lab.rpc('getblockhash',height),inclusion,'Native fork did not replace the containing block.');assert.equal(await lab.rpc('getblockhash',height),branch[0]);
    await page.fill('#receiptInput',id);await page.click('#checkReceipt');
    await page.getByText(/No verified block confirmation|Unknown to testnet node/).waitFor();assert.equal(posts,1);
    // Actual daemon with its address index disabled: the browser cannot offer inputs.
    await lab.stop();await lab.start({index:false});
    assert.equal((await fetch(origin+'/rest/address/'+address+'/balance')).status,503);
    await page.click('#receiveTab');await page.click('#refreshChain');await page.getByText(/Chain view unavailable/).waitFor();
    await page.click('#sendTab');assert.equal(await page.locator('#coins input').count(),0);assert.equal(posts,1);
    assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360);
    console.log(JSON.stringify({mode:'native-isolated-testnet',daemonVersion:version,fundingTxid:funding,paymentTxid:id,includingBlock:inclusion,checks:['funded browser payment','exact txid and native outputs/fee','three confirmations','daemon outage/restart','vault reopening','stale input no relay','competing branch/receipt reduction','native address index unavailable','no mainnet relay or remote browser requests']}));
}finally{await browser?.close();if(gateway)await new Promise(resolve=>gateway.close(resolve));await lab.close();}
