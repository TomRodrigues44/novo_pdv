const database = 'emporio_pdv_app_dev';
const loopback = ['127.0.0.1', '::1'];

export function allowsDeliveryCheck(mode, enabled, connectionString) {
  if (mode !== 'development' || enabled !== '1' || !connectionString) return false;
  try {
    const url = new URL(connectionString);
    const host = url.hostname === '[::1]' ? '::1' : url.hostname;
    // O driver aceita parâmetros que substituem host, porta e banco.
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && !url.search && !url.hash && (!url.port || url.port === '5432')
      && (host === 'localhost' || loopback.includes(host))
      && url.pathname === '/' + database;
  } catch {
    return false;
  }
}

export async function verifyDeliveryTransaction(tx) {
  await tx.query('SET TRANSACTION READ ONLY');
  const [target] = await tx.query(`SELECT current_database() AS db,
    host(inet_server_addr()) AS host, inet_server_port() AS port,
    current_setting('transaction_read_only') AS read_only`);
  return target?.db === database && loopback.includes(target.host)
    && target.port === 5432 && target.read_only === 'on';
}
