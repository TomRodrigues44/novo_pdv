// Run only with the disposable auth database created by delivery-panel.integration.test.mjs.
import { createServer as viteServer } from 'vite';
import { createServer,request } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync,realpathSync,rmSync } from 'node:fs';
import { join,dirname } from 'node:path';
import assert from 'node:assert/strict';

export async function checkDashboard(pipe,admin,stage4) {
  const host='127.0.0.1';
  const cancel=stage4?.cancel;
  const port=cancel ? 8185 : stage4 ? 8184 : 8080;
  const base=realpathSync('node_modules/.cache');
  const profile=mkdtempSync(join(base,'dashboard-check-'));
  let vite;
  const backend=createServer(async(req,res)=>{
    const reject=()=>res.writeHead(403).end();
    if(req.method==='GET' && req.url==='/api/auth/me') {
      res.writeHead(200,{'content-type':'application/json','set-cookie':'pdv_session='+admin+'; HttpOnly; Path=/api; SameSite=Strict'});
      return res.end(JSON.stringify({user:{id:'a',name:'TESTE',role:'admin'}}));
    }
    if(stage4) {
      if(req.headers.cookie!=='pdv_session='+admin) return reject();
      if(cancel){
        const reply=(data,code=200)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(data));};
        if(req.method==='GET' && req.url==='/api/delivery/orders'){
          const data=await cancel.get('orders');
          return reply({...data,orders:data.orders.filter(o=>o.id===cancel.id)});
        }
        if(req.method==='GET' && req.url==='/api/delivery/summary')return reply(await cancel.get('summary'));
        if(req.method==='POST' && req.url==='/api/delivery/integration-test'){
          let body='';
          for await(const chunk of req)body+=chunk;
          const input=JSON.parse(body);
          if(input.action==='status')return reply({simulation:true,status:'ready'});
          if(input.action!=='cancel-order'||input.id!==cancel.id)return reject();
          const result=await cancel.request(input);
          return reply(result.body,result.status);
        }
        return reject();
      }
      const values={'/api/nfce':[], '/api/nfe':[], ['/api/reports/faturamento?competencia='+stage4.monthly.competencia]:stage4.monthly,'/api/cash-register':stage4.register,'/api/motoboys':[],
        '/api/products':[], '/api/categories':[], '/api/sales':stage4.sales};
      if(req.method==='GET' && Object.hasOwn(values,req.url)) {
        res.writeHead(200,{'content-type':'application/json'});
        return res.end(JSON.stringify(values[req.url]));
      }
      // No forwarding. All other actions, including e-mail retries, stop here.
      if(req.method==='POST' && req.url==='/api/delivery/integration-test'){
        let body='';
        for await(const chunk of req) body+=chunk;
        if(body!==JSON.stringify({action:'channels'})) return reject();
        res.writeHead(200,{'content-type':'application/json'});
        return res.end(JSON.stringify({...stage4.report,simulation:true}));
      }
      return reject();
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
    const isolated=stage4 ? {
      configFile:false, cacheDir:join(profile,'vite-cache'), plugins:[(await import('@vitejs/plugin-react-swc')).default(),cancel && {
        name:'exercise-synthetic-cancellation',
        transformIndexHtml(html){
          return html.replace('</body>',`<script>
          let step=0;
          const loop=setInterval(()=>{
            const button=label=>[...document.querySelectorAll('article button')].find(b=>b.textContent===label);
            if(step===0 && button('Cancelar pedido')){button('Cancelar pedido').click();step++;return;}
            const submit=button('Confirmar cancelamento');
            if(step===1 && submit && submit.disabled){
              const area=document.querySelector('article textarea');
              Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,'Demora no trajeto');
              area.dispatchEvent(new Event('input',{bubbles:true}));
              document.querySelector('article input[type=checkbox]').click();step++;return;
            }
            if(step===2 && submit && !submit.disabled){submit.click();step++;return;}
            if(step===3 && !document.querySelector('article')){
              const filter=[...document.querySelectorAll('select')].find(x=>x.querySelector('option[value=cancelled]'));
              filter.value='cancelled';filter.dispatchEvent(new Event('change',{bubbles:true}));clearInterval(loop);
            }
          },100);
          </script></body>`);
        }
      },stage4.monthly && {
        name:'exercise-monthly',
        transformIndexHtml(html){
          return html.replace('</body>',`<script>
          if(location.pathname==='/admin/xmls'){
            let step=0;
            const timer=setInterval(()=>{
              const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===(step?'Consultar faturamento':'Faturamento'));
              if(b&&!b.disabled){b.click();if(step++)clearInterval(timer)}
            },100);
          }
          </script></body>`);
        }
      }],
      resolve:{alias:{'@':realpathSync('src')}},
    } : {};
    vite=await viteServer({...isolated,envFile:false,logLevel:'error',server:{host,port,strictPort:true,hmr:false,
      proxy:{'/api':{target:'http://127.0.0.1:'+backend.address().port}},
      headers:{'Content-Security-Policy':"default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'"}}});
    await vite.listen();
    for(const route of cancel ? ['/delivery'] : stage4 ? ["/admin","/admin/cash-register","/admin/xmls"] : ["/admin"]) {
    const {stdout}=await promisify(execFile)('C:/Program Files/Google/Chrome/Application/chrome.exe',[
      '--headless=new','--no-first-run','--disable-background-networking','--disable-sync','--disable-extensions',
      '--disable-component-update','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--user-data-dir='+profile,'--virtual-time-budget=30000','--dump-dom','http://127.0.0.1:'+port+route
    ],{windowsHide:true,timeout:90000,maxBuffer:8000000}).catch(()=>{throw Error('Chrome check failed')});
    const text=stdout.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    if(cancel){
      const article=stdout.match(/<article[^>]*>([\s\S]*?)<\/article>/)?.[1]??'';
      for(const label of ['Cancelado localmente','Demora no trajeto','Impressão bloqueada','pendente de avaliação'])assert.ok(article.includes(label),label);
      assert.ok(!article.includes('Confirmar entrega') && !article.includes('Cancelar pedido'));
      console.log('Chrome /delivery PASS confirmed, reason, audit, blocked print, rider review');
      continue;
    }
    if(route==='/admin/xmls'){
      for(const label of ['Faturamento considerado','140,00','20,00','120,00','Baixar PDF','Baixar Excel'])assert.ok(text.includes(label),label);
      assert.ok(stdout.match(/<tbody[^>]*>[\s\S]*?120,00/));
      console.log('Chrome monthly 140 20 120');
      continue;
    }
    if (route==='/admin/cash-register') {
      console.log('Chrome caixa',text.slice(text.indexOf('Caixa Aberto'),text.indexOf('Caixa Aberto')+260));
      for(const label of ['Caixa Aberto','250,00','120,00','105,00','15,00','Fechar Caixa']) assert.ok(text.includes(label),label);
      continue;
    }
    if(stage4) for(const value of ['80,00','40,00','35,00']) assert.ok(text.includes(value),value);
    const i=text.indexOf('Vendas por canal');
    console.log('Chrome /admin',i<0?'missing section':text.slice(i,i+570));
    for(const s of ['Total de Produtos','HOMOLOGAÇÃO','Balcão','Sem identificação de canal','Delivery','Vendas Recentes'])
      assert.ok(text.includes(s),s);
    }
  } finally {
    await vite?.close();
    backend.close();
    if(dirname(realpathSync(profile))===base && profile.startsWith(join(base,'dashboard-check-')))
      rmSync(profile,{recursive:true,maxRetries:4});
  }
}
