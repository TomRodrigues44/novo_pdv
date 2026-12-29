CREATE TABLE delivery_orders (
      id serial PRIMARY KEY, store_code text, external_order_id bigint, order_status text,
      payment_status text, motoboy_id text, motoboy_name text, subtotal numeric,
      delivery_fee numeric, total numeric, settlement_preview jsonb, settlement_preview_at timestamptz,
      finance_test_sale_id int, finance_test_daily_number int, finance_test_at timestamptz,
      updated_at timestamptz, customer_name text, customer_phone text, street text,
      address_number text, neighborhood text, complement text, reference_point text, cep text, notes text,
      UNIQUE(store_code, external_order_id)
    );
    CREATE TABLE delivery_order_items (
      id serial PRIMARY KEY, order_id int REFERENCES delivery_orders, product_name text,
      category text, quantity int, unit_price numeric, flavors jsonb
    );
    GRANT SELECT, UPDATE ON delivery_orders, delivery_order_items TO emporio_delivery_dev_user;
