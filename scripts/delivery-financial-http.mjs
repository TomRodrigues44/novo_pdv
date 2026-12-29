import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
import * as session from '../server/lib/delivery-pdv-session.mjs';
import {settleDelivery} from '../server/lib/delivery-pdv.mjs';
import {exerciseOperations} from './delivery-operations-lab.mjs';
const require=createRequire(import.meta.url);
const h3=createRequire(require.resolve('nitropack/package.json'))('h3');
function load(file,deps={}){
  const code=ts.transpileModule(readFileSync(new URL('../server/'+file,import.meta.url),'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const out={};
  const inject=k=>{
    if(k==='h3')return h3;
    if(k==='pg'||k==='node:crypto')return require(k);
    if(k.endsWith('/lib/delivery-pdv-session.mjs'))return session;
    if(k.endsWith('/utils/db'))return deps.db;
    if(k.endsWith('/lib/auth'))return deps.auth;
    if(k.endsWith('/lib/delivery-check'))return {};
    throw Error('Unexpected import');
  };
  new Function('exports','require','globalThis','defineEventHandler','createError','readBody','fetch',code)(
    out,inject,{__pdvPostgresPool:deps.pool},h3.defineEventHandler,h3.createError,h3.readBody,()=>{throw Error('Offline')});
  return out;
}
export async function checkFinancialHttp(pool,port){
  const user='emporio_delivery_dev_user',target='emporio_delivery_finance_dev';
  const admin=pool(target),pdv=pool(target,user),origin=pool('emporio_delivery_dev'),source=pool('emporio_delivery_dev',user);
  const {rows:[r]}=await admin.query("SELECT current_database() db,current_user usr,host(inet_server_addr()) h,inet_server_port() p,current_setting('data_directory') dir");
  assert.ok(r.db===target&&r.usr==='fixture'&&r.h==='127.0.0.1'&&r.p===port&&![5432,55476].includes(port)&&r.dir.includes('pdv-fixture-'));
  process.env.NODE_ENV='development';
  process.env.EMPORIO_PDV_LOCK_LAB='1';
  await admin.query(`GRANT SELECT,INSERT,UPDATE ON cash_registers,sales,products TO emporio_delivery_dev_user;
    GRANT SELECT,INSERT ON sale_items,sale_payments,cash_transactions TO emporio_delivery_dev_user;
    GRANT SELECT ON company_fiscal_config,delivery_product_map TO emporio_delivery_dev_user;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO emporio_delivery_dev_user;
    INSERT INTO products(id,name,price,category,image,stock) VALUES ('c','Balcao',80,'demo','',10),('d','Entrega',35,'demo','',10);
    INSERT INTO delivery_product_map VALUES ('Entrega','demo','d')`);
  await exerciseOperations(origin,source);
  const token=randomUUID();
  await origin.query("CREATE TABLE app_users(id text,name text,username text,role text,active boolean); CREATE TABLE app_sessions(id text,user_id text,expires_at timestamptz); INSERT INTO app_users VALUES ('a','A','a','admin',true)");
  await origin.query("INSERT INTO app_sessions VALUES ($1,'a',now()+interval '5 minutes')",[token]);
  const db=load('utils/db.ts',{pool:pdv});
  const auth=load('lib/auth.ts',{db:load('utils/db.ts',{pool:origin})});
  const app=h3.createApp();
  app.use(load('middleware/auth.ts',{db,auth}).default);
  const router=h3.createRouter();
  for(const name of ['cash-register/open','cash-register/close','sales','cash-transactions']){
    router.post('/api/'+name,load('routes/api/'+name+'.post.ts',{db}).default);
  }
  app.use(router);
  const server=createServer(h3.toNodeListener(app));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    async function post(path,body,signed=true){
      const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method:'POST',redirect:'error',
        headers:{'content-type':'application/json',cookie:signed?'pdv_session='+token:''},body:JSON.stringify(body)});
      return {status:res.status,data:await res.json()};
    }
    async function race(path,body){
      const results=await Promise.all([post(path,body),post(path,body)]);
      console.log(path,results.map(r=>r.status));
      assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
      return results.find(r=>r.status===200).data;
    }
    assert.equal((await post('cash-register/open',{},false)).status,401);
    const {id:registerId}=await race('cash-register/open',{openingAmount:250});
    const options={source,pdv,registerId,store:'aparecida',externalId:900040001};
    const cart={items:[{id:'c',name:'Balcao',quantity:1,price:80,flavors:[]}],total:80,freight:0,type:'pending',payments:[{type:'cash',amount:80}]};
    const [walk,...sales]=await Promise.all([post('sales',cart),...Array.from({length:8},()=>settleDelivery(options))]);
    console.log('sales',walk.status);
    assert.equal(walk.status,200);
    assert.ok(sales.every(s=>s.linked&&s.id===sales[0].id));
    assert.deepEqual([walk.data.daily_sale_number,sales[0].number].sort(),[100,101]);
    const brigadeiro={type:'withdrawal',amount:8,description:'Brigadeiros: Teste'};
    assert.equal((await post('cash-transactions',brigadeiro)).status,200);
    const result=await race('cash-register/close',{closingAmount:342});
    const totals=[result.salesTotal,result.cashSales,result.withdrawals,result.expectedCashAmount,result.difference,result.envelopeTotal];
    console.log('HTTP totals',totals);
    assert.deepEqual(totals,[120,105,13,342,0,92]);
    assert.equal((await post('cash-transactions',brigadeiro)).status,409);
    assert.equal((await post('sales',cart)).status,409);
    assert.equal((await admin.query('SELECT id FROM sales')).rowCount,2);
    assert.equal((await admin.query('SELECT id FROM cash_transactions')).rowCount,2);
    console.log('HTTP PASS');
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
