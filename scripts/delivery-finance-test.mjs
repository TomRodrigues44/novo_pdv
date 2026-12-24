import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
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
async function snapshot(pool,o){const c=await pool.connect();try{await guard(c,TARGET);const {rows:[r]}=await c.query(`SELECT (SELECT count(*)::int FROM public.sales) sales,(SELECT count(*)::int FROM public.sale_items) items,(SELECT count(*)::int FROM public.sale_payments) payments,(SELECT count(*)::int FROM public.cash_transactions) withdrawals,(SELECT jsonb_object_agg(id,stock) FROM public.products) stock`);return r;}finally{c.release();}}
async function main(){
 if(process.argv.includes('--self-test')){const order={store_code:'aparecida',external_order_id:'900000001',order_status:'delivered',payment_status:'pending',settlement_preview_at:'test',motoboy_id:'test',motoboy_name:'Teste',total:'110.00',delivery_fee:'10.00',subtotal:'100.00',items:[{product_name:'Cento - 100 unidades',category:'salgados',quantity:1,unit_price:'65.00',flavors:[]},{product_name:'Meio Cento - 50 unidades',category:'salgados',quantity:1,unit_price:'35.00',flavors:[]}],settlement_preview:[{type:'pix',amount_cents:10000,change_cents:0,net_cents:10000},{type:'cash',amount_cents:5000,change_cents:4000,net_cents:1000}]};const p=prepare(order);assert.equal(p.payments[1].net_cents,1000);assert.equal(p.total,11000);assert.throws(()=>prepare({...order,total:111}));assert.throws(()=>prepare({...order,settlement_preview:[{type:'pix',amount_cents:11000,change_cents:100,net_cents:10900}]}));assert.throws(()=>prepare({...order,external_order_id:'123'}));console.log('SELF-TEST OK: valores, troco, pagamento misto, pedidos fictícios e hash. Sem banco.');return;}
 const flag=process.argv.indexOf('--order-number'),number=Number(process.argv[flag+1]);if(flag<0||!Number.isSafeInteger(number)||number<1)throw Error('Use --order-number 101');
 const password=process.env.EMPORIO_LOCAL_PASSWORD;if(!password)throw Error('Informe EMPORIO_LOCAL_PASSWORD.');
 const {Pool}=await import('pg');const pool=db=>new Pool({host:'::1',port:5432,database:db,user:USER,password,max:2,connectionTimeoutMillis:5000});
 const src=pool(SOURCE),dst=pool(TARGET);try{
 const c=await src.connect();let raw;try{await guard(c,SOURCE);const {rows}=await c.query(`SELECT o.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('product_name',i.product_name,'category',i.category,'quantity',i.quantity,'unit_price',i.unit_price::text,'flavors',i.flavors) ORDER BY i.id) FROM public.delivery_order_items i WHERE i.order_id=o.id),'[]'::jsonb) items FROM public.delivery_orders o WHERE store_code='aparecida' AND order_number=$1 AND external_order_id BETWEEN 900000000 AND 900999999`,[number]);if(rows.length!==1)throw Error('Pedido fictício não encontrado ou senha repetida.');raw=rows[0];}finally{c.release();}
 const o=prepare(raw);console.log('Teste isolado:',TARGET,'| Pedido #'+number,'| R$',money(o.total),'| Taxa R$',money(o.fee));
 const before=await snapshot(dst,o);const check=await dst.connect();let already;try{await guard(check,TARGET);already=await existing(check,o);}finally{check.release();}
 if(!already){await assert.rejects(record(dst,o,{fail:true}),/FALHA_TESTE_ANTES_COMMIT/);assert.deepEqual(await snapshot(dst,o),before);console.log('ROLLBACK OK: falha antes do commit não deixou vendas, itens, pagamentos, estoque ou sangria alterados.');}
 else console.log('Venda de teste existente: rollback inicial não repetido.');
 const first=await record(dst,o),after=await snapshot(dst,o),second=await record(dst,o);assert.equal(second.id,first.id);assert.equal(second.duplicate,true);assert.deepEqual(await snapshot(dst,o),after);
 if(!first.duplicate){assert.equal(after.sales,before.sales+1);assert.equal(after.items,before.items+o.items.length);assert.equal(after.payments,before.payments+o.payments.length);assert.equal(after.withdrawals,before.withdrawals+(o.fee>0?1:0));}
 const verify=await dst.connect();try{await guard(verify,TARGET);const {rows:[v]}=await verify.query(`SELECT s.total_amount,s.freight,(SELECT COALESCE(sum(amount),0) FROM public.sale_payments WHERE sale_id=s.id) paid,(SELECT COALESCE(sum(quantity*price),0) FROM public.sale_items WHERE sale_id=s.id) products,(SELECT COALESCE(sum(amount),0) FROM public.cash_transactions WHERE delivery_sale_id=s.id) withdrawal FROM public.sales s WHERE s.id=$1`,[first.id]);assert.equal(cents(v.total_amount),o.total);assert.equal(cents(v.paid),o.total);assert.equal(cents(v.freight),o.fee);assert.equal(cents(v.withdrawal),o.fee);assert.equal(cents(v.products),o.total-o.fee);console.log('CONFERÊNCIA OK: venda = pagamentos = produtos + taxa; sangria vinculada à venda.');}finally{verify.release();}
 console.log('VENDA DE TESTE:',first.id,'| Senha PDV teste:',first.number,'| Duplicidade protegida:',second.duplicate);console.table(o.payments.map(p=>({forma:p.type,recebido:money(p.amount_cents),troco:money(p.change_cents),liquido:money(p.net_cents)})));console.log('Estoque fictício:',after.stock);console.log('Nenhuma venda real, NFC-e, impressão ou atualização de pdv_local realizada.');
 }finally{await Promise.all([src.end(),dst.end()]);}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('Teste interrompido:',e.code??e.message);process.exitCode=1;});
