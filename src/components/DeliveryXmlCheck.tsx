import {useState,useRef} from 'react';
import {Button} from '@/components/ui/button';
import {FileCheck,AlertTriangle} from 'lucide-react';
import {toast} from 'sonner';
const addressLabels: Record<string,string> = {
  xLgr: 'logradouro', nro: 'número', xBairro: 'bairro', cMun: 'código do município', xMun: 'município', UF: 'UF',
};

interface Summary {
  delivery_precheck: {
    emission_allowed: false;
    missing_document: boolean;
    missing_address_fields: string[];
    presence_review: 'in_person' | 'unconfirmed' | 'missing';
    freight_confirmed: false;
  };
  products_cents:number;freight_cents:number;total_cents:number;gross_cents:number;change_cents:number;net_cents:number;presence_code:string|null;freight_mode:string|null;items:{name:string;product_cents:number;freight_cents:number}[];payments:{type:string;value_cents:number}[];}
const money=(v:number)=>(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labels:Record<string,string>={cash:'Dinheiro',pix:'PIX',credit:'Crédito',debit:'Débito'};
export default function DeliveryXmlCheck({id,disabled}:{id:string;disabled:boolean}){
 const [busy,setBusy]=useState(false),[result,setResult]=useState<Summary|null>(null),lock=useRef(false);
 async function check(){if(lock.current)return;lock.current=true;setBusy(true);setResult(null);try{const r=await fetch('/api/delivery/xml-check',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});if(!r.ok){const e=await r.json().catch(()=>null);throw Error(e?.statusMessage||'Conferência indisponível.');}const data=await r.json();if(!data.simulation || data.summary?.delivery_precheck?.emission_allowed !== false)throw Error('Pré-validação indisponível. Atualize a Central.');setResult(data.summary);toast.success('Valores do XML local conferidos. Nada transmitido.');}catch(e){toast.error(e instanceof Error?e.message:'Falha na conferência.');}finally{lock.current=false;setBusy(false);}}
 return <div className="space-y-2"><Button variant="outline" className="w-full bg-white" disabled={disabled||busy} onClick={()=>void check()}><FileCheck className="w-4 h-4 mr-1"/>{busy?'Conferindo...':'Conferir XML local (teste)'}</Button>
 {result?.delivery_precheck&&<div className="rounded-lg border border-sky-200 bg-sky-50 p-3 space-y-2 text-xs text-sky-950"><strong>Conferência aritmética aprovada</strong>{result.items.map((i,k)=><div key={k}><div className="font-medium">{i.name}</div>Produtos {money(i.product_cents)} · Frete {money(i.freight_cents)}</div>)}<hr/>{result.payments.map((p,k)=><div key={k} className="flex justify-between"><span>{labels[p.type]}</span><strong>{money(p.value_cents)}</strong></div>)}<div className="flex justify-between"><span>Troco</span><strong>{money(result.change_cents)}</strong></div><div className="flex justify-between"><span>Total líquido / XML</span><strong>{money(result.net_cents)} / {money(result.total_cents)}</strong></div><section className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 space-y-2">
   <h4 className="flex items-center gap-1 font-semibold"><AlertTriangle className="w-4 h-4 shrink-0"/>Pré-validação do Delivery · emissão bloqueada</h4>
   <ul className="list-disc pl-4 space-y-1">
     {result.delivery_precheck.missing_document && <li>Destinatário sem CPF, CNPJ ou documento estrangeiro no XML.</li>}
     {result.delivery_precheck.missing_address_fields.length > 0 && <li>Endereço fiscal do destinatário ausente ou incompleto no XML. Confira {result.delivery_precheck.missing_address_fields.map(field => addressLabels[field] ?? field).join(', ')}.</li>}
     <li>indPres={result.presence_code ?? 'ausente'}. {result.delivery_precheck.presence_review === 'in_person' ? 'O XML indica venda presencial. Revise a venda pelo site.' : 'Confirme o indicador de presença para a venda pelo site.'}</li>
     <li>modFrete={result.freight_mode ?? 'ausente'}. Modalidade de frete ainda sem homologação para o Delivery.</li>
   </ul>
   <p>Confirme o enquadramento e o momento da emissão com o contador. A conferência dos valores não valida o esquema XSD nem autoriza a venda fiscal.</p>
 </section><p>XML somente em memória, não assinado nem transmitido; sem consumo de numeração.</p></div>}</div>;
}
