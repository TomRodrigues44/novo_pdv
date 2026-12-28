// Uma venda por ID financeiro dentro de cada origem. Valores em centavos.
export function channelMetrics(rows) {
  const sales = new Map();
  for (const { id, total } of rows) {
    if (id == null || !String(id).trim() || !/^\d+(?:\.\d{1,2})?$/.test(String(total))) return null;
    const cents = Math.round(Number(total) * 100);
    const key = String(id);
    if (!Number.isSafeInteger(cents) || (sales.has(key) && sales.get(key) !== cents)) return null;
    sales.set(key, cents);
  }
  const sum = [...sales.values()].reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(sum)) return null;
  return {
    count: sales.size,
    total: (sum / 100).toFixed(2),
    average: sales.size ? (Math.round(sum / sales.size) / 100).toFixed(2) : null,
  };
}
