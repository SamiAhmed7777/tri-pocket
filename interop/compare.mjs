import {spawnSync} from 'node:child_process';
import {derive, generate} from '../wallet/keys.js';
import {generateMnemonic} from '@scure/bip39';
import {wordlist} from '@scure/bip39/wordlists/english';
import assert from 'node:assert/strict';

function run(file,input) {
    const result = spawnSync(file,[],{input,encoding:'utf8',timeout:10000});
    if (result.status !== 0) throw Error('Reference derivation failed in ' + file);
    return result.stdout.trim();
}
const binaries = ['./interop/classic','./interop/target/debug/pocket-interop'];
const examples = [generate(), ...binaries.map(file=>run(file,'generate\n'))];
for (const words of examples) assert.equal(words.split(' ').length,24);
for (const strength of [160,192,224]) examples.push(generateMnemonic(wordlist,strength));
examples.push('abandon '.repeat(11)+'about');
let checks = 0;
for (const words of examples) {
    for (const coin of [2223,2222]) {
        for (const [index,phrase] of [[0,''],[1,''],[2,'25th word']]) {
            const leaf = derive(words,phrase,coin,index);
            leaf.key.fill(0);
            const expected = Buffer.from(leaf.publicKey).toString('hex');
            for (const file of binaries) {
                const result = run(file,[words,phrase,coin,index,''].join('\n'));
                assert(result === expected,'Public key mismatch at ' + leaf.path);
                checks++;
            }
        }
    }
}
console.log(checks,'native comparisons passed across Pocket, classic and TRI7');
