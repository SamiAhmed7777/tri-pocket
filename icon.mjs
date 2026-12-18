// Rasterize the Pocket triangle locally, without remote assets or image tooling.
import { deflateSync, crc32 } from 'node:zlib';
function word(n) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(n);
    return bytes;
}
function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([word(data.length), body, word(crc32(body))]);
}
export function icon(size) {
    const pixels = Buffer.alloc(size * (size * 3 + 1));
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const u = Math.abs((x + .5) / size - .5);
            const v = (y + .5) / size;
            const inside = (top, base) => v <= base && u <= (v - top) * .57;
            const edge = inside(.112,.796) && !inside(.248,.727);
            const core = inside(.413,.656);
            pixels.set(edge ? [116,241,205] : core ? [156,140,255] : [16,20,41],
                y * (size * 3 + 1) + 1 + x * 3);
        }
    }
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
        chunk('IHDR',Buffer.concat([word(size),word(size),Buffer.from([8,2,0,0,0])])),
        chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
