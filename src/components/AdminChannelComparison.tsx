import { useQuery } from '@tanstack/react-query';

interface ChannelMetrics { count: number; total: string; average: string | null }
interface Comparison {
  counter_example: ChannelMetrics | null;
  delivery_test: ChannelMetrics | null;
}

const money = (v: string) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function AdminChannelComparison() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['delivery-dev-channels', 7],
    queryFn: async ({ signal }): Promise<Comparison> => {
      const response = await fetch('/api/delivery/channels', { signal, credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Comparativo indisponível');
      return response.json();
    },
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
  });
  const channels = isError ? undefined : data;

  return (
    <section aria-label="Comparativo de canais em desenvolvimento" className="mb-8 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="font-semibold">Balcão × Delivery · últimos 7 dias</h3>
        <span className="rounded-full bg-amber-100 text-amber-950 px-2 py-1 text-xs font-medium">Prévia sem faturamento real</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {[
          { title: 'Balcão', label: 'Exemplo fictício fixo', data: channels?.counter_example, style: 'bg-stone-100 text-stone-800' },
          { title: 'Delivery', label: 'Vendas de teste registradas no período', data: channels?.delivery_test, style: 'bg-sky-50 text-sky-950' },
        ].map(({ title, label, data, style }) => (
          <section key={title} className={'min-w-0 rounded-lg p-3 ' + style}>
            <h4 className="font-bold">{title}</h4>
            <p className="text-xs min-h-10 sm:min-h-8">{label}</p>
            {data ? <dl className="grid grid-cols-1 xl:grid-cols-3 gap-2 tabular-nums">
              <div><dt className="text-xs">Total</dt><dd className="break-words text-lg sm:text-xl font-bold">{money(data.total)}</dd></div>
              <div className="text-xs"><dt>Vendas</dt><dd className="break-words text-lg sm:text-xl font-bold">{data.count}</dd></div>
              <div className="text-xs"><dt>Ticket médio</dt><dd className="break-words text-lg sm:text-xl font-bold">{data.average == null ? '—' : money(data.average)}</dd></div>
            </dl> : <p className="text-sm">{isLoading ? 'Consultando…' : 'Dados indisponíveis'}</p>}
          </section>
        ))}
      </div>
      <p className="mt-2 text-xs text-stone-600">O balcão usa valores ilustrativos. O Delivery conta cada venda de teste uma vez pelo ID financeiro. Os valores não entram nos cartões de vendas e receita.</p>
    </section>
  );
}
