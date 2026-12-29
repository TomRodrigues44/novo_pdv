import test from 'node:test';
import assert from 'node:assert/strict';
import { isolatedPg } from './delivery-isolated-pg.mjs';
import { channelReport, homologReport } from './delivery-commercial-report.mjs';

test('sales por canal em Boa Vista, sem somar pagamentos, fila ou duplicatas', async()=>isolatedPg(async pool=>{
  const db=pool('emporio_delivery_finance_dev');
  await assert.rejects(homologReport(db),/Invalid target/);
  await db.query(`CREATE TABLE sales(id int, sale_channel text, external_store_code text,
    external_order_id bigint,total_amount numeric,freight numeric,created_at timestamp,
    status text DEFAULT 'delivered', xml_status text, change_amount numeric DEFAULT 20);
    INSERT INTO sales(id,sale_channel,external_store_code,external_order_id,total_amount,freight,created_at) VALUES
      (1,'counter',null,null,80,0,'2026-01-01 00:00'),
      (1,'counter',null,null,80,0,'2026-01-01 00:00'),
      (2,'delivery','a',900001111,40,5,'2026-01-02'),
      (3,'delivery','a',900001111,40,5,'2026-01-03'),
      (4,'delivery','b',900001111,50,0,'2026-01-03'),
      (5,null,null,null,12.50,0,'2026-01-08 00:00'),
      (6,'counter',null,null,99,0,'2025-12-31 23:59:59'),
      (7,'counter',null,null,99,0,'2026-01-08 00:00:01'),
      (8,'counter',null,null,99,0,'2026-01-05'),
      (9,'counter',null,null,99,0,'2026-01-05'),
      (10,'delivery',null,null,10,0,'2026-01-05');
    UPDATE sales SET status='cancelled' WHERE id=8;
    UPDATE sales SET xml_status='cancelled' WHERE id=9;`);
  const report=await channelReport(db,'2026-01-08T04:00:00Z');
  assert.equal(report.start,'01/01/2026 00:00');
  assert.equal(report.finish,'08/01/2026 00:00');
  assert.deepEqual(report.channels,[
    {channel:'counter',count:1,gross:8000,fee:0,net:8000,average:8000},
    {channel:'delivery',count:2,gross:9000,fee:500,net:8500,average:4500},
    {channel:'unknown',count:2,gross:2250,fee:0,net:2250,average:1125},
  ]);
  const empty=await channelReport(db,'2026-01-20T04:00:00Z');
  assert.ok(empty.channels.every(r=>r.count===0 && r.average===null));
}));
