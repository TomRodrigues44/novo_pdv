import {registerOperation} from '../server/lib/delivery-pdv-session.mjs';
import {createRequire} from 'node:module';
import {monthlySales} from '../server/lib/monthly-sales.mjs';
const localRequire=createRequire(import.meta.url);
import ts from 'typescript';
import { readFileSync } from 'node:fs';

// Load only the actual SQL handlers with a transaction-scoped test client.
export function handler(file, pdfText=[], dependencies={}) {
  const source = readFileSync(new URL('../server/routes/api/'+file,import.meta.url),'utf8');
  const code = ts.transpileModule(source,{compilerOptions:{
    esModuleInterop:true,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText;
  return (client,body={})=>{
    const out={};
    const sql=async (parts,...args)=>(await client.query(
      parts.reduce((text,part,index)=>text+'$'+index+part),args)).rows;
    sql.query=async text=>(await client.query(text)).rows;
    // The caller controls BEGIN/COMMIT for fault injection.
    sql.transaction=fn=>fn(sql);
    function inject(key) {
      if(key.endsWith('/lib/delivery-pdv-session.mjs')) return {registerOperation:(db,opening,fn)=>registerOperation(db,opening,fn,true)};
      if(Object.hasOwn(dependencies,key)) return dependencies[key];
      if(key.endsWith('/lib/monthly-sales.mjs')) return {monthlySales};
      if(file.startsWith('reports/faturamento/')) {
        if (key==='pdfkit') return class extends localRequire('pdfkit') {
          text(value,...args){pdfText.push(String(value));return super.text(value,...args);}
        };
        if(['exceljs','node:path','node:fs'].includes(key)) return localRequire(key);
      }
      if(!/^([.][.]\/)+utils\/db$/.test(key)) throw Error('Unexpected dependency');
      return {sql};
    }
    new Function('exports','require','defineEventHandler','readBody','createError','getQuery','setHeader','fetch',code)(
      out,inject,fn=>fn,async()=>body,options=>Object.assign(Error(options.statusMessage),options),()=>body,()=>{},()=>{throw Error('Offline')});
    return out.default({});
  };
}
