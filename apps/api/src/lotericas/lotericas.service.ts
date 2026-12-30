import { contestCutoff } from '../pools/deadline';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StatusBolao, StatusCota } from '@prisma/client';
import { AttachmentsService, UploadedFileLike } from '../attachments/attachments.service';
import { AuthUser } from '../auth/auth.utils';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OperationService } from '../operation/operation.service';
import { MODALITY_NAMES } from '../reports/pdf.util';

/**
 * Canal direto com as lotéricas parceiras: a equipe envia os jogos do bolão para a lotérica registrar,
 * a lotérica manda o comprovante (que vai sozinho para o bolão e para cada cotista) e conclui o registro.
 * Também guarda a conversa entre a equipe e cada lotérica.
 */
export const PENDING_STATUSES: StatusBolao[] = [StatusBolao.rascunho, StatusBolao.aberto, StatusBolao.fechado];
export type PartnerInput = { razaoSocial?: string; cnpj?: string; codigoCaixa?: string; cidade?: string; uf?: string; telefone?: string; email?: string; percentualRepasse?: number; statusContrato?: 'ativo' | 'suspenso'; acessoEmail?: string };
const REGISTERED_STATUSES: StatusBolao[] = [StatusBolao.registrado, StatusBolao.apurado];
const PROOF_TYPES = ['comprovante_aposta', 'jogos_registrados'] as const;
const PAID: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];

const poolInclude = {
  concurso: { select: { modalidade: true, numeroConcurso: true, nomeEspecial: true, dataSorteio: true, cutoffAt: true, especial: true, fonteSincronizacao: true, numeroDefinido: true } },
  jogos: { orderBy: { ordem: 'asc' as const }, select: { ordem: true, numeros: true, quantidadeDezenas: true, custo: true } },
  cotas: { where: { status: { in: [...PAID, StatusCota.reservada] } }, select: { status: true, quantidade: true, expiraReservaEm: true } },
  anexos: { where: { removidoEm: null, cotaId: null, tipo: { in: [...PROOF_TYPES] } }, orderBy: { criadoEm: 'asc' as const }, select: { id: true, tipo: true, nomeOriginal: true, criadoEm: true } },
} satisfies Prisma.BolaoInclude;
type PoolRow = Prisma.BolaoGetPayload<{ include: typeof poolInclude }>;

export function poolTitle(pool: { concurso: { modalidade: string; numeroConcurso: number; nomeEspecial?: string | null } }): string {
  const name = MODALITY_NAMES[pool.concurso.modalidade] ?? pool.concurso.modalidade;
  return `${name}${pool.concurso.nomeEspecial ? ` · ${pool.concurso.nomeEspecial}` : ''}${pool.concurso.numeroConcurso > 0 ? ` #${pool.concurso.numeroConcurso}` : ''}`;
}

const brTime = (date: Date) => date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Situação do bolão do ponto de vista da lotérica. */
export function lotterySituation(pool: { status: StatusBolao; jogos: unknown[]; numerosApostados: number[]; anexos: unknown[]; concurso: { cutoffAt: Date } }, now: Date = new Date()): 'registrado' | 'sem_numeros' | 'comprovante_enviado' | 'atrasado' | 'a_registrar' {
  if (REGISTERED_STATUSES.includes(pool.status)) return 'registrado';
  if (!pool.jogos.length && !pool.numerosApostados.length) return 'sem_numeros';
  if (pool.anexos.length) return 'comprovante_enviado';
  if (contestCutoff(pool.concurso).getTime() <= now.getTime()) return 'atrasado';
  return 'a_registrar';
}

