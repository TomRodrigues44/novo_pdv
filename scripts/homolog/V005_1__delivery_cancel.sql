-- Only the synthetic orders cluster. No migration on an operator database.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $$
BEGIN
 IF current_database()<>'emporio_delivery_dev' OR current_user<>'fixture'
    OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
    OR inet_server_port() IN (5432,55476)
    OR current_setting('emporio.cancel_port',true) IS DISTINCT FROM inet_server_port()::text
    OR replace(current_setting('data_directory'),chr(92),'/') !~ '/node_modules/[.]cache/pdv-fixture-[^/]+/data$'
 THEN RAISE EXCEPTION 'Disposable Delivery cluster required'; END IF;
END $$;

-- Explicit evidence fields only in the synthetic source. Missing external evidence is never a refund.
ALTER TABLE public.delivery_orders
 ADD COLUMN IF NOT EXISTS local_cancellation jsonb,
 ADD COLUMN IF NOT EXISTS source_status text,
 ADD COLUMN IF NOT EXISTS commercial_sale_id bigint,
 ADD COLUMN IF NOT EXISTS integration_started_at timestamptz,
 ADD COLUMN IF NOT EXISTS captured_at timestamptz,
 ADD COLUMN IF NOT EXISTS payout_at timestamptz,
 ADD COLUMN IF NOT EXISTS fiscal_document_id text;
ALTER TABLE public.delivery_print_queue ADD COLUMN IF NOT EXISTS blocked_at timestamptz;

CREATE OR REPLACE FUNCTION public.guard_cancelled_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF OLD.local_cancellation IS NOT NULL THEN
   IF TG_OP='DELETE' OR NEW.local_cancellation IS DISTINCT FROM OLD.local_cancellation
      OR NEW.order_status IS DISTINCT FROM 'cancelled'
      OR NEW.finance_test_sale_id IS DISTINCT FROM OLD.finance_test_sale_id
      OR NEW.settlement_preview IS DISTINCT FROM OLD.settlement_preview
      OR NEW.motoboy_id IS DISTINCT FROM OLD.motoboy_id
      OR NEW.motoboy_name IS DISTINCT FROM OLD.motoboy_name
      OR NEW.commercial_sale_id IS DISTINCT FROM OLD.commercial_sale_id
      OR NEW.integration_started_at IS DISTINCT FROM OLD.integration_started_at
      OR NEW.payout_at IS DISTINCT FROM OLD.payout_at
      OR NEW.settlement_preview_at IS DISTINCT FROM OLD.settlement_preview_at
      OR NEW.document_test_type IS DISTINCT FROM OLD.document_test_type
      OR NEW.document_test_at IS DISTINCT FROM OLD.document_test_at
      OR NEW.finance_test_at IS DISTINCT FROM OLD.finance_test_at
      OR NEW.finance_test_daily_number IS DISTINCT FROM OLD.finance_test_daily_number
      OR NEW.external_order_id IS DISTINCT FROM OLD.external_order_id
      OR NEW.store_code IS DISTINCT FROM OLD.store_code
   THEN RAISE EXCEPTION 'Cancelled order locked'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_cancelled_order BEFORE UPDATE OR DELETE ON public.delivery_orders
 FOR EACH ROW EXECUTE FUNCTION public.guard_cancelled_order();

CREATE OR REPLACE FUNCTION public.guard_cancelled_print() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   PERFORM 1 FROM public.delivery_orders WHERE id=NEW.order_id AND order_status<>'cancelled' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Cancelled order'; END IF;
 ELSIF NEW.order_id IS DISTINCT FROM OLD.order_id THEN
   RAISE EXCEPTION 'Cannot move print job';
 ELSIF OLD.blocked_at IS NOT NULL THEN
   IF NEW.blocked_at IS DISTINCT FROM OLD.blocked_at
      OR NEW.attempts IS DISTINCT FROM OLD.attempts
      OR (NEW.print_status IS DISTINCT FROM OLD.print_status AND
          NOT (OLD.print_status='processing' AND NEW.print_status IN ('submitted','uncertain')))
   THEN RAISE EXCEPTION 'Cancelled print locked'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_cancelled_print BEFORE INSERT OR UPDATE ON public.delivery_print_queue
 FOR EACH ROW EXECUTE FUNCTION public.guard_cancelled_print();

