// Empório Print Service V1.1 — duas vias identificadas; desenvolvimento, exclusivamente banco local.
// Padrão: simulação sem alteração da fila. Impressão requer seleção explícita.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const STORE = 'aparecida';
const DB = 'emporio_delivery_dev';
const DB_USER = 'emporio_delivery_dev_user';
const DEFAULT_PRINTER = 'EPSON TM-T20 Receipt';
const INTERVAL = 3000;
const TEST_MIN = '900000000';
const WIDTH = 36;
const money = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const clean = v => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
function wrap(value) {
  const words = clean(value).split(/\s+/);
  const lines = [];
  let line = '';
  for (let word of words) {
    if (line && line.length + 1 + word.length > WIDTH) { lines.push(line); line = ''; }
    while (word.length > WIDTH) { lines.push(word.slice(0, WIDTH)); word = word.slice(WIDTH); }
    if (word) line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines;
}
function receipt(o, items, copyLabel) {
  const out = [];
  const add = v => out.push(...wrap(v));
  const center = v => { for (const line of wrap(v)) out.push(' '.repeat(Math.floor((WIDTH-line.length)/2)) + line); };
  const divider = () => out.push('-'.repeat(WIDTH));
  center('EMPÓRIO DAS COXINHAS');
  center('LOJA 1 - APARECIDA');
  center('COMANDA DE DELIVERY - TESTE');
  center(copyLabel);
  divider();
  center('SENHA ' + o.order_number);
  add(new Date(o.source_created_at).toLocaleString('pt-BR', { timeZone: 'America/Boa_Vista' }));
  divider();
  add('DADOS PARA ENTREGA');
  add('Cliente: ' + o.customer_name);
  add('Telefone: ' + o.customer_phone);
  add('Endereço: ' + o.street + ', nº ' + o.address_number);
  add('Bairro: ' + o.neighborhood);
  if (o.complement) add('Complemento: ' + o.complement);
  if (o.reference_point) add('Referência: ' + o.reference_point);
  if (o.cep) add('CEP: ' + o.cep);
  divider();
  add('ITENS DO PEDIDO');
  for (const i of items) {
    add(i.quantity + 'x ' + i.product_name);
    add('Valor: ' + money(Number(i.unit_price) * i.quantity));
    for (const flavor of (i.flavors ?? [])) add('- ' + flavor);
  }
  if (o.notes) { divider(); add('OBSERVAÇÕES: ' + o.notes); }
  divider();
  add('Subtotal: ' + money(o.subtotal));
  add('Taxa (' + o.neighborhood + '): ' + money(o.delivery_fee));
  add('TOTAL: ' + money(o.total));
  const payment = {cash:'Dinheiro',pix:'Pix',credit:'Cartão de crédito',debit:'Cartão de débito',card_on_delivery:'Cartão na entrega'};
  add('Pagamento: ' + (payment[o.payment_method] ?? o.payment_method));
  const states = {pending:'PENDENTE',paid:'PAGO',refunded:'ESTORNADO'};
  add('Situação: ' + (states[o.payment_status] ?? o.payment_status));
  if (o.payment_method === 'cash' && o.cash_change_for != null) {
    add('Troco para: ' + money(o.cash_change_for));
    add('Troco: ' + money(Math.max(0, Number(o.cash_change_for)-Number(o.total))));
  }
  divider();
  center('SEM VALOR FISCAL - TESTE');
  return out.join('\n') + '\n';
}
// A entrada da comanda passa por stdin como base64, não como instruções.
const PRINTER_CHECK = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
if ((Get-Service -Name Spooler).Status -ne 'Running') { throw 'Spooler não está em execução.' }
$p = Get-Printer -Name $env:EMPORIO_PRINT_TARGET -ErrorAction Stop
if ($p.DriverName -notmatch 'EPSON.*TM[- ]?T20') { throw 'Driver Epson TM-T20 não reconhecido.' }
if ([string]$p.PrinterStatus -match 'Offline|Paused|Error|PaperOut|NotAvailable|DoorOpen') { throw 'Impressora sinaliza indisponibilidade.' }
$settings = New-Object System.Drawing.Printing.PrinterSettings
$settings.PrinterName = $env:EMPORIO_PRINT_TARGET
if (-not $settings.IsValid) { throw 'Impressora não configurada.' }
Write-Output 'PRINTER_CONFIG_OK'
`;

const PRINT_PS = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$texto = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))
$script:linhas = $texto.TrimEnd([char]10,[char]13) -split "\x0a"
$script:indice = 0
$doc = New-Object System.Drawing.Printing.PrintDocument
$font = New-Object System.Drawing.Font('Consolas', 9)
try {
  $doc.PrinterSettings.PrinterName = $env:EMPORIO_PRINT_TARGET
  if (-not $doc.PrinterSettings.IsValid) { throw 'Impressora inválida.' }
  $doc.PrinterSettings.Copies = 1
  $doc.DocumentName = $env:EMPORIO_PRINT_DOCUMENT
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(5,5,5,5)
  $doc.add_PrintPage({
    param($sender,$e)
    $e.Graphics.PageUnit = [System.Drawing.GraphicsUnit]::Display
    $altura = [Math]::Ceiling($font.GetHeight($e.Graphics))
    $area = $e.Graphics.VisibleClipBounds
    $x = $area.Left + 3
    $y = $area.Top + 3
    while ($script:indice -lt $script:linhas.Length -and ($y + $altura) -le $area.Bottom) {
      $l = $script:linhas[$script:indice].TrimEnd([char]13)
      if ($e.Graphics.MeasureString($l, $font).Width -gt ($area.Width - 6)) { throw 'Linha excede a largura imprimível.' }
      $e.Graphics.DrawString($l, $font, [System.Drawing.Brushes]::Black, [single]$x, [single]$y)
      $y += $altura
      $script:indice++
    }
    if ($y -eq ($area.Top + 3) -and $script:indice -lt $script:linhas.Length) { throw 'Área de impressão insuficiente.' }
    $e.HasMorePages = $script:indice -lt $script:linhas.Length
  })
  $doc.Print()
  Write-Output 'SPOOL_SUBMITTED'
} finally {
  $font.Dispose()
  $doc.Dispose()
}
`;

async function runPowerShell(script, printer, document = '', input = '') {
  if (process.platform !== 'win32') throw new Error('Impressão somente no Windows.');
  // Não transmitir senha do banco, token do Bridge ou outras credenciais ao subprocesso.
  const env = { ...process.env, EMPORIO_PRINT_TARGET: printer, EMPORIO_PRINT_DOCUMENT: document };
  for (const key of Object.keys(env)) {
    if (/PASSWORD|TOKEN|DATABASE_URL|SECRET|API_KEY/i.test(key)) delete env[key];
  }
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-EncodedCommand',encoded],
      { env, windowsHide:true, stdio:['pipe','pipe','pipe'] });
    let stdout = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 60000);
    child.stdout.on('data', b => { if (stdout.length < 4096) stdout += b.toString('utf8'); });
    child.stderr.resume();
    // EPIPE may occur when preflight exits before reading stdin.
    child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timer); reject(new Error('Falha ao iniciar PowerShell.')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut || code !== 0) reject(new Error(timedOut ? 'Tempo limite do spooler excedido.' : 'Falha no comando de impressão ou configuração.'));
      else resolve(stdout);
    });
    child.stdin.end(input);
  });
}

