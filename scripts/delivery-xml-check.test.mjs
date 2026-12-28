import test from 'node:test';
import assert from 'node:assert/strict';
import { checkXml } from '../server/lib/delivery-xml-check.mjs';

const order = {
  items: [{ name: 'Teste', quantity: 1, price: 3500 }],
  payments: [{ type: 'pix', amount_cents: 1500, change_cents: 0 },
    { type: 'cash', amount_cents: 3000, change_cents: 500 }],
  total: 4000, fee: 500,
};

// Fragmentos sintéticos para o conferidor, sem chave válida ou dados de clientes.
const sample = `<NFe><infNFe Id="NFe${'0'.repeat(44)}">
  <ide><mod>65</mod><serie>999</serie><nNF>999999999</nNF><tpAmb>2</tpAmb><indPres>1</indPres></ide>
  <emit><CNPJ>TESTE</CNPJ></emit>
  <det><prod><vProd>35.00</vProd><vFrete>5.00</vFrete></prod></det>
  <ICMSTot><vProd>35.00</vProd><vFrete>5.00</vFrete><vNF>40.00</vNF></ICMSTot>
  <transp><modFrete>9</modFrete></transp>
  <pag><detPag><tPag>17</tPag><vPag>15.00</vPag></detPag>
  <detPag><tPag>01</tPag><vPag>30.00</vPag></detPag><vTroco>5.00</vTroco></pag>
</infNFe></NFe>`;
const withDest = text => sample.replace('<det>', '<dest>' + text + '</dest><det>');

test('cálculo correto e origem intacta mesmo com quatro pendências', () => {
  const original = structuredClone(order);
  const r = checkXml(sample, order);
  assert.deepEqual(order, original);
  assert.deepEqual([r.gross_cents, r.change_cents, r.net_cents, r.freight_cents], [4500, 500, 4000, 500]);
  assert.deepEqual([r.presence_code, r.freight_mode], ['1', '9']);
  assert.deepEqual(r.delivery_precheck, {
    emission_allowed: false, missing_document: true,
    missing_address_fields: ['xLgr', 'nro', 'xBairro', 'cMun', 'xMun', 'UF'],
    presence_review: 'in_person', freight_confirmed: false,
  });
});

test('documentos são detectados apenas no destinatário, sem devolver identificadores', () => {
  for (const field of ['CPF', 'CNPJ', 'idEstrangeiro']) {
    const xml = withDest(`<${field}>MARCADOR</${field}><enderDest><xLgr>TESTE</xLgr></enderDest>`);
    const r = checkXml(xml, order);
    assert.equal(r.delivery_precheck.missing_document, false);
    assert.equal(r.delivery_precheck.missing_address_fields.includes('xLgr'), false);
    assert.equal(r.delivery_precheck.missing_address_fields.includes('UF'), true);
    assert.equal(JSON.stringify(r).includes('MARCADOR'), false);
  }
  assert.equal(checkXml(withDest('<CPF> </CPF>'), order).delivery_precheck.missing_document, true);
});

test('nenhum código alternativo ou ausente libera emissão', () => {
  for (const xml of [sample.replace('<indPres>1', '<indPres>4').replace('<modFrete>9', '<modFrete>0'),
    sample.replace('<indPres>1</indPres>', '').replace('<modFrete>9</modFrete>', '')]) {
    const p = checkXml(xml, order).delivery_precheck;
    assert.notEqual(p.presence_review, 'in_person');
    assert.equal(p.freight_confirmed, false);
    assert.equal(p.emission_allowed, false);
  }
});

test('mantém as rejeições de troco, ambiente e assinatura', () => {
  for (const xml of [sample.replace('5.00</vTroco>', '4.00</vTroco>'),
    sample.replace('<tpAmb>2', '<tpAmb>1'), sample.replace('</NFe>', '<Signature></Signature></NFe>')]) {
    assert.throws(() => checkXml(xml, order));
  }
});
