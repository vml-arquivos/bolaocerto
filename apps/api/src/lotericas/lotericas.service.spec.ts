import { ConflictException } from '@nestjs/common';
import { LotericasService, lotterySituation, poolTitle } from './lotericas.service';

const user = { id: 'op1', email: 'loterica@x.com', papel: 'cotista' } as const;
const admin = { id: 'adm1', email: 'adm@x.com', papel: 'admin' } as const;
const future = new Date(Date.now() + 86_400_000);
const lottery = { id: 'L1', razaoSocial: 'Lotérica Sorte', usuarioOperacionalId: 'op1', statusContrato: 'ativo', codigoCaixa: '123', cidade: 'Brasília', uf: 'DF' };

function pool(over: Record<string, any> = {}) {
  return {
    id: 'b1', status: 'fechado', numerosApostados: [], cotasIlimitadas: false, totalCotas: 10, codigoBilhete: null, registradoEm: null, lotericaEnviadoEm: new Date(), lotericaVistoEm: null, lotericaParceiraId: 'L1',
    concurso: { modalidade: 'megasena', numeroConcurso: 3000, nomeEspecial: null, dataSorteio: future, cutoffAt: future, numeroDefinido: true },
    jogos: [{ ordem: 1, numeros: [1, 2, 3, 4, 5, 6], quantidadeDezenas: 6, custo: '6.00' }, { ordem: 2, numeros: [7, 8, 9, 10, 11, 12], quantidadeDezenas: 6, custo: '6.00' }],
    cotas: [{ status: 'paga', quantidade: 3, expiraReservaEm: null }, { status: 'reservada', quantidade: 1, expiraReservaEm: future }],
    anexos: [{ id: 'a1', tipo: 'comprovante_aposta', nomeOriginal: 'bilhete.jpg', criadoEm: new Date() }],
    ...over,
  };
}

function setup(options: { lottery?: any; pool?: any } = {}) {
  const prisma: any = {
    lotericaParceira: { findFirst: jest.fn(async () => (options.lottery === undefined ? lottery : options.lottery)), findUnique: jest.fn(async () => (options.lottery === undefined ? lottery : options.lottery)) },
    bolao: { findFirst: jest.fn(async () => (options.pool === undefined ? pool() : options.pool)), findUnique: jest.fn(async () => (options.pool === undefined ? pool() : options.pool)), update: jest.fn(async () => ({})), count: jest.fn(async () => 2), findMany: jest.fn(async () => [pool()]) },
    mensagemLoterica: { count: jest.fn(async () => 1), create: jest.fn(async () => ({ id: 'm1' })), updateMany: jest.fn(async () => ({ count: 0 })), findMany: jest.fn(async () => []) },
    usuario: { findMany: jest.fn(async () => [{ id: 'adm1' }, { id: 'ops1' }]) },
    $transaction: async (fn: any) => fn(prisma),
  };
  const audit: any = { record: jest.fn(async () => undefined) };
  const notifications: any = { notify: jest.fn(async () => ({})) };
  const attachments: any = { upload: jest.fn(async () => ({ id: 'a2' })) };
  const operation: any = { register: jest.fn(async () => ({ id: 'b1', status: 'registrado' })) };
  return { service: new LotericasService(prisma, audit, notifications, attachments, operation), prisma, notifications, attachments, operation, audit };
}