async function preflight(printer) {
  const response = await runPowerShell(PRINTER_CHECK, printer);
  if (!response.includes('PRINTER_CONFIG_OK')) throw new Error('Configuração da impressora não confirmada.');
}
// Cada via é um documento separado no spooler (permite o corte entre
// comandas se o driver estiver configurado para cortar no fim do documento).
class PartialPrintError extends Error {
  constructor(confirmed) {
    super('Envio de duas vias não confirmado integralmente.');
    this.confirmed = confirmed;
  }
}
async function submitCopies(copies, send) {
  let confirmed=0;
  for(const copy of copies) {
    try { await send(copy); confirmed++; }
    catch { throw new PartialPrintError(confirmed); }
  }
}
async function submitWindows(copies, printer, o) {
  await submitCopies(copies, async copy => {
    const document = 'Emporio TESTE - Senha ' + o.order_number + ' - ID ' + o.external_order_id + ' - ' + copy.role;
    const result = await runPowerShell(PRINT_PS, printer, document, Buffer.from(copy.text, 'utf8').toString('base64'));
    if (!result.includes('SPOOL_SUBMITTED')) throw new Error('Envio ao spooler não confirmado.');
  });
}

function parseArgs(args) {
  const result = { print:false, watch:false, selfTest:false, preview:false, orderId:null, fromId:null };
  for (let i=0; i<args.length; i++) {
    const a = args[i];
    if (a === '--print') result.print = true;
    else if (a === '--watch') result.watch = true;
    else if (a === '--self-test') result.selfTest = true;
    else if (a === '--preview') result.preview = true;
    else if (a === '--order-id' || a === '--from-id') {
      const id = args[++i];
      if (!id || !/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) < BigInt(TEST_MIN) || BigInt(id) > 9223372036854775807n)
        throw new Error('Informe um ID externo de teste válido (>= 900000000).');
      if (a === '--order-id') result.orderId = id;
      else result.fromId = id;
    } else throw new Error('Argumento desconhecido: ' + a);
  }
  if (result.selfTest && args.length !== 1) throw new Error('--self-test deve ser usado sozinho.');
  if (result.orderId && result.fromId) throw new Error('Use apenas --order-id ou --from-id.');
  if (result.print && result.preview) throw new Error('--preview não pode enviar impressão.');
  if (result.preview && result.watch) throw new Error('--preview não pode ser combinado com --watch.');
  if (result.watch && result.orderId) throw new Error('--watch requer monitoramento contínuo, não um ID único.');
  if (result.print && (!result.watch && !result.orderId || result.watch && !result.fromId))
    throw new Error('Impressão exige --order-id para uma comanda ou --watch --from-id para novos pedidos.');
  if (result.fromId && !result.watch) throw new Error('--from-id exige --watch.');
  return result;
}

