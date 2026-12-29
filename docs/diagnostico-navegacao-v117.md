# V117 — Diagnóstico de navegação e conferência

## O que mudou e onde testar

| Área | Pontos observados na V116 | Correção e resultado esperado |
|---|---|---|
| Cotas | A ação Recibo abre anexos da cota. A tabela reúne controles de consulta e alteração. | Ver detalhes abre uma ficha de leitura. Anexos da cota mantém o fluxo de arquivos. Recibos estão disponíveis em pagamentos confirmados. |
| Recebimentos | Para comparar uma venda e sua cota era preciso mudar de tela. | Ver detalhes reúne comprador, titular, bolão, data, valor e identificadores disponíveis. O histórico continua exclusivo da conta principal. |
| Clientes e acompanhamento | O detalhamento ficava distribuído entre ficha, extrato e tabelas. | Abra a ficha e use Ver detalhes em Participações ou na lista de compradores do bolão. Feche para retomar a lista. |
| Relatórios | Os botões geravam o arquivo imediatamente. A tela e o arquivo podem ter limites distintos. | Use Prévia, selecione PDF, Excel ou CSV e confira seções e linhas antes de gerar. Nos extratos, use Conferir dados. A busca dentro da prévia só localiza linhas. Os botões diretos permanecem. |
| Por bolão | O filtro de situação era aplicado somente no navegador. | O servidor filtra antes de limitar a lista e exportar. O período desta aba seleciona bolões pela criação. A ficha individual de um bolão cobre toda a sua participação. |
| Quem não pagou | A lista de pagamentos recebidos sem cota ignorava período e bolão. | A consulta adicional respeita os filtros da lista pelo cadastro da cota. Confira pendências sem filtros antes de concluir que não há casos para tratar. |
| Recibos e arquivos fiscais | A busca da tabela não restringia o ZIP. Ver abria outra aba. | A busca filtra também o ZIP. A prévia interna permite consultar PDF, imagem ou XML em texto, conforme o tipo informado. A nova aba e o download continuam disponíveis para PDF. |

## Filtros

Datas seguem Brasília. Hoje, Últimos 7 dias, Este mês e Mês passado preenchem o período. Alterar manualmente uma data limpa o seletor de mês. Nas abas de vendas, pagamentos, inadimplência e notas, digite nome, e-mail, transação, UUID de cota ou pagamento ou código BL completo e pressione Buscar. Os filtros são combinados. Limpar remove a busca e os demais filtros. O código BL é uma referência curta. Se houver coincidência, confira os IDs completos.

Use o filtro de situação do pagamento nas vendas e nos pagamentos. Forma de pagamento está na aba Pagamentos e a situação fiscal em Notas fiscais. Em Cotas e Recebimentos também é possível pesquisar pelo código BL completo e limpar os filtros.

A prévia usa as colunas do formato escolhido. CSV utiliza a primeira planilha. A prévia de PDF mostra conteúdo, não diagramação final. A geração refaz a consulta com os filtros selecionados e pode refletir operações que ocorreram depois da prévia. Limites existentes variam por relatório. Listas usuais exibem até 500 registros, PDF até 3.000 e planilhas até 20.000. Documentos consultam até 1.000 registros no período e o ZIP limita a 300 arquivos. A busca de documentos opera nesse conjunto. Reduza o período quando necessário. Arquivos XML abrem como texto. Leitores de PDF dependem do navegador.

## Cobertura e limites

Na produção V116 foram acessadas 37 rotas administrativas. Resumo, Relatórios, Bolões, Acompanhamento, Jogos, Cotas, Concursos, Afiliados, Convites, Ranking, Contratos, Clientes, Grupos, Depoimentos, Equipe, Financeiro, Recebimentos, Comissões, Repasses, Notas fiscais, Carteira, Cupons, Operação, Comprovantes, Lotéricas, Comunicados, Vitrine, Blog, Funil, Documentos, Integrações, CAIXA, Integração fiscal, Integração de pagamentos, Histórico, Visualizar painéis e Configurações. A abertura das rotas não comprova cada função. Em Convites, a tabela carregou com 41 linhas.

Foram percorridas as nove abas dos relatórios. Foram abertas e fechadas as fichas de cliente e bolão e as janelas de anexos da cota e de comprovantes. A aba original de recibos permaneceu com cinco linhas. Não foram feitas compras, emissão fiscal, pagamentos, exclusões, envios, reprocessamentos ou alterações de permissões. Não houve uma sessão de teste para cada papel, aparelho ou navegador.

Na V117 local, a API compilou e os 1.082 testes passaram. A aplicação web gerou as 27 páginas e passou em 113 testes. Simulações de componentes com dados fictícios verificaram troca de abas, prévia, seleção de formato, consulta de recibo antes do PDF e fechamento de janelas sobrepostas. Essas simulações não comprovam a renderização do leitor de PDF nativo.

## Publicação e conferência

1. Publique API e web juntas após o commit e push manual. Não há migration nova. Mantenha a imagem anterior disponível para retorno.
2. Em Relatórios, selecione um único dia com vendas conhecidas. Compare o filtro de nome e o código BL com a ficha, a prévia e os arquivos. Compare conteúdo e soma com a mesma situação e período.
3. Em Recibos, busque uma pessoa, confira a quantidade e inspecione o índice do ZIP. O arquivo deve excluir outros resultados. Verifique que os jogos exibidos conferem com o bolão e que os anexos continuam disponíveis.
4. Confirme no computador e no celular a rolagem, o retorno à lista e o fechamento de cada janela. Em um usuário de teste sem acesso principal confirme a ausência de Histórico. Em caso de divergência interrompa a publicação e restaure a imagem anterior.
