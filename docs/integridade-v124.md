# Integridade dos concursos • V124

## O que mudou

A tela Concursos, na aba Em aberto, considera concursos especiais e comuns no resumo de cada modalidade. O primeiro é o de fechamento mais próximo. O quadro Integridade dos concursos lê todos os concursos com status aberto, inclusive os que já atingiram o limite. A contagem é por concurso, mesmo quando há vários bolões vinculados. Ela não segue a paginação nem os filtros da tabela. A tela de Pendências continua contando cada tarefa por bolão, inclusive em bolões fechados.

A API e o serviço de sincronização preservam a hora e o limite de uma festa já cadastrada ao importar o mesmo dia de Brasília como concurso atual ou próximo. A regra não impede uma alteração do dia na origem. Não há reconstrução histórica automática.

## Conferência de uma edição especial

1. Abra Concursos e expanda Integridade dos concursos. Verifique a modalidade, o número, a data, a quantidade de bolões e o limite vigente.
2. Use Ver prévia do ajuste. A proposta depende de uma edição especial com número definido, sem resultado, cadastrada à meia-noite, com limite incompatível e data correspondente a uma entrada confirmada no calendário interno. A prévia não consulta o site da CAIXA em tempo real. Se a data, o concurso, a hora ou a referência estiverem incorretos, feche a prévia sem aplicar.
3. Compare com o comunicado oficial vigente. O novo limite segue a regra existente de festas, o mais cedo entre o horário de corte configurado e uma hora antes do sorteio. A ferramenta não estende o prazo nem reabre vendas. Reservas com vencimento posterior ao novo limite ou sem vencimento e janelas incompatíveis de bolões abertos ou em rascunho bloqueiam a atualização.
4. Somente o superadmin em sessão própria pode registrar a referência e confirmar. A mudança vale para todos os bolões vinculados ao concurso. A operação revalida a proposta no servidor. Horários e evento de auditoria são gravados na mesma transação. Não há baixa de pagamentos, alteração de cotas ou liberação de comprovantes.
5. No Histórico do superadmin, procure o evento concurso.horario.revisado ou o número do concurso. Compare os dados anteriores e posteriores. Atualize Pendências e confira os bolões vinculados.

## Publicação

Sem migração e sem variáveis novas. Compile o pacote compartilhado antes da API e do worker. Após o push, publique os serviços correspondentes no Coolify e confirme a revisão em execução. Valide o resumo e abra a prévia sem gravar. Um retorno à versão anterior do código não desfaz ajustes de horários já confirmados. A versão anterior do worker pode voltar a sobrescrever horários de festas.