@Injectable()
export class LotericasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly attachments: AttachmentsService,
    private readonly operation: OperationService,
  ) {}

  /* ------------------------------ Lotérica ------------------------------ */

  /** A lotérica ativa que esta conta opera. */
  async lotteryOf(user: AuthUser) {
    const lottery = await this.prisma.lotericaParceira.findFirst({ where: { usuarioOperacionalId: user.id, statusContrato: 'ativo' }, orderBy: { criadoEm: 'asc' } });
    if (!lottery) throw new ForbiddenException('Esta conta não está ligada a uma lotérica parceira ativa. Fale com a equipe do BL.');
    return lottery;
  }

  async me(user: AuthUser) {
    const lottery = await this.lotteryOf(user);
    const [pendentes, naoLidas] = await Promise.all([
      this.prisma.bolao.count({ where: { lotericaParceiraId: lottery.id, lotericaEnviadoEm: { not: null }, status: { in: PENDING_STATUSES } } }),
      this.prisma.mensagemLoterica.count({ where: { lotericaId: lottery.id, daEquipe: true, lidaEm: null } }),
    ]);
    return { id: lottery.id, razaoSocial: lottery.razaoSocial, codigoCaixa: lottery.codigoCaixa, cidade: lottery.cidade, uf: lottery.uf, pendentes, mensagensNaoLidas: naoLidas };
  }

  private view(pool: PoolRow, now: Date = new Date()) {
    const jogos = pool.jogos.length ? pool.jogos.map((game) => ({ ordem: game.ordem, numeros: game.numeros, dezenas: game.quantidadeDezenas ?? game.numeros.length, custo: Number(game.custo ?? 0).toFixed(2) }))
      : pool.numerosApostados.length ? [{ ordem: 1, numeros: pool.numerosApostados, dezenas: pool.numerosApostados.length, custo: '0.00' }] : [];
    const cotasPagas = pool.cotas.filter((share) => PAID.includes(share.status)).reduce((sum, share) => sum + share.quantidade, 0);
    const reservasAbertas = pool.cotas.filter((share) => share.status === StatusCota.reservada && (!share.expiraReservaEm || share.expiraReservaEm > now)).reduce((sum, share) => sum + share.quantidade, 0);
    return {
      id: pool.id,
      titulo: poolTitle(pool),
      modalidade: pool.concurso.modalidade,
      numeroConcurso: pool.concurso.numeroConcurso,
      nomeEspecial: pool.concurso.nomeEspecial,
      dataSorteio: pool.concurso.dataSorteio,
      prazo: contestCutoff(pool.concurso),
      status: pool.status,
      situacao: lotterySituation(pool, now),
      jogos,
      custoJogos: jogos.reduce((sum, game) => sum + Number(game.custo), 0).toFixed(2),
      totalCotas: pool.cotasIlimitadas ? null : pool.totalCotas,
      cotasPagas,
      reservasAbertas,
      comprovantes: pool.anexos.map((file) => ({ id: file.id, tipo: file.tipo, nome: file.nomeOriginal, criadoEm: file.criadoEm })),
      codigoBilhete: pool.codigoBilhete,
      registradoEm: pool.registradoEm,
      enviadoEm: pool.lotericaEnviadoEm,
      vistoEm: pool.lotericaVistoEm,
      podeConcluir: [StatusBolao.aberto, StatusBolao.fechado].includes(pool.status as 'aberto' | 'fechado') && pool.anexos.length > 0 && jogos.length > 0,
    };
  }

  private async poolsOf(lotteryId: string, situacao: 'pendentes' | 'registrados' | 'todos') {
    const since = new Date(Date.now() - 60 * 86_400_000);
    const status: Prisma.BolaoWhereInput = situacao === 'pendentes' ? { status: { in: PENDING_STATUSES } }
      : situacao === 'registrados' ? { status: { in: REGISTERED_STATUSES }, OR: [{ registradoEm: { gte: since } }, { registradoEm: null }] }
      : { status: { in: [...PENDING_STATUSES, ...REGISTERED_STATUSES] } };
    const rows = await this.prisma.bolao.findMany({
      where: { lotericaParceiraId: lotteryId, lotericaEnviadoEm: { not: null }, ...status },
      include: poolInclude,
      orderBy: situacao === 'registrados' ? [{ registradoEm: 'desc' }, { criadoEm: 'desc' }] : [{ concurso: { cutoffAt: 'asc' } }, { criadoEm: 'asc' }],
      take: 200,
    });
    const now = new Date();
    return rows.map((pool) => this.view(pool, now));
  }

  async listGames(user: AuthUser, situacao: 'pendentes' | 'registrados' = 'pendentes') {
    const lottery = await this.lotteryOf(user);
    return { items: await this.poolsOf(lottery.id, situacao) };
  }

  private async ownPool(lotteryId: string, poolId: string) {
    const pool = await this.prisma.bolao.findFirst({ where: { id: poolId, lotericaParceiraId: lotteryId, lotericaEnviadoEm: { not: null } }, include: poolInclude });
    if (!pool) throw new NotFoundException('Este bolão não foi enviado para a sua lotérica.');
    return pool;
  }

  async gameDetail(user: AuthUser, poolId: string) {
    const lottery = await this.lotteryOf(user);
    const pool = await this.ownPool(lottery.id, poolId);
    if (!user.verComoPor && !pool.lotericaVistoEm) await this.prisma.bolao.update({ where: { id: pool.id }, data: { lotericaVistoEm: new Date() } });
    return this.view(pool);
  }

  /** Comprovante enviado pela lotérica: entra no bolão e vai para cada cotista (aviso, celular e e-mail com o arquivo). */
  async uploadProof(user: AuthUser, poolId: string, file: UploadedFileLike | undefined, tipo: string | undefined) {
    const lottery = await this.lotteryOf(user);
    const pool = await this.ownPool(lottery.id, poolId);
    if (pool.status === StatusBolao.cancelado) throw new ConflictException('Este bolão foi cancelado.');
    const kind = tipo === 'jogos_registrados' ? 'jogos_registrados' : 'comprovante_aposta';
    const saved = await this.attachments.upload(pool.id, file, { tipo: kind, visivelParticipantes: true, descricao: `Enviado pela lotérica ${lottery.razaoSocial}` }, user);
    if (!pool.lotericaVistoEm) await this.prisma.bolao.update({ where: { id: pool.id }, data: { lotericaVistoEm: new Date() } });
    await this.notifyStaff('loterica.comprovante', { titulo: 'Comprovante enviado pela lotérica', mensagem: `${lottery.razaoSocial} enviou o comprovante do bolão ${poolTitle(pool)}. Ele já foi para os cotistas.`, link: '/admin?view=lotericas', bolaoId: pool.id });
    return { ok: true, anexo: saved };
  }

  /** A lotérica confirma que registrou exatamente os jogos enviados: o bolão e as cotas passam para "registrado". */
  async completeRegistration(user: AuthUser, poolId: string, input: { codigoBilhete?: string; confirmo?: boolean }) {
    const lottery = await this.lotteryOf(user);
    const pool = await this.ownPool(lottery.id, poolId);
    if (input.confirmo !== true) throw new BadRequestException('Confirme que registrou exatamente os jogos desta lista.');
    if (!pool.anexos.length) throw new BadRequestException('Envie o comprovante antes de concluir o registro.');
    const games = pool.jogos.length ? pool.jogos.map((game) => game.numeros) : pool.numerosApostados.length ? [pool.numerosApostados] : [];
    if (!games.length) throw new BadRequestException('Os números deste bolão ainda não foram definidos pela equipe.');
    let result;
    try {
      result = await this.operation.register(pool.id, { codigoBilhete: input.codigoBilhete?.trim() || undefined, jogosConferidos: games }, user);
    } catch (error) {
      // Ex.: ainda há reserva sem pagamento. O comprovante já chegou aos cotistas; a equipe conclui o registro.
      if (error instanceof ConflictException) throw new ConflictException(`${error.message} O comprovante já foi enviado aos cotistas. A equipe do BL vai concluir o registro.`);
      throw error;
    }
    await this.notifyStaff('loterica.registrado', { titulo: 'Bolão registrado pela lotérica', mensagem: `${lottery.razaoSocial} concluiu o registro do bolão ${poolTitle(pool)}.`, link: '/admin?view=lotericas', bolaoId: pool.id });
    return result;
  }

  async lotteryMessages(user: AuthUser) {
    const lottery = await this.lotteryOf(user);
    if (!user.verComoPor) await this.prisma.mensagemLoterica.updateMany({ where: { lotericaId: lottery.id, daEquipe: true, lidaEm: null }, data: { lidaEm: new Date() } });
    return { items: await this.thread(lottery.id) };
  }

  async lotterySend(user: AuthUser, input: { texto: string; bolaoId?: string }) {
    const lottery = await this.lotteryOf(user);
    const text = (input.texto ?? '').trim();
    if (text.length < 1) throw new BadRequestException('Escreva a mensagem.');
    const pool = input.bolaoId ? await this.ownPool(lottery.id, input.bolaoId) : null;
    const saved = await this.prisma.mensagemLoterica.create({ data: { lotericaId: lottery.id, bolaoId: pool?.id ?? null, autorId: user.id, daEquipe: false, texto: text.slice(0, 2000) } });
    await this.notifyStaff('loterica.mensagem', { titulo: `Mensagem de ${lottery.razaoSocial}`, mensagem: text.slice(0, 160), link: '/admin?view=lotericas' });
    return { id: saved.id };
  }

  private async thread(lotteryId: string) {
    const rows = await this.prisma.mensagemLoterica.findMany({
      where: { lotericaId: lotteryId }, orderBy: { criadoEm: 'desc' }, take: 200,
      include: { autor: { select: { nome: true } }, bolao: { select: { id: true, concurso: { select: { modalidade: true, numeroConcurso: true, nomeEspecial: true } } } } },
    });
    return rows.reverse().map((row) => ({ id: row.id, texto: row.texto, daEquipe: row.daEquipe, autor: row.autor.nome, criadoEm: row.criadoEm, lidaEm: row.lidaEm, bolao: row.bolao ? { id: row.bolao.id, titulo: poolTitle(row.bolao) } : null }));
  }

  /* ------------------------------ Equipe ------------------------------ */

  /** Envia (ou tira) os jogos de um bolão para a lotérica registrar. A lotérica é avisada. */
  async sendPool(poolId: string, lotteryId: string | null, actor: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id: poolId }, include: { concurso: true, lotericaParceira: { select: { id: true, razaoSocial: true, usuarioOperacionalId: true } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    if (!PENDING_STATUSES.includes(pool.status)) throw new ConflictException('Só dá para enviar à lotérica um bolão que ainda não foi registrado.');
    if (!lotteryId) {
      if (!pool.lotericaParceiraId) return { id: pool.id, loterica: null };
      await this.prisma.bolao.update({ where: { id: pool.id }, data: { lotericaParceiraId: null, lotericaEnviadoEm: null, lotericaVistoEm: null } });
      await this.audit.record(this.prisma, { entidade: 'bolao', entidadeId: pool.id, evento: 'bolao.loterica_removida', atorId: actor.id, payloadAntes: { lotericaId: pool.lotericaParceiraId } });
      if (pool.lotericaParceira?.usuarioOperacionalId) await this.notifications.notify(pool.lotericaParceira.usuarioOperacionalId, 'loterica.jogo_retirado', { titulo: 'Jogo retirado', mensagem: `A equipe do BL retirou o bolão ${poolTitle(pool)} da sua lista. Não precisa registrar.`, link: '/loterica' });
      return { id: pool.id, loterica: null };
    }
    const lottery = await this.prisma.lotericaParceira.findUnique({ where: { id: lotteryId } });
    if (!lottery || lottery.statusContrato !== 'ativo') throw new NotFoundException('Lotérica ativa não encontrada.');
    if (!lottery.usuarioOperacionalId) throw new ConflictException('Esta lotérica ainda não tem login. Cadastre o e-mail de quem vai acessar antes de enviar os jogos.');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.bolao.update({ where: { id: pool.id }, data: { lotericaParceiraId: lottery.id, lotericaEnviadoEm: now, lotericaVistoEm: null } });
      await tx.mensagemLoterica.create({ data: { lotericaId: lottery.id, bolaoId: pool.id, autorId: actor.id, daEquipe: true, texto: `Novo jogo para registrar: ${poolTitle(pool)}. Prazo: ${brTime(contestCutoff(pool.concurso))}.` } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: pool.id, evento: 'bolao.enviado_loterica', atorId: actor.id, payloadAntes: { lotericaId: pool.lotericaParceiraId }, payloadDepois: { lotericaId: lottery.id } });
    });
    await this.notifications.notify(lottery.usuarioOperacionalId, 'loterica.novo_jogo', { titulo: 'Novo jogo para registrar', mensagem: `Bolão ${poolTitle(pool)}. Prazo para registrar: ${brTime(contestCutoff(pool.concurso))}.`, link: '/loterica' });
    return { id: pool.id, loterica: { id: lottery.id, razaoSocial: lottery.razaoSocial } };
  }

  async staffThread(lotteryId: string) {
    const lottery = await this.prisma.lotericaParceira.findUnique({ where: { id: lotteryId }, select: { id: true, razaoSocial: true } });
    if (!lottery) throw new NotFoundException('Lotérica não encontrada.');
    await this.prisma.mensagemLoterica.updateMany({ where: { lotericaId: lottery.id, daEquipe: false, lidaEm: null }, data: { lidaEm: new Date() } });
    const [items, jogos] = await Promise.all([this.thread(lottery.id), this.poolsOf(lottery.id, 'todos')]);
    return { loterica: lottery, items, jogos: jogos.slice(0, 50) };
  }

  async staffSend(lotteryId: string, input: { texto: string; bolaoId?: string }, actor: AuthUser) {
    const lottery = await this.prisma.lotericaParceira.findUnique({ where: { id: lotteryId } });
    if (!lottery) throw new NotFoundException('Lotérica não encontrada.');
    const text = (input.texto ?? '').trim();
    if (!text) throw new BadRequestException('Escreva a mensagem.');
    const pool = input.bolaoId ? await this.prisma.bolao.findFirst({ where: { id: input.bolaoId, lotericaParceiraId: lottery.id }, select: { id: true } }) : null;
    if (input.bolaoId && !pool) throw new NotFoundException('Este bolão não está com esta lotérica.');
    const saved = await this.prisma.mensagemLoterica.create({ data: { lotericaId: lottery.id, bolaoId: pool?.id ?? null, autorId: actor.id, daEquipe: true, texto: text.slice(0, 2000) } });
    if (lottery.usuarioOperacionalId) await this.notifications.notify(lottery.usuarioOperacionalId, 'loterica.mensagem', { titulo: 'Mensagem da equipe do BL', mensagem: text.slice(0, 160), link: '/loterica?aba=mensagens' });
    return { id: saved.id };
  }

  /** Lista das lotéricas para a equipe: jogos a registrar, mensagens novas e quem acessa. */
  async staffList() {
    const rows = await this.prisma.lotericaParceira.findMany({ orderBy: [{ statusContrato: 'asc' }, { razaoSocial: 'asc' }], include: { usuarioOperacional: { select: { id: true, nome: true, email: true } }, _count: { select: { boloes: true } } }, take: 500 });
    const ids = rows.map((row) => row.id);
    const [pending, unread] = ids.length ? await Promise.all([
      this.prisma.bolao.groupBy({ by: ['lotericaParceiraId'], where: { lotericaParceiraId: { in: ids }, lotericaEnviadoEm: { not: null }, status: { in: PENDING_STATUSES } }, _count: { _all: true } }),
      this.prisma.mensagemLoterica.groupBy({ by: ['lotericaId'], where: { lotericaId: { in: ids }, daEquipe: false, lidaEm: null }, _count: { _all: true } }),
    ]) : [[], []];
    const pendingBy = new Map(pending.map((row) => [row.lotericaParceiraId, row._count._all]));
    const unreadBy = new Map(unread.map((row) => [row.lotericaId, row._count._all]));
    return {
      items: rows.map((row) => ({
        id: row.id, razaoSocial: row.razaoSocial, cnpj: row.cnpj, codigoCaixa: row.codigoCaixa, cidade: row.cidade, uf: row.uf, telefone: row.telefone, email: row.email,
        percentualRepasse: row.percentualRepasse.toFixed(2), statusContrato: row.statusContrato, criadoEm: row.criadoEm,
        acesso: row.usuarioOperacional ? { id: row.usuarioOperacional.id, nome: row.usuarioOperacional.nome, email: row.usuarioOperacional.email } : null,
        boloes: row._count.boloes, aRegistrar: pendingBy.get(row.id) ?? 0, mensagensNovas: unreadBy.get(row.id) ?? 0,
      })),
    };
  }

  /** Cadastra ou altera uma lotérica. O login é a conta do BL com o e-mail informado (a pessoa cria em /cadastro). */
  async savePartner(id: string | null, input: PartnerInput, actor: AuthUser) {
    const cnpj = input.cnpj !== undefined ? input.cnpj.replace(/\D/g, '') : undefined;
    if (cnpj !== undefined && cnpj.length !== 14) throw new BadRequestException('CNPJ precisa ter 14 números.');
    let operatorId: string | null | undefined;
    if (input.acessoEmail !== undefined) {
      const email = input.acessoEmail.trim().toLowerCase();
      if (!email) operatorId = null;
      else {
        const person = await this.prisma.usuario.findUnique({ where: { email }, select: { id: true, papel: true, desativadoEm: true } });
        if (!person || person.desativadoEm) throw new NotFoundException('Não há conta ativa com este e-mail. Peça para a pessoa se cadastrar no site (ou crie a conta em Usuários) e tente de novo.');
        if (person.papel === 'admin') throw new ConflictException('Use uma conta que não seja de administrador para a lotérica.');
        operatorId = person.id;
      }
    }
    const data = {
      ...(input.razaoSocial !== undefined ? { razaoSocial: input.razaoSocial.trim() } : {}),
      ...(cnpj !== undefined ? { cnpj } : {}),
      ...(input.codigoCaixa !== undefined ? { codigoCaixa: input.codigoCaixa.trim() || null } : {}),
      ...(input.cidade !== undefined ? { cidade: input.cidade.trim() } : {}),
      ...(input.uf !== undefined ? { uf: input.uf.trim().toUpperCase() } : {}),
      ...(input.telefone !== undefined ? { telefone: input.telefone.replace(/\D/g, '') || null } : {}),
      ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() || null } : {}),
      ...(input.percentualRepasse !== undefined ? { percentualRepasse: new Prisma.Decimal(input.percentualRepasse) } : {}),
      ...(input.statusContrato !== undefined ? { statusContrato: input.statusContrato } : {}),
      ...(operatorId !== undefined ? { usuarioOperacionalId: operatorId } : {}),
    };
    if (cnpj) {
      const clash = await this.prisma.lotericaParceira.findUnique({ where: { cnpj }, select: { id: true } });
      if (clash && clash.id !== id) throw new ConflictException('CNPJ já cadastrado.');
    }
    if (!id) {
      if (!data.razaoSocial || !data.cnpj || !data.cidade || !data.uf) throw new BadRequestException('Preencha razão social, CNPJ, cidade e UF.');
      const created = await this.prisma.lotericaParceira.create({ data: { razaoSocial: data.razaoSocial, cnpj: data.cnpj, cidade: data.cidade, uf: data.uf, codigoCaixa: data.codigoCaixa ?? null, telefone: data.telefone ?? null, email: data.email ?? null, percentualRepasse: data.percentualRepasse ?? new Prisma.Decimal(0), statusContrato: data.statusContrato ?? 'ativo', usuarioOperacionalId: operatorId ?? null } });
      await this.audit.record(this.prisma, { entidade: 'loterica_parceira', entidadeId: created.id, evento: 'loterica.criada', atorId: actor.id, payloadDepois: created as unknown as Prisma.InputJsonValue });
      if (created.usuarioOperacionalId) await this.welcome(created.usuarioOperacionalId, created.razaoSocial);
      return { id: created.id };
    }
    const before = await this.prisma.lotericaParceira.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Lotérica não encontrada.');
    const updated = await this.prisma.lotericaParceira.update({ where: { id }, data });
    await this.audit.record(this.prisma, { entidade: 'loterica_parceira', entidadeId: id, evento: 'loterica.alterada', atorId: actor.id, payloadAntes: before as unknown as Prisma.InputJsonValue, payloadDepois: updated as unknown as Prisma.InputJsonValue });
    if (updated.usuarioOperacionalId && updated.usuarioOperacionalId !== before.usuarioOperacionalId) await this.welcome(updated.usuarioOperacionalId, updated.razaoSocial);
    return { id };
  }

  private async welcome(userId: string, name: string) {
    await this.notifications.notify(userId, 'loterica.acesso', { titulo: 'Área da lotérica liberada', mensagem: `Sua conta agora acessa a área da lotérica ${name} no BL. Entre em /loterica para ver os jogos a registrar.`, link: '/loterica' }).catch(() => undefined);
  }

  /** Avisa a equipe (administração e operação) no painel, sem e-mail. */
  private async notifyStaff(tipo: string, payload: { titulo: string; mensagem: string; link: string; bolaoId?: string }) {
    try {
      const staff = await this.prisma.usuario.findMany({ where: { papel: { in: ['admin', 'operacao'] }, desativadoEm: null }, select: { id: true } });
      for (const person of staff) await this.notifications.notify(person.id, tipo, { ...payload, semEmail: true });
    } catch { /* aviso é complemento: não desfaz o que a lotérica fez */ }
  }
}
