import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import ts from 'typescript';
import { isolatedPg } from './delivery-isolated-pg.mjs';
import { withPdvSession } from '../server/lib/delivery-pdv-session.mjs';
import { prepare, record, TARGET, USER } from '../server/lib/delivery-finance-core.mjs';

// Exercita o código dos handlers do checkout sem servidor HTTP. Única dependência permitida: SQL da fixture.
function handler(file) {
  const source = readFileSync(new URL('../server/routes/api/' + file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }}).outputText;
  return (client, body) => {
    const out = {};
    const sql = async (parts, ...args) => {
      const query = parts.reduce((text, part, index) => text + '$' + index + part);
      return (await client.query(query, args)).rows;
    };
    function inject(key) {
      if (!/^([.][.]\/)+utils\/db$/.test(key)) throw Error('Import não autorizado');
      return { sql };
    }
    new Function('exports','require','defineEventHandler','readBody','createError',code)(
      out, inject, fn => fn, async () => body, options => Error(options.statusMessage));
    return out.default({});
  };
}

const counter = handler('sales.post.ts');
const close = handler('cash-register/close.post.ts');
const withdraw = handler('cash-transactions.post.ts');
const session = { registerId: 'caixa-teste' };
const cart = {
  items: [{id:'test-cento',name:'Cento - 100 unidades',price:65,quantity:1,flavors:[]}],
  total:65, freight:0, payments:[{type:'cash',amount:65}], type:'pending',
};
function order(id) {
  return prepare({
    store_code:'aparecida',external_order_id:id,order_status:'delivered',payment_status:'pending',
    motoboy_id:'demo',motoboy_name:'Teste',total:40,subtotal:35,delivery_fee:5,
    items:[{product_name:'Meio Cento - 50 unidades',category:'salgados',unit_price:35,quantity:1,flavors:[]}],
    settlement_preview_at:'test',settlement_preview:[{type:'cash',amount_cents:5000,change_cents:1000,net_cents:4000}],
  });
}

