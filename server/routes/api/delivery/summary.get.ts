import { channelMetrics } from '../../../lib/delivery-channel-metrics.mjs';
import { setResponseHeader } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';

export default defineEventHandler(async (event) => {
  authorizeDelivery(event);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  // Data original do pedido, no fuso da loja. Não usa a lista paginada do painel.
  // Cada pedido é agregado uma vez; nenhuma junção com itens/fila ou vendas.
  const { rows } = await deliveryQuery(`
    WITH bounds AS (
      SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'America/Boa_Vista')::date AS day
    )
    SELECT to_char(b.day, 'DD/MM/YYYY') AS business_date,
      COUNT(o.id) FILTER (WHERE o.order_status <> 'cancelled')::int AS order_count,
      COUNT(o.id) FILTER (WHERE o.order_status = 'cancelled')::int AS cancelled_count,
      COALESCE(SUM(o.total) FILTER (WHERE o.order_status <> 'cancelled'), 0)::text AS order_total,
      COALESCE(SUM(o.subtotal) FILTER (WHERE o.order_status <> 'cancelled'), 0)::text AS subtotal,
      COALESCE(SUM(o.delivery_fee) FILTER (WHERE o.order_status <> 'cancelled'), 0)::text AS delivery_fees,
      COALESCE(ROUND(AVG(o.total) FILTER (WHERE o.order_status <> 'cancelled'), 2), 0)::text AS average_ticket,
      COALESCE(jsonb_agg(jsonb_build_object('id', o.finance_test_sale_id::text, 'total', o.total::text))
        FILTER (WHERE o.order_status = 'delivered' AND o.finance_test_sale_id IS NOT NULL),
        '[]'::jsonb) AS test_sales,
      COALESCE(SUM(o.total) FILTER (WHERE o.order_status <> 'cancelled' AND o.payment_status = 'paid'), 0)::text AS paid_total,
      COALESCE(SUM(o.total) FILTER (WHERE o.order_status <> 'cancelled' AND o.payment_status = 'pending'), 0)::text AS pending_total,
      COALESCE(SUM(o.total) FILTER (WHERE o.order_status <> 'cancelled' AND o.payment_status = 'refunded'), 0)::text AS refunded_total
    FROM bounds b
    LEFT JOIN public.delivery_orders o ON o.store_code = $1
      AND o.source_created_at >= (b.day::timestamp AT TIME ZONE 'America/Boa_Vista')
      AND o.source_created_at < ((b.day + 1)::timestamp AT TIME ZONE 'America/Boa_Vista')
    GROUP BY b.day
  `, [STORE]);
  const { test_sales, ...summary } = rows[0];
  const delivery = channelMetrics(test_sales);
  return {
    store: STORE,
    summary: {
      ...summary,
      test_sales_total: delivery?.total ?? null,
    },
    checked_at: new Date().toISOString(),
  };
});
