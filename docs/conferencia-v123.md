# V123 • Conferência de bolões

## Revisão dos horários

No painel de Pendências e no controle de bolões, filtre por Hora a confirmar ou Conflito de horários. Na ficha, confira a data em Brasília e compare com a publicação oficial do concurso. A função parseCaixaDate usa meia-noite quando recebe apenas uma data brasileira. O banco legado não distingue esse caso de um horário explicitamente informado como meia-noite.

A V123 marca como incerta a meia-noite de Brasília em concursos comuns importados de caixa ou fallback. Um limite em dia posterior continua em conflito. Horários manuais e especiais mantêm a comparação original. As projeções aparecem como previsão. A classificação é informativa. Não muda corte de vendas, notificações, relatórios exportados ou horários gravados.

## Conferência de comprovantes

Em Pendências, Comprovante restrito identifica bolões com cota paga, anexo geral de aposta e nenhuma dessas evidências visível aos participantes. Um link externo não garante o acesso ao anexo. Abra a ficha e verifique titularidade, concurso, modalidade, data e informações privadas antes de qualquer decisão de compartilhamento. A visibilidade dos documentos e o registro continuam sob controle da equipe autorizada.

Abra Conferir dezenas do bilhete na ficha e cole só os números, um jogo por linha. A comparação considera repetições de jogos e ignora a ordem das dezenas. Os números ficam na tela. As listas de divergências mostram até 20 referências por categoria. A ferramenta compara combinações cadastradas, sem validar autenticidade, premiação, campos auxiliares ou registro na lotérica. Disponível para Mega-Sena, Lotofácil, Quina, Lotomania, Dupla Sena, Timemania e Dia de Sorte. Super Sete exige ordem por coluna e fica fora desta comparação.

## Implantação

Publicar API e web juntas pelo Coolify após o push. Sem migração, variáveis adicionais ou alteração de permissões. Revalidar os totais por categoria, a ficha do concurso 3085 e as rotinas da V122. A quantidade de pendências pode aumentar com a detecção de anexos restritos. Em caso de problema, a versão anterior pode ser republicada sem reversão de banco.