const candidateSql = `
 SELECT o.*, q.id AS job_id, q.print_status, q.attempts
 FROM public.delivery_print_queue q
 JOIN public.delivery_orders o ON o.id=q.order_id
 WHERE o.store_code=$1 AND o.external_order_id >= $2::bigint
   AND o.customer_name LIKE 'Cliente Teste%'
   AND o.order_status NOT IN ('cancelled','delivered')
   AND q.print_status='pending'
   AND ($3::bigint IS NULL OR o.external_order_id=$3)
 ORDER BY q.created_at, q.id
`;

// Reivindicação atômica: duas instâncias não podem tomar o mesmo trabalho pendente.
async function claim(pool, o, printer) {
  const {rowCount}=await pool.query(`
    UPDATE public.delivery_print_queue q
    SET print_status='processing', attempts=q.attempts+1,
        printer_name=$1, last_attempt_at=NOW(), last_error=NULL
    FROM public.delivery_orders o
    WHERE q.id=$2 AND q.order_id=o.id AND q.print_status='pending'
      AND o.store_code=$3 AND o.external_order_id=$4::bigint
      AND o.customer_name LIKE 'Cliente Teste%'
      AND o.order_status NOT IN ('cancelled','delivered')
    RETURNING q.id
  `, [printer,o.job_id,STORE,String(o.external_order_id)]);
  return rowCount === 1;
}
async function finish(pool, o, status, error = null) {
  const {rowCount}=await pool.query(`
    UPDATE public.delivery_print_queue
    SET print_status=$1,last_error=$2,
        submitted_at=CASE WHEN $1='submitted' THEN NOW() ELSE submitted_at END
    WHERE id=$3 AND print_status='processing'
  `, [status,error,o.job_id]);
  if (rowCount !== 1) throw new Error('Estado da tarefa mudou; verificar manualmente.');
}

// Impressora indisponível antes do claim: mantém pending, sem contabilizar tentativa.
// Qualquer dúvida APÓS o claim: uncertain, sem repetição automática.
async function processJob({ pool, order, copies, printer, submit, check, take=claim, complete=finish }) {
  await check(printer);
  if (!await take(pool,order,printer)) return 'skipped';
  try {
    await submit(copies,printer,order);
  } catch (error) {
    const confirmed = error instanceof PartialPrintError ? error.confirmed : 0;
    await complete(pool,order,'uncertain',confirmed+' de 2 vias com envio confirmado ao spooler; resultado físico incerto. Confira COZINHA e MOTOBOY antes de reimprimir.');
    return 'uncertain';
  }
  // Se a confirmação no banco falhar, a tarefa permanece processing ou já submitted.
  // Nunca redirecionar automaticamente para pending.
  await complete(pool,order,'submitted');
  return 'submitted';
}

