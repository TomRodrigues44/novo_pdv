# Etapa 3 — Dashboard por canal em homologação

O comparativo do /admin usa a ação channels com sessão de administrador ou gerente, proxy local e desenvolvimento habilitado. A consulta usa uma transação somente leitura em emporio_pdv_commercial_homolog_dev na porta 55476. Não consulta a fila, itens ou pagamentos. Os indicadores gerais permanecem separados. A antiga consulta GET de exemplo foi desativada.

O relatório considera as últimas 168 horas até o instante da consulta em America/Boa_Vista, incluindo os dois limites. Exclui cancelamentos comerciais e fiscais. Deduplica pelo ID da venda e mantém a primeira venda válida por loja e pedido externo. O código counter indica balcão. Delivery exige delivery e vínculo completo. Demais registros ficam sem identificação. A taxa corresponde ao freight de Delivery identificado, não comprova pagamento ao motoboy. O ticket é bruto e a receita sem repasse exclui somente essa taxa.

## Verificação

- scripts/delivery-commercial-report.test.mjs usa banco descartável, com duplicatas, duas lojas, cancelamentos, troco diferente da taxa, canal ausente e meia-noite local.
- scripts/delivery-panel.integration.test.mjs com filtro HTTP local e TEST_CHANNEL_PANEL=1 valida autorização, resposta persistente e renderização.
- O mesmo filtro com TEST_DASHBOARD_BROWSER=1 exige 8080 livre. Abre Vite e Chrome headless em perfil descartável. A sessão e os demais dados administrativos são sintéticos. A consulta de canais executa a rota real com a conexão de autenticação substituída por uma base descartável. Os serviços do ensaio encerram ao final.

## Bloqueios para produção

Validar o esquema e o fuso de created_at de cada loja, registrar canal explícito nos escritores, assegurar unicidade e tratar conflitos legados antes da migração. Não inferir canal a partir de frete, cadastro ou endereço. Homologar o repasse financeiro, o fechamento e a conciliação. Para produção substituir o processo de teste por acesso autorizado à base comercial de cada loja e validar índices e desempenho. Não apontar o processo de homologação a outras bases.
