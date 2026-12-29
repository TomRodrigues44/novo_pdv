import {exerciseOperations} from './delivery-operations-lab.mjs';
import {settleDelivery} from '../server/lib/delivery-pdv.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isolatedPg} from './delivery-isolated-pg.mjs';
import {handler} from './delivery-sql-handler.mjs';
import {withPdvSession} from '../server/lib/delivery-pdv-session.mjs';
import {prepare,record,TARGET,USER} from '../server/lib/delivery-finance-core.mjs';
import {channelReport} from './delivery-commercial-report.mjs';

const open=handler('cash-register/open.post.ts');
const counter=handler('sales.post.ts');
const withdraw=handler('cash-transactions.post.ts');
const close=handler('cash-register/close.post.ts');
const monthly=handler('reports/faturamento.get.ts');
const sql=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const migration=sql('./homolog/V004_1__commercial.sql');

test('Etapa 4 - caixa comercial descartável',async t=>isolatedPg(async(pool,port,fresh,restoreLab)=>{
  const db=pool(TARGET), pdv=pool(TARGET,USER);
  const one=async (q,args)=>(await db.query(q,args)).rows[0];
  // Reuse the verified subset of legacy columns without the test-only Delivery constraints.
  const schema=sql('./delivery-finance-dev.sql').replaceAll('\r','');
  const ddl=schema.slice(schema.indexOf('CREATE TABLE'),schema.indexOf('CREATE TABLE IF NOT EXISTS public.delivery_product_map'))
    .replace(/,\n sale_channel[\s\S]*?UNIQUE\(external_store_code,external_order_id\)/,'')
    .replace(/,\n delivery_sale_id integer[^\n]+/,'');
  await db.query(ddl);
  await db.query(`CREATE TABLE company_fiscal_config(identificacao_loja text,created_at timestamp);
    INSERT INTO sales(total_amount,created_at) VALUES (123,'2000-01-01');`);
  const c=await db.connect();
  const apply=async()=>{
    try {await c.query(migration);} catch(e){await c.query('ROLLBACK');throw e;}
  };
  try {
    await t.test('guard, rollback de esquema incompatível e reaplicação',async()=>{
      await assert.rejects(apply(),/disposable cluster/);
      await c.query("SELECT set_config('emporio.stage4_port',$1,false)",[String(port)]);
      await c.query('ALTER TABLE sales ADD COLUMN sale_channel integer');
      await assert.rejects(apply(),/Incompatible/);
      assert.equal((await one("SELECT to_regclass('public.delivery_product_map') name")).name,null);
      await c.query('ALTER TABLE sales DROP COLUMN sale_channel');
      assert.match(migration,/COMMIT;\s*$/);
      await c.query(migration.replace(/COMMIT;\s*$/,'ROLLBACK;'));
      assert.equal((await one("SELECT to_regclass('public.delivery_product_map') name")).name,null);
      await apply();await apply();
      assert.deepEqual(await one('SELECT sale_channel,external_order_id FROM sales'),{sale_channel:null,external_order_id:null});
    });
  } finally {c.release();}
  await db.query(`
    GRANT SELECT,INSERT,UPDATE ON cash_registers TO emporio_delivery_dev_user;
    GRANT SELECT,INSERT ON sales,sale_items,sale_payments,cash_transactions TO emporio_delivery_dev_user;
    GRANT UPDATE(sale_channel,cash_register_id) ON sales TO emporio_delivery_dev_user;
    GRANT SELECT,UPDATE ON products TO emporio_delivery_dev_user;
    GRANT SELECT ON company_fiscal_config,delivery_product_map TO emporio_delivery_dev_user;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO emporio_delivery_dev_user;
    INSERT INTO products(id,name,price,category,image,stock) VALUES
      ('c','Balcao',80,'demo','',10),('d','Entrega',35,'demo','',10);
    INSERT INTO delivery_product_map VALUES ('Entrega','demo','d');`);
  const transaction=async fn=>{
    const client=await pdv.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL TIME ZONE 'America/Boa_Vista'");
      const result=await fn(client);
      await client.query('COMMIT');
      return result;
    } catch(e){await client.query('ROLLBACK');throw e;} finally {client.release();}
  };
  const start=()=>transaction(async client=>(await open(client,{openingAmount:250})).id);
  const attempts=await Promise.allSettled([start(),start()]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  assert.match(attempts.find(x=>x.status==='rejected').reason.message,/Caixa/);
  const registerId=attempts.find(x=>x.status==='fulfilled').value;
  const run=fn=>withPdvSession(pdv,{registerId},fn);
  const order=prepare({store_code:'aparecida',external_order_id:900040001,order_status:'delivered',payment_status:'pending',
    motoboy_id:'m',motoboy_name:'Teste',total:40,subtotal:35,delivery_fee:5,
    items:[{product_name:'Entrega',category:'demo',quantity:1,unit_price:35,flavors:[]}],
    settlement_preview_at:'test',settlement_preview:[
      {type:'pix',amount_cents:1500,change_cents:0,net_cents:1500},
      {type:'cash',amount_cents:3500,change_cents:1000,net_cents:2500}]});
  const source=pool('emporio_delivery_dev',USER);
  const options={source,pdv,registerId,store:'aparecida',externalId:900040001};
  await exerciseOperations(pool('emporio_delivery_dev'),source);
  let sale;
  await t.test('falha após sangria, venda balcão explícita e oito tentativas de Delivery',async()=>{
    await assert.rejects(record(pdv,order,{registerId,fail:true}),/FALHA_TESTE/);
    assert.equal((await one("SELECT stock FROM products WHERE id='d'")).stock,10);
    assert.equal((await one('SELECT count(*)::int n FROM cash_transactions')).n,0);
    const [walk,...results]=await Promise.all([
      transaction(async client=>{
        const result=await counter(client,{items:[{id:'c',name:'Balcao',quantity:1,price:80,flavors:[]}],
          total:80,counterConfirmed:true,freight:0,type:'pending',payments:[{type:'cash',amount:80}]});
        return result;
      }),
      ...Array.from({length:8},()=>settleDelivery(options))]);
    sale=results[0];
    assert.ok(results.every(x=>x.linked && x.id===sale.id));
    assert.deepEqual((await source.query('SELECT payment_status,finance_test_sale_id FROM delivery_orders')).rows,[{payment_status:'pending',finance_test_sale_id:sale.id}]);
    assert.equal(results.filter(r=>!r.duplicate).length,1);
    assert.deepEqual([walk.daily_sale_number,sale.number].sort(),[100,101]);
    assert.equal((await one('SELECT count(*)::int n FROM products WHERE stock=9')).n,2);
    assert.deepEqual(await one('SELECT amount::int fee,delivery_sale_id FROM cash_transactions'),{fee:5,delivery_sale_id:sale.id});
    await assert.rejects(db.query("INSERT INTO cash_transactions SELECT 'duplicate',cash_register_id,type,amount,description,created_at,delivery_sale_id FROM cash_transactions"),e=>e.code==='23505');
    await assert.rejects(db.query('DELETE FROM cash_transactions WHERE delivery_sale_id=$1',[sale.id]),/fee mismatch/);
    await assert.rejects(db.query('UPDATE cash_transactions SET amount=10 WHERE delivery_sale_id=$1',[sale.id]),e=>e.code==='23503');
    await assert.rejects(db.query(`INSERT INTO sales(sale_channel,cash_register_id,external_store_code,external_order_id,motoboy_id,motoboy_name,request_hash,freight,total_amount)
      SELECT sale_channel,cash_register_id,external_store_code,900040002,motoboy_id,motoboy_name,request_hash,freight,total_amount
      FROM sales WHERE id=$1`,[sale.id]),/fee mismatch/);
    await transaction(client=>withdraw(client,{type:'withdrawal',amount:8,description:'Brigadeiros: Teste'}));
  });
  await t.test('cancelamentos, comparativo e relatório mensal legado',async()=>{
    const month=(await one("SELECT to_char(now() AT TIME ZONE 'America/Boa_Vista','YYYY-MM') m")).m;
    await db.query(`INSERT INTO sales(total_amount,status,xml_status,created_at)
      VALUES (11,'cancelled','pending',clock_timestamp() AT TIME ZONE 'America/Boa_Vista'),
             (9,'pending','cancelled',clock_timestamp() AT TIME ZONE 'America/Boa_Vista')`);
    const report=await channelReport(db);
    assert.deepEqual(report.channels.map(r=>[r.channel,r.count,r.gross,r.fee,r.net]),
      [['counter',1,8000,0,8000],['delivery',1,4000,500,3500],['unknown',0,0,0,0]]);
    const legacy=await monthly(db,{competencia:month});
    assert.equal(legacy.valorBruto,140);
    assert.equal(legacy.valorCancelado,20);
    assert.equal(legacy.faturamentoConsiderado,120);
    assert.equal(legacy.vendasCanceladas,2);
    assert.equal(legacy.porDia.reduce((sum,d)=>sum+d.faturamento,0),120);
    const {default:Excel}=await import('exceljs');
    const book=new Excel.Workbook();
    await book.xlsx.load(await handler('reports/faturamento/excel.get.ts')(db,{competencia:month}));
    const rows=book.getWorksheet('Resumo').getSheetValues();
    for(const [label,amount] of [['Valor bruto',140],['Valor cancelado',20],['Faturamento considerado',120]])
      assert.equal(rows.find(r=>r?.[1]===label)?.[2],amount);
    const text=[];
    const pdf=await handler('reports/faturamento/pdf.get.ts',text)(db,{competencia:month});
    assert.equal(pdf.subarray(0,4).toString(),'%PDF');
    for(const amount of ['140,00','20,00','120,00'])assert.ok(text.some(s=>s.endsWith(amount)),amount);
    console.log('JSON Excel PDF',legacy.valorBruto,legacy.valorCancelado,legacy.faturamentoConsiderado);
    await db.query("UPDATE sales SET status='cancelled' WHERE xml_status='cancelled'");
    assert.deepEqual(await monthly(db,{competencia:month}),legacy);
    await db.query("UPDATE sales SET status='pending' WHERE xml_status='cancelled'");

  });
  await t.test('consulta do caixa, pagamentos e telas locais',async()=>{
    const register=await handler('cash-register.get.ts')(db);
    assert.equal(register.current.salesTotal,120);
    assert.equal(register.current.salesByPayment.cash,105);
    assert.equal(register.current.salesByPayment.pix,15);
    if(process.env.TEST_STAGE4_BROWSER==='1'){
      const {randomUUID}=await import('node:crypto');
      const {checkDashboard}=await import('./delivery-dashboard-browser.mjs');
      const sales=(await db.query('SELECT s.id,s.created_at,s.total_amount,s.xml_status,s.status,coalesce((SELECT json_agg(i) FROM sale_items i WHERE i.sale_id=s.id),json_build_array()) items FROM sales s')).rows;
      await checkDashboard(null,randomUUID(),{register,sales,report:await channelReport(db),monthly:await monthly(db,{competencia:(await one("SELECT to_char(now() AT TIME ZONE 'America/Boa_Vista','YYYY-MM') m")).m})});
    }
  });
  await t.test('fechamento, envelope, e-mail sem envio e recuperação após fechamento',async()=>{
    await assert.rejects(run(async client=>{await close(client,{closingAmount:342});throw Error('rollback close');}),/rollback close/);
    assert.equal((await one('SELECT status FROM cash_registers')).status,'open');
    await assert.rejects(run(async client=>{
      const counted=await close(client,{closingAmount:341.75,changeNeeded:true,changeTotal:30});
      assert.equal(counted.difference,-0.25);
      assert.equal(counted.changeTotal,30);
      assert.equal(counted.envelopeTotal,91.75);
      throw Error('rollback discrepancy');
    }),/rollback discrepancy/);
    const closings=await Promise.allSettled([1,2].map(()=>transaction(client=>close(client,{closingAmount:342}))));
    assert.equal(closings.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(closings.find(x=>x.status==='rejected').reason.statusCode,409);
    const report=closings.find(x=>x.status==='fulfilled').value;
    await assert.rejects(transaction(client=>withdraw(client,{type:'withdrawal',amount:8})),{statusCode:409});
    await assert.rejects(transaction(client=>counter(client,{items:[],total:80})),{statusCode:409});
    console.log('close',report.salesTotal,report.cashSales,report.withdrawals,report.expectedCashAmount,report.difference,report.envelopeTotal);
    assert.deepEqual([report.salesTotal,report.cashSales,report.salesByPayment.pix,report.withdrawals,
      report.expectedCashAmount,report.difference,report.envelopeTotal],[120,105,15,13,342,0,92]);
    assert.deepEqual(await one('SELECT status,email_status,email_attempts,email_sent_at,email_last_attempt_at,email_last_error FROM cash_registers'),
      {status:'closed',email_status:'pending',email_attempts:0,email_sent_at:null,email_last_attempt_at:null,email_last_error:null});
    await assert.rejects(run(client=>close(client,{closingAmount:342})),/Caixa fechado/);
    assert.equal((await settleDelivery({...options,reconcileOnly:true})).id,sale.id);
    assert.equal((await one('SELECT count(*)::int n FROM cash_transactions')).n,2);
    const stored=async()=>await one('SELECT closing_amount::int counted,opening_amount::int reserve,envelope_total::int envelope FROM cash_registers WHERE id=$1',[registerId]);
    const expected={counted:342,reserve:250,envelope:92};
    assert.deepEqual(await stored(),expected);
    const repeat=await db.connect();
    try {
      await repeat.query("SELECT set_config('emporio.stage4_port',$1,false)",[String(port)]);
      await repeat.query(migration);
    } finally {repeat.release();}
    assert.deepEqual(await stored(),expected);
    const newId=await start();
    assert.notEqual(newId,registerId);
    await assert.rejects(run(()=>assert.fail()),/Caixa fechado/);
    assert.equal((await settleDelivery({...options,registerId:newId,reconcileOnly:true})).id,sale.id);
    assert.equal((await one('SELECT count(*)::int n FROM cash_transactions WHERE cash_register_id=$1',[newId])).n,0);
  });
  await t.test('restore das duas bases e integridade do vínculo',async()=>{
    const [orders,commercial]=await restoreLab();
    for(const [original,copy,tables] of [
      [source,orders,['delivery_orders','delivery_order_items','delivery_print_queue']],
      [db,commercial,['sales','sale_items','sale_payments','cash_registers','cash_transactions','products','delivery_product_map']]
    ]){
      for(const table of tables){
        const snapshot=async pool=>(await pool.query("SELECT count(*)::int n,md5(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text)) digest FROM "+table+" t")).rows;
        assert.deepEqual(await snapshot(copy),await snapshot(original),table);
      }
      assert.equal((await copy.query("SELECT count(*)::int n FROM pg_constraint WHERE NOT convalidated AND connamespace='public'::regnamespace")).rows[0].n,0);
    }
    const link=(await orders.query('SELECT finance_test_sale_id,external_order_id,store_code FROM delivery_orders')).rows[0];
    assert.equal(link.finance_test_sale_id,sale.id);
    assert.equal((await commercial.query('SELECT 1 FROM sales s JOIN cash_transactions t ON t.delivery_sale_id=s.id WHERE s.id=$1 AND s.external_order_id=$2 AND s.external_store_code=$3 AND t.amount=5',[sale.id,link.external_order_id,link.store_code])).rowCount,1);
    console.log('restore PASS 2 databases 10 tables');
  });
}));
