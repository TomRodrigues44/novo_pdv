-- Somente no banco local emporio_delivery_dev. Não emite, autoriza ou numera NFC-e.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'emporio_delivery_dev' OR (inet_server_addr() IS NOT NULL AND inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet)) THEN RAISE EXCEPTION 'Banco incorreto'; END IF;
END $$;
ALTER TABLE public.delivery_orders ADD COLUMN IF NOT EXISTS document_test_type TEXT,
 ADD COLUMN IF NOT EXISTS document_test_at TIMESTAMPTZ;
COMMIT;
SELECT column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='delivery_orders' AND column_name LIKE 'document_test_%' ORDER BY column_name;
