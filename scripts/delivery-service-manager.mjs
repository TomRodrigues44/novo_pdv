// Empório Delivery Service Manager V1.0 — ambiente de desenvolvimento.
// Um processo supervisiona o Bridge HTTPS e o Print Service (somente simulação).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const base = dirname(fileURLToPath(import.meta.url));
const jobs = Object.freeze([
  { name:'BRIDGE', filename:'delivery-bridge-https.mjs', args:['--watch'], needsToken:true },
  { name:'PRINT', filename:'delivery-print-service.mjs', args:['--watch'], needsToken:false },
]);
const log = (name, message) => console.log('['+new Date().toLocaleString('pt-BR',{timeZone:'America/Boa_Vista'})+'] ['+name+'] '+message);

function backoff(failures) {
  return Math.min(60000, 5000 * 2 ** Math.min(4,Math.max(0,failures-1)));
}
function childEnv(job, source) {
  // O serviço de impressão não recebe o token HTTPS. Nenhuma senha é escrita no disco.
  const env={...source};
  if (!job.needsToken) delete env.EMPORIO_BRIDGE_TOKEN;
  return env;
}
function validateArgs(args) {
  if (args.length===1 && args[0]==='--self-test') return 'test';
  if (args.length===0 || (args.length===1 && args[0]==='--run')) return 'run';
  throw Error('Use --self-test ou --run. Impressão física desabilitada neste gerenciador.');
}
function validateConfig(env) {
  if(!/^[a-f0-9]{64}$/.test(env.EMPORIO_BRIDGE_TOKEN||'')) throw Error('Chave Delivery Bridge de 64 caracteres não configurada.');
  if(!env.EMPORIO_LOCAL_PASSWORD) throw Error('Senha PostgreSQL local Delivery não configurada.');
}
function selfTest() {
  assert.equal(validateArgs(['--self-test']),'test');
  assert.equal(validateArgs(['--run']),'run');
  assert.throws(()=>validateArgs(['--print']));
  assert.deepEqual(jobs.map(j=>j.args),[['--watch'],['--watch']]);
  const env={EMPORIO_BRIDGE_TOKEN:'a'.repeat(64),EMPORIO_LOCAL_PASSWORD:'fixture'};
  validateConfig(env);
  assert.throws(()=>validateConfig({}));
  assert.equal(childEnv(jobs[0],env).EMPORIO_BRIDGE_TOKEN,env.EMPORIO_BRIDGE_TOKEN);
  assert.equal(childEnv(jobs[1],env).EMPORIO_BRIDGE_TOKEN,undefined);
  assert.equal(childEnv(jobs[1],env).EMPORIO_LOCAL_PASSWORD,'fixture');
  assert.deepEqual([1,2,3,4,5,20].map(backoff),[5000,10000,20000,40000,60000,60000]);
  console.log('SELF-TEST OK: Bridge em monitoramento, Print em simulação, isolamento do token e reinício progressivo.');
  for(const job of jobs) console.log(job.name+': '+(existsSync(join(base,job.filename))?'script encontrado':'script ainda não instalado'));
  console.log('Nenhum serviço, banco ou impressora acionado neste autoteste.');
}
async function main(){
  const mode=validateArgs(process.argv.slice(2));
  if(mode==='test'){selfTest();return;}
  validateConfig(process.env);
  for(const job of jobs) {
    if(!existsSync(join(base,job.filename)))throw Error('Script obrigatório ausente: '+job.filename);
  }
  let stopping=false;
  const children=new Set();
  const backoffAbort=new AbortController();
  let stopTimer;
  function stop(){
    if(stopping)return;
    stopping=true;
    log('MANAGER','Encerrando os serviços. Aguarde...');
    backoffAbort.abort();
    // Ctrl+C no Windows normalmente chega aos filhos do mesmo console.
    // Se algum permanecer ativo, encerra após o prazo; não há impressão física neste modo.
    if(process.platform!=='win32'){
      for(const c of children){try{c.kill('SIGTERM');}catch{}}
    }
    stopTimer=setTimeout(()=>{
      for(const c of children){try{c.kill();}catch{}}
    },15000);
    stopTimer.unref();
  }
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
  async function runJob(job){
    let failures=0;
    while(!stopping){
      const started=Date.now();
      log(job.name,'Iniciando '+job.filename+' '+job.args.join(' '));
      const outcome=await new Promise(resolve=>{
        let child;
        try{
          child=spawn(process.execPath,[join(base,job.filename),...job.args],{
            cwd:join(base,'..'),env:childEnv(job,process.env),stdio:['ignore','pipe','pipe'],windowsHide:true
          });
        }catch {resolve('erro de inicialização');return;}
        children.add(child);
        const out=createInterface({input:child.stdout});
        const err=createInterface({input:child.stderr});
        out.on('line',line=>log(job.name,line));
        err.on('line',line=>log(job.name,'AVISO: '+line));
        let completed=false;
        function done(result){
          if(completed)return;
          completed=true;
          children.delete(child);
          out.close();err.close();
          resolve(result);
        }
        child.once('error',()=>done('erro de inicialização'));
        child.once('close',(code,signal)=>done('saída '+(code??signal??'desconhecida')));
      });
      if(stopping)break;
      if(Date.now()-started>=60000)failures=0;
      failures++;
      const wait=backoff(failures);
      log(job.name,outcome+'; nova tentativa em '+wait/1000+'s.');
      try{await delay(wait,undefined,{signal:backoffAbort.signal});}catch{break;}
    }
  }
  log('MANAGER','EMPÓRIO DELIVERY SERVICE MANAGER V1.0 — DESENVOLVIMENTO');
  log('MANAGER','Bridge HTTPS automático; Print Service somente simulação. Ctrl+C encerra ambos.');
  try{await Promise.all(jobs.map(runJob));}
  finally{
    if(stopTimer)clearTimeout(stopTimer);
    process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);
    log('MANAGER','Serviços encerrados.');
  }
}
main().catch(e=>{console.error('Erro: '+e.message);process.exitCode=1;});
