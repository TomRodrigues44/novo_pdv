import { useQuery } from '@tanstack/react-query';

const names = { counter: 'Balcão', delivery: 'Delivery', unknown: 'Sem identificação de canal' };
type Row = { channel: keyof typeof names; count: number; gross: number; fee: number; net: number; average: number | null };
type Report = { status: 'channels'; start: string; finish: string; channels: Row[] };
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (value: number | null) => value === null ? '—' : brl.format(value / 100);

async function loadReport(): Promise<Report> {
  const response = await fetch('/api/delivery/integration-test', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'channels' }),
  });
  if (!response.ok) throw Error('Consulta indisponível. Confira a sessão e o acesso local.');
  const report = await response.json();
  if (report.status === 'schema') throw Error('Estrutura comercial incompatível. Confira as migrações de homologação.');
  if (!report.simulation || report.status !== 'channels') throw Error('Base de homologação indisponível.');
  return report;
}

export default function AdminChannelComparison() {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['commercial-homolog-channels', 7], queryFn: loadReport,
    retry: false, refetchOnWindowFocus: false, staleTime: 60000, gcTime: 0,
  });
  return <section className="rounded-xl border bg-card p-5 text-card-foreground shadow-sm space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">Vendas por canal · 7 dias</h2>
          <span className="rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">HOMOLOGAÇÃO</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Vendas sintéticas persistidas. Valores fora do faturamento das lojas.</p>
      </div>
      <button type="button" disabled={isFetching} onClick={() => refetch()} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-60">
        {isFetching ? 'Consultando…' : 'Atualizar comparativo'}
      </button>
    </div>
    {error ? <p role="alert">{error.message} Nenhum exemplo foi usado.</p> : data && <>
      <p className="text-xs text-muted-foreground">{data.start} a {data.finish} · Boa Vista</p>
      <div className="grid gap-3 lg:grid-cols-3">
        {data.channels.map(row => <article key={row.channel} className={`rounded-lg border p-4 ${row.channel === 'delivery' ? 'bg-sky-50 text-sky-950' : 'bg-muted/40'}`}>
          <h3 className="font-semibold">{names[row.channel]}</h3>
          <dl className="mt-3 space-y-2 text-sm tabular-nums">
            {Object.entries({
              'Vendas': row.count, 'Receita bruta': money(row.gross), 'Taxa do motoboy': money(row.fee),
              'Receita sem repasse': money(row.net), 'Ticket médio bruto': money(row.average),
            }).map(([key,value]) => <div key={key} className="flex justify-between gap-2"><dt>{key}</dt><dd className="font-medium">{value}</dd></div>)}
          </dl>
        </article>)}
      </div>
      <p className="text-xs text-muted-foreground">O repasse corresponde ao frete das vendas Delivery identificadas. A receita sem repasse desconta apenas essa taxa. Vendas canceladas ficam de fora.</p>
    </>}
  </section>;
}
