# Ficha do bolão · V115

O código BL é uma referência curta dos 12 primeiros caracteres hexadecimais do UUID. O UUID completo permanece na ficha e em todas as operações. Se duas referências coincidirem, a busca por código traz os registros correspondentes aos filtros da lista. Compare o UUID antes de operar. A referência não é sequencial e não depende de migração.

## Uso

Em Bolões, clique em Ficha na primeira coluna. Os jogos preservam a ordem cadastrada. Localizar uma dezena filtra os jogos sem alterar a composição. Use Compradores para pesquisar por nome, CPF do titular, contato ou afiliado. O valor destinado aos jogos nas compras confirmadas e o custo do conjunto de jogos são informações distintas. A ficha mostra as duas quando disponíveis.

Comprovantes abre a área de anexos. Abrir registro, quando disponível na lista de bolões, leva à janela existente de registro. Um anexo por si só não confirma um registro. Os avisos são informativos. A versão não corrige datas reais, não reemite notas e não realiza transferências.

Os filtros locais de participantes não mudam a exportação. O PDF inclui a prestação de contas, participantes e jogos. O Excel contém abas e o CSV traz as linhas dos participantes. A ficha contém dados pessoais e deve ficar restrita à gestão autorizada. Na tela Acompanhar bolão, a busca local cobre apenas a lista carregada. Para consultar um código antigo use a busca em Bolões com os filtros adequados.

## Homologação antes da produção

1. Execute o fluxo de integração contínua do repositório em banco descartável. Verifique tipagem, testes API e web, build e navegação. Não use credenciais de produção.
2. Em dois bolões de mesmo concurso e valor, confira código, jogos, ordem, dezenas e comprador em todas as telas. Abra um bolão legado e um sem números.
3. Teste uma compra fictícia com duas cotas, uma reserva e um estorno. Compare quantidades, recebimentos e comissões. Confira comprador diferente do titular.
4. Valide recibo, nome dos arquivos, PDF de várias páginas, CSV e abas do Excel. Confira a impressão de jogos longos.
5. Simule comprovante privado, público e removido. Confira registro, alertas, acesso de cada perfil e retorno à lista. Teste celular.
6. Verifique os dois sorteios separadamente e compare o valor apurado com a referência anterior.
7. Após aprovação, publique API e web pelo Coolify. Em caso de divergência volte às imagens anteriores. Não há migração nova nesta versão.
