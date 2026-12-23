// Dedicated local test harness, not a hosted service. The operator must put
// the classic TESTNET daemon in an isolated network with disposable data.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { scriptFor } from './keys.js';

const files=new Map([['/index.html','text/html'],['/app.js','text/javascript'],
    ['/style.css','text/css'],['/brand.png','image/png'],['/pocket-gray-outline.png','image/png'],['/NOTICE.txt','text/plain'],
    ['/GUIDE.md','text/plain']]);
const limit=524288;
async function readBounded(body,max=limit){
    let bytes=0;const parts=[];
    for await(const item of body){
        const data=Buffer.from(item);bytes+=data.length;
        if(bytes>max)throw Error('Body exceeds local lab limit.');
        parts.push(data);
    }
    return Buffer.concat(parts);
}
function allowed(path) {
    if (path==='/rest/chaininfo'||/^\/rest\/tx\/[0-9a-f]{64}(?:\.hex)?$/.test(path)||
        /^\/rest\/blockhashbyheight\/(0|[1-9][0-9]{0,9})$/.test(path)) return true;
    const match=/^\/rest\/address\/([mn][1-9A-HJ-NP-Za-km-z]{25,34})\/(balance|utxos|txids)$/.exec(path);
    if (!match) return false;
    try { scriptFor(match[1],'test');return true; }catch{return false;}
}
export function createLabGateway({nodePort,isolated=false,request=fetch}){
    if(isolated!==true || !Number.isInteger(nodePort)||nodePort<1||nodePort>65535)
        throw Error('An explicitly isolated classic testnet on loopback is required.');
    const base='http://127.0.0.1:'+nodePort;
    async function upstream(path,body) {
        const response=await request(base+path,{method:body===undefined?'GET':'POST',
            redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000),
            ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body})});
        const type=response.headers.get('content-type')?.split(';')[0].trim();
        if(!['application/json','text/plain'].includes(type)||!response.body)
            throw Error('Unexpected daemon response.');
        return {status:response.status,type,bytes:await readBounded(response.body)};
    }
    async function verify() {
        const chain=await upstream('/rest/chaininfo');
        if(chain.status!==200||chain.type!=='application/json'||
            JSON.parse(chain.bytes).chain!=='test')throw Error('Upstream is not classic testnet.');
    }
    const server=createServer(async(req,res)=>{
        const origin='http://127.0.0.1:'+server.address().port;
        function reply(status,type,bytes){
            if(res.destroyed)return;
            res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store',
                'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
                'Cross-Origin-Resource-Policy':'same-origin',
                'X-Frame-Options':'DENY'}).end(bytes);
        }
        const reject=status=>reply(status,'application/json','{"error":"Local testnet gateway rejected request"}');
        try {
            if(req.headers.host!==new URL(origin).host || req.headers.origin && req.headers.origin!==origin)
                return reject(403);
            if(req.method==='GET'&&files.has(req.url)){
                return reply(200,files.get(req.url),readFileSync(new URL('../dist/wallet-testnet'+req.url,import.meta.url)));
            }
            if(req.method==='GET'&&req.url==='/pocket-lab/identity'){
                await verify();
                return reply(200,'application/json',JSON.stringify({network:'test',isolated:true,protocol:1}));
            }
            if(req.method==='GET'&&allowed(req.url)){
                await verify();
                const response=await upstream(req.url);
                return reply(response.status,response.type,response.bytes);
            }
            if(req.method==='POST'&&req.url==='/rest/tx/send'){
                if(req.headers.origin!==origin||req.headers['sec-fetch-site']!=='same-origin'||
                    req.headers['content-type']!=='application/json')return reject(403);
                const body=JSON.parse(await readBounded(req,201024));
                if(!body||Object.keys(body).length!==1||typeof body.hex!=='string'||
                    body.hex.length>200000||!/^(?:[0-9a-f]{2})+$/.test(body.hex))return reject(400);
                await verify();
                const response=await upstream('/rest/tx/send',JSON.stringify({hex:body.hex}));
                return reply(response.status,response.type,response.bytes);
            }
            return reject(404);
        }catch{return reject(503);}
    });
    server.requestTimeout=30000;
    return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
    if(process.argv.length!==4||process.argv[2]!=='--isolated-testnet')
        throw Error('Usage: node wallet/testnet-gateway.mjs --isolated-testnet <loopback daemon REST port>');
    const server=createLabGateway({nodePort:Number(process.argv[3]),isolated:true});
    server.listen(0,'127.0.0.1',()=>console.log('Disposable testnet lab: http://127.0.0.1:'+server.address().port+'/index.html'));
}
