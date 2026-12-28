# Delivery Premium V1.4.6 — prévia e integração futura

## Estado do checkpoint local

Versão de desenvolvimento. A Central mostra o pagamento informado na origem e mantém a operação diária separada das simulações. O Dashboard em /admin exibe um exemplo fixo de balcão e os registros financeiros de teste das últimas 168 horas, deduplicados por ID. A prévia não compõe a receita comercial. A identificação comercial definitiva do canal ainda depende de integração e migração próprias.

Catálogo e prévia XML exigem desenvolvimento habilitado, clone local emporio_pdv_app_dev e transação de leitura verificada. O cenário financeiro é isolado em emporio_delivery_finance_dev e os pedidos ficam em emporio_delivery_dev. A prévia fiscal foi adiada para revisão antes de qualquer emissão real. O teste de impressão física segue suspenso. Não há autorização para implantação nas lojas.

## Proteção das configurações antes de atualizar lojas

Antes de qualquer pull, merge ou implantação em produção, fazer backup protegido e verificado de .env e .env.local de cada loja fora do checkout ou migrar para configuração local equivalente. Esta revisão deixa de rastrear esses arquivos e uma atualização pode removê-los. Confirmar que é possível restaurar cada configuração, conferir permissões e validar os destinos antes de iniciar o PDV. Nunca substituir a configuração de loja pelos exemplos de desenvolvimento.

Os exemplos mantêm as integrações desligadas. Para testes, fornecer segredos somente no ambiente da sessão local, sem variáveis VITE para segredos. A remoção do índice não apaga versões antigas nem os valores presentes no diff de exclusão. Tratar credenciais anteriores como potencialmente expostas. Planejar rotação e revisar acesso ao histórico com autorização separada.

## Escopo instalado no worktree de testes

A rota `server/routes/api/delivery/xml-check.post.ts` usa o gerador em memória e passa o resultado para `server/lib/delivery-xml-check.mjs`. A resposta separa os cálculos de `delivery_precheck`. A prévia mantém a emissão desabilitada em todos os cenários. O conferidor lê a estrutura produzida pelo gerador local. Não valida dígitos de documentos, XSD, identidade ou enquadramento tributário. Não devolve identificador ou endereço do destinatário.

A conferência sinaliza ausência de CPF, CNPJ ou idEstrangeiro em dest e campos de enderDest. A lista de campos é um diagnóstico técnico inicial. O endereço do pedido pode existir sem ter sido incluído no XML. O gerador de balcão (`server/lib/nfce/generator.ts`, linhas 345–371, 394 e 445) usa destinatário opcional, indPres 1 e modFrete 9. Não copiar esses códigos como regra de Delivery.

Testes sem rede ou banco: `node --test scripts/delivery-channel-metrics.test.mjs scripts/delivery-check-target.test.mjs scripts/delivery-xml-check.test.mjs`.

## Mapa do PDV em 3fbccff9

- `server/routes/api/nfce/emitir.post.ts`, linhas 31–46 e 165–190. Consulta documentos por venda e pendências recentes. Grava o envio em nfce.xml_envio, o retorno processado em nfce.xml_retorno e espelha o resultado em sales.xml_content e metadados. As duas gravações são chamadas separadas. A janela de cinco minutos não resolve concorrência ou resposta perdida.
- `server/routes/api/nfce.get.ts` lista autorizadas com vínculo a sales e fallback para xml_envio. O fallback não comprova autorização. A listagem futura deve exigir retorno processado e protocolo compatíveis, com metadados apenas.
- `server/routes/api/nfce/xml/[id].get.ts` e `pdf/[id].get.ts` leem xml_retorno. `server/routes/api/fiscal/xml-export.get.ts` inclui autorizadas e canceladas de NF-e e NFC-e. Separar a opção “somente autorizadas” da exportação contábil que inclui cancelamentos.
- `src/pages/AdminXmls.tsx` reúne /api/nfce e /api/nfe, downloads, PDF e exportação por intervalo. A aba Faturamento (linhas 486–499) ainda mostra aviso de implantação.

## Patch futuro, sem migração nesta etapa

1. Identificar a venda canônica em sales pelo estabelecimento, canal, origem e ID externo. Criar índice único parcial para Delivery após auditar duplicatas. Canal explícito balcão ou Delivery, sem inferir pelo frete ou motoboy. Não usar IDs do financeiro fictício como IDs de vendas reais.
2. Reaproveitar a emissão do PDV com dados recalculados no servidor. Exigir dados fiscais validados e regras homologadas antes de reservar número. Em transação curta, bloquear a venda, verificar ambiente, emitente, modelo e vínculo, reservar uma única tentativa com chave e resumo imutável dos dados. Proteger por unicidade de chave e de emitente, ambiente, modelo, série e número. Restringir a uma tentativa ativa ou autorizada por venda e modelo. Cancelamentos exigem decisão explícita, sem reemissão automática.
3. Antes de qualquer envio futuro, persistir a tentativa e seu estado. Duplo clique ou concorrência recuperam a mesma tentativa. Dados divergentes exigem revisão. Em timeout, resposta incompleta ou falha de gravação, manter estado incerto e bloquear nova numeração e reenvio. Consultar a mesma chave e recibo no ambiente de origem em procedimento futuro autorizado. Não tratar como rejeição nem reenfileirar automaticamente. Conciliar fila técnica e tentativa antes de liberar qualquer nova ação.
4. Confirmar correspondência entre chave, ambiente, emitente, protocolo e retorno autorizado. Na mesma transação, finalizar nfce e atualizar o espelho da venda. Se falhar, reconciliar a tentativa antes de repetir apenas a gravação local. O acervo é o atual do PDV. Não criar repositório de XMLs Delivery.
5. Levar canal e filtros de estabelecimento, período, ambiente, modelo e status às consultas, PDF, ZIP e faturamento da Central. Isolar homologação e simulações. Consolidar uma vez por documento fiscal e conciliar por venda, evitando somar espelhos ou documentos substituídos. Definir competência e cancelamentos com a contabilidade.
6. Critérios de aceite futuros com respostas simuladas: corrida de duas solicitações, retorno perdido, processo interrompido após autorização, falha entre gravações, rejeição definitiva e cancelamento. Conferir um único documento no acervo, XML e PDF pelo mesmo ID, exportação filtrada e total sem duplicação.

## Decisões antes de homologar

Confirmar com a contabilidade o modelo por operação, identificação e endereço exigidos, tratamento de documento estrangeiro, indicador de presença para site próprio, responsabilidade pela contratação e pagamento dos motoboys autônomos, modalidade e tratamento da taxa de entrega, momento de emissão, recusa, cancelamento e competência. A rotina atual do caixa não define essas regras. O site hoje não coleta documento fiscal. Planejar coleta mínima, acesso restrito e retenção antes de mudar qualquer loja. Validar esquema e regras vigentes em etapa separada.
