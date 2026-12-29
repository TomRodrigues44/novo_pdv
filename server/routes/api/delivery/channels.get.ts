import { setResponseHeader } from 'h3';
import { requireRole } from '../../../lib/auth';
import { requireDeliveryCheckTarget } from '../../../lib/delivery-check';

export default defineEventHandler(event => {
  requireDeliveryCheckTarget();
  requireRole(event.context.authUser ?? null, ['admin', 'manager']);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  throw createError({ statusCode: 410, statusMessage: 'Comparativo antigo desativado' });
});
