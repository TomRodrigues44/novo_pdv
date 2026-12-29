import { panelGate } from './delivery-panel-proxy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { isolatedPg } from './delivery-isolated-pg.mjs';
import { setupPanel, runPanel } from './delivery-panel-fixture.mjs';
import { settleDelivery } from '../server/lib/delivery-pdv.mjs';
import * as job from '../server/lib/delivery-panel-job.mjs';
import * as targets from '../server/lib/delivery-check-target.mjs';

const require = createRequire(import.meta.url);
const h3 = createRequire(require.resolve('nitropack/package.json'))('h3');
function load(file, deps, localFetch = fetch) {
  const code = ts.transpileModule(readFileSync(file,'utf8'), { compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,
    jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true,
  }}).outputText;
  const out = {};
  new Function('exports','require','defineEventHandler','createError','fetch',code)(
    out, key => deps[key] ?? require(key), h3.defineEventHandler, h3.createError,localFetch);
  return out;
}

test('HTTP local com sessão exclusiva de teste e componente da Central', async () => isolatedPg(async pool => {
  process.env.NODE_ENV='development';
  process.env.EMPORIO_DELIVERY_DEV_ENABLED='1';
  // URL sintética apenas para o guard de configuração. SQL injetado no cluster efêmero.
  process.env.LOCAL_DATABASE_URL='postgresql://127.0.0.1:5432/emporio_pdv_app_dev';
  const db=pool('emporio_delivery_dev');
  const admin=randomUUID(), cashier=randomUUID();
  await db.query('CREATE TABLE app_users(id text,name text,username text,role text,active boolean); CREATE TABLE app_sessions(id text,user_id text,expires_at timestamptz)');
  await db.query("INSERT INTO app_users VALUES ('a','A','a','admin',true),('c','C','c','cashier',true)");
  await db.query("INSERT INTO app_sessions VALUES ($1,'a',now()+interval '5 minutes'),($2,'c',now()+interval '5 minutes')",[admin,cashier]);
  const sql={transaction:async fn=>{
    const c=await db.connect();
    try {
      await c.query('BEGIN READ ONLY');
      const query=async (parts,...args)=>(await c.query(parts.reduce((s,x,i)=>s+'$'+i+x),args)).rows;
      return await fn(query);
    } finally {await c.query('ROLLBACK');c.release();}
  }};
  const auth=load('server/lib/auth.ts',{h3,'../utils/db':{sql}});
  const guard=load('server/lib/delivery-check.ts',{'./delivery-check-target.mjs':targets});
  // Só a verificação da conexão de autenticação é substituída: esta base é descartável.
  const checks={...guard,requireDeliveryReadOnly:async tx=>{
    const [r]=await tx`SELECT current_database() db,current_setting('transaction_read_only') ro`;
    assert.deepEqual(r,{db:'emporio_delivery_dev',ro:'on'});
  }};
  const gate=panelGate();
  const proxy=createServer((req,res)=>gate(req,res,()=>{
    const upstream=request({socketPath:pipe,path:req.url,method:req.method,
      headers:{...req.headers,host:'localhost:3000'}},reply=>{
        res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
      });
    req.pipe(upstream);
  }));
  const pipe=process.platform==='win32' ? String.raw`\\.\pipe\panel-${randomUUID()}` : '/tmp/panel-'+randomUUID();
  const consume=(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:8080/__panel_consume');
    return new Promise((resolve,reject)=>{
      request({host:'127.0.0.1',port:proxy.address().port,path:'/__panel_consume',method:'POST',
        headers:{...opts.headers,host:'127.0.0.1:8080'}},r=>{r.resume();resolve({status:r.statusCode});})
        .on('error',reject).end();
    });
  };
  const middleware=load('server/middleware/auth.ts',{h3,'../lib/auth':auth,'../utils/db':{sql},'../lib/delivery-check':checks},process.env.TEST_DASHBOARD_BROWSER==='1'?fetch:consume).default;
  const ordersPool=pool('emporio_delivery_dev','emporio_delivery_dev_user');
  const deliveryQuery=(...args)=>ordersPool.query(...args);
  const route=load('server/routes/api/delivery/integration-test.post.ts',{h3,'../../../lib/auth':auth,
    '../../../lib/delivery-check':guard,'../../../lib/delivery-dev':{deliveryQuery},'../../../lib/delivery-panel-job.mjs':job}).default;
  const path='/api/delivery/integration-test';
  const app=h3.createApp();
  app.use(middleware);
  app.use(path,route);
  const server=createServer(h3.toNodeListener(app));
  await new Promise(resolve=>server.listen(pipe,resolve));
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const call=(token,body,origin='http://127.0.0.1:8080')=>new Promise((ok,fail)=>{
    const r=request({host:'127.0.0.1',port:proxy.address().port,path,method:'POST',headers:{
      host:'127.0.0.1:8080',origin,cookie:'pdv_session='+token,'content-type':'application/json',
    }},response=>{
      let data='';
      response.on('data',chunk=>{data+=chunk;});
      response.on('end',()=>ok({status:response.statusCode,body:data && JSON.parse(data)}));
    });
    r.on('error',fail);r.end(JSON.stringify(body));
  });
  try {
    if(process.env.TEST_ORDER_CANCEL==='1'){
      const {checkCancel}=await import('./delivery-cancel-lab.mjs');
      const metrics=await import('../server/lib/delivery-channel-metrics.mjs');
      const get=name=>load('server/routes/api/delivery/'+name+'.get.ts',{
        h3:{...h3,setResponseHeader:()=>{}},
        '../../../lib/delivery-dev':{deliveryQuery,authorizeDelivery:()=>{},STORE:'aparecida'},
        '../../../lib/delivery-channel-metrics.mjs':metrics,
      }).default({});
      await checkCancel({db,call,admin,cashier,get});
      return;
    }
    if (process.env.TEST_DASHBOARD_BROWSER==='1') {
      const {checkDashboard}=await import('./delivery-dashboard-browser.mjs');
      await checkDashboard(pipe,admin);
      return;
    }
    const run={action:'run'};
    assert.equal((await call('invalid',run)).status,401);
    assert.equal((await call(cashier,run)).status,403);
    assert.equal((await call(admin,run,'https://example.invalid')).status,403);
    assert.equal((await call(admin,{...run,id:101})).status,400);
    process.env.NODE_ENV='production';
    assert.equal((await call(admin,run)).status,404);
    process.env.NODE_ENV='development';
    if (process.env.TEST_CHANNEL_PANEL === '1') {
      const query={action:'channels'};
      assert.equal((await call(cashier,query)).status,403);
      assert.equal((await call(admin,query,'https://example.invalid')).status,403);
      assert.equal((await call(admin,{...query,id:911})).status,400);
      process.env.NODE_ENV='production';
      assert.equal((await call(admin,query)).status,404);
      process.env.NODE_ENV='development';
      const {body:data}=await call(admin,query);
      assert.equal(data.status,'channels');
      assert.equal(data.simulation,true);
      console.log(JSON.stringify(data));
      const ui=load('src/components/AdminChannelComparison.tsx',{'@tanstack/react-query':{useQuery:()=>({data})}});
      const html=renderToStaticMarkup(require('react').createElement(ui.default));
      for(const label of ['HOMOLOGAÇÃO','Sem identificação de canal','Balcão','Delivery','Ticket médio bruto','Boa Vista']) assert.ok(html.includes(label));
      return;
    }
    if (process.env.TEST_PERSISTENT_PANEL === '1') {
      const query={action:'persistent-status'};
      assert.equal((await call(cashier,query)).status,403);
      assert.equal((await call(admin,query,'https://example.invalid')).status,403);
      assert.equal((await call(admin,{...query,id:911})).status,400);
      process.env.NODE_ENV='production';
      assert.equal((await call(admin,query)).status,404);
      process.env.NODE_ENV='development';
      const saved=(await call(admin,query)).body;
      assert.deepEqual(saved,{simulation:true,status:'linked',number:100,total:40,fee:5,stock:99});
      assert.deepEqual((await call(admin,{action:'persistent-reconcile'})).body,saved);
      assert.deepEqual((await call(admin,query)).body,saved);
      const ui=load('src/components/DeliveryPersistentTest.tsx',{'@/components/ui/button':{Button:'button'}});
      const render=(component,props)=>renderToStaticMarkup(require('react').createElement(component,props));
      assert.match(render(ui.default),/TESTE PERSISTENTE/);
      assert.match(render(ui.PersistentState,{data:saved}),/confirmado/);
      assert.match(render(ui.PersistentState,{data:{status:'pending'}}),/pendente/);
      console.log('PASS persistent status, no-op reconciliation, restart, guards, SSR');
      return;
    }
    const state=async()=> (await call(admin,{action:'status'})).body;
    const ready=await state();
    assert.equal(ready.status,'ready');
    const results=await Promise.all([call(admin,run),call(admin,run)]);
    assert.ok(results.some(r=>r.body.status==='linked'));
    const linked=await state();
    assert.deepEqual(linked,{simulation:true,status:'linked',number:100,recovered:false,sales:1,fees:1});
    assert.deepEqual((await call(admin,run)).body,linked);
    const render=data=>{
      const ui=load('src/components/DeliveryIntegrationTest.tsx',{
        '@/components/ui/button':{Button:'button'},'@tanstack/react-query':{useQuery:()=>({data})},
      });
      return renderToStaticMarkup(require('react').createElement(ui.default));
    };
    assert.match(render(ready),/Registrar venda de integração TESTE/);
    assert.match(render(linked),/vínculo confirmado/);
    assert.doesNotMatch(render(linked),/Registrar venda/);
    assert.match(render({...linked,status:'unconfirmed'}),/bloqueado/);
  } finally {await new Promise(resolve=>proxy.close(resolve));await new Promise(resolve=>server.close(resolve));}
}));

