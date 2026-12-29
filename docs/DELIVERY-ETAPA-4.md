# Etapa 4 — homologação comercial do Delivery no PDV

Trabalho local sobre 888494c8. Não aplicar a migração em lojas, no clone com histórico ou na homologação persistente. O piloto permanece bloqueado.

## Fluxo conferido

O adaptador já grava a taxa integral como withdrawal com descrição Taxa Entrega - nome, igual ao CartPanel. A transação comercial grava venda, itens, estoque, pagamentos líquidos e retirada vinculada. Não criar uma segunda retirada pelo navegador. O lançamento de Brigadeiros permanece no caminho habitual de cash-transactions. O troco ao cliente reduz o dinheiro recebido e não é sangria.

A retirada já entrava na conferência da gaveta. O cálculo antigo do envelope recomeçava pelas vendas em dinheiro e descontava apenas brigadeiros entre as categorias de sangria. O fechamento do PDV agora grava o dinheiro contado menos a abertura efetiva daquela sessão, em centavos. Uma solicitação de trocado permanece registrada separadamente. O comprovante e o modelo de e-mail usam o resultado salvo, sem recalcular. Totais históricos não foram alterados. Se faltar o total, a apresentação indica “Não registrado”.

A rota fiscal de cancelamento pode gravar apenas sales.xml_status = 'cancelled'. A rota comercial também pode cancelar a venda. O relatório mensal consulta uma única projeção de sales para JSON, PDF e Excel. Um dos dois campos cancelado é suficiente para excluir o valor considerado, mantendo o bruto e contando a venda uma vez. A projeção não muda o estado salvo, a autorização de documentos nem o arquivo fiscal.

## Reprodução isolada

No worktree de desenvolvimento, PowerShell, com PostgreSQL 18, Chrome e porta 8184 livre, executar em uma linha

`$env:TEST_STAGE4_BROWSER='1'; node --test scripts/delivery-stage4.integration.test.mjs`

O teste usa um cluster efêmero local com role fixture e porta aleatória. A migração scripts/homolog/V004_1__commercial.sql verifica diretório, porta habilitada, banco e usuário. Acrescenta campos de canal, vínculo, caixa, motoboy, hash e controle de e-mail. Preserva histórico sem classificação. Valida repetição, incompatibilidade de tipos, unicidade por loja e pedido, vínculo da sangria com valor e sessão e conferência no commit. Os dados de autenticação da UI são sintéticos. A porta 8184 serve as telas /admin e /admin/cash-register durante o teste, com respostas derivadas da fixture e bloqueio de outras ações, inclusive retentativa de e-mail. Os handlers reais recebem o cliente SQL do laboratório. Não acionar emissão, impressão ou envio para testar o fechamento.

- Reserva R$ 250, balcão R$ 80 e Delivery R$ 40. Pix R$ 15 mais R$ 35 recebidos em dinheiro menos R$ 10 de troco no Delivery. Dinheiro líquido total R$ 105.
- Sangrias de R$ 5 de entrega e R$ 8 de brigadeiros. Gaveta R$ 342, diferença zero e envelope R$ 92. Conferência alternativa com R$ 341,75 contados e R$ 30 de trocado solicitado resultou em diferença de menos R$ 0,25 e envelope de R$ 91,75. A transação alternativa foi revertida.
- Cancelamento comercial de R$ 11 e exclusivamente fiscal de R$ 9. Bruto mensal R$ 140, cancelado R$ 20, considerado R$ 120, inclusive após dupla marcação. Excel relido em memória e conteúdo do PDF verificado na geração.
- Oito tentativas de Delivery, rollback, taxa ausente, alteração de valor, duplicação, fechamento repetido, reabertura, reconsulta e reaplicação após fechamento. Nenhum envio.

## Antes do piloto

Validar o esquema integral, permissões, gatilhos e compatibilidade de históricos em réplica autorizada. As travas e a classificação explícita de balcão estão no ensaio transacional. Os endpoints operacionais ainda não adotaram o protocolo comum. O fechamento legado usa horário de abertura para selecionar vendas. Conferir virada do dia, reabertura e escritores simultâneos. Validar o tratamento operacional de estorno de taxa já repassada e não inferir estorno por cancelamento fiscal. A aba Faturamento de AdminXmls ainda mostra um aviso de implantação no código desta branch. Os relatórios foram conferidos pelos handlers, não por download na aba. A emissão fiscal Delivery continua pendente de homologação própria.
