// Use the historical TRI artwork, vendored from the classic wallet.
// Resized images are checked in: the offline build needs no image tools.
import { readFileSync } from 'node:fs';
export function icon(size) {
    if (![16,32,48,128,192,512].includes(size)) throw Error('Unsupported icon size.');
    return readFileSync(new URL('./brand/icon-'+size+'.png',import.meta.url));
}