test('fixture específica recusa troca de porta, pedido e caixa, reverte falha e recupera vínculo',async()=>isolatedPg(async(pool,port)=>{
  const opts=await setupPanel(pool,port);
  const finance=pool('emporio_panel_finance_fixture');
  const orders=pool('emporio_panel_orders_fixture');
  await assert.rejects(settleDelivery({...opts,fixturePort:5432}),/Fixture/);
  await assert.rejects(settleDelivery({...opts,externalId:900000001}),/Fixture/);
  await assert.rejects(settleDelivery({...opts,registerId:'outro'}),/Fixture/);
  await assert.rejects(settleDelivery({...opts,pdv:opts.source}),/Destino/);
  await finance.query('ALTER TABLE cash_transactions ADD CONSTRAINT fail_fee CHECK (amount=0)');
  await assert.rejects(settleDelivery(opts),{code:'23514'});
  const {rows:[snapshot]}=await finance.query(`SELECT (SELECT count(*)::int FROM sales) sales,
    (SELECT count(*)::int FROM sale_payments) payments,(SELECT stock FROM products WHERE id='test-meio-cento') stock`);
  assert.deepEqual(snapshot,{sales:0,payments:0,stock:100});
  await finance.query('ALTER TABLE cash_transactions DROP CONSTRAINT fail_fee');
  await orders.query('ALTER TABLE delivery_orders ADD CONSTRAINT fail_link CHECK (finance_test_sale_id IS NULL)');
  await assert.rejects(settleDelivery(opts),{code:'23514'});
  await orders.query('ALTER TABLE delivery_orders DROP CONSTRAINT fail_link');
  const receipt=await runPanel({...opts,reconcileOnly:true});
  assert.equal(receipt.status,'linked');
  assert.equal(receipt.sales,1);
  assert.equal(receipt.fees,1);
},true));

test('UTF-8 do cartão persistente sem acesso ao banco',()=>{
  const ui=load('src/components/DeliveryPersistentTest.tsx',{'@/components/ui/button':{Button:'button'}});
  const render=(component,props)=>renderToStaticMarkup(require('react').createElement(component,props));
  const card=render(ui.default);
  assert.match(card,/Integração financeira · TESTE PERSISTENTE/);
  assert.match(card,/Aparecida · pedido fictício/);
  assert.match(card,/emissão ou impressão/);
  const state=status=>render(ui.PersistentState,{data:{status,number:100,total:40,fee:5,stock:99}});
  assert.match(state('linked'),/Venda #100 · vínculo confirmado/);
  assert.match(state('pending'),/pendente de vínculo. A reconciliação/);
  assert.match(state('unconfirmed'),/não confirmado/);
});
