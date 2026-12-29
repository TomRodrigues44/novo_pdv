# Etapa 5 — candidato local, piloto bloqueado

Base 888494c8, feat/integracao-delivery-premium. O conjunto inclui etapa 4, cancelamento e ensaios integrados. Revisar em especial mudanças compartilhadas de fechamento, envelope, reenvio e relatórios antes de publicar. Não há autorização de implantação.

## Evidência

- Recibo local #915 na criação, recebido, R$ 40, taxa R$ 5, pagamento pendente, sem trabalhos de impressão. Não comprova ação posterior do operador.
- Dois bancos PostgreSQL descartáveis, tabelas representativas, V004.1 e V005.1 com guarda, ensaio de rollback antes do commit e reaplicação. Nenhum dump de loja. Os arquivos de laboratório não são instaladores de produção.
- Abertura concorrente, reserva R$ 250. Handlers de cozinha, atribuição, saída, entrega e acerto com permissões simuladas, mapa real de transições e cadastro fictício. Duas telas disputam avanço e atribuição, saída sem motoboy bloqueada. Repetição idêntica de acerto aceita, alteração rejeitada.
- Oito tentativas pelo adaptador em dois bancos, uma venda Delivery de R$ 40 e uma retirada de R$ 5. Origem pending preservada. Pix R$ 15, dinheiro R$ 35, troco R$ 10. Balcão R$ 80. Caixa recebe R$ 105 em dinheiro, sangrias R$ 8 de brigadeiros e R$ 5 de taxa. Fechamento R$ 342, envelope R$ 92. Reconsulta após reabertura não gera movimento.
- Chrome isolado em /admin e /admin/cash-register com respostas dos handlers de laboratório. Sem somar fila ao comercial. JSON diário e mensal, Excel e PDF em memória, R$ 140 brutos menos R$ 20 cancelados, R$ 120 considerados. A aba de faturamento foi conferida em desenvolvimento. Não houve download pela aba.
- Cancelamento em /delivery com autenticação sintética e API de laboratório. Em rota a taxa exige análise manual. Nunca inferir reembolso ou repasse pelo estado fiscal. Central Fiscal permanece a única fonte de documentos. Nenhuma autorização fiscal testada.

## Repetição local em PowerShell, uma linha por vez

```powershell
$env:TEST_STAGE4_BROWSER='1'; node --test scripts/delivery-stage4.integration.test.mjs
$env:TEST_ORDER_CANCEL='1'; $env:TEST_CANCEL_BROWSER='1'; node --test --test-name-pattern='HTTP local' scripts/delivery-panel.integration.test.mjs
node --test scripts/delivery-commercial-report.test.mjs scripts/delivery-session.integration.test.mjs scripts/delivery-pdv.integration.test.mjs scripts/delivery-channel-metrics.test.mjs scripts/delivery-check-target.test.mjs scripts/delivery-xml-check.test.mjs
```

## Critérios para liberar um piloto futuro

1. Manter EMPORIO_DELIVERY_DEV_ENABLED, VITE_EMPORIO_DELIVERY_DEV e EMPORIO_HOMOLOG desativados nas lojas. Separar autorização de piloto por loja, desligada por padrão. Validar perfis, origem local, destinos e logs sem segredos. Preservar configurações locais fora do Git.
2. Comparar esquema integral, índices, funções, gatilhos, privilégios e colunas de e-mail em réplica autorizada. Preparar migrações próprias. Congelar escritores, fazer backups protegidos dos dois bancos com pg_dump -Fc, registrar hashes e posições, restaurar em ambiente vazio e conferir vínculos, contagens, saldos e filas antes de prosseguir.
3. Validar via HTTP o uso da trava compartilhada e a classificação explícita de balcão, hoje injetada no laboratório. Validar virada de dia de Boa Vista, histórico sem canal, reabertura e conciliação por loja e pedido. Resolver vínculo incerto por consulta antes de tentar novamente.
4. Revisar taxa em cancelamento durante rota, estorno após repasse, comprovantes, impressão incerta e fluxo de reembolso. Homologar identificação do destinatário, endereço, presença, frete e momento de emissão com contador. Não converter Delivery em balcão. Validar downloads e acessos.
5. Interromper por divergência de caixa, duplicação, vínculo incerto ou destino inesperado. Desativar entrada, pausar filas e preservar auditoria. Reverter aplicação para versão compatível. Antes de commit usar rollback. Depois de gravações conciliar primeiro e preferir correção aditiva. Restauração coordenada somente com autorização e plano para recuperar movimentos posteriores, sem reenvio automático.

