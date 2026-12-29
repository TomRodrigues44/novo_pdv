import { getHeader, readBody, setResponseHeader } from 'h3';
import { requireRole } from '../../../lib/auth';
import { requireDeliveryCheckTarget } from '../../../lib/delivery-check';
import { panelAction } from '../../../lib/delivery-panel-job.mjs';

export default defineEventHandler(async event => {
  requireDeliveryCheckTarget();
  requireRole(event.context.authUser ?? null, ['admin', 'manager']);
  if (event.context.localPanel !== true) {
    throw createError({ statusCode: 403, statusMessage: 'Somente painel local.' });
  }
  if (getHeader(event, 'content-type')?.split(';')[0] !== 'application/json') {
    throw createError({ statusCode: 415, statusMessage: 'Use JSON.' });
  }
  const body = await readBody(event);
  if (!body || Object.keys(body).length !== 1 || !['channels','run','status','persistent-status','persistent-reconcile'].includes(body.action)) {
    throw createError({ statusCode: 400, statusMessage: 'Acao de teste invalida.' });
  }
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return { simulation: true, ...await panelAction(body.action) };
});
