// Empório Delivery Bridge Connector HTTPS V1.1 — EXCLUSIVO PARA DESENVOLVIMENTO.
// Não lê tabelas de produção, não registra vendas e não aciona a impressora.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const STORE = 'aparecida';
const API_URL = 'https://jlvumlkiecvmtldmgntl.supabase.co/functions/v1/delivery-bridge-dev';
const TARGET_DB = 'emporio_delivery_dev';
const PAYMENT = {
  'dinheiro':'cash', 'pix':'pix', 'cartão (na entrega)':'card_on_delivery',
  'cartão de crédito':'credit', 'cartão de débito':'debit'
};
const PAY_STATUS = { pendente:'pending', pago:'paid', estornado:'refunded' };

function requiredText(value, field, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw new Error('Campo inválido: ' + field);
  return value.trim();
}
function optionalText(value, field, max = 500) {
  return value == null || value === '' ? null : requiredText(value, field, max);
}
function cents(value, field) {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Valor inválido: '+field);
  const s = String(value);
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) throw new Error('Valor inválido: '+field);
  const [whole, decimal=''] = s.split('.');
  return BigInt(whole)*100n + BigInt(decimal.padEnd(2,'0'));
}
function asMoney(c) { return (c/100n).toString()+'.'+(c%100n).toString().padStart(2,'0'); }
function normalize(row) {
  if (row.loja !== STORE || row.status !== 'confirmado' || !row.confirmado_em) throw new Error('Pedido não elegível.');
  const externalId = String(row.id);
  if (!/^[1-9][0-9]{0,18}$/.test(externalId) || BigInt(externalId) > 9223372036854775807n) throw new Error('ID externo inválido.');
  if (!Number.isSafeInteger(row.senha) || row.senha <= 0) throw new Error('Senha inválida.');
  if (!Array.isArray(row.itens) || !row.itens.length || row.itens.length > 100) throw new Error('Itens inválidos.');
  let subtotal = 0n;
  const items = row.itens.map(i=>{
    if (!Number.isSafeInteger(i.qtd) || i.qtd <= 0 || i.qtd > 10000) throw new Error('Quantidade inválida.');
    const price = cents(i.preco,'preco');
    subtotal += price*BigInt(i.qtd);
    const flavors = i.sabores ?? [];
    if (!Array.isArray(flavors) || flavors.length > 200) throw new Error('Sabores inválidos.');
    return {name:requiredText(i.nome,'nome do produto'), category:optionalText(i.categoria,'categoria'), quantity:i.qtd, unitPrice:asMoney(price), flavors:flavors.map(f=>requiredText(f,'sabor'))};
  });
  const fee = cents(row.taxa_entrega,'taxa_entrega');
  const total = cents(row.total,'total');
  if (subtotal + fee !== total) throw new Error('Total diverge dos itens e da taxa de entrega.');
  if (subtotal > 999999999999n || total > 999999999999n) throw new Error('Total excede limite.');
  const method = requiredText(row.forma_pagamento,'forma_pagamento').toLocaleLowerCase('pt-BR');
  const payment = Object.hasOwn(PAYMENT,method) ? PAYMENT[method] : null;
  const paymentStatus = Object.hasOwn(PAY_STATUS,row.status_pagamento) ? PAY_STATUS[row.status_pagamento] : null;
  if (!payment || !paymentStatus) throw new Error('Formato de pagamento desconhecido.');
  const change = row.troco_para == null ? null : cents(row.troco_para,'troco_para');
  if (change !== null && (payment !== 'cash' || change < total)) throw new Error('Troco inválido.');
  const sourceDate = new Date(row.criado_em);
  const confirmedDate = new Date(row.confirmado_em);
  if (!row.criado_em || !Number.isFinite(+sourceDate) || !Number.isFinite(+confirmedDate)) throw new Error('Data inválida.');
  return { externalId, number:row.senha, store:STORE,
    customer:requiredText(row.nome,'nome'), phone:requiredText(row.tel,'tel'),
    street:requiredText(row.endereco,'endereco'), numberAddress:requiredText(row.numero,'numero'),
    neighborhood:requiredText(row.bairro,'bairro'), complement:optionalText(row.complemento,'complemento'),
    reference:optionalText(row.referencia,'referencia'), cep:optionalText(row.cep,'cep',10), notes:optionalText(row.observacao,'observacao',4000),
    subtotal:asMoney(subtotal), fee:asMoney(fee), total:asMoney(total),
    payment, paymentStatus, change:change===null?null:asMoney(change),
    sourceDate:sourceDate.toISOString(), items };
}
async function receiveOrder(pool, o) {
  const client = await pool.connect();
  try {
    const {rows:[db]} = await client.query('SELECT current_database() AS db');
    if (db.db !== TARGET_DB) throw new Error('Banco local incorreto.');
    await client.query('BEGIN');
    const inserted = await client.query(`
      INSERT INTO public.delivery_orders (
        store_code,external_order_id,order_number,customer_name,customer_phone,
        street,address_number,neighborhood,complement,reference_point,cep,notes,
        subtotal,delivery_fee,total,payment_method,cash_change_for,payment_status,
        order_status,source_created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'received',$19)
      ON CONFLICT (store_code,external_order_id) DO NOTHING RETURNING id
    `, [o.store,o.externalId,o.number,o.customer,o.phone,o.street,o.numberAddress,o.neighborhood,
      o.complement,o.reference,o.cep,o.notes,o.subtotal,o.fee,o.total,o.payment,o.change,o.paymentStatus,o.sourceDate]);
    if (!inserted.rowCount) {
      await client.query('COMMIT');
      return false;
    }
    const id=inserted.rows[0].id;
    for (const item of o.items) {
      await client.query(`
        INSERT INTO public.delivery_order_items (order_id,product_name,category,quantity,unit_price,flavors)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb)
      `,[id,item.name,item.category,item.quantity,item.unitPrice,JSON.stringify(item.flavors)]);
    }
    await client.query("INSERT INTO public.delivery_print_queue (order_id,print_status) VALUES ($1,'pending')",[id]);
    await client.query('COMMIT');
    return true;
  } catch(e) { await client.query('ROLLBACK').catch(()=>{}); throw e; }
  finally { client.release(); }
}

