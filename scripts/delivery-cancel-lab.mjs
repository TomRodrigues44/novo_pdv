import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=file=>readFileSync(new URL(file,import.meta.url),'utf8');

export async function checkCancel({db,call,admin,cashier,get}){
  await setupCancellation(db);
  const one=async(q,args)=>(await db.query(q,args)).rows[0];
  let number=51000;
  async function seed(state='ready',print='pending'){
    const n=++number;
    const {id}=await one(`INSERT INTO delivery_orders(store_code,external_order_id,order_number,order_status,
      payment_status,subtotal,delivery_fee,total,motoboy_id,motoboy_name,customer_name,customer_phone,street,
      address_number,neighborhood,source_status,updated_at)
      VALUES('aparecida',$1,$2,$3,'pending',35,5,40,'demo','Teste','Cliente Teste','000','Teste','1','Teste','received',now())
      RETURNING id::text`,[900000000+n,n,state]);
    await db.query("INSERT INTO delivery_print_queue(order_id,print_status,attempts) VALUES($1,$2,$3)",[id,print,print==='pending'?0:1]);
    return payload(id);
  }
  async function payload(id) {
    const {revision}=await one('SELECT xmin::text revision FROM delivery_orders WHERE id=$1',[id]);
    return {action:'cancel-order',id,revision,reason:'Demora na entrega',confirmed:true};
  }
  const request=body=>call(admin,body);
  const first=await seed('out_for_delivery');
  assert.equal((await call('invalid',first)).status,401);
  assert.equal((await call(cashier,first)).status,403);
  assert.equal((await call(admin,first,'https://example.invalid')).status,403);
  process.env.NODE_ENV='production';
  assert.equal((await request(first)).status,404);
  process.env.NODE_ENV='development';
  for(const patch of [{reason:'   '},{confirmed:false},{operator:'fake'}])assert.equal((await request({...first,...patch})).status,400);
  const responses=await Promise.all(Array.from({length:8},()=>request(first)));
  assert.deepEqual(responses.map(x=>x.status),Array(8).fill(200));
  assert.equal(responses.filter(x=>x.body.duplicate===false).length,1);
  const a=responses[0].body.audit;
  assert.ok(a.at && a.operator==='a' && a.role==='admin' && a.feeReview && a.sourceReview);
  assert.equal(a.previous,'out_for_delivery');
  assert.equal(a.reason,first.reason);
  assert.deepEqual((await request({...first,reason:'tentativa repetida'})).body.audit,a);
  assert.deepEqual(await one('SELECT order_status,payment_status,source_status FROM delivery_orders'),{order_status:'cancelled',payment_status:'pending',source_status:'received'});
  const summary=await get('summary');
  assert.equal(summary.summary.cancelled_count,1);
  assert.equal(Number(summary.summary.order_total),0);
  assert.equal(Number(summary.summary.test_sales_total),0);
  assert.equal((await get('orders')).orders[0].print_status,'blocked');
  await assert.rejects(db.query("UPDATE delivery_orders SET order_status='delivered'"),/locked/);
  await assert.rejects(db.query("UPDATE delivery_orders SET finance_test_sale_id=4"),/locked/);
  await assert.rejects(db.query("UPDATE delivery_print_queue SET print_status='processing'"),/locked/);
  for(const field of ['integration_started_at=now()','payout_at=now()','commercial_sale_id=22','settlement_preview_at=now()']){
    await assert.rejects(db.query('UPDATE delivery_orders SET '+field),/locked/);
  }
  await assert.rejects(db.query('DELETE FROM delivery_orders'),/locked/);
  assert.equal((await db.query("UPDATE delivery_orders SET order_status='delivered' WHERE order_status='out_for_delivery'")).rowCount,0);
  await db.query("UPDATE delivery_orders SET payment_status='paid' WHERE id=$1",[first.id]);
  const late=(await get('orders')).orders[0];
  assert.equal(late.payment_status,'paid');
  assert.equal(late.cancellation.payment,'pending');
  assert.equal(late.order_status,'cancelled');
  assert.equal(Number((await get('summary')).summary.paid_total),0);
  for(const state of ['received','preparing','ready']){
    const b=await seed(state,'submitted');
    assert.equal((await request(b)).body.code,'cancelled');
    assert.deepEqual(await one('SELECT print_status,attempts FROM delivery_print_queue WHERE order_id=$1',[b.id]),{print_status:'submitted',attempts:1});
  }
  for(const [change,code] of [
    ["payment_status='paid'",'payment'],["captured_at=now()",'payment'],['finance_test_sale_id=8','sale'],
    ['commercial_sale_id=8','sale'],['payout_at=now()','payout'],["fiscal_document_id='synthetic'",'fiscal'],
    ['settlement_preview_at=now()','settlement'],["order_status='delivered'",'closed'],
    ["store_code='other'",'unavailable'],['order_number=911','unavailable'],['order_number=101','unavailable']]){
    const b=await seed();
    await db.query('UPDATE delivery_orders SET '+change+' WHERE id=$1',[b.id]);
    const blocked=await request(await payload(b.id));
    assert.equal(blocked.status,409);
    assert.equal(blocked.body.code,code);
    assert.equal((await one('SELECT local_cancellation FROM delivery_orders WHERE id=$1',[b.id])).local_cancellation,null);
  }
  // Commit a competing write while cancellation waits on the relevant row.
  for(const change of ["order_status='delivered'",'integration_started_at=now()','settlement_preview_at=now()','captured_at=now()','print']){
    const b=await seed('out_for_delivery');
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      await c.query(change==='print'?"UPDATE delivery_print_queue SET print_status='processing',attempts=1 WHERE order_id=$1":
        'UPDATE delivery_orders SET '+change+' WHERE id=$1',[b.id]);
      const wait=request(b);
      for(let i=0;i<50;i++){
        const {blocked}=await one("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0) blocked");
        if(blocked) break;
        assert.ok(i<49,'expected row lock');await new Promise(ok=>setTimeout(ok,15));
      }
      await c.query('COMMIT');
      const res=await wait;
      if(change!=='print'){assert.equal(res.body.code,'changed');continue;}
      assert.equal(res.body.audit.print[0].status,'processing');
      await db.query("UPDATE delivery_print_queue SET print_status='uncertain' WHERE order_id=$1",[b.id]);
      await assert.rejects(db.query("UPDATE delivery_print_queue SET print_status='pending' WHERE order_id=$1",[b.id]),/locked/);
    }finally{await c.query('ROLLBACK');c.release();}
  }
  console.log('PASS audit, roles, totals, retries, print, payment, integration, settlement, status races');
  if(process.env.TEST_CANCEL_BROWSER==='1'){
    const b=await seed('out_for_delivery');
    const {checkDashboard}=await import('./delivery-dashboard-browser.mjs');
    await checkDashboard(null,admin,{cancel:{get,request,id:b.id}});
    assert.equal((await one('SELECT order_status FROM delivery_orders WHERE id=$1',[b.id])).order_status,'cancelled');
  }
}

