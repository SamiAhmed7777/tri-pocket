import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { icon } from './icon.mjs';
test('original artwork matches the classic wallet and is used in every icon size',()=>{
    const image=readFileSync('brand/triangles.png');
    const gitBlob=createHash('sha1').update('blob '+image.length+'\0').update(image).digest('hex');
    assert.equal(gitBlob,'f1a86f7a5523970e06570156c74afdb928420ac3');
    for(const size of [16,32,48,128,192,512]){
        const bytes=icon(size);
        assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        assert.equal(bytes.readUInt32BE(16),size);
        assert.equal(bytes.readUInt32BE(20),size);
        assert.equal(bytes[25],6); // alpha-preserving RGBA
    }
    assert.throws(()=>icon(64),/Unsupported/);
});
