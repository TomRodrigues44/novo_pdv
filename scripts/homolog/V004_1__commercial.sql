-- V004.1. Only the synthetic PostgreSQL cluster created by delivery-isolated-pg.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, public;
DO $guard$
BEGIN
 IF current_database() <> 'emporio_delivery_finance_dev' OR current_user <> 'fixture'
    OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
    OR inet_server_port() IN (5432,55476)
    OR current_setting('emporio.stage4_port',true) IS DISTINCT FROM inet_server_port()::text
    OR replace(current_setting('data_directory'),chr(92),'/') !~ '/node_modules/[.]cache/pdv-fixture-[^/]+/data$'
 THEN RAISE EXCEPTION 'Stage 4 requires disposable cluster'; END IF;
END $guard$;

ALTER TABLE public.cash_registers
 ADD COLUMN IF NOT EXISTS email_status text,
 ADD COLUMN IF NOT EXISTS email_attempts integer,
 ADD COLUMN IF NOT EXISTS email_sent_at timestamp,
 ADD COLUMN IF NOT EXISTS email_last_attempt_at timestamp,
 ADD COLUMN IF NOT EXISTS email_last_error text;

ALTER TABLE public.sales
 ADD COLUMN IF NOT EXISTS sale_channel text,
 ADD COLUMN IF NOT EXISTS external_store_code text,
 ADD COLUMN IF NOT EXISTS external_order_id bigint,
 ADD COLUMN IF NOT EXISTS cash_register_id text REFERENCES public.cash_registers(id),
 ADD COLUMN IF NOT EXISTS motoboy_id text,
 ADD COLUMN IF NOT EXISTS motoboy_name text,
 ADD COLUMN IF NOT EXISTS request_hash text,
 ADD COLUMN IF NOT EXISTS payments jsonb;

ALTER TABLE public.cash_transactions ADD COLUMN IF NOT EXISTS delivery_sale_id integer;
CREATE TABLE IF NOT EXISTS public.delivery_product_map (
 source_name text NOT NULL, source_category text NOT NULL,
 product_id varchar NOT NULL REFERENCES public.products(id),
 PRIMARY KEY(source_name,source_category)
);

DO $check$
DECLARE spec record;
BEGIN
 FOR spec IN SELECT * FROM (VALUES
  ('sales','id','integer'),('sales','sale_channel','text'),('sales','external_store_code','text'),
  ('sales','external_order_id','bigint'),('sales','cash_register_id','text'),('sales','payments','jsonb'),
  ('sales','motoboy_id','text'),('sales','motoboy_name','text'),('sales','request_hash','text'),
  ('sales','created_at','timestamp without time zone'),('cash_transactions','delivery_sale_id','integer'),
  ('cash_registers','email_status','text'),('cash_registers','email_attempts','integer'),
  ('cash_registers','email_sent_at','timestamp without time zone'),
  ('cash_registers','email_last_attempt_at','timestamp without time zone'),('cash_registers','email_last_error','text')
 ) AS types(tbl,col,typ) LOOP
   IF NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
     AND table_name=spec.tbl AND column_name=spec.col AND data_type=spec.typ
     AND (spec.col <> 'sale_channel' OR (column_default IS NULL AND is_nullable='YES')))
   THEN RAISE EXCEPTION 'Incompatible %.%',spec.tbl,spec.col; END IF;
 END LOOP;
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.sales'::regclass AND conname='s4_origin') THEN
  ALTER TABLE public.sales ADD CONSTRAINT s4_origin CHECK (
    (sale_channel IS NULL AND external_store_code IS NULL AND external_order_id IS NULL)
    OR (sale_channel IS NOT DISTINCT FROM 'counter' AND cash_register_id IS NOT NULL
        AND external_store_code IS NULL AND external_order_id IS NULL)
    OR (sale_channel IS NOT DISTINCT FROM 'delivery' AND nullif(trim(external_store_code),'') IS NOT NULL
        AND external_order_id IS NOT NULL AND cash_register_id IS NOT NULL AND motoboy_id IS NOT NULL
        AND motoboy_name IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$'
        AND freight IS NOT NULL AND freight >= 0));
 END IF;
END $check$;

CREATE UNIQUE INDEX IF NOT EXISTS s4_order ON public.sales(external_store_code,external_order_id)
 WHERE sale_channel='delivery';
CREATE UNIQUE INDEX IF NOT EXISTS s4_fee ON public.cash_transactions(delivery_sale_id)
 WHERE delivery_sale_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS s4_sale_register_fee ON public.sales(id,cash_register_id,freight);
DO $link$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.cash_transactions'::regclass AND conname='s4_fee_sale') THEN
  ALTER TABLE public.cash_transactions
    ADD CONSTRAINT s4_fee_sale FOREIGN KEY(delivery_sale_id,cash_register_id,amount)
      REFERENCES public.sales(id,cash_register_id,freight),
    ADD CONSTRAINT s4_withdrawal CHECK(delivery_sale_id IS NULL OR
      (type='withdrawal' AND amount>0 AND description IS NOT NULL AND description LIKE 'Taxa Entrega%'));
 END IF;
END $link$;
-- Recheck both sides at commit. An incomplete fee must roll back the entire sale.
CREATE OR REPLACE FUNCTION public.s4_check_fee() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE sale_key integer;
BEGIN
 IF TG_TABLE_NAME='sales' THEN sale_key:=NEW.id;
 ELSIF TG_OP='DELETE' THEN sale_key:=OLD.delivery_sale_id;
 ELSE
   IF TG_OP='UPDATE' AND OLD.delivery_sale_id IS DISTINCT FROM NEW.delivery_sale_id THEN
     RAISE EXCEPTION 'Cannot reassign fee';
   END IF;
   sale_key:=NEW.delivery_sale_id;
 END IF;
 IF EXISTS (SELECT FROM public.sales s WHERE s.id=sale_key AND
   ((s.sale_channel IS NOT DISTINCT FROM 'delivery' AND s.freight>0)
    <> EXISTS(SELECT FROM public.cash_transactions t WHERE t.delivery_sale_id=s.id)))
 THEN RAISE EXCEPTION 'Delivery fee mismatch'; END IF;
 RETURN NULL;
END $fn$;
DO $triggers$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.sales'::regclass AND tgname='s4_requires_fee') THEN
  CREATE CONSTRAINT TRIGGER s4_requires_fee AFTER INSERT OR UPDATE ON public.sales
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.s4_check_fee();
 END IF;
 IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.cash_transactions'::regclass AND tgname='s4_verify_fee') THEN
  CREATE CONSTRAINT TRIGGER s4_verify_fee AFTER INSERT OR UPDATE OR DELETE ON public.cash_transactions
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.s4_check_fee();
 END IF;
END $triggers$;
COMMIT;
