-- Mapeamento de referência Aparecida, no banco LOCAL emporio_delivery_dev.
-- Não modifica catálogo, estoque, preço, dados fiscais nem mapeamento fictício financeiro.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'emporio_delivery_dev' OR (inet_server_addr() IS NOT NULL AND inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet)) THEN RAISE EXCEPTION 'Banco incorreto'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.delivery_catalog_reference (
 store_code text NOT NULL,source_name text NOT NULL,source_category text NOT NULL,pdv_product_id text NOT NULL,
 observed_network boolean NOT NULL DEFAULT false,
 PRIMARY KEY(store_code,source_name,source_category)
);
INSERT INTO public.delivery_catalog_reference(store_code,source_name,source_category,pdv_product_id,observed_network) VALUES
 ('aparecida','Água Mineral','bebidas','Água Mineral',false),
 ('aparecida','Coca-Cola (Lata)','bebidas','cerveja',true),
 ('aparecida','Coca-Cola 1L','bebidas','Coca-Cola 1L',true),
 ('aparecida','Coca-Cola Zero (Lata)','bebidas','cafe',true),
 ('aparecida','Fanta Laranja (Lata)','bebidas','Fanta Laranja (Lata)',true),
 ('aparecida','Fanta Laranja 1L','bebidas','Fanta Laranja 1L',true),
 ('aparecida','Fanta Uva (Lata)','bebidas','Fanta Uva (Lata)',true),
 ('aparecida','Guaraná (Lata)','bebidas','Guaraná (Lata)',true),
 ('aparecida','Guaraná 1L','bebidas','Guaraná 1L',true),
 ('aparecida','Bolo de Café','bolos','Bolo de Café',true),
 ('aparecida','Bolo de Chocolate','bolos','Bolo de Chocolate',true),
 ('aparecida','Bolo de Limão','bolos','Bolo de Limão',true),
 ('aparecida','Bolo de Milho','bolos','Bolo de Milho',false),
 ('aparecida','Bolo Mesclado','bolos','Bolo Mesclado',true),
 ('aparecida','Bolo Romeu & Julieta','bolos','Bolo Romeu & Julieta',true),
 ('aparecida','Brigadeiro (unidade)','brigadeiros','brig-ninho',true),
 ('aparecida','Caixa com 06 unidades','brigadeiros','brig-branco',true),
 ('aparecida','Caixa com 12 unidades','brigadeiros','brig-tradicional',false),
 ('aparecida','Chicletes','diversos','brownie',false),
 ('aparecida','HALLS','diversos','churros',false),
 ('aparecida','Cento - 100 unidades','salgados','Cento - 100 unidades',true),
 ('aparecida','Copo G - 30 unidades','salgados','Copo G - 30 unidades',true),
 ('aparecida','Copo M - 20 unidades','salgados','Copo M - 20 unidades',true),
 ('aparecida','Copo P - 10 unidades','salgados','Copo P - 10 unidades',true),
 ('aparecida','Meio Cento - 50 unidades','salgados','Meio Cento - 50 unidades',true)
ON CONFLICT(store_code,source_name,source_category) DO NOTHING;
GRANT SELECT ON public.delivery_catalog_reference TO emporio_delivery_dev_user;
COMMIT;
SELECT count(*) AS referencias,count(*) FILTER(WHERE observed_network) AS observados_na_rede FROM public.delivery_catalog_reference WHERE store_code='aparecida';
