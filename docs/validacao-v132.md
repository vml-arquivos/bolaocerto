# V132 · Gestão financeira e fiscal

## Onde encontrar

- Resumo traz vendas, entradas registradas, dívidas das vendas do período, gráficos diários e os últimos 30 movimentos. Clique em um movimento para localizar a cota se tiver acesso. Os blocos financeiros consultam o servidor a cada quatro segundos enquanto a aba estiver visível. Outros indicadores seguem seus próprios intervalos. Horários de Brasília. O painel de integrações passou para Configurações.
- Gestão financeira e fiscal reúne atalhos para a Central de contas, notas, carteiras, recibos, relatórios e PDFs. As permissões continuam valendo. As rotas antigas de Cotas e Relatórios permanecem disponíveis.
- Bolões → Gerir cotas abre as vendas do bolão. Na ficha de participantes, Gerir cota leva à venda específica. Em Cotas, busque por nome, e-mail, código BL ou identificador. Gerir conta abre o detalhe, documentos, anexos e ações da venda.
- Cancelar uma nota fiscal não cancela a cota. O cancelamento de boleto depende da confirmação da Cora e mantém a venda e a dívida até outra ação. O recibo de crédito atesta a venda, sem comprovar depósito bancário.

## Crédito BL

O titular é a pessoa escolhida, vinculada ao CPF e ao ID da conta. Se a conta usa o nome padrão de administrador, preencha o nome real na prévia. Para corrigir uma venda antiga, abra Gerir conta → Editar nome ou vencimento. Confira a identidade do titular antes de alterar. O sistema não transfere a cota a outro CPF nem inventa um nome. Uma correção da cota não renomeia o perfil de login.

A venda fica confirmada com crédito interno. Entra uma única vez no financeiro e no relatório normal. Uma compra de R$ 60 com saldo anterior de R$ 10 deixa saldo líquido de −R$ 50 e dívida de R$ 60. A quitação recompõe o saldo anterior. Créditos avulsos não liquidam dívidas. A restrição de novas compras vale até a baixa integral, inclusive para a conta principal. Os indicadores de entradas usam pagamentos externos confirmados e quitações. Não representam um extrato bancário.

Só a conta principal pode editar a venda a prazo, emitir boleto, registrar o recebimento, cancelar, excluir ou estornar. É preciso autorização do titular. A emissão pela Cora é uma ação separada e depende da configuração existente. Em caso de resposta incerta, confira o banco antes de retomar a emissão com a mesma chave. A baixa por boleto depende do valor integral confirmado pelo provedor. A baixa manual exige recebimento externo prévio.

Antes do corte e do registro, cancelar reverte venda, dívida e estoque. Excluir também retira a venda das listas operacionais e mantém o histórico. Vendas liquidadas exigem confirmação da devolução externa para registrar o estorno. O sistema não envia Pix. Ações são bloqueadas quando há documentos ou condições incompatíveis, inclusive envio à lotérica, sorteio ou nota ativa. A emissão fiscal e o cancelamento de nota continuam nos fluxos fiscais existentes.

## Implantação

O pacote substitui a V131. A inicialização de produção executa prisma migrate deploy. A migração 20261230000132_credito_bl confirma as vendas manuais a prazo abertas da V131 e cria um débito por pagamento na carteira correspondente. Preserva vendas quitadas, reservas e cobranças comuns. O nome real de registros genéricos exige conferência do operador. A mudança pode tornar saldos negativos e incluir vendas antigas na fila de notas fiscais.

Antes da publicação, faça backup de banco e confira as vendas a prazo existentes e a configuração fiscal. Evite lançamentos durante a transição. Após a publicação, confira saldos, titulares, estoque e relatórios. A volta apenas da imagem antiga não desfaz os lançamentos. Em caso de falha, suspenda as operações a prazo e reconcilie o banco antes de reverter.

## Verificação local

- API compilada, testes unitários e de integração, testes da interface e build de produção.
- Teste isolado em PostgreSQL com registros fictícios, confirmação concorrente, edição com versão antiga, estorno sem crédito duplo, migração idempotente, boleto simulado, cancelamento bancário simulado, dashboard e busca.
- Para repetir o cenário de banco, use uma base descartável local vazia bl_v132_test, sem parâmetros na URL. Compile a API e prepare o schema nessa base com prisma db push. Na pasta apps/api, execute NODE_ENV=test RUN_ISOLATED_CREDIT_TEST=1 node test/credit-wallet-isolated.cjs com DATABASE_URL apontando exclusivamente para essa base.
- Verificação de interface em navegador local com dados simulados. Nenhum boleto real, estorno, emissão fiscal, aposta ou movimentação em produção integrou os testes.
