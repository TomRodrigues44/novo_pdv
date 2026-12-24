-- Execute SOMENTE no banco local emporio_delivery_dev, como proprietário.
-- Nenhuma tabela comercial do PDV será alterada.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'emporio_delivery_dev' THEN
    RAISE EXCEPTION 'Banco incorreto. Selecione emporio_delivery_dev.';
  END IF;
  IF inet_server_addr() IS NOT NULL
     AND inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet) THEN
    RAISE EXCEPTION 'Conexão não local. Operação cancelada.';
  END IF;
END $$;
ALTER TABLE public.delivery_orders
  ADD COLUMN IF NOT EXISTS motoboy_id TEXT,
  ADD COLUMN IF NOT EXISTS motoboy_name TEXT,
  ADD COLUMN IF NOT EXISTS motoboy_assigned_at TIMESTAMPTZ;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.delivery_orders'::regclass
      AND conname='delivery_orders_motoboy_consistency'
  ) THEN
    ALTER TABLE public.delivery_orders ADD CONSTRAINT delivery_orders_motoboy_consistency
      CHECK ((motoboy_id IS NULL AND motoboy_name IS NULL AND motoboy_assigned_at IS NULL)
        OR (motoboy_id IS NOT NULL AND length(btrim(motoboy_id)) > 0
          AND motoboy_name IS NOT NULL AND length(btrim(motoboy_name)) > 0
          AND motoboy_assigned_at IS NOT NULL));
  END IF;
END $$;
COMMIT;

SELECT column_name, data_type FROM information_schema.columns
WHERE table_schema='public' AND table_name='delivery_orders'
  AND column_name IN ('motoboy_id','motoboy_name','motoboy_assigned_at')
ORDER BY column_name;
