import { allowsDeliveryCheck, verifyDeliveryTransaction } from './delivery-check-target.mjs';
import type { SqlQueryClient } from '../utils/db';

function rejectTarget(): never {
  throw createError({ statusCode: 409, statusMessage: 'Confira o banco local emporio_pdv_app_dev.' });
}

export function requireDeliveryCheckTarget() {
  if (process.env.NODE_ENV !== 'development' || process.env.EMPORIO_DELIVERY_DEV_ENABLED !== '1') {
    throw createError({ statusCode: 404, statusMessage: 'Modulo de testes desativado.' });
  }
  if (!allowsDeliveryCheck(process.env.NODE_ENV, process.env.EMPORIO_DELIVERY_DEV_ENABLED,
    process.env.LOCAL_DATABASE_URL || process.env.DATABASE_URL)) rejectTarget();
}

export async function requireDeliveryReadOnly(tx: SqlQueryClient) {
  if (!await verifyDeliveryTransaction(tx)) rejectTarget();
}
