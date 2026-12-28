// Conferência estrutural e aritmética do XML produzido pelo gerador atual. Não é validação XSD.
const tag=(x,t)=>{const m=x.match(new RegExp(`<${t}>([^<]*)</${t}>`));if(!m)throw Error('Campo ausente: '+t);return m[1];};
const blocks=(x,t)=>[...x.matchAll(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`,'g'))].map(m=>m[1]);
const cents=(s)=>{if(!/^\d+\.\d{2}$/.test(s))throw Error('Valor inválido no XML');const [a,b]=s.split('.');const c=Number(a)*100+Number(b);if(!Number.isSafeInteger(c))throw Error('Valor excessivo');return c;};
// Apenas o XML em memória gerado pela prévia. Presença de campos não valida o documento.
function deliveryPrecheck(xml, header) {
  const dest = blocks(xml, 'dest')[0] ?? '';
  const address = blocks(dest, 'enderDest')[0] ?? '';
  const hasText = (group, field) => Boolean(blocks(group, field)[0]?.trim());
  const hasDocument = ['CPF', 'CNPJ', 'idEstrangeiro'].some(field => hasText(dest, field));
  const missingAddress = ['xLgr', 'nro', 'xBairro', 'cMun', 'xMun', 'UF']
    .filter(field => !hasText(address, field));
  const presence = blocks(header, 'indPres')[0]?.trim() || null;
  const freight = blocks(blocks(xml, 'transp')[0] ?? '', 'modFrete')[0]?.trim() || null;

  return {
    presence_code: presence,
    freight_mode: freight,
    delivery_precheck: {
      emission_allowed: false,
      missing_document: !hasDocument,
      missing_address_fields: missingAddress,
      presence_review: presence === '1' ? 'in_person' : presence ? 'unconfirmed' : 'missing',
      freight_confirmed: false,
    },
  };
}

export function checkXml(xml,order){
 const totals=blocks(xml,'ICMSTot'),ide=blocks(xml,'ide'),pag=blocks(xml,'pag'),items=blocks(xml,'det');
 if(totals.length!==1||ide.length!==1||pag.length!==1||items.length!==order.items.length)throw Error('Estrutura inesperada no XML');
 const total=totals[0],header=ide[0],payments=blocks(pag[0],'detPag');
 if(tag(header,'tpAmb')!=='2'||tag(header,'mod')!=='65'||tag(header,'serie')!=='999'||tag(header,'nNF')!=='999999999'||/<(?:\w+:)?Signature\b|<protNFe\b|<nfeProc\b/.test(xml))throw Error('XML fora da simulação local');
 if(payments.length!==order.payments.length)throw Error('Quantidade de pagamentos divergente');
 const paymentCodes={cash:'01',debit:'04',credit:'03',pix:'17'};
 const pay=payments.map((p,i)=>{const value=cents(tag(p,'vPag')),type=tag(p,'tPag');if(value!==order.payments[i].amount_cents||type!==paymentCodes[order.payments[i].type])throw Error('Forma/valor de pagamento divergente');return {type:order.payments[i].type,value_cents:value};});
 const change=/<vTroco>/.test(pag[0])?cents(tag(pag[0],'vTroco')):0,expectedChange=order.payments.reduce((s,p)=>s+p.change_cents,0),gross=pay.reduce((s,p)=>s+p.value_cents,0);
 const productTotal=cents(tag(total,'vProd')),freight=cents(tag(total,'vFrete')),nf=cents(tag(total,'vNF'));
 const detail=items.map((i,index)=>{const prod=blocks(i,'prod')[0];const p=cents(tag(prod,'vProd')),f=/<vFrete>/.test(prod)?cents(tag(prod,'vFrete')):0;if(p!==order.items[index].price*order.items[index].quantity)throw Error('Valor de item divergente');return {name:order.items[index].name,product_cents:p,freight_cents:f};});
 if(change!==expectedChange||gross-change!==order.total||productTotal!==order.total-order.fee||freight!==order.fee||nf!==order.total||detail.reduce((s,d)=>s+d.product_cents,0)!==productTotal||detail.reduce((s,d)=>s+d.freight_cents,0)!==freight)throw Error('Totais divergentes');
 if(!/Id="NFe\d{44}"/.test(xml))throw Error('Estrutura de chave inesperada');
 return {products_cents:productTotal,freight_cents:freight,total_cents:nf,gross_cents:gross,change_cents:change,net_cents:gross-change,items:detail,payments:pay,environment:tag(header,'tpAmb'),...deliveryPrecheck(xml,header)};
}