CREATE OR REPLACE FUNCTION public.cancel_delivery_dev(
 p_id bigint,p_revision text,p_reason text,p_actor text,p_role text
) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public SET lock_timeout='3s' AS $$
DECLARE o record; audit jsonb; stamp timestamptz; previous jsonb;
BEGIN
 IF current_database()<>'emporio_delivery_dev' OR current_user<>'emporio_delivery_dev_user'
    OR host(inet_server_addr()) NOT IN ('127.0.0.1','::1')
    OR coalesce(p_role,'') NOT IN ('admin','manager') OR nullif(trim(p_actor),'') IS NULL
 THEN RETURN '{"code":"forbidden"}'; END IF;
 IF coalesce(length(btrim(p_reason)),0) NOT BETWEEN 3 AND 300 OR p_reason !~ '[^[:space:]]'
 THEN RETURN '{"code":"reason"}'; END IF;
 SELECT d.*,d.xmin::text AS revision INTO o FROM public.delivery_orders d
 WHERE d.id=p_id AND d.store_code='aparecida' AND d.external_order_id BETWEEN 900000000 AND 900999999
   AND d.external_order_id NOT IN (900000001,900024601,900075001)
   AND d.order_number NOT IN (101,911) FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"code":"unavailable"}'; END IF;
 IF o.local_cancellation IS NOT NULL THEN
   RETURN jsonb_build_object('code','cancelled','duplicate',true,'audit',o.local_cancellation);
 END IF;
 IF o.revision IS DISTINCT FROM p_revision THEN RETURN '{"code":"changed"}'; END IF;
 IF o.document_test_type IS NOT NULL OR o.document_test_at IS NOT NULL
    OR o.fiscal_document_id IS NOT NULL THEN RETURN '{"code":"fiscal"}'; END IF;
 IF o.payout_at IS NOT NULL THEN RETURN '{"code":"payout"}'; END IF;
 IF o.finance_test_sale_id IS NOT NULL OR o.finance_test_at IS NOT NULL OR o.finance_test_daily_number IS NOT NULL
    OR o.commercial_sale_id IS NOT NULL OR o.integration_started_at IS NOT NULL
 THEN RETURN '{"code":"sale"}'; END IF;
 IF o.payment_status IS DISTINCT FROM 'pending' OR o.captured_at IS NOT NULL
    OR o.source_status IN ('paid','captured','refunded')
 THEN RETURN '{"code":"payment"}'; END IF;
 IF o.settlement_preview IS NOT NULL OR o.settlement_preview_at IS NOT NULL THEN RETURN '{"code":"settlement"}'; END IF;
 IF coalesce(o.order_status,'') NOT IN ('received','preparing','ready','out_for_delivery')
 THEN RETURN '{"code":"closed"}'; END IF;
 -- Serialize with the spooler's pending -> processing compare-and-set.
 PERFORM id FROM public.delivery_print_queue WHERE order_id=p_id ORDER BY id FOR UPDATE;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'status',print_status,'attempts',attempts)
        ORDER BY id),'[]'::jsonb) INTO previous FROM public.delivery_print_queue WHERE order_id=p_id;
 stamp:=clock_timestamp();
 audit:=jsonb_build_object('reason',btrim(p_reason),'operator',p_actor,'role',p_role,'at',stamp,
   'previous',o.order_status,'payment',o.payment_status,'source',o.source_status,'print',previous,
   'feeReview',o.order_status='out_for_delivery','sourceReview',o.source_status IS DISTINCT FROM 'cancelled');
 UPDATE public.delivery_print_queue SET blocked_at=stamp WHERE order_id=p_id;
 UPDATE public.delivery_orders SET order_status='cancelled',local_cancellation=audit,updated_at=stamp WHERE id=p_id;
 RETURN jsonb_build_object('code','cancelled','duplicate',false,'audit',audit);
END $$;
REVOKE ALL ON FUNCTION public.cancel_delivery_dev(bigint,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_delivery_dev(bigint,text,text,text,text) TO emporio_delivery_dev_user;
GRANT SELECT,UPDATE(blocked_at) ON public.delivery_print_queue TO emporio_delivery_dev_user;
GRANT SELECT,UPDATE(local_cancellation,order_status,updated_at) ON public.delivery_orders TO emporio_delivery_dev_user;
COMMIT;
