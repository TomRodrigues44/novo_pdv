// Somente a projeção do relatório. O cancelamento fiscal pode preceder o comercial.
export function monthlySales(sql, start, end) {
  return sql`
    SELECT id, total_amount, created_at,
      CASE WHEN xml_status = 'cancelled' THEN 'cancelled' ELSE status END AS status
    FROM sales
    WHERE created_at >= ${start}::timestamp AND created_at < ${end}::timestamp
    ORDER BY created_at ASC
  `;
}