test('Balcão, Delivery e fechamento compartilham a mesma sessão no ensaio', async t => isolatedPg(async pool => {
  const admin = pool(TARGET);
  const pdv = pool(TARGET,USER);
  await admin.query(readFileSync(new URL('./delivery-finance-dev.sql', import.meta.url),'utf8'));
  // Permitir vendas de balcão sem atribuir origem Delivery. Somente no cluster descartável.
  await admin.query(`
    ALTER TABLE sales ALTER COLUMN sale_channel DROP DEFAULT, ALTER COLUMN sale_channel DROP NOT NULL,
      ALTER COLUMN external_store_code DROP NOT NULL, ALTER COLUMN external_order_id DROP NOT NULL,
      ALTER COLUMN cash_register_id DROP NOT NULL, ALTER COLUMN motoboy_id DROP NOT NULL,
      ALTER COLUMN motoboy_name DROP NOT NULL, ALTER COLUMN request_hash DROP NOT NULL;
    ALTER TABLE cash_transactions ALTER COLUMN delivery_sale_id DROP NOT NULL;
    UPDATE cash_registers SET opened_at = (now() AT TIME ZONE 'America/Boa_Vista') - interval '12 hours';
    CREATE TABLE company_fiscal_config (identificacao_loja text, created_at timestamp);
    GRANT SELECT ON company_fiscal_config TO emporio_delivery_dev_user;
    ALTER TABLE cash_registers ADD COLUMN email_status text, ADD COLUMN email_attempts int,
      ADD COLUMN email_sent_at timestamp, ADD COLUMN email_last_attempt_at timestamp, ADD COLUMN email_last_error text;
    INSERT INTO sales(total_amount,daily_sale_number,status,created_at)
      VALUES(1,999,'cancelled',(now() AT TIME ZONE 'America/Boa_Vista') - interval '2 days');
  `);
  const run = fn => withPdvSession(pdv,session,fn);
  const one = async sql => (await admin.query(sql)).rows[0];
  async function waiting(n) {
    for(let i=0;i<100;i++) {
      const row=await one("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid)) > 0");
      if(row.n>=n) return;
      await pause(20);
    }
    throw Error('A concorrência esperada não ocorreu');
  }
  await t.test('bloqueia destino errado antes do callback',async()=>{
    await assert.rejects(withPdvSession(pool('emporio_delivery_dev',USER),session,()=>assert.fail()),/Destino/);
  });
  await t.test('oito vendas de balcão e oito Delivery, números únicos de 100 a 115',async()=>{
    await Promise.all(Array.from({length:8},(_,i)=>[
      run(c=>counter(c,cart)),record(pdv,order(900020000+i)),
    ]).flat());
    const {rows}=await admin.query("SELECT daily_sale_number n FROM sales WHERE status <> 'cancelled' ORDER BY n");
    assert.deepEqual(rows.map(r=>r.n),Array.from({length:16},(_,i)=>100+i));
    assert.equal((await one("SELECT count(*)::int n FROM sales WHERE sale_channel IS NULL AND status='pending'")).n,8);
  });
  await t.test('fechamento aguarda baixa de estoque e inclui sangria integral',async()=>{
    const blocker=await admin.connect();
    await blocker.query('BEGIN');
    await blocker.query("SELECT id FROM products WHERE id='test-meio-cento' FOR UPDATE");
    const sale=record(pdv,order(900020100));
    let closing;
    try {
      await waiting(1);
      closing=run(c=>close(c,{closingAmount:935}));
      await waiting(2);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
    const [result,report]=await Promise.all([sale,closing]);
    assert.equal(result.number,116);
    assert.equal(report.salesTotal,880);
    assert.equal(report.withdrawals,45);
    assert.equal(report.expectedCashAmount,935);
    assert.equal(report.difference,0);
  });
  await t.test('fechamento primeiro recusa nova venda e sangria, mas admite reconsulta',async()=>{
    await admin.query("UPDATE cash_registers SET status='open', closed_at=NULL");
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    const closing=run(async c=>{ entered.resolve(); await release.promise; return close(c,{closingAmount:935}); });
    await entered.promise;
    const pending=Promise.allSettled([
      record(pdv,order(900020101)),run(c=>counter(c,cart)),
      run(c=>withdraw(c,{type:'withdrawal',amount:5,description:'Teste'})),
    ]);
    try { await waiting(3); } finally { release.resolve(); }
    await closing;
    for(const r of await pending) {
      assert.equal(r.status,'rejected');
      assert.match(r.reason.message,/Caixa fechado/);
    }
    assert.equal((await record(pdv,order(900020100))).duplicate,true);
    assert.equal((await one('SELECT count(*)::int n FROM cash_transactions')).n,9);
    assert.equal((await one("SELECT count(*)::int n FROM sales WHERE status<>'cancelled'")).n,17);
  });
  await t.test('reserva 250, compra 80, recebido 100, troco 20, frete zero', async()=>{
    await admin.query(`
      UPDATE sales SET created_at=created_at-interval '3 days';
      INSERT INTO cash_registers(id,opening_amount,status,opened_at)
        VALUES('troco-250',250,'open',(now() AT TIME ZONE 'America/Boa_Vista') - interval '12 hours')`);
    const config={registerId:'troco-250'};
    const sale=prepare({
      store_code:'aparecida',external_order_id:900020250,order_status:'delivered',payment_status:'pending',
      motoboy_id:'demo',motoboy_name:'Teste',total:80,subtotal:80,delivery_fee:0,
      items:[{product_name:'Meio Cento - 50 unidades',category:'salgados',unit_price:80,quantity:1,flavors:[]}],
      settlement_preview_at:'test',settlement_preview:[{type:'cash',amount_cents:10000,change_cents:2000,net_cents:8000}],
    });
    const result=await record(pdv,sale,config);
    const paid=await admin.query("SELECT amount::int net FROM sale_payments WHERE sale_id=$1 AND payment_type='cash'",[result.id]);
    assert.deepEqual(paid.rows,[{net:80}]);
    const report=await withPdvSession(pdv,config,c=>close(c,{closingAmount:330}));
    assert.equal(report.salesTotal,80);
    assert.equal(report.cashSales,80);
    assert.equal(report.withdrawals,0);
    assert.equal(report.expectedCashAmount,330);
    assert.equal(report.difference,0);
  });
}));
