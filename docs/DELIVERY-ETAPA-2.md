# Etapa 2 — integração comercial em ensaio

O adaptador comercial está disponível no painel somente em um ensaio descartável, separado da simulação antiga. As rotas comerciais das lojas permanecem sem integração.

## Contrato e recuperação

1. Ler e bloquear o pedido e seus itens. A origem informa payment_status. O acerto confirmado do ensaio é settlement_preview, separado do pagamento original. O cenário de produção precisará de um acerto comercial próprio. Não promover simulações nem considerar Pix confirmado apenas pelo status recebido.
2. Na conexão do PDV, serializar por loja e ID externo e conferir a assinatura dos dados do pedido. A unicidade em sales é a garantia final. Um conteúdo diferente exige revisão. Bloquear o único caixa aberto e exigir o ID esperado. Na mesma transação registrar sales com canal delivery, itens, baixa condicional, pagamentos líquidos e, quando há taxa, uma única withdrawal pelo valor integral. Guardar bruto e troco em payments. A taxa usa o prefixo Taxa Entrega do caixa existente. O valor líquido recebido em dinheiro já desconta o troco.
3. Confirmar no PDV antes de vincular na origem. Em resposta incerta, chamar settleDelivery com reconcileOnly verdadeiro e a mesma loja e ID. A busca confere o conteúdo, recupera o ID mesmo com caixa fechado e só atualiza o vínculo ausente. Se faltar a venda, houver conflito ou estorno, interromper para conciliação. Não há compensação automática nem reenvio de sangria. O caminho normal também consulta a chave antes de inserir. Os campos finance_test_* ficam exclusivos do ensaio.
4. O experimento mantém a trava da origem durante a transação comercial. Não há commit atômico distribuído. Antes de habilitar produção, persistir intenção e estado incerto, implementar reconsulta agendada com limites, auditoria de divergências e recuperação após reinício. Manter a ordem de bloqueios e limitar tempo de espera.

## Compatibilidade a validar

- sales.post.ts grava a venda, itens, pagamentos e baixa em chamadas independentes. CartPanel.tsx lança a taxa depois. A integração Delivery não chama esses dois caminhos em sequência. Não duplicar pontos, estoque ou taxa. Não associar cliente por nome ou telefone.
- cash-register.get.ts e cash-register/close.post.ts selecionam vendas pelo intervalo da sessão e ignoram canceladas. A trava do adaptador não impede que o fechamento atual leia totais antes do commit. Validar fechamento concorrente, abertura simultânea e uma regra compartilhada para o número diário. O MAX + 1 atual não serializa o balcão.
- O recorte scripts/delivery-finance-dev.sql foi usado no PostgreSQL descartável. A comparação com os metadados do clone está detalhada abaixo. scripts/delivery-pdv-clone-draft.sql é um rascunho para revisão, sem execução no clone. Confirmar tipos de IDs, jsonb, sabores, fuso, gatilhos, permissões, mapa de produtos, cancelamentos, política de estoque e saldo de caixa antes de habilitar. O adaptador segue recusando o clone. Nenhum dado histórico deve ser reclassificado por inferência.
- Na ativação futura, obter loja, sessão, operador e entregador de cadastros autorizados no servidor. Separar acertos comerciais de previews, inclusive na leitura do dashboard. Homologação fiscal permanece fora do escopo.

## Conferência do clone e proteção concorrente

Metadados lidos via conexão local de desenvolvimento, validada antes da transação e em modo somente leitura no emporio_pdv_app_dev. Foram consultados nomes e tipos de colunas, presença de defaults, contagens de chaves e gatilhos visíveis. Nenhum conteúdo de pedido, cliente, pagamento ou configuração foi consultado. Não foi aplicada migração.

| Estrutura | Evidência no clone |
| --- | --- |
| sales | id e daily_sale_number int4, created_at timestamp, total_amount e freight numeric, payments jsonb, status text, xml_status varchar |
| sale_items | sale_id int4, product_id varchar, quantity int4, price numeric, flavors text[] |
| sale_payments | sale_id int4, payment_type varchar, amount numeric, created_at timestamptz |
| products | id varchar, stock int4, available bool, updated_at timestamp |
| cash_registers e cash_transactions | IDs e vínculo de caixa text, valores numeric, horários timestamp |
| motoboys | id e name text |

Não apareceram gatilhos nas tabelas consultadas. A inspeção não valida os privilégios de escrita, o conteúdo dos defaults, os índices parciais ou a compatibilidade com lojas. Faltam em sales os campos sale_channel, external_store_code, external_order_id, cash_register_id, motoboy_id, motoboy_name e request_hash. Faltam também cash_transactions.delivery_sale_id e delivery_product_map. O rascunho mantém as vendas anteriores sem classificação.

