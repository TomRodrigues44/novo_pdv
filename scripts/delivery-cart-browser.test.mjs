import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,writeFileSync,realpathSync,rmSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const require=createRequire(import.meta.url);
const {build}=createRequire(require.resolve('vite'))('esbuild');

test('Carrinho distingue balcão confirmado e canal indefinido',async()=>{
  const base=realpathSync('node_modules/.cache'),dir=mkdtempSync(join(base,'cart-lab-'));
  try{
    const code=`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {CartPanel} from './src/components/CartPanel';
      window.fetch=async()=>({ok:true,json:async()=>[]});
      window.results=[];
      const root=createRoot(document.getElementById('root'));
      const render=()=>root.render(<CartPanel selectedCustomer={null} isCashRegisterOpen onCustomerChange={()=>{}}/>);
      render();
      const labels=['Venda presencial no balcão','Pagamento teste','Finalizar sem identificar canal','Pagamento teste'];
      let i=0;
      const timer=setInterval(()=>{
        if(i===4 && results.length===2){
          document.body.dataset.result=results.join(',');
          clearInterval(timer);
          return;
        }
        const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes(labels[i]));
        if(b&&!b.disabled){i++;b.click()}
      },100);
    `;
    const mocks=`
      import React from 'react';
      export const useCart=()=>({cartItems:[{id:'c',name:'Teste',price:80,quantity:1}],cartTotal:80,cartCount:1,freight:0,selectedMotoboy:null});
      export const useAdmin=()=>({recordSale:async body=>{window.results.push(body.counterConfirmed===true?'counter':'unknown');return {id:1,daily_sale_number:100}}});
      export const PaymentDialog=({open,onPaymentConfirm})=>open?<button onClick={()=>onPaymentConfirm([{type:'cash',amount:80}])}>Pagamento teste</button>:null;
      export const DocumentDialog=()=>null,ReceiptDialog=()=>null,CartItemComponent=()=>null,CustomerSelector=()=>null;
    `;
    await build({stdin:{contents:code,resolveDir:process.cwd(),loader:'jsx'},bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),
      define:{'import.meta.env.DEV':'true','import.meta.env.VITE_EMPORIO_PDV_LOCK_LAB':'"1"','process.env.NODE_ENV':'"production"'},
      alias:{'@':realpathSync('src')},plugins:[{name:'synthetic',setup(b){
        b.onResolve({filter:/^(?:@\/(?:contexts\/CartContext|hooks\/use-admin)|\.\/(?:CartItem|PaymentDialog|DocumentDialog|CustomerSelector))$/},()=>({path:'mock',namespace:'fake'}));
        b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:mocks,loader:'jsx',resolveDir:process.cwd()}));
      }}]});
    const html=join(dir,'index.html');
    writeFileSync(html,'<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'none\'"><div id="root"></div><script src="./app.js"></script>');
    const dom=execFileSync('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--disable-background-networking','--disable-sync','--disable-extensions','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=8000','--dump-dom',pathToFileURL(html).href],{windowsHide:true,timeout:45000,encoding:'utf8',stdio:['ignore','pipe','ignore']});
    assert.ok(dom.includes('data-result="counter,unknown"'));
  }finally{
    if(dirname(realpathSync(dir))===base&&dir.startsWith(join(base,'cart-lab-')))rmSync(dir,{recursive:true,maxRetries:5});
  }
});
