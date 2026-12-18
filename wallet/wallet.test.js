import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, ECDH, verify } from 'node:crypto';
import { derive, generate, seal, unlock } from './keys.js';
import { review } from './spend.js';
const words = 'abandon '.repeat(11)+'about';
const pass = 'public test vault only';
const addr = 'TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6';
const dest = 'TDrHzzu8pwHh1i4p2UwCFcQi3ktsBXpDDy';
const script = '76a914e52ad667f06016fd1e318eb99fed679aacbe300f88ac';
const raw = '0100000000e1f50501'+'55'.repeat(32)+'0000000000ffffffff0140420f000000000019'+script+'00000000';

test('new 24-word vault round trip and authenticated tamper rejection', async () => {
    const fresh = generate();
    assert.equal(fresh.split(' ').length,24);
    assert.notEqual(fresh,generate());
    const a = derive(fresh,'',2223,0);
    const vault = await seal(fresh,'',2223,0,a.address,pass);
    const b = await unlock(structuredClone(vault),pass,'');
    assert.equal(b.address,a.address);
    a.key.fill(0); b.key.fill(0);
    await assert.rejects(unlock(vault,pass+'x',''));
    vault.data[0] ^= 1;
    await assert.rejects(unlock(vault,pass,''));
});

test('Pocket wallet matches TRI7 and rejects wrong passphrase, checksum, path or index', async () => {
    const vectors = [[2223,addr,'TBJZfB8YUHdo1iXSa1TRtoycL8rHAmiUPk','TVV38ypCEuAZVcvbE3WFMgKcqdUxAzSnVr'],
        [2222,dest,'TTnL9domAvoj5jbEdFdWegx3J9GpguXeKs','TSp4ApzLKoZ3SdHCHT6nTL6WP4Nhxdnpds']];
    for (const [coin,...addresses] of vectors) {
        for (const [index,address] of addresses.entries())
            assert.equal(derive(words,index === 2 ? '25th word' : '',coin,index).address,address);
    }
    const vault = await seal(words,'25th word',2222,2,vectors[1][3],pass);
    assert.equal((await unlock(vault,pass,'25th word')).address,vectors[1][3]);
    await assert.rejects(unlock(vault,pass,''));
    await assert.rejects(unlock(vault,pass,'',0));
    await assert.rejects(unlock(vault,pass,'25th word',-1));
    const alternate = await unlock(vault,pass,'25th word',1);
    assert.equal(alternate.path, "m/44'/2222'/0'/0/1");
    alternate.key.fill(0);
    await assert.rejects(seal(words,'',2222,0,addr,pass),/mismatch/);
    await assert.rejects(seal(words,'',2223,1,addr,pass),/mismatch/);
    assert.throws(() => derive(words.replace('about','abandon'),'',2223,0));
    assert.throws(() => derive(words,'',1,0));
    assert.throws(() => derive(words,'',2223,-1));
});

test('independent Node OpenSSL verification of TRI timestamped SIGHASH_ALL and change', () => {
    const leaf = derive(words,'',2223,0);
    const plan = review(leaf,raw,0,dest,'0.5');
    assert.equal(plan.change,'0.499900');
    const {raw:encoded,txid} = plan.sign();
    const tx = Buffer.from(encoded,'hex');
    const sha = bytes => createHash('sha256').update(bytes).digest();
    assert.equal(tx.readUInt32LE(),1);
    assert.equal(tx.readUInt32LE(4),plan.time);
    assert.equal(tx[8],1);
    assert.deepEqual(tx.subarray(9,41),sha(sha(Buffer.from(raw,'hex'))));
    assert.equal(tx.readUInt32LE(41),0);
    const end = 46+tx[45];
    assert.equal(tx[46+tx[46]],1);
    const der = tx.subarray(47,46+tx[46]);
    const pub = tx.subarray(end-33,end);
    assert.equal(tx[end-34],33);
    assert.deepEqual(pub,Buffer.from(leaf.publicKey));
    const spki = Buffer.concat([Buffer.from('3056301006072a8648ce3d020106052b8104000a034200','hex'),
        ECDH.convertKey(pub,'secp256k1',undefined,undefined,'uncompressed')]);
    const key = createPublicKey({key:spki,type:'spki',format:'der'});
    const preimage = Buffer.concat([tx.subarray(0,45),Buffer.from('19'+script,'hex'),
        tx.subarray(end),Buffer.from('01000000','hex')]);
    assert(verify('sha256',sha(preimage),key,der));
    preimage[4] ^= 1;
    assert(!verify('sha256',sha(preimage),key,der));
    assert.equal(tx[end+4],2);
    assert.equal(tx.readBigUInt64LE(end+5),500000n);
    assert.equal(tx.readBigUInt64LE(end+39),499900n);
    assert.equal(tx.subarray(end+48,end+73).toString('hex'),script);
    assert.equal(tx.readUInt32LE(end+73),0);
    assert.equal(tx.length,end+77);
    assert.equal(txid,sha(sha(tx)).reverse().toString('hex'));
    assert.throws(() => plan.sign());
});

test('previous-output and amount failures cannot be signed', () => {
    const leaf = derive(words,'',2223,0);
    for (const bad of ['',raw+'00',raw.slice(0,-2),raw.replace(script,'00'.repeat(25)),
        raw.replace('00e1f505','ffffffff'),raw.replace('01000000','02000000')])
        assert.throws(() => review(leaf,bad,0,dest,'0.5'));
    for (const amount of ['0','0.0000001','1e-4','1','-1'])
        assert.throws(() => review(leaf,raw,0,dest,amount));
    assert.throws(() => review(leaf,raw,1,dest,'0.5'));
    assert.throws(() => review(leaf,raw,0,addr,'0.5'));
    assert.equal(review(leaf,raw,0,dest,'0.9999').change,'0.000000');
});
