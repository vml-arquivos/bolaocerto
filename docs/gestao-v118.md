# Gestão de bolões V118

## Roteiro de conferência

1. No Resumo administrativo, use Consulta rápida com nome, identificador do pagamento, transação, recibo ou código do bolão. O recibo usa oito caracteres da cota e o bolão usa doze do seu próprio identificador. Confira nome, data e valor quando houver mais de uma correspondência.
2. Em Acompanhar bolão, selecione uma situação ou procure pelo código, concurso, modalidade ou grupo. Os avisos contam bolões e podem se sobrepor. Urgentes inclui divergências de pagamento e bolões com cotas pagas sem jogos ou com prazo vencido sem registro.
3. Clique no aviso para abrir a ficha. Confira as reservas vencidas, as notas e os pagamentos antes de tomar qualquer providência. Ausência de nota é sinal para revisão. O monitor não emite notas, não dá baixa e não cancela reservas.
4. Em Jogos e números, escolha o sorteio e confira as dezenas e o maior número de acertos. A comparação não determina premiação, faixa, time ou mês. Super Sete e Loteca ficam fora da comparação.
5. Na lista, use Prévia e confira a seleção antes de exportar. A ordem e os identificadores seguem o filtro. Os valores são consultados novamente a cada solicitação. A ficha individual exporta todo o bolão, inclusive quando há uma busca local de participante.
6. O monitor trabalha com os 300 bolões mais recentes. Ao atingir esse limite há um relatório geral separado com até 3.000 bolões. Atualize após movimentações.

## Publicação e validação

Não há nova migração. Publique primeiro a API e depois o frontend no Coolify. Evite usar a nova exportação com uma versão antiga da API. Após o deploy, repita o roteiro em contas com permissões distintas. Confira os valores com uma venda conhecida, valide os arquivos baixados e teste o uso em celular.

Antes de ampliar a operação, valide o desempenho com um volume representativo de cotas em homologação e ensaie a restauração de um backup em ambiente isolado.
