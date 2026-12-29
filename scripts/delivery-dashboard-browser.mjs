// Run only with the disposable auth database created by delivery-panel.integration.test.mjs.
import { createServer as viteServer } from 'vite';
import { createServer,request } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync,realpathSync,rmSync } from 'node:fs';
import { join,dirname } from 'node:path';
import assert from 'node:assert/strict';

export async function checkDashboard(pipe,admin) {
  const host='127.0.0.1';
  const base=realpathSync('node_modules/.cache');
  const profile=mkdtempSync(join(base,'dashboard-check-'));
  let vite;
  const backend=createServer(async(req,res)=>{
    const reject=()=>res.writeHead(403).end();
    if(req.method==='GET' && req.url==='/api/auth/me') {
      res.writeHead(200,{'content-type':'application/json','set-cookie':'pdv_session='+admin+'; HttpOnly; Path=/api; SameSite=Strict'});
      return res.end(JSON.stringify({user:{id:'a',name:'TESTE',role:'admin'}}));
    }
    if(req.method==='GET' && ['/api/products','/api/categories','/api/sales'].includes(req.url)) {
      res.writeHead(200,{'content-type':'application/json'});
      return res.end('[]');
    }
    if(req.method!=='POST'||req.url!=='/api/delivery/integration-test') return reject();
    let body='';
    for await(const chunk of req) body+=chunk;
    if(body!==JSON.stringify({action:'channels'})) return reject();
    const upstream=request({socketPath:pipe,path:req.url,method:'POST',headers:{...req.headers,host:'localhost:3000'}},reply=>{
      res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
    });
    upstream.on('error',reject);
    upstream.end(body);
  });
  try {
    await new Promise(resolve=>backend.listen(0,host,resolve));
    process.env.VITE_EMPORIO_DELIVERY_DEV='1';
    vite=await viteServer({envFile:false,logLevel:'error',server:{host,port:8080,strictPort:true,hmr:false,
      proxy:{'/api':{target:'http://127.0.0.1:'+backend.address().port}},
      headers:{'Content-Security-Policy':"default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'"}}});
    await vite.listen();
    const {stdout}=await promisify(execFile)('C:/Program Files/Google/Chrome/Application/chrome.exe',[
      '--headless=new','--no-first-run','--disable-background-networking','--disable-sync','--disable-extensions',
      '--disable-component-update','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--user-data-dir='+profile,'--virtual-time-budget=30000','--dump-dom','http://127.0.0.1:8080/admin'
    ],{windowsHide:true,timeout:90000,maxBuffer:8000000}).catch(()=>{throw Error('Chrome check failed')});
    const text=stdout.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    const i=text.indexOf('Vendas por canal');
    console.log('Chrome /admin',i<0?'missing section':text.slice(i,i+570));
    for(const s of ['Total de Produtos','HOMOLOGAÇÃO','Balcão','Sem identificação de canal','Delivery','Vendas Recentes'])
      assert.ok(text.includes(s),s);
  } finally {
    await vite?.close();
    backend.close();
    if(dirname(realpathSync(profile))===base && profile.startsWith(join(base,'dashboard-check-')))
      rmSync(profile,{recursive:true,maxRetries:4});
  }
}
