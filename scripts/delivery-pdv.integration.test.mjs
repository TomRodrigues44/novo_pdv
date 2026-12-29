import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isolatedPg } from './delivery-isolated-pg.mjs';
import { settleDelivery } from '../server/lib/delivery-pdv.mjs';
import { prepare, record, TARGET, USER } from '../server/lib/delivery-finance-core.mjs';

test('PDV Delivery em duas bases descartáveis', async t => isolatedPg(async pool => {
  const admin = pool(TARGET);
  const origin = pool('emporio_delivery_dev');
  await admin.query(readFileSync(new URL('./delivery-finance-dev.sql', import.meta.url), 'utf8'));
  await origin.query(readFileSync(new URL('./delivery-orders-fixture.sql', import.meta.url), 'utf8'));
  await t.test('rascunho do clone recusa o financeiro descartável mesmo com flag ativa',async()=>{
    const client=await admin.connect();
    try {
      await client.query("SET emporio.delivery_stage2_dev = 'enabled'");
      const sql=readFileSync(new URL('./delivery-pdv-clone-draft.sql',import.meta.url),'utf8');
      await assert.rejects(client.query(sql), /Somente clone DEV/);
    } finally {
      await client.query('ROLLBACK');
      client.release(true);
    }
  });
  const pdv = pool(TARGET, USER);
  const source = pool('emporio_delivery_dev', USER);
  const options = { source, pdv, store: 'aparecida', registerId: 'caixa-teste' };
  const settle = (externalId, extra) => settleDelivery({ ...options, externalId, ...extra });
  const one = async (db, sql, args) => (await db.query(sql, args)).rows[0];
  const snapshot = () => one(admin, `SELECT
    (SELECT count(*)::int FROM sales) sales, (SELECT count(*)::int FROM sale_items) items,
    (SELECT count(*)::int FROM sale_payments) payments,
    (SELECT count(*)::int FROM cash_transactions) withdrawals,
    (SELECT stock FROM products WHERE id='test-meio-cento') stock`);
  async function seed(external, fee = 5) {
    const payments = [
      { type:'pix', amount_cents:1500, change_cents:0, net_cents:1500 },
      { type:'cash', amount_cents:2500 + fee*100, change_cents:500, net_cents:2000 + fee*100 },
    ];
    const raw = await one(origin, `INSERT INTO delivery_orders
      (store_code,external_order_id,order_status,payment_status,motoboy_id,motoboy_name,
       subtotal,delivery_fee,total,settlement_preview,settlement_preview_at)
      VALUES ('aparecida',$1,'delivered','pending','rider-demo','Teste',35,$2,$3,$4,now())
      RETURNING *`, [external,fee,35+fee,JSON.stringify(payments)]);
    const item = await one(origin, `INSERT INTO delivery_order_items
      (order_id,product_name,category,quantity,unit_price,flavors)
      VALUES ($1,'Meio Cento - 50 unidades','salgados',1,35,'[]') RETURNING *`, [raw.id]);
    return { ...raw, items:[item] };
  }
  await t.test('12 tentativas concorrentes, um registro, troco e taxa integral', async () => {
    const raw = await seed(900010001);
    const results = await Promise.all(Array.from({length:12}, () => record(pdv,prepare(raw))));
    assert.equal(new Set(results.map(r=>r.id)).size,1);
    assert.equal(results.filter(r=>!r.duplicate).length,1);
    const recovered = await settle(900010001,{reconcileOnly:true});
    assert.equal(recovered.id,results[0].id);
    assert.deepEqual(await snapshot(),{sales:1,items:1,payments:2,withdrawals:1,stock:99});
    const sale = await one(admin,'SELECT * FROM sales');
    assert.equal(sale.sale_channel,'delivery');
    assert.equal(sale.cash_register_id,'caixa-teste');
    assert.equal(sale.payments[1].change_cents,500);
    assert.equal(Number(sale.total_amount),40);
    const paid = await one(admin,`SELECT sum(amount)::int AS total,
      sum(amount) FILTER(WHERE payment_type='cash')::int AS cash FROM sale_payments`);
    assert.deepEqual(paid,{total:40,cash:25});
    assert.deepEqual(await one(admin,'SELECT type,amount::int,delivery_sale_id,cash_register_id FROM cash_transactions'),
      {type:'withdrawal',amount:5,delivery_sale_id:sale.id,cash_register_id:'caixa-teste'});
    const linked = await one(origin,'SELECT payment_status,finance_test_sale_id FROM delivery_orders');
    assert.deepEqual(linked,{payment_status:'pending',finance_test_sale_id:sale.id});
    await assert.rejects(record(pdv,prepare({...raw,motoboy_id:'outro'})),/diferentes/);
  });
  await t.test('falha após sangria reverte todas as tabelas e estoque',async()=>{
    const raw=await seed(900010002);
    const before=await snapshot();
    await assert.rejects(record(pdv,prepare(raw),{fail:true}),/ANTES_COMMIT/);
    await assert.rejects(settle(900010002,{reconcileOnly:true}),/ausente/);
    assert.deepEqual(await snapshot(),before);
  });
  await t.test('caixa divergente, ambíguo, estoque e origem errada bloqueiam',async()=>{
    const before=await snapshot();
    await assert.rejects(settle(900010002,{registerId:'outro'}),/sessão/);
    await assert.rejects(settle(900010002,{source:pdv}),/Origem/);
    await admin.query("INSERT INTO cash_registers(id,status) VALUES ('outro','open')");
    await assert.rejects(settle(900010002),/ambíguo/);
    await admin.query("UPDATE cash_registers SET status='closed' WHERE id='outro'");
    await admin.query("UPDATE products SET stock=0 WHERE id='test-meio-cento'");
    await assert.rejects(settle(900010002),/Estoque/);
    await admin.query("UPDATE products SET stock=99 WHERE id='test-meio-cento'");
    assert.deepEqual(await snapshot(),before);
  });
  await t.test('falha real no vínculo após commit, recuperação com caixa fechado',async()=>{
    await origin.query('ALTER TABLE delivery_orders ADD CONSTRAINT fail_ack CHECK (external_order_id<>900010002 OR finance_test_sale_id IS NULL)');
    await assert.rejects(settle(900010002),{code:'23514'});
    const after=await snapshot();
    assert.deepEqual(after,{sales:2,items:2,payments:4,withdrawals:2,stock:98});
    await origin.query('ALTER TABLE delivery_orders DROP CONSTRAINT fail_ack');
    await admin.query("UPDATE cash_registers SET status='closed'");
    const result=await settle(900010002,{reconcileOnly:true});
    assert.ok(result.duplicate && result.linked);
    assert.equal((await settle(900010002)).id,result.id);
    assert.deepEqual(await snapshot(),after);
  });
  await t.test('sem frete, sem sangria e sem repetição ao concorrer nos dois bancos',async()=>{
    await seed(900010003,0);
    await assert.rejects(settle(900010003),/Caixa/);
    await admin.query("UPDATE cash_registers SET status='open' WHERE id='caixa-teste'");
    const results=await Promise.all(Array.from({length:6},()=>settle(900010003)));
    assert.equal(results.filter(r=>!r.duplicate).length,1);
    assert.deepEqual(await snapshot(),{sales:3,items:3,payments:6,withdrawals:2,stock:97});
  });
}));
