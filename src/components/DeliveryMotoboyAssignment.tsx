import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Bike, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DeliveryOrder } from '@/hooks/use-delivery';
import { toast } from 'sonner';

interface Rider { id:string; name:string; }
const money=(v:string)=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});

export default function DeliveryMotoboyAssignment({order,disabled}:{order:DeliveryOrder;disabled:boolean}) {
  const cache=useQueryClient();
  const editable=['received','preparing','ready'].includes(order.order_status)
    || (['out_for_delivery','delivered'].includes(order.order_status) && !order.motoboy_id);
  const [selection,setSelection]=useState(order.motoboy_id??'');
  useEffect(()=>setSelection(order.motoboy_id??''),[order.motoboy_id]);
  const catalog=useQuery({
    queryKey:['delivery-dev-motoboys'],
    enabled:editable && !disabled,
    queryFn:async ({signal}):Promise<Rider[]>=>{
      const res=await fetch('/api/delivery/motoboys',{credentials:'same-origin',cache:'no-store',signal});
      if(!res.ok)throw Error('Cadastro de motoboys indisponível.');
      const data=await res.json();
      if(!Array.isArray(data))throw Error('Cadastro inválido.');
      return data;
    },
    staleTime:30000,gcTime:0,retry:false,
  });
  const save=useMutation({
    mutationFn:async (motoboyId:string)=>{
      const res=await fetch('/api/delivery/motoboy',{
        method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:order.id,motoboy_id:motoboyId,expected_status:order.order_status,expected_motoboy_id:order.motoboy_id??null}),
      });
      if(!res.ok)throw Error(res.status===409?'Pedido atualizado em outra tela. Tente novamente.':res.status===404?'Motoboy não encontrado. Atualize o cadastro.':'Não foi possível vincular o motoboy.');
      return res.json();
    },
    onSuccess:()=>toast.success('Motoboy vinculado ao pedido #'+order.order_number),
    onError:e=>toast.error(e.message),
    onSettled:()=>cache.invalidateQueries({queryKey:['delivery-dev-orders']}),
  });
  const riders=catalog.isError?[]:catalog.data??[];
  const currentInCatalog=riders.some(r=>r.id===order.motoboy_id);
  return <section className="rounded-xl border border-stone-200 bg-white/80 p-3 space-y-3" aria-label={'Motoboy do pedido '+order.order_number}>
    <div className="flex items-center gap-2"><Bike className="w-4 h-4 text-stone-700"/><h3 className="text-sm font-semibold">Entregador responsável</h3></div>
    {order.motoboy_name?<div className="flex items-center gap-2 text-sm text-emerald-800"><CheckCircle2 className="w-4 h-4 shrink-0"/><span>Vinculado: <strong>{order.motoboy_name}</strong></span></div>:<p className="text-sm text-stone-500">Sem motoboy vinculado</p>}
    <div className="flex justify-between gap-2 text-sm"><span className="text-stone-600">Taxa a repassar</span><strong>{money(order.delivery_fee)}</strong></div>
    {editable && <>
      <label className="block text-xs font-medium text-stone-600">Selecionar motoboy do PDV
        <select aria-label={'Selecionar motoboy do pedido '+order.order_number} value={selection} disabled={disabled||save.isPending||catalog.isError||catalog.isLoading}
          onChange={e=>setSelection(e.target.value)} className="block w-full mt-1 rounded-md border border-stone-300 bg-white px-2 py-2 text-sm text-stone-900">
          <option value="">Selecione um motoboy</option>
          {order.motoboy_id&&!currentInCatalog&&<option value={order.motoboy_id} disabled>{order.motoboy_name??'Vínculo atual'} (cadastro indisponível)</option>}
          {riders.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      {catalog.isError&&<p className="text-xs text-red-700">Não foi possível consultar o cadastro. <button type="button" className="underline" onClick={()=>void catalog.refetch()}>Tentar novamente</button></p>}
      {!catalog.isLoading&&!catalog.isError&&!riders.length&&<p className="text-xs text-stone-600">Nenhum motoboy cadastrado no PDV.</p>}
      <Button type="button" variant="outline" size="sm" className="w-full bg-white" disabled={disabled||save.isPending||!selection||selection===order.motoboy_id||!riders.some(r=>r.id===selection)} onClick={()=>save.mutate(selection)}>
        {save.isPending?'Salvando...':'Salvar motoboy'}
      </Button>
      {order.order_status==='ready'&&!order.motoboy_id&&<p className="text-xs text-orange-800">Vincule um motoboy antes de sair para entrega.</p>}
    </>}
    <p className="text-xs text-stone-500">Vínculo de teste. Não gera sangria.</p>
  </section>;
}
