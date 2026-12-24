-- Execute no banco LOCAL emporio_delivery_dev. Não altera o pdv_local.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'emporio_delivery_dev' OR (inet_server_addr() IS NOT NULL AND inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet)) THEN RAISE EXCEPTION 'Banco incorreto'; END IF;
END $$;
ALTER TABLE public.delivery_orders ADD COLUMN IF NOT EXISTS finance_test_sale_id INTEGER,
 ADD COLUMN IF NOT EXISTS finance_test_daily_number INTEGER,
 ADD COLUMN IF NOT EXISTS finance_test_at TIMESTAMPTZ;
COMMIT;
SELECT column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='delivery_orders' AND column_name LIKE 'finance_test_%' ORDER BY column_name;
