import { fork } from 'node:child_process';
import { resolve } from 'node:path';

let result = { status: 'ready' };
let running;

// Um cenário por processo dev. Repetições recuperam o comprovante da execução.
export function panelAction(action) {
  if (process.env.NODE_ENV !== 'development' || process.env.EMPORIO_DELIVERY_DEV_ENABLED !== '1') {
    throw Error('Somente desenvolvimento');
  }
  if (action === 'channels' || action === 'persistent-status' || action === 'persistent-reconcile') return persistentAction(action);
  if (action === 'status' || result.status !== 'ready') return result;
  if (action !== 'run') throw Error('Ação inválida');
  if (running) return running;
  result = { status: 'running' };
  running = new Promise(resolveResult => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(key)));
    const child = fork(resolve('scripts/delivery-panel-fixture.mjs'), [], {
      env: { ...env, NODE_ENV: 'development', EMPORIO_PANEL_FIXTURE: '1' },
      execArgv: [], windowsHide: true, stdio: ['ignore','ignore','ignore','ipc'],
    });
    let receipt;
    child.once('message', message => { receipt = message; });
    const finish = code => {
      result = code === 0 && receipt?.status === 'linked' ? receipt : { status: 'unconfirmed' };
      resolveResult(result);
    };
    child.once('error', () => finish(1));
    child.once('exit', finish);
  }).catch(() => (result = { status: 'unconfirmed' }));
  return running;
}

let active;
function persistentAction(action) {
  if (active) return active.then(() => persistentAction(action));
  const mode = action === 'channels' ? 'channels' : action === 'persistent-status' ? 'inspect' : 'reconcile';
  active = new Promise((done) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(key)));
    const child = fork(resolve('scripts/delivery-homolog.mjs'), [mode], {
      env: { ...env, NODE_ENV: 'development', EMPORIO_DELIVERY_DEV_ENABLED: '1', EMPORIO_HOMOLOG: '1' },
      execArgv: [], windowsHide: true, stdio: ['ignore','ignore','ignore','ipc'],
    });
    let receipt;
    child.once('message', value => { receipt = value; });
    child.once('error', () => done({status:'unconfirmed'}));
    child.once('close', code => done(code === 0 && receipt ? receipt : {status:'unconfirmed'}));
  }).catch(() => ({status:'unconfirmed'})).finally(() => { active = undefined; });
  return active;
}
