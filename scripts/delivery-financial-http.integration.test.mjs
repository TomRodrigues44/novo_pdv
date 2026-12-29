import assert from 'node:assert/strict';
import {checkFinancialHttp} from './delivery-financial-http.mjs';
import {isolatedPg} from './delivery-isolated-pg.mjs';
import {readFileSync} from 'node:fs';
import test from 'node:test';

test('HTTP financeiro local com sessão e concorrência',()=>isolatedPg(async(pool,port)=>{
  const db=pool('emporio_delivery_finance_dev');
  const sql=file=>readFileSync(new URL(file,import.meta.url),'utf8');
  const schema=sql('./delivery-finance-dev.sql').replaceAll('\r','');
  const ddl=schema.slice(schema.indexOf('CREATE TABLE'),schema.indexOf('CREATE TABLE IF NOT EXISTS public.delivery_product_map'))
    .replace(/,\n sale_channel[\s\S]*?UNIQUE\(external_store_code,external_order_id\)/,'')
    .replace(/,\n delivery_sale_id integer[^\n]+/,'');
  await db.query(ddl);
  await db.query('CREATE TABLE company_fiscal_config(identificacao_loja text,created_at timestamp)');
  const c=await db.connect();
  try{
    await c.query("SELECT set_config('emporio.stage4_port',$1,false)",[String(port)]);
    const migration=sql('./homolog/V004_1__commercial.sql');
    if(process.env.TEST_NITRO_LAB==='1'){
      await c.query("INSERT INTO sales(total_amount,created_at,delivery_name) VALUES (7,'2001-01-01','Teste')");
      assert.match(migration,/COMMIT;\s*$/);
      await c.query(migration.replace(/COMMIT;\s*$/,'ROLLBACK;'));
      assert.equal((await c.query("SELECT to_regclass('public.delivery_product_map') t")).rows[0].t,null);
      await c.query(migration);
    }
    await c.query(migration);
    if(process.env.TEST_NITRO_LAB==='1'){
      assert.equal((await c.query("SELECT 1 FROM sales WHERE total_amount=7 AND delivery_name='Teste' AND sale_channel IS NULL")).rowCount,1);
    }
  }finally{c.release()}
  if(process.env.TEST_NITRO_LAB==='1') await (await import('./delivery-nitro-lab.mjs')).checkNitro(pool,port);
  else await checkFinancialHttp(pool,port);
}));
