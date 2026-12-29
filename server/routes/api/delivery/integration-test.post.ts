import { deliveryQuery } from '../../../lib/delivery-dev';
import { getHeader, readBody, setResponseHeader, setResponseStatus } from 'h3';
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
  if (body?.action === 'cancel-order') {
    setResponseHeader(event, 'Cache-Control', 'no-store');
    const user = event.context.authUser;
    if (!user?.active || !user.id || Object.keys(body).sort().join() !== 'action,confirmed,id,reason,revision'
        || body.confirmed !== true || typeof body.id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(body.id)
        || BigInt(body.id) > 9223372036854775807n
        || typeof body.revision !== 'string' || !/^[0-9]{1,10}$/.test(body.revision)
        || typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.length > 300) {
      throw createError({statusCode:400,statusMessage:'Dados de cancelamento invalidos.'});
    }
    // One statement owns the order, queue and audit transaction. No job subprocess.
    const {rows:[row]} = await deliveryQuery(
      'SELECT public.cancel_delivery_dev($1::bigint,$2,$3,$4,$5) AS result',
      [body.id,body.revision,body.reason.trim(),user.id,user.role]);
    const result = row.result;
    if (result.code !== 'cancelled') setResponseStatus(event, result.code === 'forbidden' ? 403 : 409);
    return {simulation:true,...result};
  }
  if (!body || Object.keys(body).length !== 1 || !['channels','run','status','persistent-status','persistent-reconcile'].includes(body.action)) {
    throw createError({ statusCode: 400, statusMessage: 'Acao de teste invalida.' });
  }
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return { simulation: true, ...await panelAction(body.action) };
});
