import {useState} from 'react';
import {useAuth} from '@/contexts/AuthContext';
import {Button} from '@/components/ui/button';

type Report = {competencia:string;valorBruto:number;valorCancelado:number;faturamentoConsiderado:number;
  porDia:{data:string;quantidade:number;bruto:number;canceladas:number;faturamento:number}[]};
const money=(n:number)=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Boa_Vista',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7);

export default function MonthlyRevenue(){
  const {user}=useAuth();
  const [month,setMonth]=useState(today);
  const [report,setReport]=useState<Report>();
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  if(!user || !['admin','manager'].includes(user.role)) return <p>Consulta restrita à gerência.</p>;
  async function load(){
    setBusy(true);setFailed(false);setReport(undefined);
    try{
      const response=await fetch('/api/reports/faturamento?competencia='+encodeURIComponent(month),{cache:'no-store'});
      if(!response.ok) throw Error();
      const data=await response.json();
      if(data.competencia!==month || !Array.isArray(data.porDia)) throw Error();
      setReport(data);
    }catch{setFailed(true)}finally{setBusy(false)}
  }
  return <section className="space-y-4 px-6 pb-6">
    <p>HOMOLOGAÇÃO · Base do PDV conectado. Simulações externas ao PDV ficam fora deste relatório.</p>
    <div className="flex flex-wrap items-center gap-3">
      <label>Competência <input type="month" value={month} disabled={busy} onChange={e=>{setMonth(e.target.value);setReport(undefined);setFailed(false)}}/></label>
      <Button disabled={!month||busy} onClick={load}>{busy?'Consultando…':'Consultar faturamento'}</Button>
    </div>
    {failed && <p role="alert">Não foi possível consultar a competência.</p>}
    {report && <>
      <div className="flex flex-wrap gap-6"><span>Bruto {money(report.valorBruto)}</span><span>Cancelado {money(report.valorCancelado)}</span>
        <strong>Faturamento considerado {money(report.faturamentoConsiderado)}</strong></div>
      <div className="overflow-x-auto"><table className="w-full text-right"><thead><tr><th>Dia</th><th>Vendas</th><th>Bruto</th><th>Cancelado</th><th>Considerado</th></tr></thead>
        <tbody>{report.porDia.map(d=><tr key={d.data}><td>{d.data.split('-').reverse().join('/')}</td><td>{d.quantidade}</td><td>{money(d.bruto)}</td><td>{money(d.canceladas)}</td><td>{money(d.faturamento)}</td></tr>)}</tbody></table></div>
      {!report.porDia.length && <p>Sem vendas nesta competência.</p>}
      <div className="flex gap-6 underline">{['pdf','excel'].map(format=><a key={format} href={'/api/reports/faturamento/'+format+'?competencia='+month}>Baixar {format==='pdf'?'PDF':'Excel'}</a>)}</div>
    </>}
  </section>
}
