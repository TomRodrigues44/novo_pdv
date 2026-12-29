-- Rascunho de compatibilidade para o clone DEV. Sem ativação do adaptador ou carga de dados.
-- Conferir os tipos, índices, permissões e gatilhos do clone antes de autorizar a aplicação.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF current_database() <> 'emporio_pdv_app_dev'
     OR host(inet_server_addr()) IS NULL
     OR host(inet_server_addr()) NOT IN ('127.0.0.1', '::1')
     OR current_setting('emporio.delivery_stage2_dev', true) IS DISTINCT FROM 'enabled'
  THEN RAISE EXCEPTION 'Somente clone DEV local explicitamente habilitado';
  END IF;
END $$;

-- Sem DEFAULT para o canal. As vendas anteriores continuam sem classificação.
-- Falhar por coluna existente é intencional até reconciliar o esquema instalado.
ALTER TABLE public.sales
  ADD COLUMN sale_channel text,
  ADD COLUMN external_store_code text,
  ADD COLUMN external_order_id bigint,
  ADD COLUMN cash_register_id text REFERENCES public.cash_registers(id),
  ADD COLUMN motoboy_id text,
  ADD COLUMN motoboy_name text,
  ADD COLUMN request_hash text,
  ADD CONSTRAINT delivery_origin_complete CHECK (
    (sale_channel IS DISTINCT FROM 'delivery' AND external_store_code IS NULL AND external_order_id IS NULL)
    OR (sale_channel IS NOT DISTINCT FROM 'delivery' AND external_store_code IS NOT NULL
        AND external_order_id IS NOT NULL AND cash_register_id IS NOT NULL
        AND motoboy_id IS NOT NULL AND motoboy_name IS NOT NULL AND request_hash IS NOT NULL)
  );
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS payments jsonb;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema='public' AND table_name='sales'
                   AND column_name='payments' AND udt_name='jsonb')
  THEN RAISE EXCEPTION 'Tipo de payments incompatível';
  END IF;
END $$;
CREATE UNIQUE INDEX delivery_one_sale ON public.sales (external_store_code, external_order_id)
  WHERE sale_channel = 'delivery';

ALTER TABLE public.cash_transactions
  ADD COLUMN delivery_sale_id integer REFERENCES public.sales(id),
  ADD CONSTRAINT delivery_one_fee UNIQUE (delivery_sale_id);

-- Somente referências de produtos verificados, sem copiar preços ou estoque.
CREATE TABLE public.delivery_product_map (
  source_name text NOT NULL,
  source_category text NOT NULL,
  product_id varchar NOT NULL REFERENCES public.products(id),
  PRIMARY KEY (source_name, source_category)
);
COMMIT;
