import { setResponseHeader } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';
import { sql } from '../../../utils/db';

export default defineEventHandler(async event=>{
 authorizeDelivery(event);setResponseHeader(event,'Cache-Control','no-store');
 const {rows:reference}=await deliveryQuery('SELECT source_name,source_category,pdv_product_id,observed_network FROM public.delivery_catalog_reference WHERE store_code=$1 ORDER BY source_category,source_name',[STORE]);
 const products=await sql.transaction(async tx=>{
  await tx.query('SET TRANSACTION READ ONLY');
  const [target]=await tx`SELECT current_database() AS db,host(inet_server_addr()) AS host`;
  if(target?.db!=='pdv_local'||!['::1','127.0.0.1'].includes(target?.host))throw createError({statusCode:409,statusMessage:'A conferencia exige pdv_local local.'});
  return await tx`SELECT id::text AS id,name,category,price::text AS price,available,COALESCE(jsonb_typeof(fiscal)='object' AND fiscal<>'{}'::jsonb,false) AS fiscal_present FROM public.products`;
 });
 const byId=new Map(products.map(p=>[String(p.id),p]));
 const items=reference.map(r=>{
  const p=byId.get(String(r.pdv_product_id));
  const status=!p?'missing':p.name!==r.source_name||p.category!==r.source_category?'mismatch':p.available!==true?'inactive':'match';
  return { ...r, status, price:p?.price??null, pdv_name:p?.name??null,pdv_category:p?.category??null,fiscal_present:p?.fiscal_present??false };
 });
 const {rows:unmapped}=await deliveryQuery(`SELECT i.product_name,i.category,count(*)::int AS occurrences FROM public.delivery_order_items i JOIN public.delivery_orders o ON o.id=i.order_id LEFT JOIN public.delivery_catalog_reference m ON m.store_code=o.store_code AND m.source_name=i.product_name AND m.source_category=i.category WHERE o.store_code=$1 AND o.order_status<>'cancelled' AND m.pdv_product_id IS NULL GROUP BY i.product_name,i.category ORDER BY i.product_name`,[STORE]);
 return {store:STORE,items,unmapped,checked_at:new Date().toISOString()};
});
