import test from 'node:test';
import assert from 'node:assert/strict';
import { allowsDeliveryCheck, verifyDeliveryTransaction } from '../server/lib/delivery-check-target.mjs';

const db = 'emporio_pdv_app_dev';
const local = 'postgresql://[::1]:5432/' + db;
const allowed = url => allowsDeliveryCheck('development', '1', url);

test('apenas desenvolvimento habilitado', () => {
  for (const mode of ['production', 'test', undefined]) {
    assert.equal(allowsDeliveryCheck(mode, '1', local), false);
  }
  assert.equal(allowsDeliveryCheck('development', '0', local), false);
});

test('loopback IPv4, IPv6 e localhost', () => {
  for (const host of ['127.0.0.1', '[::1]', 'localhost']) {
    assert.equal(allowed(local.replace('[::1]', host)), true);
  }
});

test('rejeita outro banco, rede, porta e parâmetros de substituição', () => {
  for (const url of [undefined, 'invalida', local.replace(db, 'pdv_local'),
    local.replace('[::1]', '192.0.2.1'), local.replace('5432', '5433'),
    local + '?host=example.com', local + '?dbname=pdv_local']) {
    assert.equal(allowed(url), false);
  }
});

test('confere o destino efetivo na transação de leitura', async () => {
  const base = { db, host: '::1', port: 5432, read_only: 'on' };
  for (const [change, expected] of [[{}, true], [{ host: '127.0.0.1' }, true],
    [{ db: 'pdv_local' }, false], [{ host: '192.0.2.1' }, false],
    [{ port: 5433 }, false], [{ read_only: 'off' }, false]]) {
    const calls = [];
    const tx = { query: async sql => { calls.push(sql); return [{ ...base, ...change }]; } };
    assert.equal(await verifyDeliveryTransaction(tx), expected);
    assert.equal(calls[0], 'SET TRANSACTION READ ONLY');
    assert.match(calls[1], /current_database\(\)/);
  }
});
