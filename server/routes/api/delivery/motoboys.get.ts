import { setResponseHeader } from 'h3';
import { authorizeDelivery } from '../../../lib/delivery-dev';
import { sql } from '../../../utils/db';

export default defineEventHandler(async event => {
  authorizeDelivery(event);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  // Consulta somente leitura ao cadastro já utilizado pelo PDV.
  // Não expõe telefone ou outras informações desnecessárias.
  try {
    return await sql`
      SELECT id::text AS id, name FROM motoboys
      WHERE name IS NOT NULL AND length(btrim(name)) > 0
      ORDER BY name ASC, id ASC
    `;
  } catch {
    throw createError({ statusCode:503, statusMessage:'Cadastro de motoboys indisponivel.' });
  }
});
