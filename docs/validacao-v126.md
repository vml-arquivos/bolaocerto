# Bolão Livre V126 • Controle 360°

A base usada foi a entrega V125 com SHA-256 70daed8a1d7898e81b0b7e473d0b080a119d7d1a2749a97db364ec0af39caff9. O pacote preserva os arquivos dessa entrega. Para o commit manual, confira o diff local para evitar sobrescrever alterações próprias feitas depois da V125.

## Como usar

- **Pendências → Central de inconsistências** mostra o total de bolões distintos com pendências e quantos têm alertas críticos. A contagem considera busca e escopo. A lista também considera responsável, prioridade e assunto. Use o escopo de bolões reais para excluir testes e arquivados.
- **Ficha do bolão → Controle 360°** mostra responsável, contagem, registro, visibilidade dos comprovantes, rateio e uma linha do tempo de eventos datados. Os atalhos levam aos jogos, participantes ou comprovantes. A autoria detalhada fica no SuperAdmin. A linha do tempo operacional restringe nomes conforme a hierarquia.
- **Busca universal** no painel da conta principal aceita código BL, recibo, concurso, ID do pagamento ou da transação, contatos, afiliado, lotérica, nome de anexo e evento. Digite pelo menos três caracteres. Use #3100 para focar o concurso. Resultados paginados em até 12 por categoria. Abra a cota ou o histórico para verificar correspondências. Um prefixo de recibo pode identificar mais de uma cota.
- A equipe recebe a busca operacional por código, concurso ou modalidade. O acesso à ficha depende dos módulos habilitados. A pesquisa completa exige sessão direta da conta principal e usa o corpo da requisição para manter os termos fora da URL.

## Interpretação dos alertas

O indicador prioriza a condição mais grave. Crítico prevalece sobre Atenção e A fazer. A ausência de alertas significa apenas que as verificações implementadas não detectaram inconsistências na consulta.

- O contador é comparado com a soma das quantidades pagas e reservadas. A capacidade é verificada somente em bolões limitados.
- O rateio compara os centavos apurados com os atribuídos às cotas ativas. Um valor atribuído não comprova repasse bancário.
- Referências repetidas consideram pagamentos confirmados com a mesma referência no mesmo bolão. Confira os provedores antes de concluir que houve duplicidade. Esta versão não faz conciliação externa.
- A transferência incompleta considera os eventos de transferência de venda existentes sem ator, situação anterior ou motivo. Uma transferência sem evento algum não pode ser reconstruída. Os alertas não corrigem valores, não alteram cotas e não registram apostas.
- O histórico na ficha exibe até 100 eventos recentes do bolão e de até 5.000 identificadores vinculados. A cronologia considera até 100 mudanças operacionais, além das datas de cadastro, venda, confirmação, anexos e apuração disponíveis. As exportações da ficha a partir da V126 geram um evento vinculado ao bolão. A prévia não registra geração. Gerar um arquivo não comprova envio ou recebimento pelo cliente.

## Validação local

Passaram 1.148 testes da API, 24 de integração e 140 do frontend, incluindo os casos novos. A API compilou e o build de produção do Next.js terminou. Em ensaio local adicional com React, DOM simulado e dados fictícios, foram exercitados busca com paginação, pesquisa operacional por concurso exato, abertura da cronologia, prioridade crítica e filtro de críticos. Sem leitura ou escrita na base de produção. A suíte utiliza dependências simuladas. Não foram aferidos desempenho com o volume real, renderização em celular físico ou integração bancária.

## Publicação e aceite

1. Após commit e push manuais, use o recurso bolaolivre de produção no Coolify. Confira o commit, aguarde o estado saudável e a conclusão da troca dos contêineres. A V126 não requer nova migration, pacote externo ou variável de ambiente.
2. Confira o resumo da equipe e valide o caso BL-1EDFD4BE-8A2D conforme a situação atual. Verifique que os atalhos levam ao registro e ao anexo correto. Não publique arquivos ou confirme operações como parte do teste.
3. Pesquise #3100, compare a lista paginada com o controle de bolões e abra uma cota pelo código do recibo. Confira a correspondência entre pagamento, cota e histórico. Em sessões distintas, valide a restrição de histórico e dos documentos.
4. Confira em celular e computador as prévias e o fechamento de fichas. Na lotérica, o teste exige operador com um único vínculo ativo. Verifique os tempos da fila e da busca com o volume real.
5. Se houver falha relevante, reverta o recurso para o commit anterior validado no Coolify. Preserve os dados e os registros de auditoria já gerados.
