import { Pool } from 'pg';
import type { H3Event } from 'h3';
import { requireRole } from './auth';

const DB = 'emporio_delivery_dev';
const USER = 'emporio_delivery_dev_user';
export const STORE = 'aparecida';
let pool: Pool | undefined;

export function authorizeDelivery(event: H3Event) {
  requireRole(event.context.authUser ?? null, ['admin', 'manager', 'cashier']);
  if (process.env.NODE_ENV === 'production' || process.env.EMPORIO_DELIVERY_DEV_ENABLED !== '1') {
    throw createError({ statusCode: 404, statusMessage: 'Modulo de testes desativado.' });
  }
}

export async function deliveryQuery(text: string, values: unknown[] = []) {
  if (!pool) {
    const password = process.env.EMPORIO_LOCAL_PASSWORD;
    if (!password) throw createError({ statusCode: 503, statusMessage: 'Banco Delivery de testes nao configurado.' });
    pool = new Pool({ host: '::1', port: 5432, database: DB, user: USER, password,
      max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000, statement_timeout: 8000 });
    pool.on('error', () => console.error('[delivery-dev] Conexao local interrompida.'));
  }
  const client = await pool.connect().catch(() => {
    throw createError({ statusCode: 503, statusMessage: 'Banco Delivery indisponivel.' });
  });
  try {
    const { rows: [target] } = await client.query('SELECT current_database() AS db, current_user AS usuario');
    if (target?.db !== DB || target?.usuario !== USER) {
      throw new Error('Banco de testes incorreto');
    }
    return await client.query(text, values);
  } catch {
    console.error('[delivery-dev] Falha na consulta ao banco de testes.');
    throw createError({ statusCode: 503, statusMessage: 'Falha no banco Delivery de testes.' });
  } finally {
    client.release();
  }
}

export const NEXT_STATUS: Record<string, string> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'out_for_delivery',
  out_for_delivery: 'delivered',
};
