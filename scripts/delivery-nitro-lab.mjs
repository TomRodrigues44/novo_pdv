import {createNitro,createDevServer,build} from 'nitropack';
import {createServer as viteServer} from 'vite';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {mkdtempSync,realpathSync,copyFileSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID,scryptSync} from 'node:crypto';
import assert from 'node:assert/strict';
import {exerciseOperations} from './delivery-operations-lab.mjs';
import {settleDelivery} from '../server/lib/delivery-pdv.mjs';
const require=createRequire(import.meta.url);
const {toNodeListener}=createRequire(require.resolve('nitropack/package.json'))('h3');
export async function checkNitro(pool,port){
  const db=pool('emporio_delivery_finance_dev'),user='emporio_delivery_dev_user',pdv=pool('emporio_delivery_finance_dev',user);
  const {rows:[r]}=await db.query("SELECT current_database() db,current_user usr,host(inet_server_addr()) h,inet_server_port() p,current_setting('data_directory') dir");
  assert.ok(r.db==='emporio_delivery_finance_dev'&&r.usr==='fixture'&&r.h==='127.0.0.1'&&r.p===port&&![5432,55476].includes(port)&&r.dir.includes('pdv-fixture-'));
  const source=pool('emporio_delivery_dev',user);
  await exerciseOperations(pool('emporio_delivery_dev'),source);
  await db.query(`GRANT SELECT,INSERT,UPDATE ON cash_registers,sales,products TO emporio_delivery_dev_user;
    GRANT SELECT,INSERT ON sale_items,sale_payments,cash_transactions TO emporio_delivery_dev_user;
    GRANT SELECT ON company_fiscal_config,delivery_product_map TO emporio_delivery_dev_user;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO emporio_delivery_dev_user;
    INSERT INTO products(id,name,price,category,image,stock) VALUES ('c','Balcao',80,'demo','',10),('d','Entrega',35,'demo','',10);
    INSERT INTO delivery_product_map VALUES ('Entrega','demo','d');
    GRANT CREATE ON SCHEMA public TO emporio_delivery_dev_user;`);
  const base=realpathSync('.'),root=mkdtempSync(join(base,'.nitro-lab-'));
  let nitro,dev,server,vite;
  const prior={...process.env};
  try{
    const routes=['cash-register/open.post','cash-register/close.post','sales.post','cash-transactions.post','auth/[action]'];
    for(const f of ['lib/auth.ts','lib/delivery-check.ts','lib/delivery-check-target.mjs','lib/delivery-pdv-session.mjs','middleware/auth.ts','utils/db.ts',...routes.map(x=>'routes/api/'+x+'.ts')]){
      const dest=join(root,'server',f);
      mkdirSync(dirname(dest),{recursive:true});
      copyFileSync(join('server',f),dest);
    }
    if(process.env.TEST_POST_COMMIT==='1'){
      for(const f of ['lib/delivery-finance-core.mjs','lib/delivery-dev.ts','routes/api/delivery/finance-test.put.ts']){
        const dest=join(root,'server',f);
        mkdirSync(dirname(dest),{recursive:true});
        let code=readFileSync(join('server',f),'utf8');
        if(f.endsWith('.ts')){
          const local=/host:\s*'::1',\s*port:\s*5432/;
          assert.match(code,local);
          code=code.replace(local,"host:'127.0.0.1',port:"+port);
          assert.ok(!code.includes('5432'));
        }
        writeFileSync(dest,code);
      }
      process.env.EMPORIO_LOCAL_PASSWORD=pdv.options.password;
      process.env.EMPORIO_DELIVERY_DEV_ENABLED='1';
    }
    const host='127.0.0.1';
    assert.match(pdv.options.password,/^[a-f0-9]{64}$/);
    Object.assign(process.env,{NODE_ENV:'development',EMPORIO_PDV_LOCK_LAB:'1',
      LOCAL_DATABASE_URL:'postgresql://'+user+':'+pdv.options.password+'@'+host+':'+port+'/'+r.db});
    nitro=await createNitro({rootDir:root,srcDir:join(root,'server'),dev:true,logLevel:0,routeRules:{'/api/**':{cors:true}},compatibilityDate:'2025-01-01'});
    dev=createDevServer(nitro);
    server=createServer(toNodeListener(dev.app));
    await new Promise(ok=>server.listen(0,host,ok));
    await build(nitro);
    vite=await viteServer({root,configFile:false,envFile:false,logLevel:'silent',server:{host,port:0,hmr:false,proxy:{'/api':{target:'http://'+host+':'+server.address().port,changeOrigin:true}}}});
    await vite.listen();
    const url='http://'+host+':'+vite.httpServer.address().port+'/api/';
    async function call(path,body,cookie='',method=body?'POST':'GET'){
      const res=await fetch(url+path,{method,headers:{'content-type':'application/json',cookie},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
      return {s:res.status,session:res.headers.get('set-cookie')?.split(';')[0],data:await res.json().catch(()=>null)};
    }
    if((await db.query("SELECT to_regclass('public.app_users') t")).rows[0].t){
      await db.query('GRANT SELECT ON app_users TO emporio_delivery_dev_user');
    }
    const status=await call('auth/status');
    console.log('Nitro status',status.s);assert.equal(status.s,200);
    await db.query('GRANT SELECT,INSERT,DELETE ON app_sessions TO emporio_delivery_dev_user;GRANT SELECT ON app_users TO emporio_delivery_dev_user');
    const sessions={};
    for(const role of ['cashier','admin']){
      const password=randomUUID(),salt=randomUUID(),hash=salt+':'+scryptSync(password,salt,64).toString('hex');
      await db.query('INSERT INTO app_users(id,name,username,password_hash,role) VALUES ($1,$1,$1,$2,$3)',[role,hash,role]);
      const login=await call('auth/login',{username:role,password});
      assert.equal(login.s,200);assert.ok(login.session);
      sessions[role]=login.session;
    }
    const {admin,cashier}=sessions;
    assert.equal((await call('cash-register/open',{})).s,401);
    assert.equal((await call('auth/users',undefined,cashier)).s,403);
    assert.equal((await call('auth/users',undefined,admin)).s,200);
    const race=async(path,body)=>{
      const results=await Promise.all([admin,cashier].map(cookie=>call(path,body,cookie)));
      console.log(path,results.map(x=>x.s));
      assert.deepEqual(results.map(x=>x.s).sort(),[200,409]);
      return results.find(x=>x.s===200).data;
    };
    const {id:registerId}=await race('cash-register/open',{openingAmount:250});
    const cart={items:[{id:'c',name:'Balcao',quantity:1,price:80,flavors:[]}],total:80,freight:0,type:'pending',payments:[{type:'cash',amount:80}]};
    const opts={source,pdv,registerId,store:'aparecida',externalId:900040001};
    if(process.env.TEST_POST_COMMIT==='1'){
      // finance-test uses this fixed synthetic register. No existing movements yet.
      const origin=pool('emporio_delivery_dev');
      assert.equal((await db.query("UPDATE cash_registers SET id='caixa-teste' WHERE id=$1 AND status='open'",[registerId])).rowCount,1);
      await origin.query('UPDATE delivery_orders SET order_number=40001 WHERE external_order_id=900040001');
      const {rows:[order]}=await source.query('SELECT id::text,xmin::text revision FROM delivery_orders WHERE external_order_id=900040001');
      const put=()=>call('delivery/finance-test',{id:order.id},admin,'PUT');
      const cancel=async()=> (await source.query("SELECT cancel_delivery_dev($1,$2,'Teste concorrente','admin','admin') AS result",[order.id,order.revision])).rows[0].result.code;
      const binding=async()=> (await source.query('SELECT finance_test_sale_id sale,finance_test_daily_number number,finance_test_at stamp,payment_status payment,order_status status,local_cancellation audit FROM delivery_orders WHERE id=$1',[order.id])).rows[0];
      const snapshot=async()=> (await db.query(`SELECT s.id,s.daily_sale_number,s.request_hash,
        (SELECT count(*)::int FROM sale_items WHERE sale_id=s.id) items,
        (SELECT count(*)::int FROM sale_payments WHERE sale_id=s.id) payments,
        (SELECT stock FROM products WHERE id='d') stock,
        (SELECT count(*)::int FROM cash_transactions WHERE delivery_sale_id=s.id AND amount=5) fees,
        (SELECT count(*)::int FROM cash_transactions) withdrawals
        FROM sales s WHERE external_store_code='aparecida' AND external_order_id=900040001`)).rows;
      await origin.query('ALTER TABLE delivery_orders ADD CONSTRAINT simulated_ack_failure CHECK(finance_test_sale_id IS NULL)');
      const failed=await put();
      console.log('Recovery first',failed.s);
      assert.equal(failed.s,503);
      const before=await snapshot();
      console.log('Recovery committed',before.length);
      assert.equal(before.length,1);
      const [sale]=before;
      assert.deepEqual([sale.items,sale.payments,sale.stock,sale.fees,sale.withdrawals],[1,2,9,1,1]);
      assert.match(sale.request_hash,/^[0-9a-f]{64}$/);
      assert.equal((await binding()).sale,null);
      assert.equal(await cancel(),'settlement');
      await origin.query('ALTER TABLE delivery_orders DROP CONSTRAINT simulated_ack_failure');
      const recover=()=>settleDelivery({...opts,registerId:'caixa-teste',reconcileOnly:true});
      const [close,code,linked,...retry]=await Promise.all([
        call('cash-register/close',{closingAmount:270},cashier),cancel(),recover(),...Array.from({length:6},put)]);
      console.log('Recovery race',close.s,code,linked.duplicate,retry.map(x=>x.s).join(','));
      assert.equal(close.s,200);
      assert.deepEqual([close.data.salesTotal,close.data.cashSales,close.data.withdrawals,close.data.difference,close.data.envelopeTotal],[40,25,5,0,20]);
      assert.ok(['changed','settlement','sale'].includes(code));
      assert.ok(linked.duplicate&&linked.linked&&linked.id===sale.id);
      assert.ok(retry.every(x=>x.s===200&&x.data.duplicate&&x.data.sale_id===sale.id));
      const confirmed=await binding();
      assert.ok(confirmed.stamp);
      assert.deepEqual([confirmed.sale,confirmed.number,confirmed.payment,confirmed.status,confirmed.audit],[sale.id,sale.daily_sale_number,'pending','delivered',null]);
      assert.equal((await recover()).id,sale.id);
      assert.equal((await put()).data.sale_id,sale.id);
      assert.deepEqual(await binding(),confirmed);
      assert.deepEqual(await snapshot(),before);
      console.log('Recovery PASS 1 sale 1 item 2 payments 1 fee stock 9 envelope 20');
      return;
    }
    const [walk,...sales]=await Promise.all([call('sales',{...cart,counterConfirmed:true},cashier),...Array.from({length:8},()=>settleDelivery(opts))]);
    assert.equal(walk.s,200);assert.ok(sales.every(x=>x.linked&&x.id===sales[0].id));
    const channels=await db.query('SELECT sale_channel FROM sales WHERE cash_register_id=$1 ORDER BY sale_channel',[registerId]);
    assert.deepEqual(channels.rows.map(x=>x.sale_channel),['counter','delivery']);
    assert.equal((await call('cash-transactions',{type:'withdrawal',amount:8,description:'Brigadeiros: Teste'},cashier)).s,200);
    const report=await race('cash-register/close',{closingAmount:342});
    assert.deepEqual([report.salesTotal,report.cashSales,report.withdrawals,report.expectedCashAmount,report.difference,report.envelopeTotal],[120,105,13,342,0,92]);
    assert.equal((await call('sales',cart,cashier)).s,409);
    assert.equal((await call('cash-register/open',{openingAmount:250},admin)).s,200);
    for(const extra of [{},{counterConfirmed:true,delivery:{name:'Teste'}},{counterConfirmed:true,freight:3},{sale_channel:'counter'}]){
      const sale=await call('sales',{...cart,...extra},cashier);
      assert.equal(sale.s,200);
      assert.equal((await db.query('SELECT sale_channel FROM sales WHERE id=$1',[sale.data.id])).rows[0].sale_channel,null);
    }
    console.log('Nitro Vite PASS roles channels envelope 92');
  }finally{
    await vite?.close();server?.closeAllConnections();server?.close();await nitro?.close();
    for(const key of ['NODE_ENV','EMPORIO_PDV_LOCK_LAB','LOCAL_DATABASE_URL','EMPORIO_LOCAL_PASSWORD','EMPORIO_DELIVERY_DEV_ENABLED'])if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];
    if(dirname(realpathSync(root))===base&&root.startsWith(join(base,'.nitro-lab-')))rmSync(root,{recursive:true,maxRetries:5});
  }
}
