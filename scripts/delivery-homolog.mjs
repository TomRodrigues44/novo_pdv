import { homologReport } from './delivery-commercial-report.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isolatedPg } from './delivery-isolated-pg.mjs';
import { USER } from '../server/lib/delivery-finance-core.mjs';
import { settleDelivery } from '../server/lib/delivery-pdv.mjs';

const sql = name => readFileSync(new URL(name, import.meta.url),'utf8');
const finance = 'emporio_pdv_commercial_homolog_dev';
const orders = 'emporio_orders_homolog_dev';
const externalId = 900075001;
const mode = process.argv[2];
assert.ok(['prepare','recover','inspect','reconcile','channels'].includes(mode));
if (mode !== 'prepare' && !existsSync(join(process.env.LOCALAPPDATA,'Emporio-PG18-Homolog-75001','data','PG_VERSION'))) {
  throw Error('Cluster de homologacao ausente');
}
let receipt;
let stage = 'startup';
await isolatedPg(async (pool,port,fresh) => {
  if (mode === 'channels') {
    if (fresh) throw Error('Missing cluster');
    receipt = await homologReport(pool(finance, USER));
    return;
  }
  const db = pool(finance), src = pool(orders);
  for (const [client,name] of [[db,finance],[src,orders]]) {
    const {rows:[r]} = await client.query(`SELECT current_database() db,current_user usr,
      host(inet_server_addr()) host,inet_server_port() port`);
    assert.deepEqual(r,{db:name,usr:'fixture',host:'127.0.0.1',port:55476});
  }
  const opts = {source:pool(orders,USER),pdv:pool(finance,USER),homolog:true,
    fixturePort:port,registerId:'caixa-teste',store:'aparecida',externalId};
  stage='schema';
  if (fresh) {
    await db.query(sql('./delivery-finance-dev.sql').replaceAll('emporio_delivery_finance_dev',finance));
    await db.query(`ALTER TABLE sales ADD COLUMN integration_state text NOT NULL
      DEFAULT 'pending' CHECK(integration_state IN ('pending','linked'));
      GRANT UPDATE(integration_state) ON sales TO emporio_delivery_dev_user`);
    await src.query(sql('./delivery-orders-fixture.sql'));
    await src.query(sql('./delivery-seed-order.sql'),[externalId]);
  }
  async function snapshot() {
    const {rows:[r]}=await db.query(`SELECT
      (SELECT count(*) FROM sales)::int sales,(SELECT count(*) FROM sale_items)::int items,
      (SELECT count(*) FROM sale_payments)::int payments,(SELECT count(*) FROM cash_transactions)::int fees,
      (SELECT stock FROM products WHERE id='test-meio-cento') stock`);
    const {rows:[order]}=await src.query('SELECT finance_test_sale_id id,payment_status FROM delivery_orders WHERE external_order_id=$1',[externalId]);
    assert.equal(order.payment_status,'pending');
    if (!r.sales) {
      assert.deepEqual(r,{sales:0,items:0,payments:0,fees:0,stock:100});
      assert.equal(order.id,null);
      receipt={status:'empty'};
      console.log('empty',r);
      return 'empty';
    }
    assert.deepEqual(r,{sales:1,items:1,payments:2,fees:1,stock:99});
    const {rows:[sale]}=await db.query(`SELECT s.id,s.daily_sale_number number,s.integration_state state,
      s.total_amount::float total,(s.payments->1->>'change_cents')::int change,
      (s.payments->1->>'amount_cents')::int tendered,
      t.amount::float fee,(SELECT amount FROM sale_payments WHERE sale_id=s.id AND payment_type='pix')::float pix,
      (SELECT amount FROM sale_payments WHERE sale_id=s.id AND payment_type='cash')::float cash
      FROM sales s JOIN cash_transactions t ON t.delivery_sale_id=s.id AND t.type='withdrawal'
      JOIN cash_registers c ON c.id=t.cash_register_id AND c.id=s.cash_register_id
      WHERE c.id='caixa-teste' AND c.status='open' AND s.sale_channel='delivery'
      AND length(s.request_hash)=64 AND s.external_store_code='aparecida' AND s.external_order_id=$1`,[externalId]);
    const {id,state,...amounts}=sale;
    assert.ok(['pending','linked'].includes(state));
    receipt={status:state,number:sale.number,total:sale.total,fee:sale.fee,stock:r.stock};
    assert.deepEqual(amounts,{number:100,total:40,change:500,tendered:3000,fee:5,pix:15,cash:25});
    if (state==='linked' || order.id!==null) assert.equal(order.id,id);
    console.log(JSON.stringify({finance,orders,port,...r,...sale,linkedId:order.id}));
    return state;
  }
  stage='inspect';
  const state=await snapshot();
  if (mode==='inspect') return;
  if (mode==='prepare') {
    assert.equal(state,'empty');
    stage='rollback';
    await db.query('ALTER TABLE cash_transactions ADD CONSTRAINT fail_fee CHECK(false)');
    try { await assert.rejects(settleDelivery(opts),e=>e.constraint==='fail_fee'); }
    finally { await db.query('ALTER TABLE cash_transactions DROP CONSTRAINT fail_fee'); }
    assert.equal(await snapshot(),'empty');
    stage='pending';
    await src.query('ALTER TABLE delivery_orders ADD CONSTRAINT fail_ack CHECK(finance_test_sale_id IS NULL)');
    try { await assert.rejects(settleDelivery(opts),e=>e.constraint==='fail_ack'); }
    finally { await src.query('ALTER TABLE delivery_orders DROP CONSTRAINT fail_ack'); }
    assert.equal(await snapshot(),'pending');
    return;
  }
  stage='reconcile';
  if (mode==='reconcile' && state==='empty') return;
  assert.notEqual(state,'empty');
  async function recover() {
    const sale=await settleDelivery({...opts,reconcileOnly:true});
    assert.ok(sale.duplicate && sale.linked);
    const ack=await opts.pdv.query(`UPDATE sales SET integration_state='linked'
      WHERE id=$1 AND external_store_code=$2 AND external_order_id=$3 AND integration_state='pending'`,
      [sale.id,opts.store,externalId]);
    return ack.rowCount;
  }
  if (mode==='reconcile') {
    if (state==='pending') {
      await recover();
      assert.equal(await snapshot(),'linked');
    }
    return;
  }
  const results=await Promise.all(Array.from({length:8},recover));
  assert.equal(results.reduce((a,b)=>a+b,0),state==='pending'?1:0);
  stage='conflict';
  await src.query("UPDATE delivery_orders SET motoboy_name='Divergente' WHERE external_order_id=$1",[externalId]);
  try { await assert.rejects(recover(),/dados diferentes/); }
  finally { await src.query("UPDATE delivery_orders SET motoboy_name='Teste' WHERE external_order_id=$1",[externalId]); }
  assert.equal(await snapshot(),'linked');
  console.log('PASS 8 retries + hash conflict');
},false,true).catch(e=>{
  console.error(stage,e.code ?? e.name,e.stack?.split('\n').find(l=>l.trim().startsWith('at ') && l.includes('.mjs:'))?.slice(-55));
  process.exitCode=1;
});

if (process.send && !process.exitCode && receipt) process.send(receipt);
