import { Pool } from 'pg';
import { getHeader, readBody } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';
import { prepare, record, TARGET, USER } from '../../../lib/delivery-finance-core.mjs';
let pool:Pool|undefined;
function getTestPool(){
 const password=process.env.EMPORIO_LOCAL_PASSWORD;
 if(!password)throw createError({statusCode:503,statusMessage:'Banco financeiro de teste nao configurado.'});
 if(!pool){pool=new Pool({host:'::1',port:5432,database:TARGET,user:USER,password,max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:15000});pool.on('error',()=>console.error('[delivery-finance-test] Conexao interrompida.'));}
 return pool;
}
export default defineEventHandler(async event=>{
 authorizeDelivery(event);
 if(!getHeader(event,'content-type')?.toLowerCase().startsWith('application/json'))throw createError({statusCode:415,statusMessage:'Use application/json.'});
 const {id}=await readBody(event)??{};
 if(typeof id!=='string'||!(/^[1-9][0-9]{0,18}$/).test(id)||BigInt(id)>9223372036854775807n)throw createError({statusCode:400,statusMessage:'Pedido invalido.'});
 const {rows:[raw]}=await deliveryQuery(`SELECT o.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('product_name',i.product_name,'category',i.category,'quantity',i.quantity,'unit_price',i.unit_price::text,'flavors',i.flavors) ORDER BY i.id) FROM public.delivery_order_items i WHERE i.order_id=o.id),'[]'::jsonb) items FROM public.delivery_orders o WHERE id=$1::bigint AND store_code=$2 AND external_order_id BETWEEN 900000000 AND 900999999`,[id,STORE]);
 if(!raw)throw createError({statusCode:404,statusMessage:'Pedido ficticio nao encontrado.'});
 let order;
 try{order=prepare(raw);}catch{throw createError({statusCode:409,statusMessage:'Confira entrega, motoboy, itens e acerto de teste.'});}
 let sale;
 try{sale=await record(getTestPool(),order);}catch(e){
  // Nunca reenvia valores nem cria venda alternativa. Requisição seguinte recupera pelo identificador externo.
  console.error('[delivery-finance-test] Registro nao confirmado:',e instanceof Error?e.message:'erro');
  throw createError({statusCode:409,statusMessage:'Registro de teste nao confirmado. Confira caixa, mapeamento e estoque ficticios; tente novamente.'});
 }
 // A venda pode ter sido confirmada mesmo se a atualização do banco Delivery falhar.
 // O núcleo devolve o mesmo id numa nova solicitação. Não reproduz a operação financeira.
 const ack=await deliveryQuery(`UPDATE public.delivery_orders SET finance_test_sale_id=$1, finance_test_daily_number=$2, finance_test_at=COALESCE(finance_test_at,NOW()), updated_at=NOW()
 WHERE id=$3::bigint AND store_code=$4 AND order_status='delivered' AND payment_status <> 'refunded' AND settlement_preview=$5::jsonb AND motoboy_id=$6 AND (finance_test_sale_id IS NULL OR finance_test_sale_id=$1)
 RETURNING finance_test_sale_id`,[sale.id,sale.number,id,STORE,JSON.stringify(raw.settlement_preview),raw.motoboy_id]);
 if(!ack.rowCount)throw createError({statusCode:409,statusMessage:'Venda de teste registrada, mas vinculo pendente. Atualize e confira.'});
 return {success:true,simulation:true,sale_id:sale.id,daily_sale_number:sale.number,duplicate:sale.duplicate};
});
