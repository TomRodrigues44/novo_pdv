import { setResponseHeader } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';

export default defineEventHandler(async (event) => {
  authorizeDelivery(event);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  // Todos os pedidos ativos e até 100 pedidos encerrados mais recentes.
  const { rows } = await deliveryQuery(`
    WITH selected AS (
      SELECT id FROM public.delivery_orders WHERE store_code = $1
        AND (order_status NOT IN ('delivered','cancelled') OR (order_status='delivered' AND finance_test_sale_id IS NULL))
      UNION ALL
      (SELECT id FROM public.delivery_orders WHERE store_code = $1
        AND (order_status='cancelled' OR (order_status='delivered' AND finance_test_sale_id IS NOT NULL))
       ORDER BY received_at DESC, id DESC LIMIT 100)
    )
    SELECT o.id::text AS id, o.order_number, o.customer_name, o.customer_phone,
      o.street, o.address_number, o.neighborhood, o.complement, o.reference_point,
      o.cep, o.notes, o.subtotal, o.delivery_fee, o.total,
      o.payment_method, o.cash_change_for, o.payment_status, o.order_status,
      o.source_created_at, o.received_at, o.updated_at,
      o.motoboy_id, o.motoboy_name, o.motoboy_assigned_at,
      o.settlement_preview, o.settlement_preview_at,
      o.finance_test_sale_id, o.finance_test_daily_number, o.finance_test_at,
      o.document_test_type, o.document_test_at,
      o.xmin::text AS revision, to_jsonb(o)->'local_cancellation' AS cancellation,
      (to_regprocedure('public.cancel_delivery_dev(bigint,text,text,text,text)') IS NOT NULL
       AND o.external_order_id BETWEEN 900000000 AND 900999999
       AND o.external_order_id NOT IN (900000001,900024601,900075001)
       AND o.order_number::text NOT IN ('101','911')) AS can_request_cancel,
      CASE WHEN q.print_status='pending' AND o.order_status='cancelled' THEN 'blocked'
           ELSE q.print_status END AS print_status, q.attempts AS print_attempts,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id::text, 'product_name', i.product_name, 'category', i.category, 'quantity', i.quantity,
        'unit_price', i.unit_price::text, 'flavors', i.flavors
      ) ORDER BY i.id) FROM public.delivery_order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items
    FROM selected s JOIN public.delivery_orders o ON o.id = s.id
    LEFT JOIN public.delivery_print_queue q ON q.order_id = o.id
    ORDER BY o.received_at DESC, o.id DESC
  `, [STORE]);
  return { store: STORE, orders: rows, checked_at: new Date().toISOString() };
});
