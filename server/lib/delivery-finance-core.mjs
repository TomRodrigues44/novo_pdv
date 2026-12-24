// Núcleo usado e validado no teste V1.4.2, restrito ao banco financeiro fictício.
import {createHash} from 'node:crypto';
const SOURCE='emporio_delivery_dev', TARGET='emporio_delivery_finance_dev', USER='emporio_delivery_dev_user';
const money=c=>(c/100).toFixed(2);
function cents(x){
 if((typeof x!=='number'&&typeof x!=='string')||(typeof x==='string'&&!/^\d+(\.\d{1,2})?$/.test(x)))throw Error('Valor inválido');
 const n=Number(x),v=Math.round(n*100);if(!Number.isSafeInteger(v)||v<0||v>999999999999||Math.abs(n*100-v)>0.0002)throw Error('Valor inválido');return v;
}
function prepare(order){
 if(order.store_code!=='aparecida'||!/^900[0-9]{6}$/.test(String(order.external_order_id))||order.order_status!=='delivered'||order.payment_status==='refunded'||!order.settlement_preview_at||!order.motoboy_id||!order.motoboy_name)throw Error('Somente pedido fictício entregue, com motoboy e acerto simulado.');
 const total=cents(order.total),fee=cents(order.delivery_fee),subtotal=cents(order.subtotal);
 if(total<=0||subtotal+fee!==total||!Array.isArray(order.items)||!order.items.length)throw Error('Total/itens inválidos');
 const items=order.items.map(i=>{if(!Number.isSafeInteger(i.quantity)||i.quantity<=0||!i.product_name||!i.category||!Array.isArray(i.flavors)||i.flavors.some(x=>typeof x!=='string'))throw Error('Item inválido');return {name:i.product_name,category:i.category,quantity:i.quantity,price:cents(i.unit_price),flavors:i.flavors};});
 if(items.reduce((s,i)=>s+i.price*i.quantity,0)!==subtotal)throw Error('Subtotal dos itens divergente');
 if(!Array.isArray(order.settlement_preview)||!order.settlement_preview.length||order.settlement_preview.length>30)throw Error('Acerto inválido');
 const payments=order.settlement_preview.map(p=>{const a=p.amount_cents,c=p.change_cents,n=p.net_cents;if(!['cash','pix','debit','credit'].includes(p.type)||![a,c,n].every(Number.isSafeInteger)||a<=0||c<0||n<=0||a-c!==n||(p.type!=='cash'&&c!==0))throw Error('Pagamento inválido');return {type:p.type,amount_cents:a,change_cents:c,net_cents:n};});
 if(payments.reduce((s,p)=>s+p.net_cents,0)!==total)throw Error('Pagamento não quita total');
 const source={store:order.store_code,external:String(order.external_order_id),total,fee,items,payments,riderId:String(order.motoboy_id),riderName:order.motoboy_name,
  delivery:{name:order.customer_name,phone:order.customer_phone,address:order.street,number:order.address_number,neighborhood:order.neighborhood,notes:[order.complement,order.reference_point,order.cep,order.notes].filter(Boolean).join(' | ')}};
 return {...source,hash:createHash('sha256').update(JSON.stringify(source)).digest('hex')};
}
async function guard(client,db){const {rows:[r]}=await client.query('SELECT current_database() db,current_user usr,host(inet_server_addr()) host');if(r.db!==db||r.usr!==USER||!['::1','127.0.0.1'].includes(r.host))throw Error('Conexão fora do ambiente de testes.');}
async function existing(c,o){const {rows:[r]}=await c.query('SELECT id,daily_sale_number,request_hash FROM public.sales WHERE external_store_code=$1 AND external_order_id=$2::bigint',[o.store,o.external]);if(r&&r.request_hash!==o.hash)throw Error('Pedido já registrado com dados diferentes; revisar manualmente.');return r;}
async function record(pool,o,{fail=false}={}){
 const c=await pool.connect();try{await guard(c,TARGET);await c.query('BEGIN');await c.query("SET LOCAL TIME ZONE 'America/Boa_Vista'");
 let old=await existing(c,o);if(old){await c.query('COMMIT');return {id:old.id,number:old.daily_sale_number,duplicate:true};}
 // A trava serializa os testes do caixa e a numeração diária. Não invoca /api/sales.
 const {rows:[register]}=await c.query("SELECT id FROM public.cash_registers WHERE id='caixa-teste' AND status='open' FOR UPDATE");
 if(!register)throw Error('Caixa fictício fechado');old=await existing(c,o);if(old){await c.query('COMMIT');return {id:old.id,number:old.daily_sale_number,duplicate:true};}
 const {rows:[seq]}=await c.query('SELECT COALESCE(MAX(daily_sale_number),99)+1 AS next FROM public.sales WHERE created_at::date=CURRENT_DATE');
 const d=o.delivery;
 const {rows:[sale]}=await c.query(`INSERT INTO public.sales(total_amount,freight,status,daily_sale_number,delivery_name,delivery_phone,delivery_address,delivery_number,delivery_neighborhood,delivery_notes,external_store_code,external_order_id,cash_register_id,motoboy_id,motoboy_name,request_hash,payments)
 VALUES($1,$2,'delivered',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb) RETURNING id,daily_sale_number`,[money(o.total),money(o.fee),seq.next,d.name,d.phone,d.address,d.number,d.neighborhood,d.notes,o.store,o.external,register.id,o.riderId,o.riderName,o.hash,JSON.stringify(o.payments)]);
 for(const i of o.items){const {rows:[p]}=await c.query('SELECT product_id FROM public.delivery_product_map WHERE source_name=$1 AND source_category=$2',[i.name,i.category]);if(!p)throw Error('Produto sem mapeamento: '+i.name);
  const update=await c.query('UPDATE public.products SET stock=stock-$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND available IS TRUE AND stock >= $1 RETURNING id',[i.quantity,p.product_id]);if(!update.rowCount)throw Error('Estoque fictício indisponível: '+i.name);
  await c.query('INSERT INTO public.sale_items(sale_id,product_id,product_name,quantity,price,flavors) VALUES($1,$2,$3,$4,$5,$6::text[])',[sale.id,p.product_id,i.name,i.quantity,money(i.price),i.flavors]);}
 for(const p of o.payments)await c.query('INSERT INTO public.sale_payments(sale_id,payment_type,amount) VALUES($1,$2,$3)',[sale.id,p.type,money(p.net_cents)]);
 if(o.fee>0)await c.query("INSERT INTO public.cash_transactions(id,cash_register_id,type,amount,description,delivery_sale_id) VALUES($1,$2,'withdrawal',$3,$4,$5)",['delivery-test-'+sale.id,register.id,money(o.fee),'Taxa Entrega - '+o.riderName,sale.id]);
 if(fail)throw Error('FALHA_TESTE_ANTES_COMMIT');
 await c.query('COMMIT');return {id:sale.id,number:sale.daily_sale_number,duplicate:false};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}

export {prepare,record,TARGET,USER};