O fechamento em cash-register/close.post.ts grava email_status, email_attempts, email_sent_at, email_last_attempt_at e email_last_error. Essas cinco colunas estão ausentes em cash_registers no clone. Somente a fixture recebeu as colunas para exercitar esse handler. É necessário conferir a migração de caixa separadamente antes de ensaiar no esquema comercial. Nenhum e-mail é disparado pelo teste.

A função withPdvSession exige o banco financeiro dev, role e loopback. Usa um único cliente, READ COMMITTED, fuso de Boa Vista, trava transacional comum por banco de loja e bloqueio da sessão aberta esperada. A ordem é pedido, trava comum, caixa, venda e estoque. A consulta de número ocorre depois da espera e preserva o critério do balcão de começar em 100 e usar o máximo do dia mais um. A reconsulta idempotente precede o bloqueio do caixa. A premissa é uma loja por banco, com um único caixa aberto.

No ensaio, os handlers originais de venda, sangria e fechamento recebem a conexão transacional por injeção do SQL. O teste usa as funções reais dos handlers sem requisição HTTP. Não se alteraram as rotas comerciais ativas. A proteção comum só vale para os participantes que usam a trava. Antes da ativação, incluir abertura, cancelamento e outros escritores, validar a virada do dia e o carimbo efetivo de fechamento após espera. As duas chamadas separadas de balcão com frete continuam sem atomicidade entre si.

Executar `node --test scripts/delivery-session.integration.test.mjs scripts/delivery-pdv.integration.test.mjs`. Oito vendas de cada canal devem ocupar 100–115. Com uma nona venda de Delivery bloqueada no estoque, o fechamento deve esperar e incluir a venda 116, total 880, sangrias 45 e saldo esperado 935 com abertura 100. Se o fechamento vencer, venda, nova sangria e novo Delivery devem falhar e a reconsulta anterior continuar disponível.

## Ensaio disponível na Central

Em desenvolvimento local com a opção Delivery habilitada, entrar como administrador ou gerente em /delivery na porta 8080. Clicar em “Registrar venda de integração TESTE”. A rota POST /api/delivery/integration-test aceita apenas status ou run. O clone serve apenas à leitura da sessão nesta rota.

O processo isolado cria emporio_panel_orders_fixture e emporio_panel_finance_fixture em PostgreSQL temporário. O pedido fixo #24601 custa R$ 40 com entrega. Conferir uma venda, um item, baixa única e sangria de R$ 5 após pagamento sintético de R$ 15 em Pix e R$ 30 em dinheiro com troco de R$ 5. O vínculo é conferido por chave antes do descarte. Nada aparece no caixa ou faturamento da loja.

O comprovante fica em memória no processo de desenvolvimento. Recarregar o servidor inicia outro cenário independente. Resultado incerto bloqueia reenvio no processo atual. Não existe recuperação durável após descarte. Não usar como prova de homologação comercial.

Regressão do painel com node --test scripts/delivery-panel.integration.test.mjs usa HTTP local com sessão sintética, renderização React e PostgreSQL descartável. Conferir visualmente com sessão do navegador em separado.

## Pendências para ensaio persistente futuro

1. Subir instância descartável com pedidos sintéticos e caixa exclusivo. Exigir modo dev, opção explícita de ensaio, banco, role e sessão esperados. Recusar clone e produção antes de qualquer escrita.
2. No fluxo de teste existente, chamar settleDelivery por ID do pedido com sessão e loja obtidas no servidor. Manter o preço de origem e conferir os IDs mapeados. Não invocar sales.post nem a sangria HTTP depois do registro.
3. Exibir simulação, vínculo pendente e divergência separadamente. Para resposta incerta oferecer somente reconciliação por chave. Confirmar no painel, no resumo e no caixa uma única venda após duplo clique e falha induzida no vínculo.
4. Repetir as duas ordens de fechamento pelo painel. Verificar que caixa reaberto exige nova sessão e que a recuperação de venda anterior não movimenta o caixa atual. Não ativar o código comercial enquanto persistirem diferenças de esquema.

## Regressão

No Windows com PostgreSQL 18 instalado e cache do projeto disponível, executar `node --test scripts/delivery-pdv.integration.test.mjs`. O teste inicializa um cluster local efêmero em porta aleatória com autenticação SCRAM e credencial aleatória de sessão. O serviço instalado não é utilizado. Os testes provocam repetição concorrente, conflito de conteúdo, rollback, falha no vínculo após commit, mudança de sessão, falta de estoque e entrega gratuita.

## TESTE PERSISTENTE em linha de comando

scripts/delivery-homolog.mjs usa PostgreSQL 18 em 127.0.0.1 porta 55476, no perfil LOCALAPPDATA/Emporio-PG18-Homolog-75001. O acesso requer o mesmo perfil Windows (DPAPI CurrentUser), SCRAM e as variaveis NODE_ENV=development, EMPORIO_DELIVERY_DEV_ENABLED=1 e EMPORIO_HOMOLOG=1 no processo. O painel expoe apenas consulta e reconciliacao protegidas. Cada comando inicia e desliga somente o cluster sintetico. O diretorio mantem os dados entre execucoes. Nao versionar nem distribuir a chave.

