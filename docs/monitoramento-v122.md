# Monitoramento de reservas e conciliação • V122

Em 02/12/2026 venceu o boleto de R$ 27,22. A expiração da reserva e a falha do pagamento foram registradas em 08/12 às 13h36, horário de Brasília. A diferença de aproximadamente 5 dias e 13h36 é entre o vencimento do boleto e os eventos. Sem o prazo original da reserva confirmado e os logs do período, não é possível atribuir a causa à API ou ao banco.

A rotina de reservas passa a isolar erros por transação. Uma cota com erro continua sujeita à verificação no ciclo seguinte se ainda estiver reservada e vencida. Cada nova expiração auditada inclui o prazo de reserva lido no início do lote e o atraso em segundos. O cálculo usa o prazo da reserva, que pode diferir do vencimento do boleto. As regras de baixa e os prazos permanecem iguais.

## Como validar após publicar a API e o painel

1. Abra Pendências com perfil administrativo. Em Rotinas automáticas, observe os horários de Brasília. Na primeira instalação, aguarde os primeiros ciclos de reservas (1 minuto) e conciliação (3 minutos) e clique em Atualizar.
2. Verifique se os horários avançam. Um ciclo em dia indica execução sem erro reportado, sem garantir que todos os pagamentos foram conciliados. A janela de dez dias e o limite de 200 cobranças por provedor continuam vigentes.
3. Se o alerta aparecer, confira os logs da API no Coolify, a conexão ao banco e o estado do provedor. Em caso de pagamento duvidoso, verifique a transação original antes de qualquer ação manual. Não gere outra cobrança para testar em produção.
4. O monitor indica atraso após dois intervalos mais 30 segundos sem conclusão. A tela atualiza a cada cinco minutos enquanto visível, ao voltar à aba ou por atualização manual. Os avisos são internos. Para detectar indisponibilidade total da API, é preciso monitoramento externo.

Não há migração. As chaves monitor.reservas e monitor.conciliacao e suas variantes .ok na tabela configuracoes_sistema guardam o último resultado e o último sucesso. Não há reconstrução retroativa. O controle de sobreposição funciona por processo. As condições transacionais continuam protegendo a baixa da reserva. Para reverter, publique a versão anterior da API e do painel. As novas chaves podem permanecer no banco.