## Complemento de homologação

- Abertura, venda, sangria e fechamento chamam registerOperation com a mesma trava transacional do adaptador. Restrito a NODE_ENV=development e EMPORIO_PDV_LOCK_LAB=1, banco emporio_delivery_finance_dev, papel de teste e loopback. Não habilitar no launcher da cópia. O ensaio injeta o cliente por transação e força o caminho de laboratório. A rodada HTTP posterior usa pool exclusivo de laboratório.
- Duas aberturas e dois fechamentos concorrentes, um sucesso por par. Segundo fechamento, venda e retirada após fechar retornam erro 409 no handler. Conferidos também números 100 a 115, espera pela sangria, bloqueio após fechamento, rollback e recuperação.
- pg_dump -Fc e pg_restore em duas bases novas do cluster descartável, sem escritores durante backup. Comparadas contagens e assinaturas de dez tabelas, integridade das restrições e vínculo loja/pedido/venda/sangria. Não comprova restauração de uma loja em operação.
- /admin/xmls → Faturamento → Consultar faturamento em Vite DEV com VITE_EMPORIO_DELIVERY_DEV=1, perfil admin ou gerente. A aba mostra o resultado do endpoint do PDV conectado, sem agregar o comparativo sintético. Chrome isolado com respostas de laboratório verificou o mês e dia, R$ 140 / 20 / 120, e links. PDF e Excel conferidos pelos handlers em memória. Validar autorização no backend e downloads no ambiente alvo antes de liberar.
- Regressão local de 34 testes (25 de núcleo, 7 integrados, 1 da Central e 1 de metadados), build offline e git diff --check aprovados. O teste opcional node --test scripts/delivery-metadata.integration.test.mjs requer inventário local ignorado pelo Git. Sete tabelas, 68 nomes, tipos e nulabilidades reconstruídos sem registros, chave primária id assumida, 84 colunas após V004.1 e reaplicação estável. Não reproduz defaults, precisão, índices, funções, políticas ou todas as chaves.

## Procedimento pendente para o esquema integral

Na primeira rodada não havia autenticação disponível. A validação posterior está registrada a seguir. Em sessão autorizada com login local protegido, confirmar em transação somente leitura current_database() = emporio_pdv_app_dev, endereço loopback e porta esperada. Fixar explicitamente esses mesmos parâmetros no pg_dump --schema-only --no-owner --no-privileges --no-comments -Fc. Manter artefato fora do Git com acesso restrito. Inspecionar definições sensíveis, extensões, funções e dependências externas antes de restaurar em cluster descartável sem rede externa, sem executar código não revisado. Comparar esquema e permissões separadamente, verificar ausência de linhas, reaplicar V004.1 duas vezes no alvo sintético protegido e repetir o ciclo comercial. Não executar migração na origem.

## Esquema integral e HTTP — validação posterior

O acesso autorizado ao clone foi feito somente em loopback, com o destino fixado em emporio_pdv_app_dev antes da conexão. Transação REPEATABLE READ READ ONLY, snapshot exportado para pg_dump --schema-only, sem proprietários, permissões, comentários, publicações ou assinaturas. DDL conferido em memória antes da restauração. Nenhum registro do clone copiado. Sem funções, gatilhos ou extensões de aplicação no dump. Credencial e DDL não foram gravados no projeto.

| Esquema público no laboratório | Tabelas | Colunas | Índices | Restrições |
|---|---:|---:|---:|---:|
| Restaurado vazio | 17 | 206 | 30 | 106 |
| Após duas aplicações de V004.1 | 18 | 222 | 34 | 117 |

O teste scripts/delivery-financial-http.mjs passou no esquema integral restaurado e no modelo reduzido. Para repetir com modelo reduzido, usar `node --test scripts/delivery-financial-http.integration.test.mjs`. O ensaio integral exige repetir a extração autorizada e chamar checkFinancialHttp(pool,port) no cluster efêmero migrado. O teste automatizado regular não acessa o clone.