- prepare cria emporio_pdv_commercial_homolog_dev e emporio_orders_homolog_dev na primeira inicializacao. O pedido aparecida/900075001 usa o recorte comercial de delivery-finance-dev.sql, com nome de banco substituido e coluna integration_state. A restricao de teste na sangria comprova rollback. Outra restricao interrompe o vinculo depois do commit. Nao repetir prepare em base preenchida.
- recover consulta por loja, ID e hash com reconcileOnly. A venda nasce pending na transacao comercial. Apos o commit do pedido, somente a venda correspondente passa a linked. Se houver interrupcao entre os dois commits finais, a mesma consulta revalida o vinculo. O ensaio faz oito recuperacoes paralelas e altera temporariamente o nome ficticio para validar conflito. Nao usar como rotina operacional.
- inspect verifica contagens, caixa, pagamentos, estoque e vinculo sem lancamento. No ensaio concluido a venda interna 2, numero diario 100, ficou linked e o pedido manteve payment_status pending. A sequencia interna consumiu 1 no rollback.

Para migracao futura, revisar o rascunho de colunas e indices com o esquema integral, manter registros anteriores sem classificacao, restringir unicidade a loja e pedido identificados, garantir sangria unica e incluir estado de reconciliacao apenas para Delivery. Separar o vinculo comercial dos campos finance_test_* e validar as colunas do fechamento. Implementar reconciliador operacional com permissoes minimas, retentativas limitadas e revisao de conflitos antes de habilitar painel persistente. O esquema de teste exclusivo para Delivery nao deve ser aplicado a tabelas de balcao.

## Conferência pelo operador e bloqueio de produção

Em /delivery, administrador ou gerente no painel local de desenvolvimento pode clicar em **Consultar venda persistida** no cartão **TESTE PERSISTENTE**. A mesma rota POST /api/delivery/integration-test aceita persistent-status e persistent-reconcile, sem ID, valor, credencial ou comando fornecido pelo navegador. O proxy valida a conexão local antes de reescrever o Host. O Nitro valida o comprovante de uso único no transporte interno, o modo de desenvolvimento, o destino de autenticação e a sessão em leitura. A execução usa o perfil Windows local, liga somente a instância dedicada e a desliga antes de responder.

O botão de reconciliação só aparece em pending. O processo relê os dois bancos e chama somente a busca por chave com conferência do hash. Uma resposta perdida requer nova consulta. Venda ausente ou resultado incerto não permitem novo lançamento. O modo recover da linha de comando provoca conflitos para testes e não está disponível pela UI. O modo reconcile do painel apenas confirma o vínculo existente. A confirmação de vínculo não altera o pagamento de origem.

**Produção bloqueada.** O cartão e a rota são exclusivos de desenvolvimento. O banco de homologação tem apenas um cenário e as contagens globais são verificações desse cenário. Antes de qualquer uso comercial, concluir as alterações de esquema e índices listadas acima, validar permissões, gatilhos, defaults e migrações em réplica sem histórico e auditar separadamente cada escritor. O fechamento atual seleciona vendas por horário de abertura. Ainda falta assegurar a associação à sessão correta para vendas simultâneas, cancelamentos, reabertura e virada do dia. A trava compartilhada dos testes não foi ativada nos endpoints comerciais. Validar também o horário efetivo após espera e as cinco colunas email_* ausentes do clone. Não aplicar o SQL sintético em loja.

## Dinheiro e sangrias

A reserva informada de R$ 250 entra no saldo inicial e fica fora da receita. A fixture persistente anterior conserva sua abertura fictícia de R$ 100. A regressão específica usa outro caixa descartável com abertura de R$ 250. Venda de R$ 80 paga com R$ 100 e R$ 20 devolvidos resulta em R$ 80 líquidos, zero sangria e R$ 330 esperados. O fechamento soma os pagamentos líquidos em dinheiro, limitados ao total restante após meios eletrônicos. Não deduz o troco novamente.

No cenário misto, Pix de R$ 15 e dinheiro líquido de R$ 25 compõem R$ 40. A retirada de R$ 5 equivale apenas ao frete. O teste de concorrência também usa troco de R$ 10 e taxa de R$ 5. O adaptador cria uma retirada Taxa Entrega apenas com taxa positiva. CashRegister.tsx mantém a categoria Brigadeiros e close.post.ts a separa por prefixo. Não há lançamento automático novo para brigadeiros. Conferir com a operação a composição do envelope, que trata brigadeiros e vales separadamente e não explicita a retirada do frete. O saldo esperado na gaveta já desconta todas as sangrias.
