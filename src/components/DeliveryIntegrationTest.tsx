import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';

type Receipt = {
  simulation: true;
  status: 'ready' | 'running' | 'linked' | 'unconfirmed';
  number?: number;
  recovered?: boolean;
};

async function request(action: 'run' | 'status'): Promise<Receipt> {
  const response = await fetch('/api/delivery/integration-test', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
  });
  if (!response.ok) throw Error('Ensaio indisponível');
  const receipt = await response.json();
  if (receipt?.simulation !== true) throw Error('Resultado inválido');
  return receipt;
}

export function TestReceipt({ result }: { result: Receipt }) {
  if (result.status === 'linked') return <p className="font-medium text-green-900">
    Venda de integração TESTE #{result.number} · {result.recovered ? 'vínculo recuperado' : 'vínculo confirmado'}.
    {' '}1 venda, 1 item, 1 baixa de estoque e 1 sangria taxa do motoboy de R$ 5,00. Caixa fictício descartado.
  </p>;
  if (result.status === 'unconfirmed') return <p className="text-red-800">
    Resultado não confirmado. Ensaio bloqueado para revisão. Nenhum reenvio automático de venda.
  </p>;
  if (result.status === 'running') return <p>Preparando o caixa descartável e conferindo a venda…</p>;
  return <p>O teste usa bancos temporários. Não altera o caixa da loja, a fila ou os relatórios.</p>;
}

export default function DeliveryIntegrationTest() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const status = useQuery({
    queryKey: ['delivery-panel-integration'], queryFn: () => request('status'),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
    refetchInterval: query => query.state.data?.status === 'running' ? 2000 : false,
  });
  async function run() {
    if (lock.current || status.data?.status !== 'ready' || uncertain) return;
    lock.current = true;
    setBusy(true);
    try { await request('run'); } catch { setUncertain(true); }
    finally {
      await status.refetch();
      setBusy(false);
      lock.current = false;
    }
  }
  return <section className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 space-y-2 text-sm text-indigo-950">
    <h3 className="font-bold text-base">Integração financeira · TESTE</h3>
    <p>Pedido fictício #24601 · R$ 40,00 com entrega. Pix R$ 15,00 e dinheiro R$ 30,00 com R$ 5,00 de troco ao cliente (não é sangria). Sangria taxa do motoboy de R$ 5,00.</p>
    <div role="status">
      {busy ? <p>Executando o teste…</p> : status.isError || (uncertain && status.data?.status === 'ready')
        ? <p>Não foi possível confirmar o estado do teste.</p>
        : status.data ? <TestReceipt result={status.data}/> : <p>Consultando o teste…</p>}
    </div>
    {!busy && !uncertain && !status.isError && status.data?.status === 'ready' &&
      <Button onClick={run} className="bg-indigo-700 text-white hover:bg-indigo-800">Registrar venda de integração TESTE</Button>}
    {!busy && (status.isError || uncertain && status.data?.status === 'ready') &&
      <Button variant="outline" onClick={() => status.refetch()}>Consultar resultado</Button>}
  </section>;
}
