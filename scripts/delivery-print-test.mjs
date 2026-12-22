// Empório Print Service: teste isolado, somente com pedido fictício 101.
// Sem argumentos: prévia, sem alterar a fila. --print: envio explícito à Epson.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const PRINTER = 'EPSON TM-T20 Receipt';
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
function receipt(o, items) {
  const out = [];
  const add = v => out.push(...wrap(v));
  const center = v => { for (const line of wrap(v)) out.push(' '.repeat(Math.floor((WIDTH-line.length)/2)) + line); };
  const divider = () => out.push('-'.repeat(WIDTH));
  center('EMPÓRIO DAS COXINHAS');
  center('LOJA 1 - APARECIDA');
  center('COMANDA DE DELIVERY - TESTE');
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
  const payment = {cash:'Dinheiro',pix:'Pix',credit:'Cartão de crédito',debit:'Cartão de débito'};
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
function printWindows(text) {
  if (process.platform !== 'win32') throw new Error('Impressão física somente no Windows.');
  // Conteúdo enviado como dados, nunca como instruções PowerShell.
  const ps = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$texto = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:EMPORIO_RECEIPT_B64))
$script:linhas = $texto -split "\x0a"
$script:indice = 0
$doc = New-Object System.Drawing.Printing.PrintDocument
$font = New-Object System.Drawing.Font('Consolas', 9)
try {
  $doc.PrinterSettings.PrinterName = $env:EMPORIO_PRINTER
  if (-not $doc.PrinterSettings.IsValid) { throw 'Impressora indisponível na configuração do Windows.' }
  $doc.DocumentName = 'Emporio - Comanda TESTE 101'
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
      if ($e.Graphics.MeasureString($l, $font).Width -gt ($area.Width - 6)) { throw 'Linha excede a largura imprimível. Confira a bobina de 80 mm.' }
      $e.Graphics.DrawString($l, $font, [System.Drawing.Brushes]::Black, [single]$x, [single]$y)
      $y += $altura
      $script:indice++
    }
    if ($y -eq ($area.Top + 3) -and $script:indice -lt $script:linhas.Length) { throw 'Área de impressão insuficiente.' }
    $e.HasMorePages = $script:indice -lt $script:linhas.Length
  })
  $doc.Print()
  Write-Output 'Comanda enviada ao spooler do Windows.'
} finally {
  $font.Dispose()
  $doc.Dispose()
}
`;
  const childEnv = { ...process.env, EMPORIO_RECEIPT_B64: Buffer.from(text, 'utf8').toString('base64'), EMPORIO_PRINTER: PRINTER };
  delete childEnv.PGPASSWORD;
  delete childEnv.PGUSER;
  const child = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { env: childEnv, encoding:'utf8', timeout:60000, windowsHide:true });
  if (child.error || child.status !== 0) throw new Error(child.error?.message || child.stderr.trim() || 'Falha ao enviar para o spooler.');
  console.log(child.stdout.trim());
}
async function main() {
  if (process.argv.includes('--self-test')) {
    const t = receipt({order_number:101, source_created_at:'2026-12-22T13:00:00Z', customer_name:'Cliente Teste', customer_phone:'00000000000',street:'Rua de Teste',address_number:'1250',neighborhood:'Centro',complement:'Casa 02',reference_point:'Portão branco',subtotal:100,delivery_fee:10,total:110,payment_method:'cash',payment_status:'pending',cash_change_for:150}, [{quantity:1,product_name:'Cento - 100 unidades',unit_price:65,flavors:['Croquete de Queijo/Presunto']},{quantity:1,product_name:'Meio Cento - 50 unidades',unit_price:35,flavors:['Churros']}]);
    assert(t.includes('SENHA 101') && t.includes('Telefone:') && t.includes('TOTAL:') && t.includes('Troco:'));
    assert(t.split('\n').every(l=>l.length <= WIDTH));
    console.log(t); console.log('Teste de formatação aprovado.');
    return;
  }
  const real = process.argv.includes('--print');
  if (real && process.platform !== 'win32') throw new Error('Use a máquina Windows com a Epson.');
  if (!process.env.PGPASSWORD) throw new Error('Informe a senha do usuário de testes.');
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({host:'::1',port:5432,database:'emporio_delivery_dev',user:'emporio_delivery_dev_user',password:process.env.PGPASSWORD,connectionTimeoutMillis:5000});
  try {
    const {rows:[db]} = await pool.query('SELECT current_database() AS db');
    if (db.db !== 'emporio_delivery_dev') throw new Error('Banco incorreto.');
    const {rows:[o]} = await pool.query(`
      SELECT o.*, q.id AS job_id, q.print_status
      FROM delivery_orders o JOIN delivery_print_queue q ON q.order_id=o.id
      WHERE o.store_code=$1 AND o.external_order_id=$2 AND o.customer_name=$3
    `, ['aparecida',900000001,'Cliente Teste Delivery']);
    if (!o) throw new Error('Pedido fictício 101 não encontrado.');
    const {rows:items} = await pool.query('SELECT * FROM delivery_order_items WHERE order_id=$1 ORDER BY id',[o.id]);
    if (!items.length) throw new Error('Pedido sem itens.');
    const text = receipt(o,items);
    console.log(text);
    if (!real) { console.log('PRÉVIA: nenhuma impressão enviada; fila preservada: '+o.print_status); return; }
    const claim = await pool.query(`
      UPDATE delivery_print_queue SET print_status='processing', attempts=attempts+1,
      printer_name=$1, last_attempt_at=NOW(), last_error=NULL
      WHERE id=$2 AND print_status='pending' RETURNING id
    `, [PRINTER,o.job_id]);
    if (!claim.rowCount) throw new Error('Tarefa não está pendente; não será impressa novamente.');
    try {
      printWindows(text);
      await pool.query("UPDATE delivery_print_queue SET print_status='submitted',submitted_at=NOW() WHERE id=$1 AND print_status='processing'",[o.job_id]);
      console.log('Fila: submitted. Confirme o papel fisicamente.');
    } catch(err) {
      await pool.query("UPDATE delivery_print_queue SET print_status='uncertain',last_error=$2 WHERE id=$1 AND print_status='processing'",[o.job_id,String(err.message).slice(0,500)]);
      throw new Error('Resultado incerto. Confira a fila do Windows antes de tentar novamente. '+err.message);
    }
  } finally { await pool.end(); }
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
