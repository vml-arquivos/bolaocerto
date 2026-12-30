# V129 • Lembretes e telas responsivas

## Como usar

Na faixa de pendências, escolha **Ver depois** e selecione 15 minutos, 1 hora ou 4 horas. **Cancelar** fecha a escolha. **Mostrar agora** restaura o aviso. O relógio do dispositivo determina a hora exibida. Ao retornar de uma pausa ou de uma aba em segundo plano, o aplicativo confere o prazo.

A equipe continua com acesso à lista completa. Quando o painel recebe uma mudança nas urgências ou no alerta de rotinas, a faixa volta a aparecer. Os lembretes de cadastro do cliente e de aceite do afiliado também voltam quando a lista muda. Nenhum adiamento altera vendas, reservas, cobranças, sorteios ou responsáveis.

A preferência é local por conta e área. Funciona no armazenamento disponível no navegador ou no app instalado. Sem armazenamento persistente, vale somente enquanto a tela estiver aberta. Não envia notificações com o app fechado.

## Correções de apresentação

- Título, navegação e fechamento da ficha formam uma linha com espaço reservado aos controles. Exportações ficam na linha seguinte. Documentos, imagens, janelas de prévia e filtros se adaptam à largura disponível.
- A altura das janelas acompanha a área útil do navegador. O PWA respeita as margens de segurança. A tela offline está disponível no domínio administrativo e no do cliente.
- A atualização mantém a ativação da nova versão do PWA mediante escolha do usuário. Não exige migração de banco.

## Testes locais

- Build de produção e 148 testes web aprovados.
- Chromium com dados de exemplo e serviços simulados ou indisponíveis. Verificação de largura em 26 rotas a 320, 390, 768 e 1366 px. Incluiu páginas públicas, conta, afiliado, lotérica, entrada administrativa, bolões, concursos, operação, pendências e relatórios. Não cobre todas as variações de dados reais.
- Ficha e barra de exportação com conteúdo de teste em 320, 360, 390, 412, 768, 844 e 1366 px. Toque em Fechar ficha, abertura e cancelamento do adiamento, restauração, troca de usuário, nova urgência, recarga e expiração. O conjunto de estilos standalone foi simulado no Chromium.
- Registro do service worker e teste de desconexão e reconexão nos dois domínios locais. O cache entregou a tela offline estática.

## Após a publicação pelo Coolify

Verificar o commit e a saúde do serviço. Em Android e iOS, aceitar a atualização num momento sem checkout ativo. Abrir a ficha com maior quantidade de ações, conferir fotos e PDF, girar o aparelho e testar Voltar e Fechar. Em Pendências, verificar que adiar a faixa não remove itens da lista. Conferir a faixa no retorno ao aplicativo após o prazo.
