-- Apenas para emporio_delivery_dev local. Não altera vendas, caixa ou fiscal.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'emporio_delivery_dev' OR (inet_server_addr() IS NOT NULL AND inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet)) THEN
  RAISE EXCEPTION 'Execute somente no banco local emporio_delivery_dev';
 END IF;
END $$;
ALTER TABLE public.delivery_orders ADD COLUMN IF NOT EXISTS settlement_preview JSONB,
 ADD COLUMN IF NOT EXISTS settlement_preview_at TIMESTAMPTZ;
COMMIT;
SELECT column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='delivery_orders' AND column_name IN ('settlement_preview','settlement_preview_at') ORDER BY column_name;
