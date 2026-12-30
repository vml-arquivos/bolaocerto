# Bolão Livre • Supervisão, conferência e novos serviços

## O que a V125 entrega

Em **Visualizar painéis**, na conta principal de superadmin, procure a pessoa ou a lotérica, abra o resumo e escolha **Ver como cotista**, **Ver como afiliado** ou **Ver como lotérica**. O painel abre em outra aba com as páginas originais. Uma faixa identifica o perfil e permite voltar. O resumo administrativo continua disponível.

Cada abertura válida registra o responsável, a conta e a área em `painel.visualizacao.aberta`. O passe dura dez minutos, fica na memória da aba e exige a sessão administrativa válida. A API verifica o papel do administrador, a situação da conta, a versão da sessão do alvo e o vínculo a cada consulta protegida. A lotérica precisa de uma conta operacional vinculada a exatamente uma lotérica ativa. Em caso de ambiguidade, confira os vínculos antes de consultar.

O objetivo é reproduzir a consulta do usuário. Ações de escrita, links externos e rotinas de dispositivo têm restrições. O modo de supervisão evita marcar mensagens e jogos como vistos ou gerar grupo, contrato e código de indicação. Isso pode deixar uma área vazia até o primeiro acesso normal do usuário. Tema, tamanho de tela, permissões do aparelho e dados locais podem variar. O histórico de abertura não registra cada clique. Limite a consulta aos dados necessários para o atendimento.

Em **Pendências → Assistente de pendências**, pergunte “Minhas urgentes”, “Sem registro #3100” ou “Comprovantes restritos”. O assistente aplica regras locais aos dados carregados. Mostra a interpretação, a hora da base, os totais e até cinco tarefas com orientação. A busca inclui itens de teste e arquivados, identificados na tela. Confira o escopo exibido antes de agir. Use o código do bolão para distinguir grupos do mesmo concurso. Um bolão com três problemas conta como três tarefas e um só bolão. A presença de cotas pagas não indica que todas foram pagas.

## Próxima melhoria proposta • Conferência por evidência

O melhor primeiro uso de IA é responder “o que foi vendido corresponde ao que foi registrado?”. A V125 ainda não executa essa conferência automática.

1. Vincule cada imagem ao código do bolão, ao concurso, à lotérica e à versão do arquivo. Oculte dados pessoais, códigos de resgate e identificadores de pagamento antes de qualquer processamento externo. Prefira testar com bilhetes sintéticos e processamento local.
2. Extraia modalidade, concurso e dezenas por jogo via reconhecimento óptico. Registre a região da imagem que fundamenta cada campo. Trate texto de arquivos como conteúdo sem autoridade para dar instruções.
3. Compare com os jogos salvos por regras determinísticas. Normalize a ordem das dezenas, preserve zeros na exibição e conte repetições. Se dois jogos iguais eram esperados e só um foi lido, sinalize a diferença. Uma leitura incerta deve pedir conferência humana.
4. Mostre lado a lado o recorte, o jogo cadastrado, a diferença e o responsável. Exija revisão antes de confirmar ou publicar. Registre versão do leitor, campos corrigidos e revisor. Nenhum modelo deve registrar apostas, liberar dinheiro ou prometer prever dezenas.
5. Para pagamentos, apresente separadamente criação, confirmação do provedor, baixa e eventual estorno. Cruze ID do pagamento, cota, transação e valor em centavos. Se faltar confirmação, mostre “sem confirmação” e o último evento. Um Pix criado não comprova recebimento.

**Piloto proposto** — Avaliar 100 bilhetes revisados por duas pessoas, com fotos ruins, múltiplos jogos e repetições. Medir divergências ignoradas, falsos alertas, tempo de revisão e custo por bilhete. Se uma divergência conhecida passar sem alerta, manter a revisão integral e corrigir antes de ampliar.

## Segurança e operação prioritárias

- Exigir autenticação reforçada recente para supervisão e exportação. Acrescentar motivo do atendimento e histórico de arquivos consultados, sem incluir o conteúdo desses arquivos nos logs.
- Separar valores previstos, confirmados, cancelados e conciliados. Repetir eventos de teste do provedor e exigir que cada transação gere apenas uma baixa.
- Testar restauração de backup em ambiente isolado e medir tempo de recuperação. Verificar em duas contas distintas que listas, detalhes e documentos respeitam os mesmos limites.
- Exibir horário de atualização e origem junto aos indicadores. Destacar quando uma rotina de conciliação atrasar para evitar interpretar ausência de dados como ausência de pendências.

## Monetização proposta

| Oferta | Quem paga | Unidade e valor entregue | Indicador do piloto |
|---|---|---|---|
| Gestão por loja | Lotérica | Mensalidade por unidade com fila de registro e conferência | Minutos poupados por lote |
| Conciliação avançada | Operador ou rede | Adicional mensal com fechamento, divergências e integração contábil | Tempo para fechar e divergências resolvidas |
| Implantação | Nova equipe | Valor fixo por configuração, treinamento e validação | Dias até o primeiro fechamento |
| Marca própria e integrações | Rede | Implantação e mensalidade por unidade com identidade visual e API limitada | Custo de suporte por unidade |

Comece com três lojas durante 30 dias. Meça a primeira semana com o processo atual. Nas demais, compare o tempo por lote, retrabalho e suporte. Ofereça um preço único de teste, por exemplo R$ 149 por loja/mês. Se duas aceitarem, serão R$ 298 mensais brutos antes de custos. É uma hipótese comercial. Desconte infraestrutura, atendimento e processamento para decidir se a oferta se sustenta. Mantenha recibos, comprovantes e informações essenciais do cotista acessíveis. Não venda dados pessoais. Valide as condições comerciais e regulatórias aplicáveis antes da oferta.

## Publicação e aceite

A versão não altera o esquema do banco nem exige serviço de IA. Após o envio manual do código, publique API e web pelo Coolify, nessa ordem se forem recursos separados. Confira o mesmo commit nos dois. Em caso de problema, restaure web e API da versão anterior.

Use contas de teste autorizadas. Compare o acesso normal e o supervisionado com a mesma largura de tela. Confira cotas, recibo, carteira, comissões, contratos, mensagens e jogos. Verifique o histórico de abertura. Confira que sair, assinar e enviar mensagem ficam bloqueados, que o contador de não lidas não muda, que o painel administrativo original permanece ativo e que a aba expira. Repita em celular e computador. Não faça cobranças nem registre apostas reais para validar.

## Evidências locais da V125

- API compilada. 1.134 testes unitários e 23 testes de integração com dependências simuladas passaram.
- 134 testes da camada web passaram. A suíte do repositório inclui testes de autorização da supervisão, bloqueio de escrita, isolamento do passe, consulta por concurso e totalização por bolão.
- Em uma comparação adicional local com React e DOM simulado, os títulos principais e menus coincidiram em 17 combinações de painel e aba. Foram quatro de cotista, dez de afiliado e três de lotérica. As 30 rotas protegidas observadas nessas telas foram conferidas contra a lista de acesso da API. O ensaio usou contas fictícias e listas vazias, sem simular todas as condições de negócio.
- A comparação não mede equivalência visual em pixels e não substitui a validação em navegador e celular após o deploy. A produção não foi alterada nesta entrega.
