import test from 'node:test';
import assert from 'node:assert/strict';
import { channelMetrics } from '../server/lib/delivery-channel-metrics.mjs';

test('vínculos repetidos contam uma vez e vendas diferentes de valor igual contam separadamente', () => {
  const rows = [{ id: 1, total: '10.25' }, { id: '1', total: '10.25' },
    { id: 2, total: '10.25' }, { id: 3, total: '15.00' }];
  assert.deepEqual(channelMetrics(rows), { count: 3, total: '35.50', average: '11.83' });
});

test('mantém os canais independentes mesmo com IDs iguais', () => {
  const counter = channelMetrics([{ id: 1, total: '0.10' }, { id: 2, total: '0.21' }]);
  const delivery = channelMetrics([{ id: 1, total: '40.00' }]);
  assert.deepEqual(counter, { count: 2, total: '0.31', average: '0.16' });
  assert.deepEqual(delivery, { count: 1, total: '40.00', average: '40.00' });
});

test('sem vendas não há ticket médio, divergências não aparecem como zero', () => {
  assert.deepEqual(channelMetrics([]), { count: 0, total: '0.00', average: null });
  assert.equal(channelMetrics([{ id: 1, total: '10' }, { id: 1, total: '20' }]), null);
  assert.equal(channelMetrics([{ id: null, total: '10' }]), null);
  assert.equal(channelMetrics([{ id: 1, total: 'inválido' }]), null);
});
