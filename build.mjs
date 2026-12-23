import { icon } from './icon.mjs';
import { cpSync } from 'node:fs';
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

mkdirSync('dist/extension', { recursive: true });
const { metafile } = await build({
    entryPoints: ['app.js'], outfile: 'dist/extension/app.js',
    bundle: true, minify: true, metafile: true, platform: 'browser'
});
const read = path => readFileSync(path, 'utf8');
const html = read('index.html');
const css = read('style.css');
const js = read('dist/extension/app.js');
writeFileSync('dist/extension/index.html', html);
const brand = readFileSync('brand/triangles.png');
writeFileSync('dist/extension/brand.png', brand);
const lockup = readFileSync('brand/pocket-gray-outline.png');
writeFileSync('dist/extension/pocket-gray-outline.png', lockup);
writeFileSync('dist/extension/style.css', css + '\nbody { width: 380px }\n');
const icons = {};
for (const size of [16, 32, 48, 128]) {
    icons[size] = 'icon-' + size + '.png';
    writeFileSync('dist/extension/' + icons[size], icon(size));
}
const manifest = {
    icons,
    manifest_version: 3, name: 'TRI Pocket Preview', version: '0.3.0', minimum_chrome_version: '106',
    action: { default_popup: 'index.html' }
};
writeFileSync('dist/extension/manifest.json', JSON.stringify(manifest, null, 2));

const hash = value => "'sha256-" + createHash('sha256').update(value).digest('base64') + "'";
writeFileSync('dist/TRI-Pocket.html', html
    .replace("img-src 'self'", 'img-src data:')
    .replace('src="brand.png"', 'src="data:image/png;base64,'+brand.toString('base64')+'"')
    .replace('src="pocket-gray-outline.png"', 'src="data:image/png;base64,'+lockup.toString('base64')+'"')
    .replace("style-src 'self'", 'style-src ' + hash(css))
    .replace("script-src 'self'", 'script-src ' + hash(js))
    .replace('<link rel="stylesheet" href="style.css">', () => '<style>' + css + '</style>')
    .replace('<script src="app.js" defer></script>', '')
    .replace('</body>', () => '<script>' + js + '</script></body>'));

const packages = new Set(Object.keys(metafile.inputs)
    .filter(path => path.includes('node_modules/'))
    .map(path => path.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/)[1]));
let notices = '';
for (const name of packages) {
    const dir = 'node_modules/' + name;
    notices += name + '\n' + read(dir + '/' + readdirSync(dir).find(file => /^license(\.md)?$/i.test(file))) + '\n';
}
writeFileSync('dist/extension/NOTICE.txt', notices);

mkdirSync('dist/connect', { recursive: true });
for (const file of ['index.html','style.css','app.js','NOTICE.txt','brand.png','pocket-gray-outline.png',...Object.values(icons)])
    cpSync('dist/extension/' + file, 'dist/connect/' + file);
writeFileSync('dist/connect/manifest.json', JSON.stringify({
    ...manifest, name: 'TRI Pocket Connect Preview', permissions: ['activeTab', 'scripting']
}, null, 2));

const web = 'dist/web/';
mkdirSync(web, { recursive: true });
const webIcons = [192,512].map(size => {
    const src = 'icon-' + size + '.png';
    writeFileSync(web + src, icon(size));
    return { src, sizes: size + 'x' + size, type: 'image/png' };
});
writeFileSync(web + 'manifest.webmanifest', JSON.stringify({
    name: 'TRI Pocket Preview', short_name: 'TRI Pocket', id: './',
    start_url: './index.html', scope: './', display: 'standalone',
    theme_color: '#101429', background_color: '#101429', icons: webIcons
}, null, 2));
writeFileSync(web + 'index.html', html
    .replace("default-src 'none';", "default-src 'none'; worker-src 'self'; manifest-src 'self';")
    .replace('</head>', '<link rel="manifest" href="manifest.webmanifest">\n' +
        '<link rel="apple-touch-icon" href="icon-192.png">\n<script src="offline.js" defer></script></head>')
    .replace('</header>', '</header><p id="offline" role="status">Preparing offline access…</p>'));
writeFileSync(web + 'brand.png', brand);
writeFileSync(web + 'pocket-gray-outline.png', lockup);
writeFileSync(web + 'style.css', css);
writeFileSync(web + 'app.js', js);
writeFileSync(web + 'NOTICE.txt', notices);
cpSync('offline.js', web + 'offline.js');
const files = ['index.html','style.css','app.js','offline.js','NOTICE.txt',
    'manifest.webmanifest','brand.png','pocket-gray-outline.png', ...webIcons.map(i => i.src)];
const worker = read('sw.js');
const digest = createHash('sha256').update(worker);
for (const file of files) digest.update(file).update(readFileSync(web + file));
writeFileSync(web + 'sw.js', 'const VERSION = "' + digest.digest('hex') +
    '", FILES = ' + JSON.stringify(files) + ';\n' + worker);
cpSync('LICENSE','dist/LICENSE');

// Separate origin and bundle for key handling. No bridge to Pocket Connect.
const signer = 'dist/wallet/';
mkdirSync(signer, {recursive:true});
const built = await build({entryPoints:['wallet/app.js'],outfile:signer+'app.js',
    bundle:true, minify:true, platform:'browser', metafile:true, define:{__TRI_CONNECTED__:'false',__TRI_TESTNET__:'false'}});
const libs = new Set(Object.keys(built.metafile.inputs)
    .filter(path => path.startsWith('node_modules/'))
    .map(path => path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)[1]));
