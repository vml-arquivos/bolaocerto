# Assistente BL

## Uso
No Resumo, abra Assistente BL. A equipe com acesso a Pendências vê as prioridades e pode perguntar por concurso, notas ou registros. Consulte o bolão antes de agir. A lista usa o mesmo carregamento de Pendências, normalmente a cada cinco minutos. Cada navegador guarda lembretes por usuário, por 15 ou 60 minutos. Abra o Resumo para vê-los. Não há entrega com o aplicativo fechado. Uma urgência ignora o adiamento.

Em Simular jogos, abra o assistente de orçamento. Informe, por exemplo, 12,05 e confira quantidade, preço e sobra com a tabela cadastrada. O teto da simulação é 100 jogos. Use Preparar prévia sem salvar e depois Gerar. Confira a quantidade de dezenas distintas e a sobreposição. Não há previsão de sorteios, compra ou registro na lotérica. Guardar no banco é uma opção independente.

## Atendimento opcional
A V133 não cria tabelas. Sem configuração o guia funciona localmente. O botão de orientação externa é exclusivo da conta principal e a API recusa visualização por espelho. O modelo não deve ter ferramentas de escrita nem acesso a contas.

1. No n8n, crie um fluxo separado do atendimento de clientes. Webhook POST com caminho bl-orientar, Header Auth com nome Authorization e valor Bearer seguido de espaço e um segredo aleatório exclusivo de pelo menos 32 caracteres. Não reutilize tokens do Chatwoot. Não grave cabeçalhos ou execuções com segredos.
2. Passe somente os campos assunto, prioridade e opcoes do corpo ao modelo já utilizado. Não passe os cabeçalhos. Use o texto abaixo como instrução fixa.

> Escolha de um a três itens da lista opcoes e ordene por relevância para a conferência do assunto informado. Prioridade 0 indica urgência, 1 atenção e 2 rotina. Para divergência de pagamento, confira o pagamento antes do histórico. Para prazo crítico, confira o prazo primeiro se disponível. Responda apenas com um objeto JSON cuja única chave é passos e cujo valor é uma lista de identificadores presentes em opcoes. Não invente itens.

3. Use o validador de exemplo em docs/n8n-validar-resposta.js em um nó Code após o modelo. Nomeie o nó inicial Webhook. Configure Respond to Webhook para devolver o primeiro objeto JSON. Teste com dados sintéticos antes de publicar. Exemplo de entrada e saída válidas

~~~json
{"assunto":"registro","prioridade":0,"opcoes":["comprovante","prazo","historico"]}
~~~
~~~json
{"passos":["prazo","comprovante"]}
~~~

4. Depois da validação do fluxo, no serviço da API no Coolify, configure BL_ASSISTANT_URL com https://n8n.bolaolivre.com/webhook/bl-orientar e BL_ASSISTANT_TOKEN com o segredo sem o prefixo Bearer. Faça o redeploy da aplicação. As variáveis devem estar disponíveis no servidor em tempo de execução. Nunca use NEXT_PUBLIC para esses valores.
5. Compare a orientação no Resumo com o assunto escolhido. Desative o fluxo em homologação e confira o retorno ao guia local. O tempo limite é 4,5 segundos, o corpo tem limite de 2048 bytes e a API permite uma chamada externa a cada cinco segundos por processo. Para desconectar remova as duas variáveis e reinicie a aplicação.

A API usa textos locais revisados para exibir os itens escolhidos. Não encaminha perguntas, documentos, identificadores de clientes ou valores. O serviço externo apenas ordena verificações. A configuração e o teste com o modelo real dependem de acesso ao n8n.