function checkedReceipts(o, items) {
  if (!items.length) throw new Error('Pedido sem itens — não será impresso.');
  const copies=[
    {role:'COZINHA',text:receipt(o,items,'VIA 1/2 - COZINHA')},
    {role:'MOTOBOY',text:receipt(o,items,'VIA 2/2 - MOTOBOY')},
  ];
  for(const {text} of copies) {
    if(text.split('\n').some(line=>line.length>WIDTH)) throw new Error('Comanda excede a largura configurada.');
    if(Buffer.byteLength(text,'utf8') > 128*1024) throw new Error('Comanda excede o tamanho permitido.');
  }
  return copies;
}
async function selfTest() {
  const order={order_number:105,external_order_id:'900000005',job_id:'5',source_created_at:'2026-12-23T14:15:00Z',
    customer_name:'Cliente Teste Automático',customer_phone:'00000000000',street:'Rua de Teste',
    address_number:'1250',neighborhood:'Centro',complement:'Casa 02',reference_point:'Portão branco',
    notes:'Enviar os churros separados.',subtotal:100,delivery_fee:10,total:110,
    payment_method:'cash',payment_status:'pending',cash_change_for:150};
  const items=[{quantity:1,product_name:'Cento - 100 unidades',unit_price:65,flavors:['Coxinha de Frango']},
    {quantity:1,product_name:'Meio Cento - 50 unidades',unit_price:35,flavors:['Churros']}];
  const copies=checkedReceipts(order,items);
  assert.deepEqual(copies.map(c=>c.role),['COZINHA','MOTOBOY']);
  assert(copies[0].text.includes('VIA 1/2 - COZINHA'));
  assert(copies[1].text.includes('VIA 2/2 - MOTOBOY'));
  for(const {text} of copies) {
    assert(text.includes('SENHA 105') && text.includes('Telefone:') && text.includes('Taxa (Centro):') && text.includes('Troco:'));
    assert(text.includes('Portão branco') && text.includes('SEM VALOR FISCAL'));
  }
  const sent=[];
  await submitCopies(copies,async copy=>sent.push(copy.role));
  assert.deepEqual(sent,['COZINHA','MOTOBOY']);
  await assert.rejects(()=>submitCopies(copies,async copy=>{if(copy.role==='MOTOBOY')throw Error('spooler');}),e=>e instanceof PartialPrintError && e.confirmed===1);
  await assert.rejects(()=>submitCopies(copies,async()=>{throw Error('spooler');}),e=>e instanceof PartialPrintError && e.confirmed===0);
  assert.throws(()=>checkedReceipts(order,[]));
  assert.throws(()=>parseArgs(['--print']));
  assert.throws(()=>parseArgs(['--print','--watch']));
  assert.equal(parseArgs(['--print','--order-id','900000005']).orderId,'900000005');
  assert.equal(parseArgs(['--watch','--print','--from-id','900000006']).fromId,'900000006');
  let state='pending', attempts=0, prints=0;
  const opts={pool:null,order,copies,printer:DEFAULT_PRINTER,check:async()=>{},
    take:async()=>{if(state!=='pending')return false;state='processing';attempts++;return true;},
    complete:async(_p,_o,status)=>{assert.equal(state,'processing');state=status;},
    submit:async(vias)=>{await submitCopies(vias,async()=>{prints++;});}};
  assert.equal(await processJob(opts),'submitted');
  assert.equal(await processJob(opts),'skipped');
  assert.equal(prints,2); assert.equal(attempts,1);
  state='pending';
  await assert.rejects(()=>processJob({...opts,check:async()=>{throw Error('offline');}}));
  assert.equal(state,'pending'); assert.equal(attempts,1);
  let partialMessage='';
  assert.equal(await processJob({...opts,
    submit:async vias=>submitCopies(vias,async copy=>{if(copy.role==='MOTOBOY')throw Error('spooler'); prints++;}),
    complete:async(_p,_o,status,message)=>{state=status;partialMessage=message;}
  }),'uncertain');
  assert(partialMessage.includes('1 de 2'));
  assert.equal(await processJob(opts),'skipped'); assert.equal(prints,3);
  state='pending';
  await assert.rejects(()=>processJob({...opts,complete:async()=>{throw Error('database unavailable');}}));
  assert.equal(state,'processing');
  assert.equal(await processJob(opts),'skipped');
  for(const copy of copies) console.log(copy.text);
  console.log('SELF-TEST OK: 2 vias identificadas, fila única, prevenção de duplicidade e tratamento de falha parcial.');
  console.log('Nenhum banco ou impressora utilizado neste teste.');
}

