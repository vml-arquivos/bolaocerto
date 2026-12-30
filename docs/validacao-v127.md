# V127 • Datas, sorteios e prazos

A atualização não exige migração de banco nem executa correção em massa dos registros anteriores. Publique API, worker e web a partir do mesmo commit com o pacote compartilhado atualizado.

## Operação

- Em **Concursos → Integridade dos concursos**, o superadmin pode revisar um concurso ativo elegível cuja importação trouxe apenas a data. Consulte a fonte oficial, informe a hora de Brasília, abra a prévia e confira o dia e os prazos. Registre a referência e confirme somente se os dados coincidirem. Uma prévia desatualizada precisa ser refeita.
- Se houver conflito com reservas ou janelas de venda, revise os vínculos antes de aplicar. Sem confirmação da fonte, mantenha a indicação de horário pendente. A ausência de hora não suspende por si só as vendas dentro do corte configurado. Confira antecipadamente os concursos com horários excepcionais.
- A revisão manual considera o menor limite entre o prazo vigente, o corte da modalidade e uma hora antes do sorteio. Essa antecedência é uma regra interna de segurança. Na importação de horário conhecido, um corte que atingiria ou ultrapassaria o sorteio é antecipado em uma hora em relação ao sorteio. Um limite anterior válido pode ser mantido.
- No mesmo dia, uma importação sem hora preserva o horário já confirmado. Previsões não confirmam horários. A sincronização desconsidera sequências inválidas e protege o próximo concurso quando já tem resultado.
- A listagem administrativa deixou de acionar a recuperação de festas. Na sincronização, a recuperação de uma festa marcada como apurada exige ausência de resultado e prazo futuro. Não exclui resultados.
- Vendas respeitam o início e o menor prazo aplicável. No instante do encerramento, novas reservas ficam bloqueadas. A expiração da reserva pode ocorrer antes do vencimento bancário. Não oriente o cliente a pagar uma cobrança sem reserva válida. Confira recebimentos sem cota na gestão de pagamentos.

## Validação local

Foram executados 1.160 testes de API, 24 de integração com dependências simuladas e 144 da interface. Compilação do pacote compartilhado, API, worker e build de produção da web. Repetição de 17 testes de calendário em Asia/Tokyo. Verificação adicional de 1.096 dias de 2026 a 2028, em quatro cenários por dia e três fusos, incluindo 29/02/2028. Os testes locais não usam o banco de produção nem efetuam cobranças bancárias reais.

## Conferência após publicação

1. No Coolify, confirme a revisão dos três serviços e verifique os logs de sincronização.
2. Consulte os concursos com horário pendente e compare cada registro com a fonte oficial. Verifique também a tela da lotérica e a ficha de impressão.
3. Em homologação, edite um bolão com fim antecipado e confira se o horário permanece. Teste a reserva antes, no instante e depois do corte. Simule vencimento de PIX e boleto e retorno tardio do provedor.
4. Verifique os registros de auditoria e a restrição do ajuste ao superadmin. Confira se um concurso apurado permanece inalterado ao abrir a lista.
5. Em caso de divergência, suspenda novas vendas do bolão afetado e confira os dados antes de qualquer reabertura. Se for necessário reverter o código, restaure a versão anterior dos três serviços e confira separadamente ajustes já gravados.
