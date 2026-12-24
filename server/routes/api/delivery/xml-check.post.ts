import {getHeader,readBody,setResponseHeader} from 'h3';
import {authorizeDelivery,deliveryQuery,STORE} from '../../../lib/delivery-dev';
import {sql} from '../../../utils/db';
import {prepare} from '../../../lib/delivery-finance-core.mjs';
import {generateNfceXml} from '../../../lib/nfce/generator';
import {checkXml} from '../../../lib/delivery-xml-check.mjs';

export default defineEventHandler(async event=>{
 authorizeDelivery(event);setResponseHeader(event,'Cache-Control','no-store');
 if(!getHeader(event,'content-type')?.toLowerCase().startsWith('application/json'))throw createError({statusCode:415,statusMessage:'Use application/json.'});
 const {id}=await readBody(event)??{};
 if(typeof id!=='string'||!(/^[1-9][0-9]{0,18}$/).test(id)||BigInt(id)>9223372036854775807n)throw createError({statusCode:400,statusMessage:'Pedido invalido.'});
 const {rows:[raw]}=await deliveryQuery(`SELECT o.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('product_name',i.product_name,'category',i.category,'quantity',i.quantity,'unit_price',i.unit_price::text,'flavors',i.flavors) ORDER BY i.id) FROM public.delivery_order_items i WHERE i.order_id=o.id),'[]'::jsonb) items FROM public.delivery_orders o WHERE id=$1::bigint AND store_code=$2 AND external_order_id BETWEEN 900000000 AND 900999999 AND finance_test_sale_id IS NOT NULL`,[id,STORE]);
 if(!raw)throw createError({statusCode:404,statusMessage:'Venda de teste nao encontrada.'});
 let order;
 try{order=prepare(raw);}catch{throw createError({statusCode:409,statusMessage:'Venda de teste ou acerto inconsistente.'});}
 const {rows:maps}=await deliveryQuery('SELECT source_name,source_category,pdv_product_id FROM public.delivery_catalog_reference WHERE store_code=$1 AND observed_network IS TRUE',[STORE]);
 const mapped=order.items.map(i=>{const m=maps.find(r=>r.source_name===i.name&&r.source_category===i.category);if(!m)throw createError({statusCode:409,statusMessage:'Item sem referencia conferida no catalogo.'});return {...i,id:String(m.pdv_product_id)};});
 const {config,products}=await sql.transaction(async tx=>{
  await tx.query('SET TRANSACTION READ ONLY');
  const [target]=await tx`SELECT current_database() AS db,host(inet_server_addr()) AS host`;
  if(target?.db!=='pdv_local'||!['::1','127.0.0.1'].includes(target?.host))throw createError({statusCode:409,statusMessage:'Conferencia exige pdv_local local.'});
  // Somente campos utilizados pelo gerador. Sem certificado, CSC, senha ou numeração atual.
  const [cfg]=await tx`SELECT jsonb_build_object('cnpj',to_jsonb(c)->>'cnpj','razao_social',to_jsonb(c)->>'razao_social','nome_fantasia',to_jsonb(c)->>'nome_fantasia','inscricao_estadual',to_jsonb(c)->>'inscricao_estadual','inscricao_municipal',to_jsonb(c)->>'inscricao_municipal','crt',to_jsonb(c)->>'crt','cep',to_jsonb(c)->>'cep','logradouro',to_jsonb(c)->>'logradouro','numero',to_jsonb(c)->>'numero','complemento',to_jsonb(c)->>'complemento','bairro',to_jsonb(c)->>'bairro','municipio',to_jsonb(c)->>'municipio','uf',to_jsonb(c)->>'uf','telefone',to_jsonb(c)->>'telefone','ambiente',to_jsonb(c)->>'ambiente') AS config FROM public.company_fiscal_config c ORDER BY created_at DESC LIMIT 1`;
  if(cfg?.config?.ambiente!=='homologacao')throw createError({statusCode:409,statusMessage:'Configure homologacao antes do teste local.'});
  const rows=await tx`SELECT p.id::text AS id,p.name,p.category,p.available,p.fiscal,NULLIF(btrim(to_jsonb(p)->>'codigo'),'') AS codigo FROM public.products p WHERE p.id::text=ANY(${mapped.map(i=>i.id)}::text[])`;
  return {config:cfg.config,products:rows};
 });
 const itens=mapped.map(i=>{const p=products.find(r=>r.id===i.id);if(!p||p.name!==i.name||p.category!==i.category||p.available!==true||!p.fiscal||typeof p.fiscal!=='object')throw createError({statusCode:409,statusMessage:'Cadastro fiscal ausente ou divergente.'});
  // Não adivinha CSOSN ausente para esta conferência; o gerador original permanece intacto.
  if(!['102','500'].includes(String(p.fiscal.csosn??'')))throw createError({statusCode:409,statusMessage:'CSOSN ausente ou nao suportado; revise o cadastro fiscal.'});
  return {id:p.id,codigo:p.codigo||p.id,name:i.name,price:i.price/100,quantity:i.quantity,flavors:i.flavors,fiscal:p.fiscal};});
 // Número e série fictícios, só em memória. Nenhum contador é consultado ou alterado.
 const xml=await generateNfceXml({sale_id:raw.finance_test_sale_id,valor_total:order.total/100,itens,frete:order.fee/100,forma_pagamento:order.payments.map(p=>({tipo:p.type,valor:p.amount_cents/100,troco:p.change_cents/100}))},config,999999999,999);
 let result;
 try{result=checkXml(xml,order);}catch(e){console.error('[delivery-xml-check] Conferencia falhou:',e instanceof Error?e.message:'erro');throw createError({statusCode:422,statusMessage:'XML local com divergencia estrutural ou de valores.'});}
 // Retorna apenas os resultados, nunca chave, CNPJ, XML, QR ou dados fiscais sensíveis.
 return {success:true,simulation:true,order_number:raw.order_number,summary:result,checked_at:new Date().toISOString()};
});
