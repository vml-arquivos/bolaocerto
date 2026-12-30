# Bolão Livre | Auditoria de produção e correções V121

**29 de dezembro de 2026 · Horário de Brasília**

A publicação observada no Coolify foi a revisão 025a5f7, com a descrição “fichas pdf”. A entrega V121 foi preparada e testada localmente a partir do repositório V120 disponível. A equivalência integral entre esse repositório e o commit publicado não foi verificada. O deploy desta entrega ainda não foi feito.

## Decisões prioritárias

| Prioridade | Evidência em produção | Ação recomendada |
|---|---|---|
| Imediata | BL-1EDFD4BE-8A2D, Mega-Sena 3085, encerrado com 3 cotas pagas e R$ 28,80. A ficha não confirma o registro. A análise anterior identificou comprovante vinculado. | Conferir bilhete, concurso, dezenas, data e comprovante com a lotérica. Registrar o resultado da conferência. Evitar nova aposta ou confirmação automática. |
| Alta | 14 dos 15 bolões carregados com alerta de horário. No 3085 aparecem sorteio à meia-noite e limite às 19h do mesmo dia. | Verificar se a origem informa somente a data. Comparar hora efetiva, conversão para Brasília e horário limite antes de ajustar. Evitar corrigir em lote sem a fonte oficial. |
| Alta | Dois boletos com status de falha, R$ 63,22 em valor nominal e nenhum recebimento confirmado nessa seleção. | Conferir o extrato do provedor, os eventos de baixa e a execução das rotinas de expiração e conciliação. Evitar reemissão ou baixa manual com base apenas no status. |
| Alta | 5 bolões sinalizados em Notas fiscais. | Distinguir nota ausente, erro de emissão e eventual dispensa. Verificar o retorno municipal antes de reenviar. |
| Operacional | 45 tarefas no painel, das quais 13 da conta conectada em 4 bolões. A única urgência era de outra pessoa. | Usar a faixa de urgências da V121 para verificar a equipe inteira mesmo quando o filtro pessoal estiver ativo. |

Os números são uma fotografia da consulta. Um bolão pode gerar várias tarefas. O indicador Conferir pagamentos exibiu zero divergências entre cotas e pagamentos, o que não substitui a conciliação bancária.

## Boletos e cotas

O relatório Pagamentos foi filtrado por boleto de 01/11/2026 até 29/12/2026. A prévia apresentou duas linhas.

| Criação | Valor nominal | Status no sistema | Evidência |
|---|---:|---|---|
| 23/11 às 17h44 | R$ 36,00 | Falhou | A causa individual não foi confirmada. |
| 30/11 às 21h20 | R$ 27,22 | Falhou | A reserva tinha prazo até 02/12 às 23h59. Em 08/12 às 13h36, o histórico registra expiração da reserva e falha do pagamento no mesmo segundo. |

No segundo caso, há um intervalo superior a cinco dias entre o prazo e o evento de expiração. O código prevê verificação de reservas a cada minuto e conciliação a cada três minutos. A rotina consulta até 200 pagamentos por provedor criados nos dez dias anteriores. Essa configuração não comprova que os processos estavam executando no período. A causa do atraso permanece aberta.

**Como investigar** — Em Relatórios, selecione Pagamentos, Forma e boleto. Em Recebimentos, procure o ID da transação. A conta principal pode abrir Histórico do pagamento. Confira vencimento, situação da cota, cronologia de eventos, extrato e logs das rotinas no intervalo. O vencimento de uma reserva não comprova rejeição bancária.

## Correções incluídas na V121

- Recebimentos ganhou filtro por forma de pagamento aplicado antes da paginação, inclusive no resumo e na contagem.
- Detalhes da venda mostram vencimento, provedor, prazo e expiração registrada, quando disponíveis. A indicação de reserva expirada depende de evento da própria cota. Falhas sem evidência continuam sinalizadas para conferência.
- O relatório de pagamentos separa valor das cobranças e valor confirmado. O PDF inclui uma seção de boletos quando há registros. Excel e CSV incluem os campos operacionais.
- O checkout apresenta instruções próprias para boleto. Quando o prazo termina, a cota fica indisponível ou faltam os dados para pagar, a tela orienta a consultar a situação e evita oferecer novamente os códigos de pagamento. Uma eventual confirmação continua sendo consultada.
- A tela de pendências mantém a urgência coletiva visível mesmo ao filtrar tarefas pessoais. O atalho limpa os filtros e mostra as urgências da equipe.
- O teste HTTP administrativo passou a incluir a dependência de transferência de vendas que faltava no módulo de teste. A validação de métodos aceita boleto e rejeita valores desconhecidos.

