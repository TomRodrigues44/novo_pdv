import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import type { DeliveryOrder } from '@/hooks/use-delivery';

const guidance: Record<string,string> = {
  fiscal: 'Confira o documento na Central Fiscal e siga o cancelamento autorizado do PDV.',
  payout: 'Repasse registrado. Confira a sangria no caixa com o gerente.',
  sale: 'Venda registrada ou integração iniciada. Confira o vínculo e use o cancelamento de venda do PDV.',
  payment: 'Confira o pagamento com o responsável pelo recebimento. Nenhum reembolso foi feito.',
  settlement: 'Há acerto registrado. Confira o caixa e a venda com o gerente.',
  closed: 'Entrega confirmada. Confira o acerto e a venda no PDV.',
  changed: 'O pedido mudou. Confira o estado atualizado antes de decidir.',
  forbidden: 'Acesso restrito a administrador ou gerente.',
  unavailable: 'Pedido fora do ensaio de cancelamento.',
};

export default function DeliveryCancellation({order:o,disabled,onConfirming}:{
  order:DeliveryOrder; disabled:boolean; onConfirming:(open:boolean)=>void;
}) {
  const {user}=useAuth();
  const client=useQueryClient();
  const [open,setOpen]=useState(false);
  const [reason,setReason]=useState('');
  const [checked,setChecked]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  if(o.order_status==='cancelled') {
    const a=o.cancellation;
    return <div className="text-sm space-y-1 break-words">
      {a && <>
        <p><strong>Cancelado localmente</strong> por {a.operator} em {new Date(a.at).toLocaleString('pt-BR',{timeZone:'America/Boa_Vista'})} · Boa Vista</p>
        <p>Motivo: {a.reason}</p>
        {a.feeReview && <p className="font-semibold">Taxa do motoboy pendente de avaliação pelo gerente.</p>}
        {a.sourceReview && <p>Conferir situação na origem. Sem sincronização automática.</p>}
        {a.payment!==o.payment_status && <p>Pagamento alterado na origem. Conferir com o responsável.</p>}
      </>}
      {['processing','uncertain','submitted'].includes(o.print_status ?? '') && <p>Confira as vias na cozinha e com o motoboy. O envio anterior não foi desfeito.</p>}
    </div>;
  }
  const block = o.document_test_type ? 'fiscal' : o.finance_test_sale_id ? 'sale' :
    o.payment_status!=='pending' ? 'payment' : o.settlement_preview ? 'settlement' :
    o.order_status==='delivered' ? 'closed' : null;
  if(block) return <p className="text-xs">Para cancelar: {guidance[block]}</p>;
  if(!user || !['admin','manager'].includes(user.role)) return null;
  if(!o.can_request_cancel) return <p className="text-xs">Cancelamento local indisponível para este pedido ou ambiente.</p>;
  function toggle(value:boolean){setOpen(value);onConfirming(value);}
  async function submit(){
    if(lock.current || disabled || !checked || reason.trim().length<3) return;
    lock.current=true; setBusy(true); setError('');
    try {
      const response=await fetch('/api/delivery/integration-test',{
        method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'cancel-order',id:o.id,revision:o.revision,reason:reason.trim(),confirmed:true}),
      });
      const data=await response.json();
      if(!response.ok || data.code!=='cancelled' || data.simulation!==true){
        if(guidance[data.code]) { setError(guidance[data.code]); return; }
        throw Error();
      }
      toast.success('Pedido #'+o.order_number+' cancelado localmente. Consulte o filtro Cancelado.'+
        (data.audit?.feeReview?' Taxa do motoboy pendente de avaliação.':''));
      toggle(false);
    } catch {
      setError('Resultado não confirmado. Atualize e confira o histórico antes de tentar novamente.');
    } finally {
      await Promise.all(['delivery-dev-orders','delivery-dev-daily-summary'].map(key=>client.invalidateQueries({queryKey:[key]})));
      lock.current=false; setBusy(false);
    }
  }
  if(!open) return <Button type="button" variant="outline" disabled={disabled} className="w-full text-red-800" onClick={()=>toggle(true)}>Cancelar pedido</Button>;
  return <section aria-label="Confirmar cancelamento" className="rounded-lg border border-red-200 bg-white p-3 text-sm space-y-3">
    <strong>Cancelar o pedido #{o.order_number} nesta Central?</strong>
    <p>Não avisa o cliente, não altera a origem nem estorna valores. Confira eventuais vias já enviadas.</p>
    {o.order_status==='out_for_delivery' && <p>A taxa do motoboy ficará pendente de avaliação.</p>}
    <label className="block">Motivo obrigatório
      <textarea aria-label="Motivo do cancelamento" required maxLength={300} disabled={busy} value={reason}
        onChange={e=>setReason(e.target.value)} className="w-full rounded border p-2" placeholder="Ex.: cliente desistiu pela demora"/>
    </label>
    <label className="flex gap-2"><input type="checkbox" disabled={busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/>
      Conferi que não houve recebimento, venda, repasse ou emissão fiscal.</label>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={()=>toggle(false)}>Voltar</Button>
      <Button type="button" variant="destructive" disabled={disabled||busy||!checked||reason.trim().length<3} onClick={submit}>
        {busy?'Cancelando…':'Confirmar cancelamento'}
      </Button>
    </div>
  </section>;
}
