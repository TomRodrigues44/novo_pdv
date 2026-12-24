import { getHeader, readBody } from 'h3';
import { authorizeDelivery, deliveryQuery, NEXT_STATUS, STORE } from '../../../lib/delivery-dev';

export default defineEventHandler(async (event) => {
  authorizeDelivery(event);
  if (!getHeader(event, 'content-type')?.toLowerCase().startsWith('application/json')) {
    throw createError({ statusCode: 415, statusMessage: 'Use application/json.' });
  }
  const body = await readBody(event);
  const id = body?.id;
  const expected = body?.expected;
  const next = body?.next;
  if (typeof id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n || typeof expected !== 'string' ||
    !Object.prototype.hasOwnProperty.call(NEXT_STATUS, expected) || NEXT_STATUS[expected] !== next) {
    throw createError({ statusCode: 400, statusMessage: 'Transicao de pedido invalida.' });
  }
  // Compare-and-set: impede que duas telas avancem a mesma etapa indevidamente.
  const result = await deliveryQuery(`
    UPDATE public.delivery_orders SET order_status = $1, updated_at = NOW()
    WHERE id = $2 AND store_code = $3 AND order_status = $4
      AND ($1 <> 'out_for_delivery' OR (motoboy_id IS NOT NULL AND motoboy_name IS NOT NULL))
    RETURNING id::text AS id, order_status
  `, [next, id, STORE, expected]);
  if (!result.rowCount) throw createError({ statusCode: 409, statusMessage: 'Pedido alterado, indisponivel ou sem motoboy. Atualize o painel.' });
  return { success: true, order: result.rows[0] };
});
