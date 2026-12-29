import { randomUUID } from 'node:crypto';

const header = 'x-panel-ticket';
const loopback = new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);

// Nitro dev uses a named pipe. Verify the TCP peer here, before changeOrigin.
export function panelGate() {
  const pending = new Set();
  return (req, res, next) => {
    const ticket = req.headers[header];
    delete req.headers[header];
    const local = loopback.has(req.socket.remoteAddress);
    if (req.url === '/__panel_consume') {
      const valid = local && req.method === 'POST' && req.headers.host === '127.0.0.1:8080'
        && pending.delete(ticket);
      res.writeHead(valid ? 204 : 403).end();
      return;
    }
    if (req.url !== '/api/delivery/integration-test') return next();
    const { host, origin } = req.headers;
    if (!local || req.method !== 'POST' || !/^(127[.]0[.]0[.]1|localhost):8080$/.test(host)
        || origin !== 'http://' + host) {
      res.writeHead(403).end();
      return;
    }
    const id = randomUUID();
    pending.add(id);
    res.once('close', () => pending.delete(id));
    req.headers[header] = id;
    next();
  };
}
