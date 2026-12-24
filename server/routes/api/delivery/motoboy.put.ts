import { getHeader, readBody } from 'h3';
import { authorizeDelivery, deliveryQuery, STORE } from '../../../lib/delivery-dev';
import { sql } from '../../../utils/db';

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;

export default defineEventHandler(async event => {
  authorizeDelivery(event);
  if (!getHeader(event,'content-type')?.toLowerCase().startsWith('application/json')) {
    throw createError({ statusCode:415, statusMessage:'Use application/json.' });
  }
  const body=await readBody(event);
  const id=body?.id, motoboyId=body?.motoboy_id, expected=body?.expected_status;
  const previous=body?.expected_motoboy_id;
  if (!validId(id) || typeof motoboyId !== 'string' || !motoboyId.trim() || motoboyId.length>200 ||
    !['received','preparing','ready','out_for_delivery','delivered'].includes(expected) ||
    (previous!==null && (typeof previous!=='string' || previous.length>200))) {
    throw createError({statusCode:400,statusMessage:'Dados de atribuicao invalidos.'});
  }
  // Não aceita nomes enviados pelo navegador: busca ID/nome oficial no cadastro do PDV.
  let riders;
  try {
    riders=await sql`
      SELECT id::text AS id, name FROM motoboys
      WHERE id::text = ${motoboyId} AND name IS NOT NULL AND length(btrim(name)) > 0
      LIMIT 1
    `;
  } catch {
    throw createError({statusCode:503,statusMessage:'Cadastro de motoboys indisponivel.'});
  }
  const rider=riders[0];
  if(!rider) throw createError({statusCode:404,statusMessage:'Motoboy nao encontrado.'});
  // Vínculo no banco de testes, não movimenta caixa nem cria venda/sangria.
  // Uma corrida já despachada só permite atribuição se ainda não possuir motoboy (legado).
  const result=await deliveryQuery(`
    UPDATE public.delivery_orders
    SET motoboy_id=$1, motoboy_name=$2, motoboy_assigned_at=NOW(), updated_at=NOW()
    WHERE id=$3::bigint AND store_code=$4 AND order_status=$5
      AND motoboy_id IS NOT DISTINCT FROM $6::text
      AND (order_status IN ('received','preparing','ready')
        OR (order_status IN ('out_for_delivery','delivered') AND motoboy_id IS NULL))
    RETURNING id::text AS id,motoboy_id,motoboy_name,motoboy_assigned_at
  `,[rider.id,rider.name,id,STORE,expected,previous]);
  if(!result.rowCount)throw createError({statusCode:409,statusMessage:'Pedido alterado ou atribuicao bloqueada. Atualize o painel.'});
  return {success:true,order:result.rows[0]};
});
