import { getHeader, readBody } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';

export default defineEventHandler(async event=>{
 authorizeDelivery(event);
 if(!getHeader(event,'content-type')?.toLowerCase().startsWith('application/json'))throw createError({statusCode:415,statusMessage:'Use application/json.'});
 const {id,type}=await readBody(event)??{};
 if(typeof id!=='string'||!(/^[1-9][0-9]{0,18}$/).test(id)||BigInt(id)>9223372036854775807n||!['quote','fiscal'].includes(type))throw createError({statusCode:400,statusMessage:'Dados invalidos.'});
 // Uma escolha de teste por pedido. Não chama SEFAZ, não grava nota fiscal, não cria venda.
 const result=await deliveryQuery(`UPDATE public.delivery_orders SET document_test_type=$1,document_test_at=NOW(),updated_at=NOW()
 WHERE id=$2::bigint AND store_code=$3 AND external_order_id BETWEEN 900000000 AND 900999999
 AND order_status='delivered' AND payment_status <> 'refunded' AND finance_test_sale_id IS NOT NULL AND settlement_preview_at IS NOT NULL AND document_test_type IS NULL
 RETURNING document_test_type,document_test_at`,[type,id,STORE]);
 if(result.rowCount)return {success:true,simulation:true,document:result.rows[0]};
 const retry=await deliveryQuery(`SELECT document_test_type,document_test_at FROM public.delivery_orders WHERE id=$1::bigint AND store_code=$2 AND external_order_id BETWEEN 900000000 AND 900999999 AND order_status='delivered' AND payment_status <> 'refunded' AND finance_test_sale_id IS NOT NULL AND document_test_type=$3`,[id,STORE,type]);
 if(retry.rowCount)return {success:true,simulation:true,document:retry.rows[0]};
 throw createError({statusCode:409,statusMessage:'Venda de teste pendente ou escolha ja registrada. Atualize o painel.'});
});
