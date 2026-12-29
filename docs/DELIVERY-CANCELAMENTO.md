# Cancelamento operacional local do Delivery

## Escopo e autorização

A Central em /delivery oferece a administrador e gerente a ação Cancelar pedido em um laboratório migrado. O operador informa o motivo (3 a 300 caracteres), confirma que verificou recebimento, venda, repasse e documento, e clica em Confirmar cancelamento. O filtro Cancelado mostra os encerrados recentes, com motivo, ID do operador autenticado e data de Boa Vista. A consulta traz até cem encerrados. Os registros anteriores permanecem no banco.

A rota POST /api/delivery/integration-test, ação cancel-order, reutiliza a autenticação e a proteção local de homologação. O servidor rejeita identidade fornecida pelo navegador. O comando usa a revisão lida do PostgreSQL, bloqueia o pedido e as tarefas de impressão e grava o evento em uma única transação. A primeira confirmação prevalece. Uma consulta repetida não substitui o evento nem o motivo. Se a revisão mudou antes do bloqueio, atualizar e revisar antes de decidir.

O script scripts/homolog/V005_1__delivery_cancel.sql exige cluster descartável, porta explicitamente habilitada, diretório de fixture, banco, usuário e loopback. Não foi instalado em 8080, que continua usando o banco anterior. A ação fica indisponível sem a função de laboratório. Somente pedidos sintéticos de Aparecida são elegíveis. Os pedidos 101, 911 e os dois cenários financeiros anteriores são protegidos.

## Efeitos

- Novo, em preparação, pronto e em entrega podem ser cancelados com pagamento pendente e sem acerto, venda, integração, repasse ou documento. A situação local passa a cancelled. O registro original e os itens permanecem. A auditoria guarda estado anterior, situação informada pela origem, pagamento, situação das vias, momento, operador e papel. Não há contato externo.
- O serviço de impressão já exclui cancelados da seleção e da reivindicação. A tarefa pendente recebe blocked_at e aparece bloqueada sem consumir tentativa. Uma impressão já reivindicada pode terminar como enviada ou incerta. As vias não são recuperadas do spooler. Conferir fisicamente cozinha e motoboy. Não há reimpressão nem simulação de estorno.
- O resumo exclui cancelados dos totais. Os lançamentos comerciais existentes exigem entrega e acerto. O cancelamento não altera pagamento, estoque, sangria, caixa, fiscal ou vendas. O pedido em rota deixa pendente a decisão sobre a taxa. Não há pagamento automático.
- Pedido entregue ou com acerto exige revisão no caixa. Venda ou vínculo incerto exige verificar loja e ID externo e reconciliar antes de usar o fluxo autorizado de cancelamento do PDV. Documento exige revisão na Central Fiscal. Pagamento recebido exige decisão do responsável pelo recebimento. Não marcar como reembolsado. Uma atualização de pagamento posterior fica visível sem reabrir o pedido.

## Validação e limites

No PowerShell do worktree, com PostgreSQL 18, Chrome e 8185 livre, executar em sessão de teste

`$env:TEST_ORDER_CANCEL='1'; $env:TEST_CANCEL_BROWSER='1'; node --test --test-name-pattern='HTTP local' scripts/delivery-panel.integration.test.mjs`

O Chrome headless usa a tela real /delivery em 8185 com sessão sintética. O backend de laboratório encaminha somente o cancelamento do pedido criado pelo teste ao middleware, proxy e handler isolados. Não aciona impressora, e-mail, reembolso ou SEFAZ. O teste exercita concorrência, permissões, origem remota, produção, preservação do histórico, pagamento tardio e não contabilização.

Antes de qualquer piloto, mapear os campos sintéticos de evidência para os produtores reais e validar o esquema e as permissões. A ponte atual importa uma vez e ignora duplicatas. Não prova sincronização posterior. A revisão humana continua necessária. Não liberar cancelamento se a integração comercial puder começar sem a trava e o registro de intenção na origem. Confirmar com Tom quando uma saída para entrega gera taxa devida e qual o procedimento autorizado de reembolso por meio de pagamento.
