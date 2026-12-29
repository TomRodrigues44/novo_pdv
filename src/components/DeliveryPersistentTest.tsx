import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

type Result = {
  status: 'pending' | 'linked' | 'empty' | 'unconfirmed';
  number?: number;
  total?: number;
  fee?: number;
  stock?: number;
};

export function PersistentState({ data }: { data: Result }) {
  if (data.status === 'linked') return <p className="font-semibold text-green-900">
    Venda #{data.number} · vínculo confirmado. Total R$ {data.total?.toFixed(2).replace('.', ',')}.
    {' '}Sangria taxa do motoboy de R$ {data.fee?.toFixed(2).replace('.', ',')}. Estoque final de {data.stock} unidades.
  </p>;
  if (data.status === 'pending') return <p>Venda #{data.number} pendente de vínculo. A reconciliação consulta a venda existente e confirma o vínculo.</p>;
  if (data.status === 'empty') return <p>Venda ausente. Registro bloqueado neste painel.</p>;
  return <p>Resultado não confirmado. Consulte novamente antes de prosseguir.</p>;
}

export default function DeliveryPersistentTest() {
  const lock = useRef(false);
  const [busy,setBusy] = useState('');
  const [data,setData] = useState<Result>();
  async function check(reconcile = false) {
    if (lock.current || (reconcile && data?.status !== 'pending')) return;
    lock.current = true;
    setBusy(reconcile ? 'Reconciliando vínculo…' : 'Consultando a base de homologação…');
    try {
      const response = await fetch('/api/delivery/integration-test', {
        method:'POST', credentials:'same-origin', cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:reconcile ? 'persistent-reconcile' : 'persistent-status'}),
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (result.simulation !== true) throw Error();
      setData(result);
    } catch { setData({status:'unconfirmed'}); }
    finally { lock.current = false; setBusy(''); }
  }
  return <section className="rounded-xl border border-teal-200 bg-teal-50 p-4 space-y-2 text-sm text-teal-950">
    <h3 className="font-bold text-base">Integração financeira · TESTE PERSISTENTE</h3>
    <p>Aparecida · pedido fictício #900075001. Consulta sem nova venda, emissão ou impressão.</p>
    <p>Pix R$ 15,00 + dinheiro R$ 30,00 − R$ 5,00 de troco ao cliente (não é sangria). Dinheiro líquido R$ 25,00.</p>
    <div role="status">{busy || (data && <PersistentState data={data} />)}</div>
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={!!busy} onClick={() => check()}>Consultar venda persistida</Button>
      {data?.status === 'pending' && <Button type="button" disabled={!!busy} onClick={() => check(true)}>Reconciliar vínculo</Button>}
    </div>
  </section>;
}