Nenhuma regra de liquidação, baixa, cálculo de comissão, geração de dezenas ou emissão bancária foi modificada. A alteração no endpoint de consulta de pagamento acrescenta o estado da cota do próprio comprador. Não há nova migração.

## Cobertura em produção

Foram abertas 37 telas e abas administrativas na sessão autorizada. A navegação verificou o carregamento e os títulos de cada tela. A profundidade dos testes variou. As verificações em outras contas usaram o modo de leitura da conta principal.

| Grupo | Telas abertas |
|---|---|
| Início e relatórios | Resumo, Pendências, Relatórios |
| Jogos e vendas | Concursos, Bolões, Jogos e apostas, Cotas vendidas, Acompanhar bolão |
| Pessoas | Clientes, Afiliados, Contratos, Ranking, Grupos, Depoimentos |
| Financeiro | Painel financeiro, Recebimentos, Comissões, Pagar comissões, Notas fiscais, Carteira, Cupons |
| Operação | Para fazer, Comprovantes, Lotéricas, Mensagens para clientes |
| Administração | Página inicial, Blog e SEO, Equipe e acessos, Documentos, Funil, Conexões, Histórico, Visualizar painéis, Configurações |
| Integrações | Nota fiscal, Pagamentos, Sorteios da CAIXA |

**Fluxos exercitados**

- Fichas de cliente, afiliado e administrador com abertura da prévia do PDF. Não foi enviada impressão física.
- Consulta de bolões urgentes, abertura da ficha do 3085 e filtro do maior acerto. Um dos quatro jogos apresentou duas dezenas coincidentes. Esse dado não determina premiação.
- Abertura do Banco de números e verificação dos controles de geração e armazenamento. Não foram gravados jogos em produção.
- Detalhes de boleto, filtro por data e forma, prévia do relatório e consulta ao histórico pela transação.
- Consulta de cotas do cliente, vendas e comissões de afiliado, carteira, contratos, grupos e bolões criados. Algumas contas consultadas não tinham registros na área selecionada.
- Entrada na visão de operação e retorno à conta principal. O seletor de lotérica não ofereceu conta elegível. A página administrativa de lotéricas pôde ser aberta.

O modo de consulta registra acessos no histórico. Não foram efetuados pagamentos, baixas, estornos, reservas, apostas, emissão fiscal, exclusões, disparos ou mudanças de permissão em produção.

## Evidência local

| Verificação | Resultado |
|---|---|
| API | 1.108 testes aprovados em 112 suítes |
| Web | 124 testes aprovados |
| Contratos HTTP e inicialização | 23 testes aprovados em 5 suítes, com serviços simulados |
| Total | 1.255 testes aprovados |
| Compilação | API e web aprovadas. As 27 páginas estáticas foram geradas. |
| Worker e aplicativo móvel | Verificação TypeScript aprovada. Os scripts de teste desses dois pacotes não executam testes funcionais. |
| Simulação adicional | Filtro pessoal e alerta coletivo, boleto disponível, vencido, reserva cancelada e confirmação posterior |
| Arquivos | Testes de prévia e geração PDF, XLSX e CSV. Conferência textual de PDF com dados fictícios, R$ 27,22 cobrados e R$ 0,00 recebidos. |

A suíte inclui 108 testes do módulo de pagamentos, 177 de bolões, 22 de cotas, 43 de relatórios e 107 de administração. Esses números já estão incluídos no total. Os testes não certificam ausência de regressões. Não houve homologação externa do banco, emissão de boleto real, liquidação, uso de impressora ou teste em aparelho físico.

## Publicação e próximos controles

1. Comparar o ZIP com a árvore do commit publicado, preservando alterações feitas fora da cópia V120. Fazer o commit e push manuais. Publicar a aplicação bolaolivre pelo Coolify e aguardar estado saudável.
2. Repetir o filtro de novembro e dezembro. Verificar se o boleto de R$ 27,22 conserva o status original e exibe a expiração registrada. Conferir o valor recebido em cada formato.
3. Em homologação, emitir um boleto de teste, simular webhook duplicado, pagamento no último dia, confirmação tardia, vaga já ocupada, estorno e indisponibilidade do provedor. Confirmar uma única baixa e conservação do saldo de cotas.
4. Medir a última execução bem-sucedida das rotinas de expiração e conciliação e alertar quando o atraso exceder dois ciclos. Monitorar separadamente pendências antigas fora da janela de dez dias.
5. Se a implantação falhar, restaurar a imagem anterior no Coolify e repetir os testes de consulta. Preservar os registros financeiros e o histórico.
