import { useQuery } from '@tanstack/react-query';
import { Bike, CalendarDays, ShoppingBag, TrendingUp, Wallet } from 'lucide-react';

interface DailySummary {
  business_date: string;
  order_count: number;
  cancelled_count: number;
  order_total: string;
  subtotal: string;
  delivery_fees: string;
  average_ticket: string;
  paid_total: string;
  pending_total: string;
  refunded_total: string;
}
interface SummaryResponse {
  store: string;
  summary: DailySummary;
  checked_at: string;
}
const money = (v: string) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function DeliveryDailySummary() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['delivery-dev-daily-summary'],
    queryFn: async ({ signal }): Promise<SummaryResponse> => {
      const response = await fetch('/api/delivery/summary', { signal, credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Resumo indisponível');
      const result = await response.json();
      if (!result?.summary || result.store !== 'aparecida') throw new Error('Resposta do resumo inválida');
      return result;
    },
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    gcTime: 0,
    retry: false,
  });
  // Nunca exibir zero como se fosse um total real quando a consulta estiver indisponível.
  const s = isError ? undefined : data?.summary;
  const values = [
    { label: 'Valor dos pedidos', value: s ? money(s.order_total) : '—', icon: Wallet, color: 'text-emerald-800', bg: 'bg-emerald-50 border-emerald-200' },
    { label: 'Pedidos de hoje', value: s ? String(s.order_count) : '—', icon: ShoppingBag, color: 'text-orange-800', bg: 'bg-orange-50 border-orange-200' },
    { label: 'Ticket médio', value: s ? money(s.average_ticket) : '—', icon: TrendingUp, color: 'text-blue-800', bg: 'bg-blue-50 border-blue-200' },
    { label: 'Taxas de entrega', value: s ? money(s.delivery_fees) : '—', icon: Bike, color: 'text-violet-800', bg: 'bg-violet-50 border-violet-200' },
  ];
  return <section aria-label="Resumo diário do delivery" className="rounded-2xl bg-white border border-stone-200 p-4 sm:p-5 space-y-4 shadow-sm">
    <div className="flex flex-wrap justify-between items-center gap-2">
      <div className="flex items-center gap-2"><CalendarDays className="w-5 h-5 text-orange-700"/><h2 className="font-bold text-lg">Resumo de hoje</h2></div>
      <span className="text-sm text-stone-500">{s?.business_date || (isLoading ? 'Consultando...' : 'Indisponível')} · Boa Vista/RR</span>
    </div>
    {isError && <p role="alert" className="text-sm font-medium text-red-700">Não foi possível consultar o resumo. O painel de pedidos continua independente.</p>}
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      {values.map(v => <div key={v.label} className={'rounded-xl border p-3 sm:p-4 ' + v.bg}>
        <div className={'flex items-center justify-between gap-2 ' + v.color}><p className="text-sm font-medium">{v.label}</p><v.icon className="w-5 h-5 shrink-0"/></div>
        <p className={'text-xl sm:text-2xl font-bold tabular-nums mt-2 break-words ' + v.color}>{v.value}</p>
      </div>)}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
      <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-stone-100 p-3"><span className="text-stone-600">Produtos (sem taxa)</span><strong>{s ? money(s.subtotal) : '—'}</strong></div>
      <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-emerald-50 p-3"><span className="text-emerald-800">Pago na origem</span><strong className="text-emerald-900">{s ? money(s.paid_total) : '—'}</strong></div>
      <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-amber-50 p-3"><span className="text-amber-800">Pendente na origem</span><strong className="text-amber-900">{s ? money(s.pending_total) : '—'}</strong></div>
    </div>
    <p className="text-xs text-stone-500 leading-relaxed">
      Pedidos não cancelados pela data original, incluindo entregues. O valor dos pedidos inclui a taxa de entrega e não representa saldo do caixa.
      {s && <> Cancelados: {s.cancelled_count}. Estornados na origem entre pedidos não cancelados: {money(s.refunded_total)}.</>}
    </p>
  </section>;
}
