import { readFileSync } from 'node:fs';
import { isolatedPg } from './delivery-isolated-pg.mjs';
import { settleDelivery } from '../server/lib/delivery-pdv.mjs';
import { USER } from '../server/lib/delivery-finance-core.mjs';

const sourceDb = 'emporio_panel_orders_fixture';
const financeDb = 'emporio_panel_finance_fixture';
const sql = file => readFileSync(new URL(file, import.meta.url), 'utf8');

export async function setupPanel(pool, port) {
  if (!Number.isInteger(port) || port === 5432) throw Error('Porta inválida');
  const origin = pool(sourceDb), finance = pool(financeDb);
  for (const [db, name] of [[origin, sourceDb], [finance, financeDb]]) {
    const { rows: [row] } = await db.query(`SELECT current_database() db, current_user usr,
      host(inet_server_addr()) host, inet_server_port() port`);
    if (row.db !== name || row.usr !== 'fixture' || row.host !== '127.0.0.1' || row.port !== port) {
      throw Error('Instância de teste inválida');
    }
  }
  await finance.query(sql('./delivery-finance-dev.sql').replaceAll('emporio_delivery_finance_dev', financeDb));
  await origin.query(sql('./delivery-orders-fixture.sql'));
  await origin.query(sql('./delivery-seed-order.sql'), [900024601]);
  return {
    source: pool(sourceDb, USER), pdv: pool(financeDb, USER), fixturePort: port,
    registerId: 'caixa-teste', store: 'aparecida', externalId: 900024601,
  };
}

export async function runPanel(options) {
  let recovered = false;
  try {
    await settleDelivery(options);
  } catch {
    // Uma resposta perdida permite apenas buscar a venda já existente e completar o vínculo.
    recovered = true;
  }
  const sale = await settleDelivery({ ...options, reconcileOnly: true });
  const { rows: [check] } = await options.pdv.query(`
    SELECT (SELECT count(*) FROM sales)::int sales,
      (SELECT count(*) FROM sale_items WHERE sale_id=$1)::int items,
      (SELECT sum(amount) FROM sale_payments WHERE sale_id=$1 AND payment_type='cash') cash,
      (SELECT sum(amount) FROM sale_payments WHERE sale_id=$1 AND payment_type='pix') pix,
      (SELECT count(*) FROM cash_transactions)::int fees,
      (SELECT amount FROM cash_transactions WHERE delivery_sale_id=$1 AND type='withdrawal') fee,
      (SELECT stock FROM products WHERE id='test-meio-cento') stock`, [sale.id]);
  if (!sale.linked || !sale.duplicate || check.sales !== 1 || check.items !== 1 || check.fees !== 1
      || Number(check.fee) !== 5 || Number(check.cash) !== 25 || Number(check.pix) !== 15
      || check.stock !== 99) throw Error('Conferência divergente');
  return { status: 'linked', number: sale.number, recovered, sales: check.sales, fees: check.fees };
}

if (process.send && process.env.EMPORIO_PANEL_FIXTURE === '1' && process.env.NODE_ENV === 'development') {
  let result;
  try {
    await isolatedPg(async (pool, port) => { result = await runPanel(await setupPanel(pool, port)); }, true);
    process.send(result);
  } catch {
    process.send({ status: 'unconfirmed' });
  } finally {
    process.disconnect();
  }
}
