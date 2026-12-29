import {readFileSync,existsSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {isolatedPg} from './delivery-isolated-pg.mjs';

const file='node_modules/.cache/pdv-schema-stage2.json';
test('V004.1 sobre metadados comerciais locais, sem linhas do clone',{skip:!existsSync(file)},async()=>isolatedPg(async(pool,port)=>{
  const {columns}=JSON.parse(readFileSync(file,'utf8'));
  const tables=['cash_registers','cash_transactions','products','motoboys','sale_items','sale_payments','sales'];
  const types=new Set(['text','timestamp','numeric','bool','jsonb','varchar','int4','_text','timestamptz','int8']);
  assert.equal(columns.length,68);
  const db=pool('emporio_delivery_finance_dev');
  const c=await db.connect();
  try {
    for(const t of tables){
      const fields=columns.filter(x=>x.t===t).map(({c,ty,n})=>{
        assert.match(c,/^[a-z_]+$/);
        assert.ok(types.has(ty)&&['YES','NO'].includes(n));
        return '"'+c+'" '+(ty==='_text'?'text[]':ty)+(n==='NO'?' NOT NULL':'')+(c==='id'?' PRIMARY KEY':'');
      });
      await c.query('CREATE TABLE '+t+' ('+fields.join(',')+')');
    }
    const snapshot=async()=> (await c.query("SELECT table_name t,column_name c,udt_name ty,is_nullable n FROM information_schema.columns WHERE table_schema='public'")).rows;
    const before=await snapshot();
    assert.equal(before.length,columns.length);
    for(const {t,c,ty,n} of columns)assert.ok(before.some(x=>x.t===t&&x.c===c&&x.ty===ty&&x.n===n));
    await c.query("SELECT set_config('emporio.stage4_port',$1,false)",[String(port)]);
    const sql=readFileSync(new URL('./homolog/V004_1__commercial.sql',import.meta.url),'utf8');
    await c.query(sql);
    const after=await snapshot();
    await c.query(sql);
    assert.deepEqual((await snapshot()).map((x=>JSON.stringify(x))).sort(),after.map(x=>JSON.stringify(x)).sort());
    console.log('metadata PASS',before.length,after.length);
  } finally {c.release()}
}));
