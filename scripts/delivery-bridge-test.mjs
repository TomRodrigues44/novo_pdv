import pg from 'pg';

const { Pool } = pg;

const pool = new Pool({
  host: '127.0.0.1',
  port: 5432,
  database: 'emporio_delivery_dev',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD,
});

const order = {
  externalId: 900000002,
  number: 102,
  store: 'aparecida',
  customer: 'Cliente Teste Bridge',
  phone: '00000000000',
  street: 'Rua de Teste',
  addressNumber: '1250',
  neighborhood: 'Centro',
  deliveryFee: 10,
  items: [
    {
      name: 'Cento - 100 unidades',
      category: 'salgados',
      quantity: 1,
      price: 65,
      flavors: ['Coxinha de Frango', 'Churros'],
    },
    {
      name: 'Meio Cento - 50 unidades',
      category: 'salgados',
      quantity: 1,
      price: 35,
      flavors: ['Bolinha de Pizza'],
    },
  ],
};

async function receiveOrder(order) {
  const client = await pool.connect();

  try {
    const { rows } = await client.query('SELECT current_database() AS db');

    if (rows[0].db !== 'emporio_delivery_dev') {
      throw new Error('Banco de dados incorreto!');
    }

    const subtotalCents = order.items.reduce(
      (total, item) =>
        total + Math.round(item.price * 100) * item.quantity,
      0,
    );

    const feeCents = Math.round(order.deliveryFee * 100);
    const subtotal = subtotalCents / 100;
    const total = (subtotalCents + feeCents) / 100;

    await client.query('BEGIN');

    const result = await client.query(`
      INSERT INTO delivery_orders (
        store_code, external_order_id, order_number,
        customer_name, customer_phone,
        street, address_number, neighborhood,
        subtotal, delivery_fee, total,
        payment_method, payment_status,
        order_status, source_created_at
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11,
        'pix', 'pending', 'received', NOW()
      )
      ON CONFLICT (store_code, external_order_id)
      DO NOTHING
      RETURNING id
    `, [
      order.store, order.externalId, order.number,
      order.customer, order.phone, order.street,
      order.addressNumber, order.neighborhood,
      subtotal, order.deliveryFee, total,
    ]);

    if (result.rowCount === 0) {
      await client.query('COMMIT');
      console.log('Pedido duplicado: importação ignorada.');
      return;
    }

    const orderId = result.rows[0].id;

    for (const item of order.items) {
      await client.query(`
        INSERT INTO delivery_order_items (
          order_id, product_name, category,
          quantity, unit_price, flavors
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      `, [
        orderId, item.name, item.category,
        item.quantity, item.price,
        JSON.stringify(item.flavors),
      ]);
    }

    await client.query(`
      INSERT INTO delivery_print_queue (
        order_id, print_status
      )
      VALUES ($1, 'pending')
    `, [orderId]);

    await client.query('COMMIT');

    console.log('Pedido registrado com sucesso!');
    console.log('Senha:', order.number);
    console.log('Total: R$', total.toFixed(2));
    console.log('Impressão: aguardando na fila');

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

try {
  console.log('--- EMPÓRIO DELIVERY BRIDGE V1.0 ---');

  await receiveOrder(order);
  await receiveOrder(order);

  const result = await pool.query(`
    SELECT
      o.order_number,
      o.external_order_id,
      o.total,
      o.order_status,
      o.payment_status,
      (SELECT COUNT(*) FROM delivery_order_items i
       WHERE i.order_id = o.id) AS items,
      (SELECT COUNT(*) FROM delivery_print_queue q
       WHERE q.order_id = o.id) AS print_jobs
    FROM delivery_orders o
    WHERE o.store_code = $1
      AND o.external_order_id = $2
  `, [order.store, order.externalId]);

  console.table(result.rows);

} finally {
  await pool.end();
}