import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { DocumentDialog, ReceiptDialog } from '@/components/DocumentDialog';
import type { DeliveryOrder } from '@/hooks/use-delivery';
type DocType='quote'|'fiscal';
export default function DeliveryDocumentTest({order,onClose,disabled}:{order:DeliveryOrder;onClose:()=>void;disabled:boolean}){
 const [selected,setSelected]=useState<DocType|null>(null);
 const [saving,setSaving]=useState(false),inFlight=useRef(false),cache=useQueryClient();
 const type=selected??order.document_test_type;
 const close=()=>{if(!inFlight.current)onClose();};
 async function choose(doc:DocType){
  if(inFlight.current||disabled||!order.finance_test_sale_id)return;
  inFlight.current=true;setSaving(true);
  try{
   const res=await fetch('/api/delivery/document-test',{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:order.id,type:doc})});
   if(!res.ok)throw Error('Não foi possível registrar a escolha de teste. Atualize e tente novamente.');
   setSelected(doc);toast.success('Prévia de documento registrada. Sem emissão fiscal.');
  }catch(e){toast.error(e instanceof Error?e.message:'Falha na escolha do documento.');}
  finally{await cache.invalidateQueries({queryKey:['delivery-dev-orders']});inFlight.current=false;setSaving(false);}
 }
 if(!type)return <DocumentDialog open onClose={close} isEmitting={saving||disabled} onGenerateDocument={doc=>void choose(doc)} simulation/>;
 return <ReceiptDialog open onClose={close} simulation simulationOrderNumber={order.order_number} documentType={type} total={Number(order.total)} freight={Number(order.delivery_fee)} cartItems={order.items.map(i=>({id:i.id,name:i.product_name,price:Number(i.unit_price),quantity:i.quantity,category:i.category??undefined,flavors:i.flavors}))} payments={(order.settlement_preview??[]).map(p=>({type:p.type,amount:p.net_cents/100}))} saleId={String(order.finance_test_daily_number)} nfceData={null} delivery={{name:order.customer_name,phone:order.customer_phone,address:order.street,number:order.address_number,neighborhood:order.neighborhood,notes:[order.complement,order.reference_point,order.cep,order.notes].filter(Boolean).join(' | ')}} customer={null}/>;
}
