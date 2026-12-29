// Adaptador de integração em ensaio. Nenhuma rota de produção o invoca.
import { prepare, record, USER } from './delivery-finance-core.mjs';

const SOURCE = 'emporio_delivery_dev';

export async function settleDelivery({ source, pdv, store, externalId, registerId, reconcileOnly = false, homolog = false, fixturePort = undefined }) {
  if (store !== 'aparecida' || !/^900\d{6}$/.test(String(externalId))) {
    throw Error('Pedido fora do ensaio');
  }
  if (!reconcileOnly && (typeof registerId !== 'string' || !registerId.trim())) {
    throw Error('Informe a sessão de caixa esperada');
  }
  const client = await source.connect();
  try {
    const { rows: [target] } = await client.query(
      'SELECT current_database() db, current_user usr, host(inet_server_addr()) host, inet_server_port() port');
    const panel = fixturePort !== undefined;
    if (homolog && (fixturePort !== 55476 || process.env.NODE_ENV !== 'development'
        || process.env.EMPORIO_HOMOLOG !== '1' || process.env.EMPORIO_DELIVERY_DEV_ENABLED !== '1')) {
      throw Error('Homologacao desabilitada');
    }
    if (panel && (externalId !== (homolog ? 900075001 : 900024601) || registerId !== 'caixa-teste'
        || !Number.isInteger(fixturePort) || fixturePort === 5432
        || target.port !== fixturePort || target.host !== '127.0.0.1')) throw Error('Fixture inválida');
    if (target.db !== (homolog ? 'emporio_orders_homolog_dev' : panel ? 'emporio_panel_orders_fixture' : SOURCE) || target.usr !== USER || !['127.0.0.1', '::1'].includes(target.host)) {
      throw Error('Origem fora do ensaio');
    }
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Serializa mudanças de estado e acerto enquanto o PDV confirma a venda.
    const { rows } = await client.query(`
      SELECT id, store_code, external_order_id, order_status, payment_status,
             motoboy_id, motoboy_name, subtotal, delivery_fee, total,
             settlement_preview, settlement_preview_at, finance_test_sale_id,
             customer_name, customer_phone, street, address_number, neighborhood,
             complement, reference_point, cep, notes
      FROM public.delivery_orders
      WHERE store_code = $1 AND external_order_id = $2
      FOR UPDATE`, [store, externalId]);
    if (rows.length !== 1) throw Error('Origem ausente ou ambígua');
    const raw = rows[0];
    if (!['pending', 'paid'].includes(raw.payment_status)) throw Error('Pagamento de origem incompatível');
    const items = await client.query(`
      SELECT product_name, category, quantity, unit_price::text, flavors
      FROM public.delivery_order_items WHERE order_id = $1 ORDER BY id FOR SHARE`, [raw.id]);
    const order = prepare({ ...raw, items: items.rows });
    // A confirmação comercial precede o vínculo. Recuperação explícita nunca cria uma venda.
    const sale = await record(pdv, order, {
      registerId, homolog, fixturePort,
      lookupOnly: reconcileOnly || raw.finance_test_sale_id != null,
    });
    if (raw.finance_test_sale_id != null && String(raw.finance_test_sale_id) !== String(sale.id)) {
      throw Error('Vínculo financeiro divergente');
    }
    if (raw.finance_test_sale_id == null) {
      const ack = await client.query(`
        UPDATE public.delivery_orders
        SET finance_test_sale_id = $1, finance_test_daily_number = $2,
            finance_test_at = NOW(), updated_at = NOW()
        WHERE id = $3 AND store_code = $4 AND external_order_id = $5
          AND finance_test_sale_id IS NULL AND order_status = 'delivered'
          AND payment_status <> 'refunded'`, [sale.id, sale.number, raw.id, store, externalId]);
      if (ack.rowCount !== 1) throw Error('Vínculo pendente');
    }
    await client.query('COMMIT');
    return { ...sale, simulation: true, linked: true };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