let licenses = read('LICENSE');
for (const name of libs) {
    const dir = 'node_modules/' + name;
    licenses += '\n' + name + '\n' + read(dir + '/' +
        readdirSync(dir).find(file => /^license(\.md)?$/i.test(file)));
}
writeFileSync(signer+'NOTICE.txt',licenses);
for (const item of webIcons) cpSync(web+item.src,signer+item.src);
cpSync('offline.js',signer+'offline.js');
cpSync('wallet/index.html',signer+'index.html');
writeFileSync(signer+'brand.png',brand);
writeFileSync(signer+'pocket-gray-outline.png',lockup);
writeFileSync(signer+'style.css',css+'\n'+read('wallet/style.css'));
writeFileSync(signer+'manifest.webmanifest',JSON.stringify({
    ...JSON.parse(read(web+'manifest.webmanifest')),
    name:'TRI Pocket Offline Wallet Lab', short_name:'TRI Wallet Lab'
},null,2));
const signerDigest = createHash('sha256').update(worker);
for (const file of files) signerDigest.update(file).update(readFileSync(signer + file));
writeFileSync(signer+'sw.js','const VERSION = "' + signerDigest.digest('hex') +
    '", FILES = ' + JSON.stringify(files) + ';\n' + worker);
cpSync('wallet/GUIDE.md', signer+'GUIDE.md');

// Explicitly separate experimental connected build. A dedicated origin must
// serve only the narrowly scoped public GET routes; do not expose wallet RPC.
const connected = 'dist/wallet-connected/';
cpSync(signer,connected,{recursive:true});
await build({entryPoints:['wallet/app.js'],outfile:connected+'app.js',
    bundle:true,minify:true,platform:'browser',define:{__TRI_CONNECTED__:'true',__TRI_TESTNET__:'false'}});
writeFileSync(connected+'index.html',read(signer+'index.html')
    .replace("connect-src 'none'","connect-src 'self'")
    .replace('Offline wallet','Connected wallet preview')
    .replace('OFFLINE LAB','CONNECTED LAB')
    .replace('Your offline wallet','Your connected wallet preview')
    .replace('Offline · No chain data','Same-origin reported chain data'));
writeFileSync(connected+'manifest.webmanifest',JSON.stringify({
    ...JSON.parse(read(signer+'manifest.webmanifest')),
    name:'TRI Pocket Connected Wallet Lab', short_name:'TRI Connected'
},null,2));
const connectedDigest=createHash('sha256').update(worker);
for (const file of files) connectedDigest.update(file).update(readFileSync(connected+file));
writeFileSync(connected+'sw.js','const VERSION = "'+connectedDigest.digest('hex')+
    '", FILES = '+JSON.stringify(files)+';\n'+worker);

// Disposable testnet-only build; intentionally no service worker or PWA.
const lab='dist/wallet-testnet/';
mkdirSync(lab,{recursive:true});
for(const file of ['NOTICE.txt','brand.png','pocket-gray-outline.png','style.css']) cpSync(signer+file,lab+file);
await build({entryPoints:['wallet/app.js'],outfile:lab+'app.js',bundle:true,minify:true,
    platform:'browser',define:{__TRI_CONNECTED__:'true',__TRI_TESTNET__:'true'}});
writeFileSync(lab+'index.html',read(signer+'index.html')
    .replace("connect-src 'none'","connect-src 'self'")
    .replace("manifest-src 'self'; worker-src 'self';","manifest-src 'none'; worker-src 'none';")
    .replace('Offline wallet','Testnet-only wallet lab')
    .replace('OFFLINE LAB','TESTNET ONLY')
    .replace('<link rel="manifest" href="manifest.webmanifest">','')
    .replace('<link rel="apple-touch-icon" href="icon-192.png">','')
    .replace('<script defer src="offline.js"></script>','')
    .replace('<p id="offline" role="status">Preparing offline access…</p>','')
    .replace('Experimental mainnet-format signer. Use disposable wallets only. Never enter an existing funded seed or send funds here.',
        'Isolated TRI testnet only. Create a new disposable seed. Never enter a real wallet seed or use real funds.')
    .replace('Your offline wallet','Your disposable testnet wallet')
    .replace('<option value="2223">Current · 2223</option><option value="2222">Legacy · 2222</option>','<option value="1">Testnet lab · 1</option>')
    .replace('Offline · No chain data','Node-reported testnet data')
    .replace('<label>Request amount in TRI','<label hidden>Request amount in TRI')
    .replace('id="makeLink"','id="makeLink" hidden')
    .replace('id="practice"','id="practice" hidden')
    .replace('<p>Paste previous TRI transactions, one hex string per line. Only matching outputs are shown. Check that they are mature and unspent separately.</p>','<p>Refresh chain view to discover testnet outputs. Check maturity separately.</p>')
    .replace('<label>Raw transactions','<label hidden>Raw transactions')
    .replace('id="scan"','id="scan" hidden')
    .replace('<label>TRI Pay link','<label hidden>TRI Pay link')
    .replace('id="applyLink"','id="applyLink" hidden')
    .replace('placeholder="T…"','placeholder="m… or n…"')
    .replace('Signing authorizes a real spend if this input exists. Anyone with the signed hex can relay it.',
        'Signing prepares a testnet payment. Submit only after reviewing the recipient, amount and fee.'));
cpSync('wallet/GUIDE.md',lab+'GUIDE.md');
