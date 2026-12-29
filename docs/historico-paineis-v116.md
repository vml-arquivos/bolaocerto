# V116 — Histórico e visualização de painéis

## Uso da conta principal

Em Administração → Histórico, escolha o período no horário de Brasília. Pesquise pela pessoa, código BL, UUID, transação, método, entidade ou evento. Combine os filtros. Para acompanhar uma cobrança desde a criação, deixe o status em branco. Em Recebimentos, Histórico do pagamento abre a consulta pelo UUID completo. A coluna de situação no evento vem do registro original. O pagamento atual e os vínculos refletem o cadastro consultado agora, inclusive em caso de transferência de venda. Sistema / sem ator indica ausência de responsável identificado no registro.

Em Administração → Visualizar painéis, selecione a área, pesquise e escolha uma conta ativa. As consultas agrupam dados de cliente, conta, vendas por referência, comissões, carteira, contratos, grupos, bolões criados e lotérica por operador. Para a equipe, o botão de visualização abre o painel no modo de leitura já existente. Para as demais áreas, a apresentação é própria do super admin. Não há login na conta de terceiros. Para lotéricas com o mesmo operador a consulta abrange as parceiras vinculadas a esse operador. O evento painel.consultado identifica o alvo, a página e quem consultou.

## Alcance e operação

O histórico existente permanece no banco. A API mascara campos sensíveis conhecidos nas respostas. Conteúdo livre de registros antigos pode conter informações pessoais. Evite divulgar capturas de tela. O acesso depende do administrador principal definido por ADMIN_BOOTSTRAP_EMAIL. Permissões de histórico delegadas anteriormente deixam de valer. Nenhuma nova variável ou migration é necessária.

O registro de negócio continua independente do registro técnico. Depois da publicação, respostas finalizadas de POST, PATCH, PUT e DELETE autenticados que chegam ao interceptor geram um registro técnico assíncrono com método, padrão de rota, código HTTP e duração. O resultado HTTP não comprova liquidação financeira. A captura técnica pode falhar sem interromper a operação e gera aviso no servidor. Não cobre toda leitura, bloqueios anteriores ao interceptor, processos externos ou operações passadas nunca registradas. Acompanhe o crescimento de auditoria_eventos e o tempo de pesquisa.

## Validação de publicação

1. Confirme backup recuperável, publique API e web juntas pelo Coolify após o push manual e confira o estado saudável.
2. Com a conta principal, abra uma cobrança conhecida em Recebimentos. Verifique nome, UUID, cota, código BL, valor e sequência de eventos. Teste o período de um dia e a limpeza dos filtros.
3. Confira uma conta por área em Visualizar painéis e confirme o registro painel.consultado. Use a opção de voltar no modo de visualização da equipe.
4. Com um administrador de teste sem acesso principal, confirme a ausência das duas opções e a recusa das consultas. Em caso de falha retorne à imagem anterior e revise permissões delegadas de histórico que a versão anterior possa voltar a aceitar.
