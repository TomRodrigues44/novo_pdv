// created_at is a local timestamp in the commercial schema.
export async function channelReport(client, instant = null) {
  const {rows} = await client.query(`
    WITH bounds AS (
      SELECT coalesce($1::timestamptz, current_timestamp) AT TIME ZONE 'America/Boa_Vista' AS cutoff
    ), unique_sales AS (
      SELECT DISTINCT ON (id) id, created_at, total_amount, freight, sale_channel,
        external_store_code, external_order_id
      FROM public.sales
      WHERE status IS DISTINCT FROM 'cancelled' AND xml_status IS DISTINCT FROM 'cancelled'
      ORDER BY id, created_at
    ), classified AS (
      SELECT *, CASE WHEN sale_channel='delivery' AND nullif(trim(external_store_code),'') IS NOT NULL
          AND external_order_id IS NOT NULL THEN 'delivery'
        WHEN sale_channel='counter' THEN 'counter' ELSE 'unknown' END AS channel
      FROM unique_sales
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY
        CASE WHEN channel='delivery' THEN external_store_code END,
        CASE WHEN channel='delivery' THEN external_order_id ELSE id END
        ORDER BY created_at,id) AS position
      FROM classified
    )
    SELECT k.channel, to_char(b.cutoff - interval '7 days','DD/MM/YYYY HH24:MI') AS start,
      to_char(b.cutoff,'DD/MM/YYYY HH24:MI') AS finish,
      count(r.id)::int AS count,
      round(coalesce(sum(total_amount),0)*100)::bigint AS gross,
      round(coalesce(sum(freight) FILTER (WHERE r.channel='delivery'),0)*100)::bigint AS fee
    FROM (VALUES ('counter'),('delivery'),('unknown')) k(channel)
    CROSS JOIN bounds b LEFT JOIN ranked r ON r.channel=k.channel AND r.position=1
      AND r.created_at BETWEEN b.cutoff - interval '7 days' AND b.cutoff
    GROUP BY k.channel,b.cutoff ORDER BY k.channel`, [instant]);
  return {status:'channels',start:rows[0].start,finish:rows[0].finish,
    channels:rows.map(({channel,count,gross,fee})=>{
      gross=Number(gross);
      fee=Number(fee);
      if (![gross,fee,gross-fee].every(Number.isSafeInteger)) throw Error('Invalid amount');
      return {channel,count,gross,fee,net:gross-fee,average:count?Math.round(gross/count):null};
    })};
}

export async function homologReport(pool) {
  const c=await pool.connect();
  try {
    await c.query('BEGIN READ ONLY');
    await c.query("SET LOCAL TIME ZONE 'America/Boa_Vista'");
    const {rows:[r]}=await c.query(`SELECT current_database() db,current_user usr,
      host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro`);
    if (r.db!=='emporio_pdv_commercial_homolog_dev' || r.usr!=='emporio_delivery_dev_user'
        || r.host!=='127.0.0.1' || r.port!==55476 || r.ro!=='on') throw Error('Invalid target');
    const report=await channelReport(c);
    await c.query('COMMIT');
    return report;
  } catch(error) {
    await c.query('ROLLBACK').catch(()=>{});
    if (['42703','42P01','42804'].includes(error.code)) return {status:'schema'};
    throw error;
  } finally { c.release(); }
}
