// Valores em centavos; não há movimentação financeira neste módulo.
export function cents(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !/^\d+(\.\d{1,2})?$/.test(value))) throw Error('Valor inválido');
  const n=Number(value), c=Math.round(n*100);
  if (!Number.isFinite(n)||n<0||!Number.isSafeInteger(c)||c>999999999999||Math.abs(n*100-c)>0.0002) throw Error('Valor inválido');
  return c;
}
export function normalizePayments(input,total) {
  if(!Array.isArray(input)||!input.length||input.length>30)throw Error('Pagamentos inválidos');
  const result=input.map(p=>{
    if(!p||!['cash','pix','credit','debit'].includes(p.type))throw Error('Forma inválida');
    const amount=cents(p.amount),change=cents(p.change??0);
    if(amount<=0||change>=amount||(p.type!=='cash'&&change!==0))throw Error('Troco/valor inválido');
    return {type:p.type,amount_cents:amount,change_cents:change,net_cents:amount-change};
  });
  if(result.reduce((sum,p)=>sum+p.net_cents,0)!==cents(total))throw Error('Pagamento não corresponde ao total');
  return result;
}
