import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Wallet, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PaymentDialog } from '@/components/PaymentDialog';
import DeliveryXmlCheck from '@/components/DeliveryXmlCheck';
import type { DeliveryOrder } from '@/hooks/use-delivery';
const money=(c:number)=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labels:Record<string,string>={cash:'Dinheiro',pix:'Pix',debit:'Débito',credit:'Crédito'};

export default function DeliverySettlementPreview({order,disabled,onDocument}:{order:DeliveryOrder;disabled:boolean;onDocument:(id:string)=>void}){
  const [open,setOpen]=useState(false),[saving,setSaving]=useState(false);
  const inFlight=useRef(false), cache=useQueryClient();
  const items=order.items.map(i=>({id:i.id,name:i.product_name,price:Number(i.unit_price),quantity:i.quantity,flavors:i.flavors}));
  const total=Number(order.total), freight=Number(order.delivery_fee);
  async function registerFinance(){
    const res=await fetch('/api/delivery/finance-test',{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:order.id})});
    if(!res.ok)throw Error('Acerto preservado. Venda de teste não confirmada; confira o banco fictício, caixa, mapeamento e estoque e tente registrar novamente.');
    const result=await res.json();
    toast.success((result.duplicate?'Venda de teste recuperada #':'Venda de teste registrada #')+result.daily_sale_number);
    onDocument(order.id);
  }
  async function retryFinance(){
    if(inFlight.current)return;
    inFlight.current=true;setSaving(true);
    try{await registerFinance();}catch(e){toast.error(e instanceof Error?e.message:'Falha na integração de teste.');}
    finally{await cache.invalidateQueries({queryKey:['delivery-dev-orders']});inFlight.current=false;setSaving(false);}
  }
  async function confirm(payments:unknown){
    if(inFlight.current)return;
    inFlight.current=true;setSaving(true);
    try {
      const res=await fetch('/api/delivery/settlement-preview',{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:order.id,payments})});
      if(!res.ok)throw Error(res.status===400?'Valor divergente ou troco inválido. Confira o pagamento.':res.status===409?'Pedido alterado ou acerto já simulado. Atualize.':'Não foi possível confirmar o acerto de teste.');
      await registerFinance();
    }catch(e){toast.error(e instanceof Error?e.message:'Falha na simulação.');}
    finally{await cache.invalidateQueries({queryKey:['delivery-dev-orders']});inFlight.current=false;setSaving(false);setOpen(false);}
  }
  if(order.settlement_preview_at)return <section className={'rounded-lg border p-3 space-y-2 text-sm '+(order.finance_test_sale_id?'border-emerald-200 bg-emerald-50 text-emerald-900':'border-pink-200 bg-pink-50 text-pink-900')}>
    <div className="flex items-center gap-2 font-semibold"><CheckCircle2 className="w-4 h-4"/>{order.finance_test_sale_id?'Venda de teste registrada #'+order.finance_test_daily_number:'Acerto simulado · registro pendente'}</div>
    {order.settlement_preview?.map((p,i)=><div key={i} className="flex justify-between gap-2"><span>{labels[p.type]??p.type}{p.change_cents>0?` · Troco ${money(p.change_cents)}`:''}</span><strong>{money(p.net_cents)}</strong></div>)}
    {order.finance_test_sale_id?<><p className="text-xs">ID financeiro de teste: {order.finance_test_sale_id}. Venda, estoque, pagamentos e taxa gravados somente no banco fictício. Nenhuma NFC-e emitida.</p><Button variant="outline" className="w-full bg-white" disabled={disabled||saving} onClick={()=>onDocument(order.id)}>{order.document_test_type ? 'Ver prévia do documento' : 'Escolher documento de teste'}</Button>{order.document_test_type&&<p className="text-xs">{order.document_test_type==='fiscal'?'Prévia fiscal':'Orçamento'} · simulação</p>}</>:<><Button type="button" className="w-full bg-pink-600 hover:bg-pink-700 text-white" disabled={disabled||saving||order.payment_status==='refunded'} onClick={()=>void retryFinance()}>{saving?'Registrando teste...':'Registrar ou recuperar venda de teste'}</Button><p className="text-xs">O pagamento simulado já foi salvo. Não é necessário digitá-lo novamente.</p></>}
    {order.finance_test_sale_id && <DeliveryXmlCheck id={order.id} disabled={disabled||saving}/>}
  </section>;
  return <section className="space-y-2">
    <Button className="w-full bg-pink-600 hover:bg-pink-700 text-white" disabled={disabled||saving||!order.motoboy_id||order.payment_status==='refunded'||!Number.isFinite(total)||total<=0||!items.length} onClick={()=>setOpen(true)}><Wallet className="w-4 h-4 mr-2"/>{saving?'Registrando teste...':'Finalizar pagamento (teste)'}</Button>
    {!order.motoboy_id&&<p className="text-xs text-pink-900">Vincule o motoboy para testar o acerto.</p>}
    <p className="text-xs text-stone-600">Simulação: registra apenas no caixa fictício, sem emissão fiscal.</p>
    {open&&<PaymentDialog open={open} onClose={()=>setOpen(false)} total={total} freight={freight} cartItems={items} customerId={null} onPaymentConfirm={p=>void confirm(p)} simulation />}
  </section>;
}
