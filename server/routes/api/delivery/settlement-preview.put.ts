import { getHeader, readBody } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';
import { normalizePayments } from '../../../lib/delivery-payment-preview.mjs';

export default defineEventHandler(async event => {
  authorizeDelivery(event);
  if (!getHeader(event,'content-type')?.toLowerCase().startsWith('application/json')) throw createError({statusCode:415,statusMessage:'Use application/json.'});
  const body=await readBody(event), id=body?.id;
  if(typeof id!=='string'||!(/^[1-9][0-9]{0,18}$/).test(id)||BigInt(id)>9223372036854775807n)throw createError({statusCode:400,statusMessage:'Pedido invalido.'});
  const {rows:[order]}=await deliveryQuery(`SELECT total, order_status, motoboy_id, payment_status FROM public.delivery_orders WHERE id=$1::bigint AND store_code=$2`,[id,STORE]);
  if(!order)throw createError({statusCode:404,statusMessage:'Pedido nao encontrado.'});
  if(order.order_status!=='delivered'||!order.motoboy_id||order.payment_status==='refunded')throw createError({statusCode:409,statusMessage:'Confirme entrega e motoboy. Pedido estornado nao pode ser simulado.'});
  let preview;
  try { preview=normalizePayments(body?.payments,order.total); } catch { throw createError({statusCode:400,statusMessage:'Confira os valores, as formas e o troco.'}); }
  const json=JSON.stringify(preview);
  // Um acerto de teste por pedido. Reenvio idêntico não cria nova gravação.
  const result=await deliveryQuery(`UPDATE public.delivery_orders SET settlement_preview=$1::jsonb, settlement_preview_at=NOW(), updated_at=NOW()
    WHERE id=$2::bigint AND store_code=$3 AND order_status='delivered' AND motoboy_id=$4 AND total=$5::numeric AND payment_status <> 'refunded' AND settlement_preview IS NULL
    RETURNING settlement_preview_at`,[json,id,STORE,order.motoboy_id,order.total]);
  if(result.rowCount)return {success:true,simulation:true,duplicate:false};
  const retry=await deliveryQuery(`SELECT id FROM public.delivery_orders WHERE id=$1::bigint AND store_code=$2 AND order_status='delivered' AND payment_status <> 'refunded' AND settlement_preview=$3::jsonb`,[id,STORE,json]);
  if(retry.rowCount)return {success:true,simulation:true,duplicate:true};
  throw createError({statusCode:409,statusMessage:'Pedido alterado ou acerto ja simulado. Atualize.'});
});
