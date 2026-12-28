import { setResponseHeader } from 'h3';
import { requireRole } from '../../../lib/auth';
import { requireDeliveryCheckTarget } from '../../../lib/delivery-check';
import { deliveryQuery, STORE } from '../../../lib/delivery-dev';
import { channelMetrics } from '../../../lib/delivery-channel-metrics.mjs';

export default defineEventHandler(async (event) => {
  requireDeliveryCheckTarget();
  requireRole(event.context.authUser ?? null, ['admin', 'manager']);
  setResponseHeader(event, 'Cache-Control', 'no-store');

  // Janela móvel pela data do registro financeiro de teste, sem consultar vendas comerciais.
  const { rows } = await deliveryQuery(`
    SELECT finance_test_sale_id::text AS id, total::text AS total
    FROM public.delivery_orders
    WHERE store_code = $1 AND order_status = 'delivered'
      AND external_order_id BETWEEN 900000000 AND 900999999
      AND finance_test_sale_id IS NOT NULL
      AND finance_test_at >= CURRENT_TIMESTAMP - INTERVAL '168 hours'
      AND finance_test_at <= CURRENT_TIMESTAMP
  `, [STORE]);
  // Cenário fixo e isolado até existir um canal comercial explícito no PDV.
  const example = channelMetrics([
    { id: 'demo-1', total: '18.50' },
    { id: 'demo-2', total: '27.50' },
    { id: 'demo-3', total: '35.00' },
  ]);
  return { counter_example: example, delivery_test: channelMetrics(rows) };
});
