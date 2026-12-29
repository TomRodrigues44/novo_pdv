import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {normalizePayments} from '../server/lib/delivery-payment-preview.mjs';
import {setupCancellation} from './delivery-cancel-lab.mjs';
import {handler} from './delivery-sql-handler.mjs';
import assert from 'node:assert/strict';

export async function exerciseOperations(db,source){
  const dev={};
  const code=ts.transpileModule(readFileSync(new URL('../server/lib/delivery-dev.ts',import.meta.url),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('exports','require',code)(dev,()=>({}));
  await setupCancellation(db);
  await db.query("CREATE TABLE motoboys(id text,name text); INSERT INTO motoboys VALUES ('m','Teste'); GRANT SELECT ON motoboys TO emporio_delivery_dev_user");
  const {rows:[{id}]}=await db.query("INSERT INTO delivery_orders(store_code,external_order_id,order_status,payment_status,subtotal,delivery_fee,total) VALUES ('aparecida',900040001,'received','pending',35,5,40) RETURNING id::text");
  await db.query("INSERT INTO delivery_order_items(order_id,product_name,category,quantity,unit_price,flavors) VALUES ($1,'Entrega','demo',1,35,'[]')",[id]);
  const put=name=>body=>handler('delivery/'+name+'.put.ts',[],{
    'h3':{readBody:async()=>body,getHeader:()=> 'application/json'},
    '../../../lib/delivery-payment-preview.mjs':{normalizePayments},
    '../../../lib/delivery-dev':{STORE:dev.STORE,authorizeDelivery:()=>{},deliveryQuery:source.query.bind(source),
      NEXT_STATUS:dev.NEXT_STATUS}
  })(source,body);
  const move=(expected,next)=>put('status')({id,expected,next});
  async function race(fn){
    const r=await Promise.allSettled([fn(),fn()]);
    assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(r.find(x=>x.status==='rejected').reason.statusCode,409);
  }
  await race(()=>move('received','preparing'));
  await move('preparing','ready');
  await assert.rejects(move('ready','out_for_delivery'),{statusCode:409});
  await race(()=>put('motoboy')({id,expected_status:'ready',expected_motoboy_id:null,motoboy_id:'m'}));
  await move('ready','out_for_delivery');
  await race(()=>move('out_for_delivery','delivered'));
  const settle=payments=>put('settlement-preview')({id,payments});
  const mixed=[{type:'pix',amount:15},{type:'cash',amount:35,change:10}];
  await Promise.all([settle(mixed),settle(mixed)]);
  await assert.rejects(settle([{type:'pix',amount:40}]),{statusCode:409});
}