export async function setupCancellation(db){
  const test=await db.connect();
  try {
    const {rows:[r]}=await test.query('SELECT current_database() db,inet_server_port() port,current_user usr');
    assert.equal(r.db,'emporio_delivery_dev');
    assert.equal(r.usr,'fixture');
    assert.ok(![5432,55476].includes(r.port));
    await test.query(sql('./delivery-orders-fixture.sql'));
    await test.query(`ALTER TABLE delivery_orders ADD order_number int, ADD document_test_type text,
      ADD document_test_at timestamptz,ADD payment_method text DEFAULT 'cash', ADD cash_change_for numeric,
      ADD source_created_at timestamptz DEFAULT now(), ADD received_at timestamptz DEFAULT now(), ADD motoboy_assigned_at timestamptz;
      CREATE TABLE delivery_print_queue(id serial primary key, order_id int unique REFERENCES delivery_orders,
        print_status text,attempts int DEFAULT 0,submitted_at timestamptz);
      GRANT SELECT ON delivery_print_queue TO emporio_delivery_dev_user;`);
    const migration=sql('./homolog/V005_1__delivery_cancel.sql');
    await assert.rejects(test.query(migration),/Disposable/);
    await test.query('ROLLBACK');
    await test.query("SELECT set_config('emporio.cancel_port',$1,false)",[String(r.port)]);
    assert.match(migration,/COMMIT;\s*$/);
    await test.query(migration.replace(/COMMIT;\s*$/,'ROLLBACK;'));
    assert.equal((await test.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='delivery_orders' AND column_name='local_cancellation'")).rows[0].n,0);
    await test.query(migration);
    await test.query(migration);
  } finally {test.release();}
}