- Servidor H3 em 127.0.0.1 com porta aleatória, middleware e handlers TypeScript, SQL transacional do PDV com pool de laboratório. Sessão administrativa fictícia em tabelas de autenticação separadas. Requisição anônima recusada com 401.
- POST /api/cash-register/open e /api/cash-register/close em duplicidade devolveram 200 e 409 em cada disputa. H3 registra a exceção de conflito como unhandled, embora devolva 409. Avaliar tratamento explícito no Nitro antes de liberar.
- POST /api/sales em paralelo com oito tentativas pelo adaptador Delivery, dois números diários 100 e 101, uma única venda de entrega. POST /api/cash-transactions para brigadeiro. Duas vendas e duas sangrias no banco. Após fechar, venda e retirada recusadas com 409.
- R$ 120 vendidos, R$ 105 em dinheiro, R$ 13 de sangrias, R$ 342 na gaveta, diferença zero e R$ 92 no envelope.
- O adaptador Delivery continua fora do HTTP de venda real. Ainda testar Nitro/Vite completo com login, permissões reais de implantação, marcação explícita do canal de balcão, migrações de piloto e reconciliação com histórico em ambiente autorizado. Não usar o esquema vazio como evidência de compatibilidade com todos os dados legados. Manter bloqueios fiscal, de repasse em cancelamento durante rota e de ativação em loja.

## Validação posterior pelo Vite e Nitro

A rodada seguinte substitui as pendências de validação HTTP e de marcação manual no teste de balcão acima. O piloto segue bloqueado.

- Instância Nitro dev isolada com cópias das rotas de autenticação e operações de caixa, middleware, utilitário SQL e núcleo da branch. Proxy Vite /api em loopback com portas próprias. Sem carregar .env, rotas de emissão, serviços de impressão ou e-mail. Validado tanto no modelo reduzido quanto no esquema integral vazio restaurado. Não é uma instalação completa de loja.
- Login via /api/auth/login com sessões sintéticas de administrador e caixa. Anônimo recebeu 401 na abertura. /api/auth/users devolveu 403 para caixa e 200 para administrador. Aberturas e fechamentos concorrentes retornaram 200 e 409. Venda posterior ao fechamento recebeu 409. Oito chamadas ao adaptador Delivery em paralelo ao POST de balcão mantiveram uma venda de cada canal e envelope de R$ 92.
- Histórico sintético com dados de entrega e data de 2001 permaneceu sem canal. Rollback transacional da V004.1 recuperou as contagens do esquema integral anterior. Duas aplicações confirmadas em seguida. Isso não comprova reversão após operações reais já confirmadas.
- Carrinho com VITE_EMPORIO_PDV_LOCK_LAB=1 e servidor com EMPORIO_PDV_LOCK_LAB=1 somente no desenvolvimento descartável. Botão presencial exige ação explícita e fica oculto com entrega, frete ou motoboy. A opção comum mantém o canal vazio. A marcação pelo handler usa apenas o ID recém-inserido na mesma transação travada. Ausência de confirmação, frete, entrega e envio direto de sale_channel foram testados como casos sem classificação. Nunca preencher o histórico por inferência.
- Chrome sem rede validou o componente real CartPanel com carrinho, pagamento, documento e persistência substituídos por objetos de teste. A solicitação ao servidor foi ensaiada separadamente. O teste não executa o fluxo fiscal.

### Repetir sem ler o clone

```powershell
$env:TEST_NITRO_LAB='1'; node --test scripts/delivery-financial-http.integration.test.mjs
node --test scripts/delivery-cart-browser.test.mjs
```

### Pendências para piloto

- Aprovar permissões mínimas na implantação, scripts específicos de migração, backup coordenado, ensaio de recuperação pós-commit e validação de diferenças do legado. O laboratório concede CREATE em public ao papel sintético para inicializar a autenticação. Não replicar esse privilégio automaticamente.
- Aprovar e implementar o caminho operacional do pedido até a venda via painel fora do adaptador de laboratório, confirmar classificação no checkout integrado e testar perfis e recuperação na configuração final. Manter todas as flags de laboratório desligadas nas lojas.
- Tom define repasse em cancelamento durante rota. Manter revisão manual sem sangria ou reembolso automáticos. Contador confirma identificação e endereço do destinatário, presença, frete e momento de emissão antes de qualquer piloto fiscal. Central Fiscal permanece a fonte única.

## Recuperação após confirmação comercial e falha na fila

Ensaio concluído pelo proxy Vite e Nitro dev com esquema comercial integral restaurado em cluster descartável. A única adaptação nas cópias de finance-test.put.ts e delivery-dev.ts foi o endereço e a porta do PostgreSQL sintético. O ID do caixa recém-aberto e vazio foi alinhado a caixa-teste, valor fixo esperado por esse endpoint. Nenhuma alteração no caixa do operador.

