# V128 • Mega da Virada 3100

A [CAIXA Notícias de 03/11/2026](https://caixanoticias.caixa.gov.br/Paginas/Not%C3%ADcias/2026/11-NOVEMBRO/Premio-da-Mega-da-Virada-2026-deve-ultrapassar-R-1-bilhao.aspx) informa encerramento das apostas às 22h de 31/12/2026 e sorteio às 11h de 01/01/2027, no horário de Brasília.

O sistema aplica o corte operacional no último dia de apostas, respeitando um limite anterior já salvo e o teto oficial. Com corte local de 19h, o prazo interno fica em 31/12/2026 às 19h. Confira também o funcionamento da lotérica responsável. O prazo para registrar bilhetes pode exigir encerrar as vendas mais cedo.

## Publicação e conferência

1. Publicar o pacote completo e conferir a saúde do contêiner. Sem migração de esquema.
2. Recarregar Concursos → Integridade dos concursos. Descartar prévias da versão anterior. A nova proteção das vendas considera a data de fechamento mesmo antes da revisão de um cadastro da Mega da Virada marcado como especial com dia correto.
3. Conferir os 12 bolões identificados em produção. Revisar janelas e reservas que ultrapassem o prazo. O painel impede a confirmação com conflitos.
4. Conferir o comunicado oficial vigente e a correspondência entre modalidade, número, dia, hora e limite. Somente o superadmin pode registrar a confirmação e a referência. O deploy não aplica a prévia ao banco.
5. Confirmar o histórico de auditoria e os prazos da vitrine e da lotérica. Verificar comprovantes e registro de cada bolão. O ajuste de calendário não registra apostas nem comprova participação.
6. Revisar separadamente outros concursos sem hora confirmada. A exceção de encerramento na véspera se aplica a esta edição da Mega da Virada.
