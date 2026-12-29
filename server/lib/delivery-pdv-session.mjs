// Usar apenas com a base financeira de ensaio. Um único cliente por transação.
export async function withPdvSession(pool, { registerId, beforeLock, homolog, fixturePort }, operation) {
  const c = await pool.connect();
  let discard = false;
  try {
    const { rows: [target] } = await c.query(
      'SELECT current_database() db, current_user usr, host(inet_server_addr()) host, inet_server_port() port');
    const panel = fixturePort !== undefined;
    if (homolog && (fixturePort !== 55476 || process.env.NODE_ENV !== 'development'
        || process.env.EMPORIO_HOMOLOG !== '1' || process.env.EMPORIO_DELIVERY_DEV_ENABLED !== '1')) {
      throw Error('Homologacao desabilitada');
    }
    if (panel && (!Number.isInteger(fixturePort) || fixturePort === 5432 || target.port !== fixturePort
        || target.host !== '127.0.0.1')) throw Error('Porta fora da fixture');
    if (target.db !== (homolog ? 'emporio_pdv_commercial_homolog_dev' : panel ? 'emporio_panel_finance_fixture' : 'emporio_delivery_finance_dev') || target.usr !== 'emporio_delivery_dev_user'
        || !['127.0.0.1', '::1'].includes(target.host)) throw Error('Destino fora do ensaio');

    await c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await c.query("SET LOCAL TIME ZONE 'America/Boa_Vista'");
    await c.query("SET LOCAL lock_timeout = '5s'");
    // A recuperação de um registro existente funciona inclusive após o fechamento.
    const existing = await beforeLock?.(c);
    if (existing != null) {
      await c.query('COMMIT');
      return existing;
    }

    // A trava é comum ao caixa e ao número diário no banco desta loja.
    // READ COMMITTED e comandos separados garantem nova leitura após a espera.
    await c.query(registerLock);
    const { rows } = await c.query(
      "SELECT id FROM public.cash_registers WHERE status='open' ORDER BY opened_at DESC, id FOR UPDATE");
    if (rows.length !== 1 || String(rows[0].id) !== registerId) {
      throw Error('Caixa fechado, ambíguo ou sessão alterada');
    }
    const result = await operation(c, rows[0]);
    await c.query('COMMIT');
    return result;
  } catch (error) {
    await c.query('ROLLBACK').catch(() => { discard = true; });
    throw error;
  } finally {
    c.release(discard);
  }
}

// Mesmo critério de sales.post.ts, inclusive para o primeiro número do dia.
export async function nextDailyNumber(c) {
  const { rows: [row] } = await c.query(
    'SELECT MAX(daily_sale_number) AS last_number FROM public.sales WHERE DATE(created_at) = CURRENT_DATE');
  return row.last_number ? row.last_number + 1 : 100;
}

// Opt-in for local rehearsal only. Share the lock with the Delivery adapter.
export const registerLock = 'SELECT pg_advisory_xact_lock(19462, 1)';
export async function registerOperation(db, opening, operation, enabled =
    process.env.NODE_ENV === 'development' && process.env.EMPORIO_PDV_LOCK_LAB === '1') {
  if (!enabled) return operation(db);
  return db.transaction(async sql => {
    await sql.query("SET LOCAL lock_timeout = '5s'");
    const [target]=await sql.query('SELECT current_database() db, host(inet_server_addr()) host, current_user usr');
    if (target.db !== 'emporio_delivery_finance_dev' || target.usr !== 'emporio_delivery_dev_user'
        || !['127.0.0.1','::1'].includes(target.host)) throw Error('Destino fora do ensaio');
    await sql.query("SET LOCAL TIME ZONE 'America/Boa_Vista'");
    const before=await sql.query("SELECT id FROM cash_registers WHERE status='open'");
    await sql.query(registerLock);
    const after=await sql.query("SELECT id FROM cash_registers WHERE status='open' FOR UPDATE");
    if (before.length !== (opening ? 0 : 1) || before.length !== after.length ||
        before[0]?.id !== after[0]?.id) {
      throw Object.assign(Error('Caixa indisponível ou alterado. Atualize o painel.'),{statusCode:409});
    }
    return operation(sql,after[0]?.id);
  });
}