async function fetchPage(token, cursor, fetcher=fetch) {
  const url = new URL(API_URL);
  url.searchParams.set('after',cursor);
  const response = await fetcher(url, {
    method:'GET',
    headers:{'x-delivery-bridge-token':token,accept:'application/json'},
    redirect:'error',
    signal:AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('API HTTPS respondeu HTTP '+response.status);
  // Fetch interpreta JSON em UTF-8, independentemente da codificação do terminal.
  const body = await response.json();
  if (body.success !== true || body.store !== STORE || !Array.isArray(body.orders) || body.orders.length > 100)
    throw new Error('Resposta da API inválida.');
  let previous = BigInt(cursor);
  for(const row of body.orders) {
    if (!row || typeof row.id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(row.id)) throw new Error('ID inválido na resposta.');
    const id = BigInt(row.id);
    if (id <= previous || id > 9223372036854775807n) throw new Error('Cursor fora de ordem.');
    previous = id;
  }
  return body.orders;
}
async function scan(token, local) {
  let cursor='0', read=0, imported=0, duplicates=0, failed=0;
  while (true) {
    const rows = await fetchPage(token,cursor);
    if (!rows.length) break;
    for(const row of rows) {
      read++;
      cursor=String(row.id);
      try {
        const order=normalize(row);
        if(await receiveOrder(local,order)) {
          imported++;
          console.log('Importado: pedido #'+order.number+' | ID '+order.externalId+' | R$ '+order.total+' | impressão pendente');
        } else {
          duplicates++;
          console.log('Duplicidade ignorada: ID '+order.externalId);
        }
      } catch(e) {
        failed++;
        // Não imprimir dados do cliente ou segredos em mensagens de diagnóstico.
        console.error('Pedido ID '+cursor+' falhou: '+(e.code ? 'PostgreSQL '+e.code : e.message));
      }
    }
    if(rows.length<100) break;
  }
  console.log('Resumo:',{lidos:read,importados:imported,duplicados:duplicates,falhas:failed});
  return failed;
}
async function selfTest() {
  const fixture={id:'900000003',loja:'aparecida',senha:103,nome:'Cliente Teste Supabase',tel:'00000000000',
    endereco:'Rua de Teste',numero:'1250',bairro:'Centro',complemento:'Casa 02',referencia:'Portão branco',
    observacao:'Enviar os churros separados.',taxa_entrega:'10.00',total:'110.00',forma_pagamento:'Dinheiro',
    troco_para:'150.00',status:'confirmado',status_pagamento:'pendente',criado_em:'2026-12-22T13:00:00Z',
    confirmado_em:'2026-12-22T13:01:00Z',itens:[{qtd:1,nome:'Cento - 100 unidades',preco:65,sabores:['Coxinha de Frango'],categoria:'salgados'},{qtd:1,nome:'Meio Cento - 50 unidades',preco:35,sabores:['Churros'],categoria:'salgados'}]};
  const result=normalize(fixture);
  assert.equal(result.total,'110.00'); assert.equal(result.subtotal,'100.00');
  assert.equal(result.payment,'cash'); assert.equal(result.change,'150.00');
  assert.equal(result.items.length,2); assert.equal(result.externalId,'900000003');
  assert.equal(result.reference,'Portão branco');
  const testToken='a'.repeat(64);
  const page=await fetchPage(testToken,'0',async (url, options)=>{
    assert.equal(url.origin,'https://jlvumlkiecvmtldmgntl.supabase.co');
    assert.equal(url.searchParams.get('after'),'0');
    assert.equal(options.headers['x-delivery-bridge-token'],testToken);
    assert.equal(options.redirect,'error');
    return new Response(JSON.stringify({success:true,store:STORE,orders:[fixture]}),{headers:{'content-type':'application/json'}});
  });
  assert.equal(page[0].referencia,'Portão branco');
  await assert.rejects(()=>fetchPage(testToken,'0',async()=>new Response('',{status:401})),/HTTP 401/);
  await assert.rejects(()=>fetchPage(testToken,'900000003',async()=>new Response(JSON.stringify({success:true,store:STORE,orders:[fixture]}))),/Cursor/);

  assert.throws(()=>normalize({...fixture,total:'111.00'}));
  assert.throws(()=>normalize({...fixture,loja:'rsol'}));
  assert.throws(()=>normalize({...fixture,status:'rascunho'}));
  assert.throws(()=>normalize({...fixture,troco_para:'100.00'}));
  console.log('Teste HTTPS simulado aprovado: autenticação, paginação, UTF-8, dados, valores e troco.');
}
async function main() {
  if (process.argv.includes('--self-test')) { await selfTest(); return; }
  const {EMPORIO_BRIDGE_TOKEN:token,EMPORIO_LOCAL_PASSWORD:localPassword}=process.env;
  if(!token || !/^[a-f0-9]{64}$/.test(token) || !localPassword) throw new Error('Informe a chave Delivery Bridge de 64 caracteres e a senha local.');
  const {default:pg}=await import('pg');
  const local=new pg.Pool({host:'::1',port:5432,database:TARGET_DB,user:'emporio_delivery_dev_user',password:localPassword,
    max:1,connectionTimeoutMillis:5000});
  local.on('error',()=>console.error('Conexão local interrompida.'));
  let stopping=false;
  const stop=()=>{stopping=true;};
  process.on('SIGINT',stop); process.on('SIGTERM',stop);
  try {
    console.log('--- EMPÓRIO DELIVERY BRIDGE CONNECTOR V1.0 (TESTE) ---');
    const {rows:[l]}=await local.query('SELECT current_database() AS db,current_user AS usuario');
    if(l.db !== TARGET_DB || l.usuario !== 'emporio_delivery_dev_user') throw new Error('Conexão local incorreta.');
    console.log('PostgreSQL local conectado. Consultando a API HTTPS de testes.');
    const watch=process.argv.includes('--watch');
    do {
      try {
        const failed=await scan(token,local);
        if(failed && !watch) process.exitCode=1;
      } catch(e) {
        console.error('Falha na sincronização: '+(e.code || e.message));
        if(!watch) throw e;
      }
      if(watch && !stopping) await delay(10000);
    } while(watch && !stopping);
  } finally {
    await local.end();
    process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);
  }
}
main().catch(e=>{console.error('Erro: '+(e.code || e.message));process.exitCode=1;});
