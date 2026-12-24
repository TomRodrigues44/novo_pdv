-- Execute como postgres no NOVO banco emporio_delivery_finance_dev local.
-- Estrutura recortada do PDV para teste. Nenhuma tabela de pdv_local é acessada.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'emporio_delivery_finance_dev' OR (inet_server_addr() IS NOT NULL AND inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet)) THEN
  RAISE EXCEPTION 'Banco incorreto: utilize apenas emporio_delivery_finance_dev local';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.cash_registers (
 id text PRIMARY KEY, opened_at timestamp DEFAULT CURRENT_TIMESTAMP, closed_at timestamp,
 opening_amount numeric DEFAULT 0, closing_amount numeric, expected_amount numeric, difference numeric,
 status text DEFAULT 'open', notes text, change_needed boolean NOT NULL DEFAULT false,
 change_counts jsonb NOT NULL DEFAULT '{}'::jsonb, change_total numeric NOT NULL DEFAULT 0, envelope_total numeric
);
CREATE TABLE IF NOT EXISTS public.products (
 id varchar PRIMARY KEY, name varchar NOT NULL, description text, price numeric NOT NULL, category varchar NOT NULL,
 category_name varchar, image varchar NOT NULL, available boolean DEFAULT true, stock integer DEFAULT 0,
 fiscal jsonb, created_at timestamp DEFAULT CURRENT_TIMESTAMP, updated_at timestamp DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS public.sales (
 id serial PRIMARY KEY, total_amount numeric NOT NULL, payment_method varchar, freight numeric DEFAULT 0,
 created_at timestamp DEFAULT CURRENT_TIMESTAMP, status text DEFAULT 'pending', customer_id text, payments jsonb,
 xml_content text, xml_status varchar DEFAULT 'pending', xml_chave varchar, xml_numero bigint, daily_sale_number integer,
 delivery_name varchar, delivery_phone varchar, delivery_address varchar, delivery_number varchar, delivery_neighborhood varchar, delivery_notes text,
 sale_channel text NOT NULL DEFAULT 'delivery' CHECK(sale_channel='delivery'), external_store_code text NOT NULL,
 external_order_id bigint NOT NULL, cash_register_id text NOT NULL REFERENCES public.cash_registers(id),
 motoboy_id text NOT NULL, motoboy_name text NOT NULL, request_hash text NOT NULL,
 UNIQUE(external_store_code,external_order_id)
);
CREATE TABLE IF NOT EXISTS public.sale_items (
 id serial PRIMARY KEY, sale_id integer REFERENCES public.sales(id) ON DELETE CASCADE,
 product_id varchar, product_name varchar, quantity integer NOT NULL, price numeric NOT NULL, flavors text[],
 created_at timestamp DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS public.sale_payments (
 id serial PRIMARY KEY, sale_id integer REFERENCES public.sales(id) ON DELETE CASCADE,
 payment_type varchar NOT NULL, amount numeric NOT NULL, created_at timestamptz DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS public.cash_transactions (
 id text PRIMARY KEY, cash_register_id text NOT NULL REFERENCES public.cash_registers(id), type text NOT NULL,
 amount numeric NOT NULL, description text, created_at timestamp DEFAULT CURRENT_TIMESTAMP,
 delivery_sale_id integer NOT NULL UNIQUE REFERENCES public.sales(id)
);
-- Mapeamento explícito, não procura produtos por similaridade nem usa preço do catálogo no pedido.
CREATE TABLE IF NOT EXISTS public.delivery_product_map (
 source_name text NOT NULL, source_category text NOT NULL, product_id varchar NOT NULL REFERENCES public.products(id),
 PRIMARY KEY(source_name,source_category)
);
INSERT INTO public.products(id,name,price,category,image,stock) VALUES
 ('test-cento','Cento - 100 unidades',65,'salgados','',100),
 ('test-meio-cento','Meio Cento - 50 unidades',35,'salgados','',100)
 ON CONFLICT(id) DO NOTHING;
INSERT INTO public.delivery_product_map(source_name,source_category,product_id) VALUES
 ('Cento - 100 unidades','salgados','test-cento'),('Meio Cento - 50 unidades','salgados','test-meio-cento')
 ON CONFLICT(source_name,source_category) DO NOTHING;
INSERT INTO public.cash_registers(id,opening_amount,status,notes) VALUES ('caixa-teste',100,'open','Caixa fictício Delivery V1.4.2') ON CONFLICT(id) DO NOTHING;
GRANT CONNECT ON DATABASE emporio_delivery_finance_dev TO emporio_delivery_dev_user;
GRANT USAGE ON SCHEMA public TO emporio_delivery_dev_user;
GRANT SELECT ON public.delivery_product_map TO emporio_delivery_dev_user;
GRANT SELECT,UPDATE ON public.cash_registers,public.products TO emporio_delivery_dev_user;
GRANT SELECT,INSERT ON public.sales,public.sale_items,public.sale_payments,public.cash_transactions TO emporio_delivery_dev_user;
GRANT USAGE,SELECT ON SEQUENCE public.sales_id_seq,public.sale_items_id_seq,public.sale_payments_id_seq TO emporio_delivery_dev_user;
COMMIT;
SELECT id,name,stock FROM public.products ORDER BY id;