1. Venda antiga sintética preservada sem canal após reversão e reaplicação. Na origem de teste, pedido 40001 entregue e acerto misto registrado. Uma restrição temporária rejeitou o vínculo na origem após confirmação no PDV.
2. PUT /api/delivery/finance-test devolveu 503. Consulta independente confirmou venda já gravada, hash de requisição, um item, dois pagamentos, estoque 9 de 10 e uma sangria de R$ 5. Fila ainda sem ID financeiro. A resposta 503 sozinha não comprova ausência de venda.
3. Removida a restrição artificial, concorreram seis PUTs autenticados, reconciliação em modo somente consulta comercial, POST /api/cash-register/close e a função SQL cancel_delivery_dev usada pela Central. Todos os PUTs devolveram 200, duplicate e o mesmo ID. Fechamento 200. Cancelamento recusado por acerto (settlement). A disputa usou diretamente a função transacional de cancelamento, sem simular o guard HTTP da Central. A permissão HTTP de cancelamento foi testada no ensaio separado.
4. Venda de R$ 40 com Pix R$ 15 e dinheiro líquido R$ 25. Reserva R$ 250 e sangria R$ 5 resultaram em R$ 270 na gaveta, diferença zero e envelope R$ 20. Este cenário não inclui balcão ou brigadeiro.
5. Nova consulta e PUT após fechamento mantiveram ID, número, instante do vínculo, hash comercial, pagamentos, estoque e sangria. Pedido entregue, pagamento de origem pending e nenhuma baixa de cancelamento. Auditoria baseada nos campos persistidos e nas respostas observadas. Não existe aqui um histórico imutável individual de cada tentativa recusada. No piloto, prever registro por operador e correlação para falhas e reenvios, além de mensagem clara de vínculo incerto na tela.

Reprodução com o esquema sintético reduzido em PowerShell, em sessão de laboratório:

```powershell
$env:TEST_NITRO_LAB='1'; $env:TEST_POST_COMMIT='1'; node --test scripts/delivery-financial-http.integration.test.mjs
```

Para repetir no esquema integral, seguir o procedimento de extração restrita e chamar checkNitro(pool,port) com TEST_POST_COMMIT=1 no cluster migrado vazio, sem rodar o outro cenário antes. Os testes não devem usar o caixa histórico.

## Inventário do candidato local

Base 888494c865d0bbc21d424fd31271e794717388d0. 22 modificados (+272 / -108) e 17 novos. Índice vazio. Conferir também os novos, ausentes de git diff. A triagem local de padrões de credenciais não substitui revisão humana de publicação. Não incluir caches, dumps, perfis temporários, arquivos de ambiente ou configurações privadas.


### Modificados

- `.gitignore`
- `scripts/delivery-dashboard-browser.mjs`
- `scripts/delivery-isolated-pg.mjs`
- `scripts/delivery-panel.integration.test.mjs`
- `scripts/delivery-session.integration.test.mjs`
- `server/lib/delivery-pdv-session.mjs`
- `server/lib/email.ts`
- `server/routes/api/cash-register/close.post.ts`
- `server/routes/api/cash-register/open.post.ts`
- `server/routes/api/cash-register/retry-pending-emails.post.ts`
- `server/routes/api/cash-transactions.post.ts`
- `server/routes/api/delivery/integration-test.post.ts`
- `server/routes/api/delivery/orders.get.ts`
- `server/routes/api/reports/faturamento.get.ts`
- `server/routes/api/reports/faturamento/excel.get.ts`
- `server/routes/api/reports/faturamento/pdf.get.ts`
- `server/routes/api/sales.post.ts`
- `src/components/CartPanel.tsx`
- `src/hooks/use-delivery.ts`
- `src/pages/AdminXmls.tsx`
- `src/pages/CashRegister.tsx`
- `src/pages/Delivery.tsx`

### Novos

- `docs/DELIVERY-CANCELAMENTO.md`
- `docs/DELIVERY-ETAPA-4.md`
- `docs/DELIVERY-ETAPA-5.md`
- `scripts/delivery-cancel-lab.mjs`
- `scripts/delivery-cart-browser.test.mjs`
- `scripts/delivery-financial-http.integration.test.mjs`
- `scripts/delivery-financial-http.mjs`
- `scripts/delivery-metadata.integration.test.mjs`
- `scripts/delivery-nitro-lab.mjs`
- `scripts/delivery-operations-lab.mjs`
- `scripts/delivery-sql-handler.mjs`
- `scripts/delivery-stage4.integration.test.mjs`
- `scripts/homolog/V004_1__commercial.sql`
- `scripts/homolog/V005_1__delivery_cancel.sql`
- `server/lib/monthly-sales.mjs`
- `src/components/DeliveryCancellation.tsx`
- `src/components/MonthlyRevenue.tsx`