async function main() {
  const config=parseArgs(process.argv.slice(2));
  if(config.selfTest) return selfTest();
  const password=process.env.EMPORIO_LOCAL_PASSWORD || process.env.PGPASSWORD;
  if (!password) throw new Error('Informe a senha do usuário PostgreSQL de desenvolvimento.');
  if (config.print && process.platform!=='win32') throw new Error('Impressão física somente no Windows.');
  const printer=process.env.EMPORIO_PRINTER_NAME || DEFAULT_PRINTER;
  const {default:pg}=await import('pg');
  const pool=new pg.Pool({host:'::1',port:5432,database:DB,user:DB_USER,password,
    max:2,connectionTimeoutMillis:5000,statement_timeout:10000});
  pool.on('error',()=>console.error('Conexão PostgreSQL interrompida.'));
  let stopping=false;
  const stop=()=>{if(!stopping) console.log('Encerrando após a tarefa atual...'); stopping=true;};
  process.on('SIGINT',stop); process.on('SIGTERM',stop);
  const seen=new Set();
  let lastError='';
  try {
    const {rows:[target]}=await pool.query('SELECT current_database() AS db, current_user AS usuario');
    if(target.db!==DB || target.usuario!==DB_USER) throw new Error('Banco ou usuário de testes incorreto.');
    console.log('--- EMPÓRIO PRINT SERVICE V1.1 | 2 VIAS | DESENVOLVIMENTO ---');
    console.log(config.print?'IMPRESSÃO REAL explicitamente habilitada: '+printer:'SIMULAÇÃO: nenhuma impressão e nenhuma alteração na fila.');
    if(config.watch) console.log('Monitoramento a cada 3 segundos. Ctrl+C para parar.');
    const {rows:blocked}=await pool.query(`
      SELECT q.id, o.order_number,q.print_status
      FROM public.delivery_print_queue q JOIN public.delivery_orders o ON o.id=q.order_id
      WHERE o.store_code=$1 AND q.print_status IN ('processing','uncertain','failed')
    `,[STORE]);
    for(const b of blocked) console.log('Conferência manual necessária: #'+b.order_number+' | '+b.print_status);
    do {
      try {
        const {rows}=await pool.query(candidateSql,[STORE,config.fromId||TEST_MIN,config.orderId]);
        if(!config.watch) console.log('Tarefas elegíveis pendentes: '+rows.length);
        const activeIds=new Set(rows.map(o=>String(o.job_id)));
        for(const id of seen) if(!activeIds.has(id)) seen.delete(id);
        for(const o of rows) {
          if(stopping) break;
          if(!config.print && seen.has(String(o.job_id))) continue;
          const {rows:items}=await pool.query('SELECT * FROM public.delivery_order_items WHERE order_id=$1 ORDER BY id',[o.id]);
          const copies=checkedReceipts(o,items);
          if(!config.print) {
            console.log('SIMULAÇÃO | #'+o.order_number+' | ID '+o.external_order_id+' | '+items.length+' itens | '+money(o.total)+' | 2 vias: COZINHA + MOTOBOY | fila preservada: pending');
            if(config.preview) for(const copy of copies) console.log(copy.text);
            seen.add(String(o.job_id)); continue;
          }
          const status=await processJob({pool,order:o,copies,printer,submit:submitWindows,check:preflight});
          console.log('#'+o.order_number+' | '+status+(status==='submitted'?' — 2 vias enviadas ao spooler; papel ainda não confirmado.':''));
          if(status==='uncertain') console.log('NÃO reimprimir automaticamente. Confira o spooler e o papel.');
        }
        lastError='';
      } catch(e) {
        // Não repetir automaticamente trabalhos que chegaram a processing.
        const label=e.code?'PostgreSQL '+e.code:e.message;
        if(label!==lastError) { console.error('Serviço: '+label); lastError=label; }
        if(!config.watch) throw e;
      }
      if(config.watch&&!stopping) await delay(INTERVAL);
    } while(config.watch&&!stopping);
  } finally {
    await pool.end();
    process.removeListener('SIGINT',stop); process.removeListener('SIGTERM',stop);
  }
}
main().catch(e=>{console.error('Erro: '+(e.code||e.message)); process.exitCode=1;});
