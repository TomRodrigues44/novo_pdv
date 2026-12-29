// Windows, PostgreSQL 18. Nenhuma conexão com o serviço instalado ou uso das senhas do PDV.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import pg from 'pg';

export async function isolatedPg(run, panel = false, persistent = false) {
  const bin = 'C:/Program Files/PostgreSQL/18/bin';
  const base = realpathSync('node_modules/.cache');
  if (process.platform !== 'win32' || base !== resolve('node_modules/.cache')) throw Error('Cache inesperado');
  if (persistent && (panel || process.env.NODE_ENV !== 'development' ||
      process.env.EMPORIO_HOMOLOG !== '1' || process.env.EMPORIO_DELIVERY_DEV_ENABLED !== '1')) throw Error('Dev only');
  const home = realpathSync(process.env.LOCALAPPDATA);
  const dir = persistent ? join(home, 'Emporio-PG18-Homolog-75001') : mkdtempSync(join(base, 'pdv-fixture-'));
  const data = join(dir, 'data');
  const fresh = !existsSync(dir);
  const key = join(dir, 'fixture.dpapi');
  let password = randomBytes(32).toString('hex');
  const pipe = '\\\\.\\pipe\\pdv-' + randomUUID();
  const secret = createServer(socket => socket.end(password + '\n'));
  const host = '127.0.0.1';
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(k)));
  if (persistent) {
    if (fresh) mkdirSync(dir);
    if (realpathSync(dir) !== dir || existsSync(join(data,'postmaster.pid')) ||
        (!fresh && realpathSync(data) !== data)) throw Error('Diretorio inesperado ou ocupado');
    // DPAPI CurrentUser. Only the random synthetic cluster key crosses stdin.
    const transform = (cmd, input) => execFileSync(join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',cmd],
      {env,windowsHide:true,input,encoding:'utf8',stdio:['pipe','pipe','ignore']}).trim();
    if (fresh) {
      const encrypted = transform('[Console]::In.ReadToEnd() | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString',password);
      if (!encrypted) throw Error('DPAPI');
      writeFileSync(key, encrypted, {flag:'wx'});
    } else {
      password = transform('$s=ConvertTo-SecureString ([Console]::In.ReadToEnd()); [System.Net.NetworkCredential]::new("",$s).Password',readFileSync(key,'utf8'));
      if (!/^[a-f0-9]{64}$/.test(password)) throw Error('DPAPI');
    }
  }
  function command(app, args) {
    return new Promise((ok, fail) => {
      const p = spawn(join(bin, app + '.exe'), args, { env, windowsHide: true, stdio: 'ignore', timeout: 45000 });
      p.on('error', fail);
      p.on('exit', code => code === 0 ? ok() : fail(Error(app + ' exit ' + code)));
    });
  }
  const listen = (s, opt) => new Promise((ok, fail) => s.once('error', fail).listen(opt, ok));
  const pools = [];
  let started = false;
  try {
    if (!persistent || fresh) {
    await listen(secret, pipe);
    await command('initdb', ['-D', data, '-U', 'fixture', '--no-locale', '-E', 'UTF8',
      '-A', 'scram-sha-256', '--pwfile=' + pipe]);
    secret.close();
    }
    const reserve = createServer();
    await listen(reserve, { host, port: persistent ? 55476 : 0 });
    const port = reserve.address().port;
    await new Promise(ok => reserve.close(ok));
    if (port === 5432) throw Error('Porta reservada');
    await command('pg_ctl', ['-D', data, '-l', join(dir,'pg.log'), '-w', '-o', '-h '+host+' -p '+port, 'start']);
    started = true;
    function pool(database, user = 'fixture') {
      const p = new pg.Pool({ host, port, user, password, database, connectionTimeoutMillis: 4000,
        statement_timeout: 10000, max: 12, ssl: false });
      pools.push(p);
      return p;
    }
    const admin = pool('postgres');
    const { rows: [server] } = await admin.query('SHOW data_directory');
    if (realpathSync(server.data_directory) !== realpathSync(data)) throw Error('Instância inesperada');
    if (!persistent || fresh) {
    await admin.query("CREATE ROLE emporio_delivery_dev_user LOGIN PASSWORD '" + password + "'");
    if (persistent) {
      await admin.query('CREATE DATABASE emporio_pdv_commercial_homolog_dev');
      await admin.query('CREATE DATABASE emporio_orders_homolog_dev');
    } else if (panel) {
      await admin.query('CREATE DATABASE emporio_panel_finance_fixture');
      await admin.query('CREATE DATABASE emporio_panel_orders_fixture');
    } else {
      await admin.query('CREATE DATABASE emporio_delivery_finance_dev');
      await admin.query('CREATE DATABASE emporio_delivery_dev');
    }
    }
    async function restoreLab(){
      if(panel || persistent || port===55476) throw Error('Disposable only');
      const copies=[];
      for(const [name,destination] of [['emporio_delivery_dev','restore_orders'],['emporio_delivery_finance_dev','restore_pdv']]){
        const args=['-w','-h',host,'-p',String(port),'-U','fixture'];
        const file=join(dir,destination+'.dump');
        const invoke=(tool,extra)=>execFileSync(join(bin,tool+'.exe'),[...args,...extra],{
          env:{...env,PGPASSWORD:password},windowsHide:true,timeout:45000,stdio:'ignore'});
        invoke('pg_dump',['-Fc','-f',file,'-d',name]);
        await admin.query('CREATE DATABASE '+destination);
        invoke('pg_restore',['--single-transaction','--exit-on-error','-d',destination,file]);
        copies.push(pool(destination));
      }
      return copies;
    }
    await run(pool,port,fresh,restoreLab);
  } finally {
    if (secret.listening) secret.close();
    await Promise.all(pools.map(p => p.end()));
    if (started) await command('pg_ctl', ['-D', data, '-w', '-m', 'fast', 'stop']);
    if (!persistent && dirname(realpathSync(dir)) === base && dir.startsWith(join(base, 'pdv-fixture-'))
        && !existsSync(join(data,'postmaster.pid'))) rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}
