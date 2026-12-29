import { sql } from '../utils/db';
import { requireDeliveryReadOnly, requireDeliveryCheckTarget } from '../lib/delivery-check';
import { getRequestPath } from 'h3';
import { getSessionUser, readSessionUser, type UserRole } from '../lib/auth';

const publicRoutes = new Set([
  '/api/auth/status',
  '/api/auth/bootstrap',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
]);

const cashierRoutes = [
  '/api/products',
  '/api/categories',
  '/api/customers',
  '/api/motoboys',
  '/api/cash-register',
  '/api/cash-transactions',
  '/api/sales',
  '/api/nfce',
  '/api/fiscal/company-config',
  '/api/fiscal/xml-export',
  '/api/reports',
  '/api/nfe/emitir',
  '/api/xmls',
  '/api/contingency',
  '/api/kitchen',
  '/api/delivery',
  '/api/cancel-password',
  '/api/nfe',
];

const managerRoutes = [
  ...cashierRoutes,
  '/api/fiscal/certificates',
  '/api/fiscal/test-connection',
  '/api/upload',
  '/api/cancel-password',
];

function isAllowed(path: string, role: UserRole) {
  if (role === 'admin') return true;

  const allowedRoutes =
    role === 'manager' ? managerRoutes : cashierRoutes;

  return allowedRoutes.some(
    (route) => path === route || path.startsWith(`${route}/`)
  );
}

export default defineEventHandler(async (event) => {
  // A autorização deve considerar somente o caminho da rota,
  // sem parâmetros de consulta como ?inicio=...&fim=...
  const requestPath = getRequestPath(event);
  const path = requestPath.split('?')[0];

  if (!path.startsWith('/api/') || publicRoutes.has(path)) return;

  // A sessão também consulta o banco da interface.
  if (/^\/api\/delivery\/(catalog-check|xml-check|channels)\/?$/i.test(path)) {
    requireDeliveryCheckTarget();
  }

  const integration = /^\/api\/delivery\/integration-test\/?$/i.test(path);
  if (integration) {
    requireDeliveryCheckTarget();
    const req = event.node.req;
    const { host, origin } = req.headers;
    const peer = req.socket.remoteAddress;
    let local = !!peer && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer);
    // Nitro dev forwards via IPC. Only Vite can redeem a live, single-use ticket.
    const ticket = req.headers['x-panel-ticket'];
    if (!peer && typeof ticket === 'string' && /^[a-f0-9-]{36}$/.test(ticket)) {
      local = await fetch('http://127.0.0.1:8080/__panel_consume', {
        method: 'POST', headers: { 'x-panel-ticket': ticket },
        redirect: 'error', signal: AbortSignal.timeout(1500),
      }).then(response => response.status === 204).catch(() => false);
    }
    if (!local || !host || !/^(127[.]0[.]0[.]1|localhost):(3000|8080)$/.test(host)
        || !origin || !/^http:\/\/(127[.]0[.]0[.]1|localhost):8080$/.test(origin)) {
      throw createError({ statusCode: 403, statusMessage: 'Somente painel local.' });
    }
    event.context.localPanel = true;
  }
  const user = integration
    ? await sql.transaction(async tx => {
        await requireDeliveryReadOnly(tx);
        return readSessionUser(event, tx);
      })
    : await getSessionUser(event);

  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Faça login para continuar.',
    });
  }

  if (!isAllowed(path, user.role)) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Seu perfil não possui acesso a este recurso.',
    });
  }

  event.context.authUser = user;
});