describe('canal da lotérica parceira', () => {
  it('título e situação do jogo do ponto de vista da lotérica', () => {
    expect(poolTitle(pool())).toBe('Mega-Sena #3000');
    expect(lotterySituation(pool() as any)).toBe('comprovante_enviado');
    expect(lotterySituation(pool({ anexos: [] }) as any)).toBe('a_registrar');
    expect(lotterySituation(pool({ anexos: [], concurso: { ...pool().concurso, cutoffAt: new Date(Date.now() - 1000) } }) as any)).toBe('atrasado');
    expect(lotterySituation(pool({ jogos: [], anexos: [] }) as any)).toBe('sem_numeros');
    expect(lotterySituation(pool({ status: 'registrado' }) as any)).toBe('registrado');
  });

  it('conta sem lotérica ativa não entra na área', async () => {
    const { service } = setup({ lottery: null });
    await expect(service.me(user as any)).rejects.toThrow('não está ligada a uma lotérica');
  });

  it('resumo da lotérica e lista dos jogos com cotas pagas, reservas e comprovantes', async () => {
    const { service } = setup();
    expect(await service.me(user as any)).toMatchObject({ id: 'L1', pendentes: 2, mensagensNaoLidas: 1 });
    const { items } = await service.listGames(user as any);
    expect(items[0]).toMatchObject({ titulo: 'Mega-Sena #3000', cotasPagas: 3, reservasAbertas: 1, custoJogos: '12.00', podeConcluir: true });
    expect(items[0]!.jogos).toHaveLength(2);
  });

  it('comprovante da lotérica entra no bolão visível para os cotistas e avisa a equipe', async () => {
    const { service, attachments, notifications } = setup();
    const file = { buffer: Buffer.from('x'), originalname: 'b.jpg' } as any;
    await service.uploadProof(user as any, 'b1', file, undefined);
    expect(attachments.upload).toHaveBeenCalledWith('b1', file, expect.objectContaining({ tipo: 'comprovante_aposta', visivelParticipantes: true }), user);
    expect(notifications.notify).toHaveBeenCalledWith('adm1', 'loterica.comprovante', expect.objectContaining({ semEmail: true }));
  });

  it('bolão de outra lotérica não aparece', async () => {
    const { service } = setup({ pool: null });
    await expect(service.gameDetail(user as any, 'b9')).rejects.toThrow('não foi enviado para a sua lotérica');
  });

  it('concluir registro: exige confirmação e comprovante, e confere com os jogos enviados', async () => {
    const { service, operation } = setup();
    await expect(service.completeRegistration(user as any, 'b1', { confirmo: false })).rejects.toThrow('Confirme');
    await service.completeRegistration(user as any, 'b1', { confirmo: true, codigoBilhete: ' 123 ' });
    expect(operation.register).toHaveBeenCalledWith('b1', { codigoBilhete: '123', jogosConferidos: [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]] }, user);
    const noProof = setup({ pool: pool({ anexos: [] }) });
    await expect(noProof.service.completeRegistration(user as any, 'b1', { confirmo: true })).rejects.toThrow('Envie o comprovante');
  });

  it('registro barrado (ex.: reserva sem pagamento) explica que o comprovante já foi aos cotistas', async () => {
    const { service, operation } = setup();
    operation.register.mockRejectedValue(new ConflictException('Todas as cotas ativas devem estar pagas antes do registro.'));
    await expect(service.completeRegistration(user as any, 'b1', { confirmo: true })).rejects.toThrow('A equipe do BL vai concluir o registro');
  });

  it('equipe envia o bolão: grava, deixa recado na conversa e avisa a lotérica', async () => {
    const { service, prisma, notifications } = setup({ pool: pool({ status: 'aberto', lotericaParceiraId: null, lotericaParceira: null }) });
    await service.sendPool('b1', 'L1', admin as any);
    expect(prisma.bolao.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: expect.objectContaining({ lotericaParceiraId: 'L1', lotericaVistoEm: null }) });
    expect(prisma.mensagemLoterica.create).toHaveBeenCalledWith({ data: expect.objectContaining({ lotericaId: 'L1', bolaoId: 'b1', daEquipe: true }) });
    expect(notifications.notify).toHaveBeenCalledWith('op1', 'loterica.novo_jogo', expect.objectContaining({ link: '/loterica' }));
  });

  it('não envia bolão já registrado nem para lotérica sem login', async () => {
    await expect(setup({ pool: pool({ status: 'registrado' }) }).service.sendPool('b1', 'L1', admin as any)).rejects.toThrow('ainda não foi registrado');
    await expect(setup({ lottery: { ...lottery, usuarioOperacionalId: null } }).service.sendPool('b1', 'L1', admin as any)).rejects.toThrow('não tem login');
  });

  it('mensagem da lotérica vai para a equipe; mensagem da equipe vai para a lotérica', async () => {
    const a = setup();
    await a.service.lotterySend(user as any, { texto: ' Bilhete com problema ' });
    expect(a.prisma.mensagemLoterica.create).toHaveBeenCalledWith({ data: expect.objectContaining({ daEquipe: false, texto: 'Bilhete com problema' }) });
    expect(a.notifications.notify).toHaveBeenCalledWith('ops1', 'loterica.mensagem', expect.anything());
    const b = setup();
    await b.service.staffSend('L1', { texto: 'Registrar até 19h' }, admin as any);
    expect(b.notifications.notify).toHaveBeenCalledWith('op1', 'loterica.mensagem', expect.objectContaining({ link: '/loterica?aba=mensagens' }));
  });
});
