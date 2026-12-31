import { financialReview } from './financial-review';
import {creditAccess,publicSale} from '../access/credit-access';
import { universalSearch } from './universal-search';
import { operationalStages, auditTrail, integrity, responsible, transfers, type Flags } from './integrity';
import { drawReview } from './draw-review';
import { routineHealth } from '../common/routine-health';
import { boletoReview } from '../payments/boleto-review';
import { canManage } from '../admin/superadmin';
import { monitorPools, reconcileRow, selectedPools } from './pool-monitor';
import { PROOF_TYPES } from '../attachments/proof';
import { poolCode, poolCodeRange, receiptRange } from '../pools/pool-code';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StatusComissao, StatusCota, StatusNotaFiscal, StatusPagamento, MetodoPagamento } from '@prisma/client';
import { AuthUser } from '../auth/auth.utils';
import { AuditService } from '../common/audit.service';
import { endOfBrazilDay, round2 } from '../common/brazil-time';
import { PrismaService } from '../common/prisma.service';
import { evaluateReleaseGate } from '../pools/release-gate';
import { buildCsv, buildXlsx, Column, formatCpf, formatDateBr, maskCpf, Row, Sheet } from './export.util';
import { brl, buildPdfReport, PdfKpi, PdfSection } from './pdf.util';
import { ReportQueryDto } from './reports.dto';
import { inviteCommissionTotals } from '../affiliate-rules/invite-commission';

/** Conteúdo do PDF: títulos, indicadores e tabelas (colunas escolhidas para caber na página). */
export interface PdfSpec { title: string; subtitle?: string; kpis?: PdfKpi[]; sections: PdfSection[]; footerNote?: string }
const NAMES: Record<string, string> = { pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão', pix_automatico: 'Pix Automático', manual: 'Manual' };
const pick = (columns: Column[], keys: string[], sums: string[] = []): Column[] => keys.map((key) => { const column = columns.find((item) => item.key === key); if (!column) throw new Error(`coluna ${key} inexistente`); return sums.includes(key) ? { ...column, sum: true } : column; });

interface Preview { preview:true; title:string; filters:string[]; sections:PdfSection[]; kpis?:PdfKpi[] }
export interface ReportFile { filename: string; contentType: string; buffer: Buffer }
const PAID_STATUSES: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];

const SALES_COLUMNS: Column[] = [
  { key: 'criadoEm', header: 'Data da venda', type: 'date' },
  { key: 'modalidade', header: 'Modalidade' },
  { key: 'concurso', header: 'Concurso', type: 'int', width: 11 },
  { key: 'sorteio', header: 'Sorteio', type: 'date' },
  { key: 'grupo', header: 'Grupo' },
  { key: 'codigoBolao', header: 'Código BL', width: 29 }, { key: 'bolao', header: 'Bolão (ID)', width: 12 },
  { key: 'participante', header: 'Participante', width: 30 },
  { key: 'cpf', header: 'CPF', width: 16 },
  { key: 'email', header: 'E-mail', width: 30 },
  { key: 'telefone', header: 'Telefone', width: 16 },
  { key: 'quantidade', header: 'Qtd. cotas', type: 'int', width: 10 },
  { key: 'valorCota', header: 'Valor da cota', type: 'money' },
  { key: 'valorTotal', header: 'Valor total', type: 'money' },
  { key: 'statusCota', header: 'Status da cota' },
  { key: 'statusPagamento', header: 'Pagamento' },
  { key: 'metodo', header: 'Forma' },
  { key: 'origem', header: 'Origem' },
  { key: 'pagoEm', header: 'Pago em', type: 'date' },
  { key: 'vencimento', header: 'Vencimento', type: 'date' },
  { key: 'custoBilhete', header: 'Custo dos jogos', type: 'money' },
  { key: 'taxaAdmin', header: 'Taxa de administração', type: 'money' },
  { key: 'afiliado', header: 'Afiliado (código)', width: 16 },
  { key: 'afiliadoNome', header: 'Afiliado (nome)', width: 26 },
  { key: 'comissao', header: 'Comissão', type: 'money' },
  { key: 'statusComissao', header: 'Status da comissão' },
  { key: 'observacao', header: 'Observação', width: 30 },
];

const MODALIDADE: Record<string, string> = { megasena: 'Mega-Sena', lotofacil: 'Lotofácil', quina: 'Quina', lotomania: 'Lotomania', duplasena: 'Dupla Sena', timemania: 'Timemania', diadesorte: 'Dia de Sorte', supersete: 'Super Sete', maismilionaria: '+Milionária' };
const PAYMENT_LABEL: Record<string, string> = { confirmado: 'Paga', pendente: 'Aguardando pagamento', falhou: 'Não paga', estornado: 'Devolvida', sem: 'Sem cobrança' };
const COMMISSION_LABEL: Record<string, string> = { pendente: 'A pagar', paga: 'Paga', cancelada: 'Cancelada' };
const NOTE_LABEL: Record<string, string> = { aguardando: 'Aguardando', aguardando_certificado: 'Aguardando', erro: 'Com erro', cancelada: 'Cancelada' };
/** Colunas dos extratos (afiliado e cliente): curtas e diretas, prontas para imprimir. */
const STATEMENT_COLUMNS: Column[] = [
  { key: 'criadoEm', header: 'Data', type: 'date' },
  { key: 'codigoBolao', header: 'Código BL', width: 29 }, { key: 'bolao', header: 'Bolão', width: 28 },
  { key: 'sorteio', header: 'Sorteio', type: 'date' },
  { key: 'participante', header: 'Cliente', width: 26 },
  { key: 'quantidade', header: 'Cotas', type: 'int', width: 8 },
  { key: 'valorTotal', header: 'Valor', type: 'money' },
  { key: 'situacao', header: 'Situação', width: 20 },
  { key: 'pagoEm', header: 'Pago em', type: 'date' },
  { key: 'metodo', header: 'Forma', width: 10 },
  { key: 'taxaAdmin', header: 'Taxa de administração', type: 'money' },
  { key: 'comissao', header: 'Comissão', type: 'money' },
  { key: 'statusComissao', header: 'Situação da comissão', width: 14 },
  { key: 'nota', header: 'Nota fiscal', width: 14 },
  { key: 'afiliado', header: 'Vendido por', width: 24 },
];

type ShareFull = Prisma.CotaGetPayload<{ include: { bolao: { include: { concurso: true; grupo: true } }; comprador: true; pagamento: true; afiliadoReferencia: { include: { usuario: { select: { nome: true } } } }; comissao: true } }>;
const SHARE_INCLUDE = { bolao: { include: { concurso: true, grupo: true } }, comprador: true, pagamento: true, afiliadoReferencia: { include: { usuario: { select: { nome: true } } } }, comissao: true } as const;

const byText = (a: unknown, b: unknown) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR', { sensitivity: 'base' });
const time = (value: unknown) => (value instanceof Date ? value.getTime() : value ? new Date(String(value)).getTime() : 0);
/**
 * Ordem das linhas na tela e nos arquivos. "bolao": separado por bolão (modalidade e concurso) e, dentro dele, nome A-Z.
 * "nome": nome A-Z. "data": mais recente primeiro. "data_asc": mais antiga primeiro.
 */
export function sortReportRows<T extends Row>(rows: T[], ordem: string | undefined, nameKey = 'participante', dateKey = 'criadoEm'): T[] {
  const byName = (a: T, b: T) => byText(a[nameKey], b[nameKey]) || time(b[dateKey]) - time(a[dateKey]);
  const copy = [...rows];
  if (ordem === 'bolao') return copy.sort((a, b) => byText(a.modalidade, b.modalidade) || Number(a.concurso ?? 0) - Number(b.concurso ?? 0) || byText(a.grupo, b.grupo) || Number(a.valorCota ?? 0) - Number(b.valorCota ?? 0) || byText(a.bolaoId, b.bolaoId) || byName(a, b));
  if (ordem === 'nome') return copy.sort(byName);
  if (ordem === 'data_asc') return copy.sort((a, b) => time(a[dateKey]) - time(b[dateKey]) || byName(a, b));
  if (ordem === 'data') return copy.sort((a, b) => time(b[dateKey]) - time(a[dateKey]) || byName(a, b));
  return copy;
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private range(query: ReportQueryDto): { gte?: Date; lte?: Date } | undefined {
    const range: { gte?: Date; lte?: Date } = {};
    if (query.de) range.gte = new Date(`${query.de}T00:00:00.000-03:00`);
    if (query.ate) range.lte = endOfBrazilDay(query.ate);
    if (range.gte && range.lte && range.gte > range.lte) throw new BadRequestException('A data inicial deve ser anterior à final.');
    return range.gte || range.lte ? range : undefined;
  }

  private person(query:ReportQueryDto):Prisma.CotaWhereInput {
    const term=query.busca?.trim();
    if(!term) return {};
    const code=poolCodeRange(term);
    if(code)return {bolaoId:code};
    const receipt=receiptRange(term);
    if(receipt)return {id:receipt};
    const field={contains:term,mode:'insensitive' as const};
    return {OR:[{titularNome:field},{comprador:{nome:field}},{comprador:{email:field}},
      {pagamento:{pspTransactionId:field}}, {afiliadoReferencia:{usuario:{nome:field}}},
      ...(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(term) ? [{id:term},{pagamento:{id:term}}] : [])]};
  }

  private salesWhere(query: ReportQueryDto): Prisma.CotaWhereInput {
    const range = this.range(query);
    const and: Prisma.CotaWhereInput[] = query.busca?[this.person(query)]:[];
    if (query.statusPagamento === 'sem_pagamento') and.push({ pagamento: null });
    else if (query.statusPagamento) and.push({ pagamento: { status: query.statusPagamento as StatusPagamento } });
    return {
      ...(range ? { criadoEm: range } : {}),
      ...(query.status ? { status: query.status as StatusCota } : {}),
      ...(query.bolaoId ? { bolaoId: query.bolaoId } : {}),
      ...(query.afiliadoId ? { afiliadoReferenciaId: query.afiliadoId } : {}),
      origemVenda:query.origem||{notIn:['prazo_excluido','prazo_estornado']},
      ...(and.length ? { AND: and } : {}),
    };
  }

  private shareRow(share: ShareFull, full: boolean): Row {
    const payment = share.pagamento;
    const expired = share.status === StatusCota.reservada && share.expiraReservaEm !== null && share.expiraReservaEm < new Date();
    return {
      cotaId: share.id, pagamentoId: payment?.id ?? null, comprador: payment?.origem==="a_prazo"?share.titularNome:share.comprador.nome,
      criadoEm: share.criadoEm,
      modalidade: share.bolao.concurso.modalidade,
      concurso: share.bolao.concurso.numeroConcurso,
      sorteio: share.bolao.concurso.dataSorteio,
      grupo: share.bolao.grupo.nome,
      codigoBolao: poolCode(share.bolaoId), bolao: share.bolaoId.slice(0, 8),
      bolaoId: share.bolaoId,
      participante: share.titularNome,
      cpf: full ? formatCpf(share.titularCpf) : maskCpf(share.titularCpf),
      email: share.comprador.email,
      telefone: share.comprador.telefone,
      quantidade: share.quantidade,
      valorCota: Number(share.bolao.valorCota),
      valorTotal: share.origemVenda==='cortesia' ? 0 : payment ? Number(payment.valorBruto) : round2(Number(share.bolao.valorCota) * share.quantidade),
      statusCota: expired ? 'reservada (vencida)' : share.status,
      statusPagamento: payment ? payment.status : 'sem cobrança',
      metodo: payment?.origem==='a_prazo'?'Crédito BL':payment ? payment.metodo : null,
      origem: share.origemVenda,
      pagoEm: payment?.confirmadoEm ?? null,
      vencimento: payment?.vencimentoEm ?? share.expiraReservaEm,
      custoBilhete: payment && payment.status === StatusPagamento.confirmado ? Number(payment.valorCustoBilhete) : null,
      taxaAdmin: payment && payment.status === StatusPagamento.confirmado ? Number(payment.valorTaxaAdmin) : null,
      afiliado: share.afiliadoReferencia?.codigoAfiliado ?? null,
      afiliadoNome: share.afiliadoReferencia?.usuario?.nome ?? null,
      comissao: share.comissao ? Number(share.comissao.valor) : null,
      statusComissao: share.comissao?.status ?? null,
      observacao: payment?.observacao ?? null,
    };
  }

  private async deliver(admin: AuthUser, tipo: string, query: ReportQueryDto, base: string, sheets: Sheet[], pdf?: PdfSpec): Promise<ReportFile | Preview | { json: true }> {
    const format = query.formato ?? 'json';
    if (format === 'json') return { json: true };
    if(tipo!=='pagamentos'&&!await creditAccess(this.prisma,admin,'ver-recebiveis')){
      for(const section of [...sheets,...(pdf?.sections??[])])for(const row of section.rows){
        if(['a_prazo','prazo_quitado','prazo_estornado','prazo_excluido'].includes(String(row.origem)))publicSale(row);
      }
    }
    if (query.previa === '1') {
      // Mesmos dados e limites do arquivo. Nenhuma geração binária ou evento de exportação.
      const sections = format === 'pdf' && pdf ? pdf.sections : (format === 'csv' ? sheets.slice(0, 1) : sheets)
        .map(sheet => ({ title: sheet.name, columns: sheet.columns, rows: sheet.rows }));
      return { preview:true, title:pdf?.title ?? base, filters:this.describeFilters(query),
        kpis:format === 'pdf' ? pdf?.kpis : undefined,
        sections:sections.map(section=>({...section,rows:section.rows.map(row=>
          Object.fromEntries(section.columns.map(col=>[col.key,row[col.key]])))})) };
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const total = sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
    await this.audit.record(this.prisma, { entidade: 'relatorio', entidadeId: admin.id, evento: 'relatorio.exportado', atorId: admin.id, payloadDepois: { tipo, formato: format, filtros: { ...query }, linhas: total } as unknown as Prisma.InputJsonValue });
    if (format === 'pdf') {
      const spec: PdfSpec = pdf ?? { title: base, sections: sheets.map((sheet) => ({ title: sheet.name, columns: sheet.columns.slice(0, 10), rows: sheet.rows })) };
      const filters = this.describeFilters(query);
      return { filename: `${base}-${stamp}.pdf`, contentType: 'application/pdf', buffer: await buildPdfReport({ ...spec, filters, generatedBy: admin.email ?? admin.id }) };
    }
    if (format === 'csv') {
      const main = sheets[0] as Sheet;
      return { filename: `${base}-${stamp}.csv`, contentType: 'text/csv; charset=utf-8', buffer: buildCsv(main.columns, main.rows) };
    }
    return { filename: `${base}-${stamp}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await buildXlsx(sheets, base) };
  }

  private limit(query: ReportQueryDto): number {
    return query.formato === 'csv' || query.formato === 'xlsx' ? 20000 : query.formato === 'pdf' ? 3000 : 500;
  }

  private describeFilters(query: ReportQueryDto): string[] {
    const out: string[] = [];
    const brDate = (value: string) => value.split('-').reverse().join('/');
    if (query.de || query.ate) out.push(`Período: ${query.de ? brDate(query.de) : 'início'} a ${query.ate ? brDate(query.ate) : 'hoje'}`);
    if(query.selecao)out.push('Seleção de '+selectedPools(query.selecao).length+' bolão(ões)');
    if (query.situacaoBolao) out.push(query.situacaoBolao==='andamento'?'Bolões em andamento':'Bolões encerrados');
    if (query.busca?.trim()) out.push('Busca: '+query.busca.trim());
    if (query.status) out.push(`Cota: ${query.status}`);
    if (query.statusPagamento) out.push(`Pagamento: ${query.statusPagamento.replace('_', ' ')}`);
    if (query.metodo) out.push(`Forma: ${NAMES[query.metodo] ?? query.metodo}`);
    if (query.origem) out.push(`Origem: ${query.origem}`);
    if (query.statusNota) out.push(`Nota: ${query.statusNota}`);
    if (query.bolaoId) out.push(`Bolão: ${poolCode(query.bolaoId)}`);
    if (query.afiliadoId) out.push(`Afiliado: ${query.afiliadoId.slice(0, 8)}`);
    return out;
  }

  /** Resumo executivo: receita, taxa, comissões, inadimplência e pendências. */
  async summary(query: ReportQueryDto, admin?: AuthUser) {
    const range = this.range(query);
    const paymentWhere: Prisma.PagamentoWhereInput = { status: StatusPagamento.confirmado, ...(range ? { confirmadoEm: range } : {}) };
    const [totals, byMethod, sharesByStatus, commissions, orphans, waiting] = await Promise.all([
      this.prisma.pagamento.aggregate({ where: paymentWhere, _sum: { valorBruto: true, valorTaxaAdmin: true, valorCustoBilhete: true, valorComissaoAfiliado: true }, _count: true }),
      this.prisma.pagamento.groupBy({ by: ['metodo'], where: paymentWhere, _sum: { valorBruto: true }, _count: true }),
      this.prisma.cota.groupBy({ by: ['status'], where: range ? { criadoEm: range } : {}, _sum: { quantidade: true }, _count: true }),
      this.prisma.comissao.groupBy({ by: ['status'], where: range ? { criadoEm: range } : {}, _sum: { valor: true }, _count: true }),
      this.prisma.pagamento.count({ where: { status: StatusPagamento.confirmado, cota: { status: { in: [StatusCota.cancelada, StatusCota.estornada] } } } }),
      this.prisma.cota.findMany({ where: { status: StatusCota.reservada, ...(range ? { criadoEm: range } : {}) }, select: { quantidade: true, expiraReservaEm: true, bolao: { select: { valorCota: true } } } }),
    ]);
    const now = new Date();
    const waitingValue = waiting.filter((share) => !share.expiraReservaEm || share.expiraReservaEm > now).reduce((sum, share) => sum + Number(share.bolao.valorCota) * share.quantidade, 0);
    const overdueValue = waiting.filter((share) => share.expiraReservaEm && share.expiraReservaEm <= now).reduce((sum, share) => sum + Number(share.bolao.valorCota) * share.quantidade, 0);
    const commissionMap = Object.fromEntries(commissions.map((row) => [row.status, Number(row._sum.valor ?? 0)]));
    const gross = Number(totals._sum.valorBruto ?? 0);
    const fees = Number(totals._sum.valorTaxaAdmin ?? 0);
    const commissionTotal = (commissionMap[StatusComissao.pendente] ?? 0) + (commissionMap[StatusComissao.paga] ?? 0);
    // Comissão de quem convidou o afiliado também sai da taxa de administração.
    const invite = await inviteCommissionTotals(this.prisma, range ? { criadoEm: range } : {});
    const inviteTotal = invite.pendente + invite.paga;
    const result = {
      periodo: { de: query.de ?? null, ate: query.ate ?? null },
      receitaBruta: round2(gross),
      custoJogos: round2(Number(totals._sum.valorCustoBilhete ?? 0)),
      taxaAdministracao: round2(fees),
      comissoes: { pendente: round2(commissionMap[StatusComissao.pendente] ?? 0), paga: round2(commissionMap[StatusComissao.paga] ?? 0), cancelada: round2(commissionMap[StatusComissao.cancelada] ?? 0), total: round2(commissionTotal) },
      comissoesConvite: { pendente: invite.pendente, paga: invite.paga, cancelada: invite.cancelada, total: round2(inviteTotal) },
      resultadoLiquidoPlataforma: round2(fees - commissionTotal - inviteTotal),
      pagamentosConfirmados: totals._count,
      ticketMedio: totals._count ? round2(gross / totals._count) : 0,
      aReceber: { valorAguardando: round2(waitingValue), valorVencido: round2(overdueValue) },
      pagamentosSemCotaParaEstorno: orphans,
      porMetodo: byMethod.map((row) => ({ metodo: row.metodo, pagamentos: row._count, valor: round2(Number(row._sum.valorBruto ?? 0)) })),
      cotasPorStatus: sharesByStatus.map((row) => ({ status: row.status, registros: row._count, cotas: row._sum.quantidade ?? 0 })),
    };
    if (!admin || !query.formato || query.formato === 'json') return result;
    const indicators: Row[] = [
      { indicador: 'Receita bruta (pagamentos confirmados)', valor: result.receitaBruta },
      { indicador: 'Custo dos jogos (vai para a CAIXA)', valor: result.custoJogos },
      { indicador: 'Taxa de administração (receita da plataforma)', valor: result.taxaAdministracao },
      { indicador: 'Comissões de afiliados (a pagar)', valor: result.comissoes.pendente },
      { indicador: 'Comissões de afiliados (pagas)', valor: result.comissoes.paga },
      { indicador: 'Resultado líquido da plataforma', valor: result.resultadoLiquidoPlataforma },
      { indicador: 'Pagamentos confirmados', valor: result.pagamentosConfirmados },
      { indicador: 'Ticket médio', valor: result.ticketMedio },
      { indicador: 'A receber (reservas dentro do prazo)', valor: result.aReceber.valorAguardando },
      { indicador: 'Vencido (reservas expiradas)', valor: result.aReceber.valorVencido },
      { indicador: 'Pagamentos sem cota (estornar)', valor: result.pagamentosSemCotaParaEstorno },
      { indicador: 'Comissões de quem convidou o afiliado (a pagar)', valor: result.comissoesConvite.pendente },
      { indicador: 'Comissões de quem convidou o afiliado (pagas)', valor: result.comissoesConvite.paga },
    ];
    const indicatorColumns: Column[] = [{ key: 'indicador', header: 'Indicador', width: 50 }, { key: 'valor', header: 'Valor', type: 'text', width: 22 }];
    const display: Row[] = indicators.map((row, index) => ({ indicador: row.indicador, valor: index === 6 || index === 10 ? String(row.valor) : brl(Number(row.valor)) }));
    const methodRows: Row[] = result.porMetodo.map((row) => ({ metodo: NAMES[row.metodo] ?? row.metodo, pagamentos: row.pagamentos, valor: row.valor }));
    const methodColumns: Column[] = [{ key: 'metodo', header: 'Forma de pagamento', width: 30 }, { key: 'pagamentos', header: 'Pagamentos', type: 'int', sum: true }, { key: 'valor', header: 'Valor', type: 'money', sum: true }];
    const statusRows: Row[] = result.cotasPorStatus.map((row) => ({ status: row.status, registros: row.registros, cotas: row.cotas }));
    const statusColumns: Column[] = [{ key: 'status', header: 'Situação da cota', width: 30 }, { key: 'registros', header: 'Reservas/vendas', type: 'int', sum: true }, { key: 'cotas', header: 'Cotas', type: 'int', sum: true }];
    const pdf: PdfSpec = {
      title: 'Resumo executivo',
      subtitle: 'Receita, o que fica com a plataforma, comissões, valores a receber e pendências do período.',
      kpis: [
        { label: 'Receita bruta', value: brl(result.receitaBruta), hint: `${result.pagamentosConfirmados} pagamentos` },
        { label: 'Custo dos jogos', value: brl(result.custoJogos) },
        { label: 'Taxa de administração', value: brl(result.taxaAdministracao) },
        { label: 'Comissões', value: brl(round2(result.comissoes.total + result.comissoesConvite.total)) },
        { label: 'Resultado da plataforma', value: brl(result.resultadoLiquidoPlataforma) },
      ],
      sections: [
        { title: 'Indicadores', columns: indicatorColumns, rows: display },
        { title: 'Por forma de pagamento', columns: methodColumns, rows: methodRows },
        { title: 'Cotas por situação', columns: statusColumns, rows: statusRows },
      ],
    };
    return this.deliver(admin, 'resumo', query, 'resumo-bolao-livre', [
      { name: 'Indicadores', columns: [{ key: 'indicador', header: 'Indicador', width: 50 }, { key: 'valor', header: 'Valor', type: 'text', width: 22 }], rows: indicators.map((row) => ({ indicador: row.indicador, valor: typeof row.valor === 'number' ? row.valor : String(row.valor) })) },
      { name: 'Por forma', columns: methodColumns, rows: methodRows },
      { name: 'Cotas por situação', columns: statusColumns, rows: statusRows },
    ], pdf);

  }

  /** Controle de cotas por bolão: vendidas, pagas, aguardando, livres, participantes e receita. */
  financialReview(actor:AuthUser,period:unknown,after?:string,until?:string){return financialReview(this.prisma,actor,period,after,until);}
  search360(actor:AuthUser,term:unknown,page?:unknown){return universalSearch(this.prisma,actor,term,page)}

  async pending(actor: AuthUser) {
    const now = new Date();
    const items: Row[] = [];
    let after: string | undefined;
    // Lotes por chave para cobrir também os bolões anteriores aos 300 mais recentes.
    for (;;) {
      const batch = await this.prisma.bolao.findMany({
        where: after ? { id: { gt: after } } : {},
        take: 100, orderBy: { id: 'asc' },
        select: {
          id: true, status: true, registradoEm: true, comprovanteUrl: true, teste: true, arquivadoEm: true, cotasVendidas:true,totalCotas:true,cotasIlimitadas:true,premioTotal:true,
          criadoPor:true, criador:{select:{id:true,papel:true,nome:true,email:true,desativadoEm:true}},
          concurso: { select: { modalidade: true, numeroConcurso: true, cutoffAt: true, dataSorteio: true, fonteSincronizacao: true, especial: true } },
        },
      });
      if (!batch.length) break;
      const ids = batch.map(p => p.id);
      const flags=new Map<string,Flags>();
      const [states, paid] = await Promise.all([
        monitorPools(this.prisma, ids, now,{pools:batch,flags}),
        this.prisma.cota.groupBy({by:['bolaoId'],where:{bolaoId:{in:ids},status:{in:PAID_STATUSES}},_sum:{quantidade:true}}),
      ]);
      const sold = new Set(paid.filter(x => Number(x._sum.quantidade)>0).map(x => x.bolaoId));
      for (const p of batch) {
        const { jogosCadastrados, provas, comprovantesVisiveis, notasErro, semNota, vencidas, divergencias } = states.get(p.id)!;
        items.push({
          ...flags.get(p.id), ...drawReview(p.concurso), id:p.id, status:p.status, modalidade:p.concurso.modalidade, concurso:p.concurso.numeroConcurso,
          corte:p.concurso.cutoffAt, sorteio:p.concurso.dataSorteio, teste:p.teste, arquivado:Boolean(p.arquivadoEm),
          registrado:Boolean(p.registradoEm)||['registrado','apurado'].includes(p.status),
          comprovanteExterno:Boolean(p.comprovanteUrl), temVenda:sold.has(p.id),
          minha:p.criadoPor===actor.id,
          responsavel:p.criadoPor===actor.id?'Você':!p.criador||p.criador.desativadoEm?'Equipe administrativa':
            canManage(actor,p.criador)?p.criador.nome:'Responsável da equipe',
          jogosCadastrados, provas, comprovantesVisiveis, notasErro, semNota, vencidas, divergencias,
        });
      }
      if (batch.length<100) break;
      after=batch[batch.length-1]!.id;
    }
    return { atualizadoEm: now, items, rotinas: await routineHealth(this.prisma, new Date()) };
  }

  async pools(query: ReportQueryDto, admin?: AuthUser): Promise<Row[] | ReportFile | Preview | { json: true }> {
    const range = this.range(query);
    const selection=query.selecao!==undefined?selectedPools(query.selecao):null;
    const pools = await this.prisma.bolao.findMany({ where: { ...(range ? { criadoEm: range } : {}),
      ...(selection?{AND:[{id:{in:selection}}]}:{}),
      ...(query.bolaoId?{id:query.bolaoId}:{}),
      ...(query.situacaoBolao?{status:query.situacaoBolao==='andamento'?{in:['rascunho','aberto']}:{notIn:['rascunho','aberto']}}:{}) }, include: { concurso: true, grupo: { select: { nome: true } } }, orderBy: { criadoEm: 'desc' }, take: this.limit(query) > 500 ? 3000 : 300 });
    const ids = pools.map((pool) => pool.id);
    if(selection && selection.length!==ids.length)throw new BadRequestException('A lista mudou. Atualize os bolões antes de exportar.');
    const flags=new Map<string,Flags>();
    const monitoring=query.monitor==='1'?await monitorPools(this.prisma,ids,new Date(),{pools,flags}):null;
    const grouped = await this.prisma.cota.groupBy({ by: ['bolaoId', 'status'], where: { bolaoId: { in: ids } }, _sum: { quantidade: true, valorPago: true } });
    const buyers = await this.prisma.cota.findMany({ where: { bolaoId: { in: ids }, status: { in: PAID_STATUSES } }, select: { bolaoId: true, compradorId: true } });
    const buyersByPool = new Map<string, Set<string>>();
    for (const buyer of buyers) buyersByPool.set(buyer.bolaoId, (buyersByPool.get(buyer.bolaoId) ?? new Set()).add(buyer.compradorId));
    const rows: Row[] = pools.map((pool) => {
      const own = grouped.filter((row) => row.bolaoId === pool.id);
      const qty = (statuses: StatusCota[]) => own.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + (row._sum.quantidade ?? 0), 0);
      const paidValue = own.filter((row) => PAID_STATUSES.includes(row.status)).reduce((sum, row) => sum + Number(row._sum.valorPago ?? 0), 0);
      const paid = qty(PAID_STATUSES);
      const waiting = qty([StatusCota.reservada]);
      const unlimited = pool.cotasIlimitadas || pool.totalCotas === null;
      return {
        ...(monitoring?{...flags.get(pool.id),...monitoring.get(pool.id),...drawReview(pool.concurso),corte:pool.concurso.cutoffAt,
          registrado:Boolean(pool.registradoEm)||['registrado','apurado'].includes(pool.status),
          comprovanteExterno:Boolean(pool.comprovanteUrl),teste:pool.teste,arquivado:Boolean(pool.arquivadoEm)}:{}),
        codigoBolao: poolCode(pool.id), id: pool.id, status: pool.status, modalidade: pool.concurso.modalidade, concurso: pool.concurso.numeroConcurso, sorteio: pool.concurso.dataSorteio, grupo: pool.grupo.nome,
        valorCota: Number(pool.valorCota), totalCotas: pool.totalCotas, cotasIlimitadas: pool.cotasIlimitadas,
        cotasPagas: paid, cotasAguardando: waiting, cotasCanceladas: qty([StatusCota.cancelada, StatusCota.estornada]),
        cotasLivres: unlimited ? null : Math.max((pool.totalCotas ?? 0) - paid - waiting, 0),
        percentualVendido: unlimited || !pool.totalCotas ? null : Math.round((paid / pool.totalCotas) * 1000) / 10,
        participantes: buyersByPool.get(pool.id)?.size ?? 0,
        aReceber: round2(waiting * Number(pool.valorCota)),
        receita: round2(paidValue),
        gatilhoLiberacao: pool.premioMinimoLiberacao === null ? null : Number(pool.premioMinimoLiberacao),
        liberado: pool.premioMinimoLiberacao === null ? null : Boolean(pool.liberadoEm) || Number(pool.concurso.valorEstimadoPremio ?? 0) >= Number(pool.premioMinimoLiberacao),
      };
    });
    if(selection){
      const rank=new Map(selection.map((id,i)=>[id,i]));
      rows.sort((a,b)=>rank.get(String(a.id))!-rank.get(String(b.id))!);
    } else if (query.ordem) rows.splice(0, rows.length, ...sortReportRows(rows, query.ordem === 'nome' ? 'bolao' : query.ordem, 'grupo', 'sorteio'));
    if (!admin || !query.formato || query.formato === 'json') return rows;
    const columns: Column[] = [
      { key: 'codigoBolao', header: 'Código BL', width: 29 }, { key: 'modalidade', header: 'Modalidade' }, { key: 'concurso', header: 'Concurso', type: 'int', width: 11 }, { key: 'sorteio', header: 'Sorteio', type: 'date' }, { key: 'grupo', header: 'Grupo', width: 22 },
      { key: 'status', header: 'Situação' }, { key: 'valorCota', header: 'Valor da cota', type: 'money' }, { key: 'totalCotas', header: 'Total de cotas', type: 'int', width: 12 },
      { key: 'cotasPagas', header: 'Cotas pagas', type: 'int', width: 12, sum: true }, { key: 'cotasAguardando', header: 'Aguardando pgto.', type: 'int', width: 14, sum: true }, { key: 'cotasCanceladas', header: 'Canceladas', type: 'int', width: 12, sum: true },
      { key: 'cotasLivres', header: 'Cotas livres', type: 'int', width: 12 }, { key: 'percentualVendido', header: '% vendido', width: 10 }, { key: 'participantes', header: 'Participantes', type: 'int', width: 13, sum: true },
      { key: 'aReceber', header: 'A receber', type: 'money', sum: true }, { key: 'receita', header: 'Receita paga', type: 'money', sum: true },
      { key: 'gatilhoLiberacao', header: 'Gatilho de liberação', type: 'money' }, { key: 'liberado', header: 'Liberado?' }, { key: 'id', header: 'ID do bolão', width: 38 },
    ];
    const pdf: PdfSpec = {
      title: 'Controle de cotas por bolão',
      subtitle: 'Para cada bolão: cotas pagas, aguardando pagamento, livres, quantidade de participantes e receita.',
      kpis: [
        { label: 'Bolões', value: String(rows.length) },
        { label: 'Cotas pagas', value: String(rows.reduce((sum, row) => sum + Number(row.cotasPagas ?? 0), 0)) },
        { label: 'Aguardando pagamento', value: String(rows.reduce((sum, row) => sum + Number(row.cotasAguardando ?? 0), 0)) },
        { label: 'A receber', value: brl(rows.reduce((sum, row) => sum + Number(row.aReceber ?? 0), 0)) },
        { label: 'Receita paga', value: brl(rows.reduce((sum, row) => sum + Number(row.receita ?? 0), 0)) },
      ],
      sections: [{ title: 'Bolões', columns: pick(columns, ['codigoBolao', 'modalidade', 'concurso', 'sorteio', 'grupo', 'status', 'valorCota', 'totalCotas', 'cotasPagas', 'cotasAguardando', 'cotasLivres', 'percentualVendido', 'participantes', 'receita'], ['cotasPagas', 'cotasAguardando', 'participantes', 'receita']), rows: rows.map((row) => ({ ...row, percentualVendido: row.percentualVendido === null ? 'ilimitadas' : `${String(row.percentualVendido).replace('.', ',')}%`, cotasLivres: row.cotasLivres === null ? 'ilimitadas' : row.cotasLivres })) }],
    };
    const exportRows = rows.map((row) => ({ ...row, liberado: row.liberado === null ? null : row.liberado ? 'Sim' : 'Não', percentualVendido: row.percentualVendido === null ? 'ilimitadas' : `${String(row.percentualVendido).replace('.', ',')}%`, cotasLivres: row.cotasLivres === null ? 'ilimitadas' : row.cotasLivres }));
    return this.deliver(admin, 'boloes', query, 'controle-cotas-bolao-livre', [{ name: 'Bolões', columns, rows: exportRows }], pdf);
  }

  async sales(query: ReportQueryDto, admin: AuthUser) {
    const full = true; // painel exclusivo do administrador: CPF completo, sem máscara
    const shares = await this.prisma.cota.findMany({ where: this.salesWhere(query), include: SHARE_INCLUDE, orderBy: { criadoEm: 'desc' }, take: this.limit(query) });
    const rows = sortReportRows(shares.map((share) => this.shareRow(share, full)), query.ordem);
    const paidRows = rows.filter((row) => row.statusPagamento === 'confirmado');
    const pdf: PdfSpec = {
      title: 'Relatório de vendas de cotas',
      subtitle: 'Quem comprou, quantas cotas, quanto pagou e a situação de cada pagamento.',
      kpis: [
        { label: 'Vendas listadas', value: String(rows.length) },
        { label: 'Cotas vendidas', value: String(rows.reduce((sum, row) => sum + Number(row.quantidade ?? 0), 0)) },
        { label: 'Valor total', value: brl(rows.reduce((sum, row) => sum + Number(row.valorTotal ?? 0), 0)) },
        { label: 'Vendas confirmadas', value: brl(paidRows.reduce((sum, row) => sum + Number(row.valorTotal ?? 0), 0)), hint: `${paidRows.length} pagamentos confirmados` },
        { label: 'Taxa da plataforma', value: brl(paidRows.reduce((sum, row) => sum + Number(row.taxaAdmin ?? 0), 0)) },
      ],
      sections: [{ title: 'Vendas', columns: pick(SALES_COLUMNS, ['codigoBolao', 'criadoEm', 'modalidade', 'concurso', 'participante', 'cpf', 'quantidade', 'valorTotal', 'statusCota', 'statusPagamento', 'metodo', 'pagoEm', 'taxaAdmin', 'afiliado'], ['quantidade', 'valorTotal', 'taxaAdmin']), rows }],
    };
    const delivered = await this.deliver(admin, 'vendas', query, 'vendas-bolao-livre', [{ name: 'Vendas', columns: SALES_COLUMNS, rows }], pdf);
    return 'json' in delivered ? { colunas: SALES_COLUMNS, linhas: rows, total: rows.length } : delivered;
  }

  /** Inadimplência: cotas aguardando pagamento ou vencidas, mais pagamentos recebidos sem cota. */
  async unpaid(query: ReportQueryDto, admin: AuthUser) {
    const full = true; // painel exclusivo do administrador: CPF completo, sem máscara
    const range = this.range(query);
    const shares = await this.prisma.cota.findMany({
      where: { ...(range ? { criadoEm: range } : {}), ...(query.bolaoId ? { bolaoId: query.bolaoId } : {}), AND:[this.person(query)], OR: [{ status: StatusCota.reservada }, { status: StatusCota.cancelada, OR: [{ pagamento: null }, { pagamento: { status: { not: StatusPagamento.confirmado } } }] }] },
      include: SHARE_INCLUDE,
      orderBy: { criadoEm: 'desc' },
      take: this.limit(query),
    });
    const orphans = await this.prisma.cota.findMany({ where: { AND:[this.person(query)], ...(range?{criadoEm:range}:{}), ...(query.bolaoId?{bolaoId:query.bolaoId}:{}), status: { in: [StatusCota.cancelada, StatusCota.estornada] }, pagamento: { status: StatusPagamento.confirmado } }, include: SHARE_INCLUDE, orderBy: { criadoEm: 'desc' }, take: 500 });
    const rows = sortReportRows(shares.map((share) => this.shareRow(share, full)), query.ordem);
    const orphanRows = orphans.map((share) => ({ ...this.shareRow(share, full), situacao: 'Pago sem cota — estornar ao participante' }));
    const columns: Column[] = [...SALES_COLUMNS.slice(0, 26)];
    const pdf: PdfSpec = {
      title: 'Relatório de cotas não pagas (inadimplência)',
      subtitle: 'Reservas aguardando pagamento ou vencidas, para cobrança. Pagamentos recebidos sem cota aparecem na segunda tabela e devem ser estornados.',
      kpis: [
        { label: 'Reservas em aberto', value: String(rows.length) },
        { label: 'Valor a receber', value: brl(rows.reduce((sum, row) => sum + Number(row.valorTotal ?? 0), 0)) },
        { label: 'Pagos sem cota (estornar)', value: String(orphanRows.length) },
      ],
      sections: [
        { title: 'Aguardando pagamento / vencidas', columns: pick(SALES_COLUMNS, ['codigoBolao', 'criadoEm', 'modalidade', 'concurso', 'participante', 'telefone', 'email', 'quantidade', 'valorTotal', 'statusCota', 'metodo', 'vencimento'], ['quantidade', 'valorTotal']), rows },
        { title: 'Pagamentos recebidos sem cota (estornar ao participante)', columns: pick(SALES_COLUMNS, ['codigoBolao', 'criadoEm', 'concurso', 'participante', 'telefone', 'email', 'valorTotal', 'metodo', 'pagoEm'], ['valorTotal']), rows: orphanRows, emptyText: 'Nenhum pagamento órfão. Tudo conciliado.' },
      ],
    };
    const delivered = await this.deliver(admin, 'inadimplencia', query, 'nao-pagos-bolao-livre', [
      { name: 'Não pagos', columns, rows },
      { name: 'Pagos sem cota (estornar)', columns: [...columns, { key: 'situacao', header: 'Situação', width: 40 }], rows: orphanRows },
    ], pdf);
    return 'json' in delivered ? { colunas: columns, linhas: rows, pagosSemCota: orphanRows, total: rows.length } : delivered;
  }

  /** Ficha completa do bolão: resumo, jogos e participantes. */
  async poolSheet(id: string, query: ReportQueryDto, admin: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: {
      concurso: { include: { resultado: { select: { numerosSorteados: true, numerosSegundoSorteio: true, apuradoEm:true } } } },
      criador:{select:{nome:true,email:true,id:true,papel:true}},grupo: true, jogos: { orderBy: { ordem: 'asc' } },
      anexos: { where: { removidoEm: null, cotaId: null, tipo: { in: [...PROOF_TYPES] } }, select: { visivelParticipantes: true, criadoEm:true } },
    } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    const full = true; // painel exclusivo do administrador: CPF completo, sem máscara
    const shares = await this.prisma.cota.findMany({ where: { bolaoId: id,origemVenda:{not:'prazo_excluido'} }, include: {
      ...SHARE_INCLUDE, pagamento: { include: { notaFiscal: { select: { status: true, numero: true } } } },
    }, orderBy: [{ titularNome: 'asc' }, { criadoEm: 'asc' }] });
    const rows = shares.map((share) => ({
      ...this.shareRow(share, full),
      valorPagoCota:share.valorPago==null?null:Number(share.valorPago),
      cobranca:share.pagamento?.pspTransactionId??null,
      divergencia:reconcileRow(share.status,share.valorPago,share.pagamento,share.origemVenda),
      notaStatus: share.pagamento?.notaFiscal?.status ?? null,
      notaNumero: share.pagamento?.notaFiscal?.numero ?? null,
    }));
    const code = poolCode(id);
    const proofCount = pool.anexos?.length ?? 0;
    const registered = Boolean(pool.registradoEm) || ['registrado', 'apurado'].includes(pool.status);
    const sheetColumns: Column[] = [...SALES_COLUMNS, { key: 'comprador', header: 'Comprador', width: 30 },
      { key: 'notaStatus', header: 'Situação fiscal', width: 20 }, { key: 'notaNumero', header: 'Nº NFS-e' }];
    const paid = shares.filter((share) => PAID_STATUSES.includes(share.status));
    const confirmed = shares.filter((share) => share.pagamento?.status === StatusPagamento.confirmado);
    const sum = (selector: (share: ShareFull) => number) => round2(confirmed.reduce((total, share) => total + selector(share), 0));
    const summary = {
      quantidadeJogosPrevista: (pool.precificacao as Record<string, unknown> | null)?.jogosPrevistos ?? null,
      dezenasPrevistas: (pool.precificacao as Record<string, unknown> | null)?.dezenasPrevistas ?? null,
      codigoBolao: code, criadoEm: pool.criadoEm, corte: pool.concurso.cutoffAt,
      inicio: pool.vendaInicioEm, fim: pool.vendaFimEm, registrado: registered, registradoEm: pool.registradoEm,
      enviadoEm: pool.lotericaEnviadoEm, vistoEm: pool.lotericaVistoEm,
      comprovantes: proofCount, comprovanteExterno: Boolean(pool.comprovanteUrl),
      comprovantesVisiveis: pool.anexos?.filter((a) => a.visivelParticipantes).length ?? 0,
      apuradoEm: pool.apuradoEm, premio: pool.premioTotal == null ? null : Number(pool.premioTotal),
      resultado: pool.concurso.resultado ?? null, nomeEspecial: pool.concurso.nomeEspecial,
      teste: pool.teste, arquivadoEm: pool.arquivadoEm, regras: pool.regrasVenda,
      modalidade: pool.concurso.modalidade,
      concurso: pool.concurso.numeroConcurso,
      sorteio: pool.concurso.dataSorteio,
      grupo: pool.grupo.nome,
      status: pool.status,
      valorCota: Number(pool.valorCota),
      taxaAdministracaoPct: Number(pool.taxaAdministracaoPct),
      totalCotas: pool.totalCotas,
      cotasPagas: paid.reduce((total, share) => total + share.quantidade, 0),
      cotasAguardando: shares.filter((share) => share.status === StatusCota.reservada).reduce((total, share) => total + share.quantidade, 0),
      participantesPagos: new Set(paid.map((share) => share.compradorId)).size,
      receitaBruta: sum((share) => Number(share.pagamento?.valorBruto ?? 0)),
      custoJogos: sum((share) => Number(share.pagamento?.valorCustoBilhete ?? 0)),
      taxaAdministracao: sum((share) => Number(share.pagamento?.valorTaxaAdmin ?? 0)),
      comissoes: round2(shares.filter((share) => share.comissao && share.comissao.status !== StatusComissao.cancelada).reduce((total, share) => total + Number(share.comissao?.valor ?? 0), 0)),
    };
    const unlimited = pool.cotasIlimitadas || pool.totalCotas === null;
    const free = unlimited ? null : Math.max((pool.totalCotas ?? 0) - summary.cotasPagas - summary.cotasAguardando, 0);
    const soldPct = unlimited || !pool.totalCotas ? null : Math.round((summary.cotasPagas / pool.totalCotas) * 1000) / 10;
    const gate = evaluateReleaseGate({ premioMinimoLiberacao: pool.premioMinimoLiberacao, liberadoEm: pool.liberadoEm, premioAtual: pool.concurso.valorEstimadoPremio });
    let interested = 0;
    if (gate.condicional) { try { interested = await this.prisma.bolaoInteresse.count({ where: { bolaoId: pool.id } }); } catch { /* informativo */ } }
    const text = (value: string | number | null | Date): string => (value instanceof Date ? formatDateBr(value) : value === null ? '—' : String(value));
    const summaryRows: Row[] = [
      ['Código BL', code], ['ID do bolão', id], ['Registro', registered ? 'Confirmado' : 'Sem confirmação'],
      ['Comprovantes anexados', proofCount], ['Limite do concurso', summary.corte ?? null],
      ['Modalidade', summary.modalidade], ['Concurso', summary.concurso], ['Data do sorteio', formatDateBr(summary.sorteio)], ['Grupo', summary.grupo], ['Situação do bolão', summary.status],
      ['Valor da cota', brl(summary.valorCota)], ['Taxa de administração', `${summary.taxaAdministracaoPct}%`], ['Total de cotas', unlimited ? 'ilimitadas' : summary.totalCotas],
      ['Cotas pagas', summary.cotasPagas], ['Cotas aguardando pagamento', summary.cotasAguardando], ['Cotas livres', free === null ? 'ilimitadas' : free], ['% vendido', soldPct === null ? '—' : `${soldPct}%`],
      ['Participantes (pagos)', summary.participantesPagos], ['Receita bruta (paga)', brl(summary.receitaBruta)], ['Custo dos jogos', brl(summary.custoJogos)],
      ['Taxa de administração (plataforma)', brl(summary.taxaAdministracao)], ['Comissões de afiliados', brl(summary.comissoes)], ['Fica com a plataforma', brl(round2(summary.taxaAdministracao - summary.comissoes))],
      ...(gate.condicional ? [['Gatilho de liberação (prêmio)', brl(gate.gatilho ?? 0)], ['Prêmio estimado atual', gate.premioAtual === null ? '—' : brl(gate.premioAtual)], ['Cotas liberadas?', gate.liberado ? 'Sim' : 'Não'], ['Pessoas que pediram aviso (avise-me)', interested]] : []),
    ].map(([campo, valor]) => ({ campo: String(campo), valor: text(valor as string | number) }));
    const gameList = pool.jogos.length ? pool.jogos : pool.numerosApostados?.length
      ? [{ ordem: 1, numeros: pool.numerosApostados, quantidadeDezenas: pool.numerosApostados.length, custo: null }] : [];
    const games = gameList.map((game) => ({ codigoBolao: code, ordem: game.ordem, dezenas: game.numeros.map((n) => String(n).padStart(2, '0')).join(' '), quantidade: game.numeros.length, custo: game.custo == null ? null : Number(game.custo) }));
    const totalCotas = unlimited ? 'ilimitadas' : String(pool.totalCotas);
    const pdf: PdfSpec = {
      title: `Ficha do bolão ${code} — ${pool.concurso.modalidade} concurso ${pool.concurso.numeroConcurso}`,
      subtitle: `${registered ? 'Registro confirmado' : 'Registro sem confirmação'} · Grupo ${pool.grupo.nome} · situação: ${pool.status} · cota de ${brl(Number(pool.valorCota))} · taxa de administração ${Number(pool.taxaAdministracaoPct)}%`,
      kpis: [
        { label: 'Cotas pagas', value: String(summary.cotasPagas), hint: `de ${totalCotas}` },
        { label: 'Aguardando pagamento', value: String(summary.cotasAguardando) },
        { label: 'Participantes (pagos)', value: String(summary.participantesPagos) },
        { label: 'Receita bruta', value: brl(summary.receitaBruta) },
        { label: 'Fica com a plataforma', value: brl(round2(summary.taxaAdministracao - summary.comissoes)), hint: `taxa ${brl(summary.taxaAdministracao)} - comissões ${brl(summary.comissoes)}` },
      ],
      sections: [
        { title: 'Participantes e pagamentos · ' + code, columns: pick(sheetColumns, ['comprador', 'participante', 'cpf', 'telefone', 'quantidade', 'valorTotal', 'statusCota', 'statusPagamento', 'metodo', 'pagoEm', 'afiliado']), rows, totals: false },
        { title: 'Prestação de contas · ' + code, columns: [{ key: 'campo', header: 'Indicador', width: 36 }, { key: 'valor', header: 'Valor', width: 54 }], rows: summaryRows },
        { title: 'Jogos do bolão · ' + code, columns: [{ key: 'ordem', header: 'Jogo', type: 'int', width: 6 }, { key: 'dezenas', header: 'Dezenas', width: 60 }, { key: 'quantidade', header: 'Qtd. dezenas', type: 'int', width: 10 }, { key: 'custo', header: 'Custo', type: 'money', width: 12, sum: true }], rows: games },
      ],
    };
    const delivered = await this.deliver(admin, 'bolao', query, `bolao-${pool.concurso.modalidade}-${pool.concurso.numeroConcurso}-${code}`, [
      { name: 'Participantes', columns: sheetColumns, rows },
      { name: 'Resumo', columns: [{ key: 'campo', header: 'Indicador', width: 28 }, { key: 'valor', header: 'Valor', width: 30 }], rows: summaryRows },
      { name: 'Jogos', columns: [{ key: 'codigoBolao', header: 'Código BL', width: 29 }, { key: 'ordem', header: 'Jogo', type: 'int', width: 8 }, { key: 'dezenas', header: 'Dezenas', width: 50 }, { key: 'quantidade', header: 'Qtd. dezenas', type: 'int' }, { key: 'custo', header: 'Custo', type: 'money' }], rows: games },
    ], pdf);
    if('buffer' in delivered)await this.audit.record(this.prisma,{entidade:'bolao',entidadeId:id,evento:'bolao.ficha_gerada',atorId:admin.id,payloadDepois:{formato:query.formato??'arquivo'}});
    if(!('json' in delivered))return delivered;
    const ids=shares.flatMap(s=>s.pagamento?[s.id,s.pagamento.id]:[s.id]);
    const missing=await transfers(this.prisma,shares.map(s=>s.id).filter(Boolean));
    const timeline={
      atualizadoEm:new Date(),responsavel:responsible(admin,pool.criador),
      flags:integrity(pool,shares,missing),aprovadoEm:pool.aprovadoEm,liberadoEm:pool.liberadoEm,
      contador:pool.cotasVendidas,
      rateioCentavos:paid.reduce((sum,s)=>sum+Math.round(Number(s.valorPremio??0)*100),0),
      jogosEm:pool.jogos.map(j=>j.criadoEm),anexosEm:pool.anexos?.map(a=>a.criadoEm)??[],
      etapas:await operationalStages(this.prisma,admin,id),eventos:await auditTrail(this.prisma,admin,id,ids),
    };
    return { timeline, resumo: { ...summary, ...drawReview(pool.concurso), cotasLivres: free, percentualVendido: soldPct }, liberacao: { ...gate, interessados: interested }, jogos: games, colunas: sheetColumns, linhas: rows };
  }

  /** Comissões por afiliado, com pendente/paga/cancelada. */
  async commissions(query: ReportQueryDto, admin: AuthUser) {
    const range = this.range(query);
    const items = await this.prisma.comissao.findMany({ where: { ...(range ? { criadoEm: range } : {}), ...(query.afiliadoId ? { afiliadoId: query.afiliadoId } : {}) }, include: { afiliado: { include: { usuario: true } } } });
    const byAffiliate = new Map<string, Row & { vendas: number; base: number; pendente: number; paga: number; cancelada: number }>();
    for (const item of items) {
      const current = byAffiliate.get(item.afiliadoId) ?? { afiliado: item.afiliado.usuario.nome, codigo: item.afiliado.codigoAfiliado, chavePix: item.afiliado.chavePixRepasse, percentual: Number(item.afiliado.comissaoPadraoPct), vendas: 0, base: 0, pendente: 0, paga: 0, cancelada: 0, total: 0 };
      current.vendas += item.status === StatusComissao.cancelada ? 0 : 1;
      current.base = round2(current.base + (item.status === StatusComissao.cancelada ? 0 : Number(item.baseCalculo ?? 0)));
      current[item.status] = round2(current[item.status] + Number(item.valor));
      current.total = round2(current.pendente + current.paga);
      byAffiliate.set(item.afiliadoId, current);
    }
    // Afiliados em ordem alfabética (o seletor da tela também permite ordenar por data, que aqui não se aplica).
    const rows = [...byAffiliate.values()].sort((a, b) => byText(a.afiliado, b.afiliado));
    const columns: Column[] = [
      { key: 'afiliado', header: 'Afiliado', width: 30 }, { key: 'codigo', header: 'Código', width: 14 }, { key: 'chavePix', header: 'Chave Pix de repasse', width: 30 },
      { key: 'percentual', header: '% padrão', width: 10 }, { key: 'vendas', header: 'Vendas', type: 'int', width: 10 }, { key: 'base', header: 'Base (taxa adm.)', type: 'money' },
      { key: 'pendente', header: 'A pagar', type: 'money' }, { key: 'paga', header: 'Paga', type: 'money' }, { key: 'cancelada', header: 'Cancelada', type: 'money' }, { key: 'total', header: 'Total devido+pago', type: 'money' },
    ];
    const pdf: PdfSpec = {
      title: 'Relatório de comissões de afiliados',
      subtitle: 'Valores a pagar, pagos e cancelados por afiliado, calculados sobre a taxa de administração.',
      kpis: [
        { label: 'Afiliados', value: String(rows.length) },
        { label: 'A pagar', value: brl(rows.reduce((sum, row) => sum + Number(row.pendente ?? 0), 0)) },
        { label: 'Já pago', value: brl(rows.reduce((sum, row) => sum + Number(row.paga ?? 0), 0)) },
        { label: 'Total devido + pago', value: brl(rows.reduce((sum, row) => sum + Number(row.total ?? 0), 0)) },
      ],
      sections: [{ title: 'Comissões por afiliado', columns: pick(columns, ['afiliado', 'codigo', 'chavePix', 'percentual', 'vendas', 'base', 'pendente', 'paga', 'cancelada', 'total'], ['vendas', 'base', 'pendente', 'paga', 'cancelada', 'total']), rows }],
    };
    const delivered = await this.deliver(admin, 'comissoes', query, 'comissoes-bolao-livre', [{ name: 'Comissões', columns, rows }], pdf);
    return 'json' in delivered ? { colunas: columns, linhas: rows, total: rows.length } : delivered;
  }

  /** Conciliação financeira: um registro por pagamento, com decomposição (custo, taxa, comissão) e situação da nota fiscal. */
  async payments(query: ReportQueryDto, admin: AuthUser) {
    const full = true; // painel exclusivo do administrador: CPF completo, sem máscara
    const range = this.range(query);
    const items = await this.prisma.pagamento.findMany({
      where: {
        NOT:{cota:{origemVenda:'prazo_excluido'}},
        ...(range ? { criadoEm: range } : {}),
        ...(query.statusPagamento && query.statusPagamento !== 'sem_pagamento' ? { status: query.statusPagamento as StatusPagamento } : {}),
        ...(query.metodo ? { metodo: query.metodo as MetodoPagamento } : {}),
        ...(query.bolaoId || query.afiliadoId || query.busca ? { cota: { AND:[this.person(query)], ...(query.bolaoId ? { bolaoId: query.bolaoId } : {}), ...(query.afiliadoId ? { afiliadoReferenciaId: query.afiliadoId } : {}) } } : {}),
      },
      include: { notaFiscal: true, cota: { include: { comprador: true, bolao: { include: { concurso: true, grupo: { select: { nome: true } } } }, afiliadoReferencia: { include: { usuario: { select: { nome: true } } } }, comissao: true } } },
      orderBy: { criadoEm: 'desc' },
      take: this.limit(query),
    });
    const canRead=await creditAccess(this.prisma,admin,'ver-recebiveis');
    const reviews=await boletoReview(this.prisma,items);
    const rows: Row[] = items.map((item) => {
      const confirmed = item.status === StatusPagamento.confirmado;
      const commission = item.cota.comissao && item.cota.comissao.status !== StatusComissao.cancelada ? Number(item.cota.comissao.valor) : 0;
      return {
        criadoEm: item.criadoEm,
        cotaId:item.cotaId, pagamentoId:item.id, comprador:item.origem==='a_prazo'?item.cota.titularNome:item.cota.comprador.nome, confirmadoEm: item.confirmadoEm,
        ...reviews.get(item.id), reservaAte:item.cota.expiraReservaEm,
        recebido:confirmed&&item.cota.origemVenda!=='a_prazo'?Number(item.valorBruto):0,
        participante: item.cota.titularNome,
        cpf: full ? formatCpf(item.cota.titularCpf) : maskCpf(item.cota.titularCpf),
        email: item.cota.comprador.email,
        modalidade: item.cota.bolao.concurso.modalidade,
        concurso: item.cota.bolao.concurso.numeroConcurso,
        codigoBolao: poolCode(item.cota.bolaoId), bolao: item.cota.bolaoId.slice(0, 8),
        bolaoId: item.cota.bolaoId,
        valorCota: Number(item.cota.bolao.valorCota),
        grupo: item.cota.bolao.grupo?.nome ?? null,
        afiliadoNome: item.cota.afiliadoReferencia?.usuario?.nome ?? null,
        quantidade: item.cota.quantidade,
        metodo:item.origem==='a_prazo'?(item.cota.origemVenda==='a_prazo'?'Crédito BL · a receber':'Crédito BL'):item.metodo,
        provedor: item.pspProvedor,
        cobranca: item.pspTransactionId,
        origem: item.origem,
        formaBaixa: item.formaBaixa,
        status: item.status,
        statusCota: item.cota.status,
        valorBruto: Number(item.valorBruto),
        custoBilhete: confirmed ? Number(item.valorCustoBilhete) : null,
        taxaAdmin: confirmed ? Number(item.valorTaxaAdmin) : null,
        comissao: confirmed ? commission : null,
        resultadoPlataforma: confirmed ? round2(Number(item.valorTaxaAdmin) - commission) : null,
        vencimento: item.vencimentoEm,
        notaFiscal: item.notaFiscal ? item.notaFiscal.status : confirmed ? 'sem nota' : null,
        numeroNota: item.notaFiscal?.numero ?? null,
        observacao: item.observacao,
      };
    });
    if (query.ordem) rows.splice(0, rows.length, ...sortReportRows(rows, query.ordem));
    if(!canRead)for(const row of rows)if(row.origem==='a_prazo')publicSale(row);
    const columns: Column[] = [
      { key: 'criadoEm', header: 'Criado em', type: 'date' }, { key: 'confirmadoEm', header: 'Confirmado em', type: 'date' },
      { key: 'participante', header: 'Participante', width: 30 }, { key: 'cpf', header: 'CPF', width: 16 }, { key: 'email', header: 'E-mail', width: 30 },
      { key: 'modalidade', header: 'Modalidade' }, { key: 'concurso', header: 'Concurso', type: 'int', width: 11 }, { key: 'codigoBolao', header: 'Código BL', width: 29 }, { key: 'bolao', header: 'Bolão (ID)', width: 12 }, { key: 'quantidade', header: 'Qtd. cotas', type: 'int', width: 10 },
      { key: 'metodo', header: 'Forma' }, { key: 'provedor', header: 'Provedor' }, { key: 'cobranca', header: 'ID da cobrança', width: 28 }, { key: 'origem', header: 'Origem' }, { key: 'formaBaixa', header: 'Forma da baixa manual' },
      { key: 'status', header: 'Pagamento' }, { key: 'statusCota', header: 'Cota' },
      { key: 'valorBruto', header: 'Valor bruto', type: 'money' }, { key: 'custoBilhete', header: 'Custo dos jogos', type: 'money' }, { key: 'taxaAdmin', header: 'Taxa de administração', type: 'money' },
      { key: 'comissao', header: 'Comissão', type: 'money' }, { key: 'resultadoPlataforma', header: 'Resultado da plataforma', type: 'money' },
      { key:'recebido',header:'Recebido',type:'money' },
      { key:'situacaoBoleto',header:'Situação do boleto',width:32 },
      { key:'reservaAte',header:'Prazo da reserva',type:'date' },
      { key:'expiradaEm',header:'Expiração registrada',type:'date' },
      { key: 'vencimento', header: 'Vencimento', type: 'date' }, { key: 'notaFiscal', header: 'Nota fiscal' }, { key: 'numeroNota', header: 'Nº da nota', width: 14 }, { key: 'observacao', header: 'Observação', width: 30 },
    ];
    const confirmedRows = rows.filter((row) => row.status === 'confirmado');
    const sumOf = (list: Row[], key: string) => list.reduce((sum, row) => sum + Number(row[key] ?? 0), 0);
    const pdf: PdfSpec = {
      title: 'Conciliação financeira de pagamentos',
      subtitle: 'Para cada pagamento: quanto foi pago, quanto vai para os jogos, quanto fica com a plataforma e quanto vai para o afiliado.',
      kpis: [
        { label: 'Pagamentos confirmados', value: String(confirmedRows.length), hint: `de ${rows.length} listados` },
        { label: 'Vendas confirmadas', value: brl(sumOf(confirmedRows, 'valorBruto')) },
        ...(canRead?[{label:'A receber na carteira',value:brl(sumOf(confirmedRows,'valorBruto')-sumOf(confirmedRows,'recebido'))}]:[]),
        { label: 'Custo dos jogos', value: brl(sumOf(confirmedRows, 'custoBilhete')) },
        { label: 'Taxa de administração', value: brl(sumOf(confirmedRows, 'taxaAdmin')) },
        { label: 'Resultado da plataforma', value: brl(sumOf(confirmedRows, 'resultadoPlataforma')), hint: 'taxa menos comissões' },
      ],
      sections: [{ title: 'Pagamentos', columns: pick(columns, ['codigoBolao', 'confirmadoEm', 'participante', 'modalidade', 'concurso', 'metodo', 'status', 'valorBruto', 'custoBilhete', 'taxaAdmin', 'comissao', 'resultadoPlataforma', 'notaFiscal'], ['custoBilhete', 'taxaAdmin', 'comissao', 'resultadoPlataforma']), rows },
        ...(reviews.size ? [{ title: 'Conferência de boletos', columns:pick(columns,['codigoBolao','criadoEm','vencimento','expiradaEm','status','situacaoBoleto','valorBruto','recebido'],['recebido']), rows:rows.filter(r=>r.metodo==='boleto') }] : [])],
    };
    const delivered = await this.deliver(admin, 'pagamentos', query, 'pagamentos-bolao-livre', [{ name: 'Pagamentos', columns, rows }], pdf);
    return 'json' in delivered ? { colunas: columns, linhas: rows, total: rows.length } : delivered;
  }

  /** Notas fiscais de serviço: situação, número, valor, ISS estimado e pendências de emissão. */
  async invoices(query: ReportQueryDto, admin: AuthUser) {
    const full = true; // painel exclusivo do administrador: CPF completo, sem máscara
    const range = this.range(query);
    const notes = await this.prisma.notaFiscal.findMany({
      where: { ...(range ? { criadoEm: range } : {}), ...(query.statusNota ? { status: query.statusNota as StatusNotaFiscal } : {}), ...(query.busca?{pagamento:{cota:this.person(query)}}:{}) },
      include: { pagamento: { include: { cota: { include: { comprador: true, bolao: { include: { concurso: true } } } } } } },
      orderBy: { criadoEm: 'desc' },
      take: this.limit(query),
    });
    const rows: Row[] = notes.map((note) => {
      const iss = note.issPct ? round2(Number(note.valor) * Number(note.issPct) / 100) : null;
      return {
        cotaId:note.pagamento.cotaId, pagamentoId:note.pagamentoId, comprador:note.pagamento.cota.comprador.nome, criadoEm: note.criadoEm, emitidaEm: note.emitidaEm, status: note.status, origem: note.origem, numero: note.numero,
        participante: note.pagamento.cota.titularNome, cpf: full ? formatCpf(note.pagamento.cota.titularCpf) : maskCpf(note.pagamento.cota.titularCpf), email: note.pagamento.cota.comprador.email,
        codigoBolao: poolCode(note.pagamento.cota.bolaoId), bolaoId: note.pagamento.cota.bolaoId, modalidade: note.pagamento.cota.bolao.concurso.modalidade, concurso: note.pagamento.cota.bolao.concurso.numeroConcurso,
        valorNota: Number(note.valor), issPct: note.issPct ? Number(note.issPct) : null, issEstimado: iss, taxaAdmin: Number(note.pagamento.valorTaxaAdmin),
        cobranca: note.pagamento.pspTransactionId, notaId: note.provedorId, pdf: note.pdfUrl, erro: note.erro, observacao: note.observacao,
      };
    });
    // Notas: por data (a mais antiga primeiro dentro do período), ou a ordem escolhida.
    rows.splice(0, rows.length, ...sortReportRows(rows, query.ordem ?? 'data_asc'));
    const columns: Column[] = [
      { key: 'criadoEm', header: 'Solicitada em', type: 'date' }, { key: 'emitidaEm', header: 'Emitida em', type: 'date' }, { key: 'status', header: 'Situação' }, { key: 'origem', header: 'Origem' }, { key: 'numero', header: 'Nº da nota', width: 14 },
      { key: 'codigoBolao', header: 'Código BL', width: 29 }, { key: 'participante', header: 'Tomador', width: 30 }, { key: 'cpf', header: 'CPF', width: 16 }, { key: 'email', header: 'E-mail', width: 30 },
      { key: 'modalidade', header: 'Modalidade' }, { key: 'concurso', header: 'Concurso', type: 'int', width: 11 },
      { key: 'valorNota', header: 'Valor da nota', type: 'money' }, { key: 'issPct', header: 'ISS %', width: 8 }, { key: 'issEstimado', header: 'ISS estimado', type: 'money' }, { key: 'taxaAdmin', header: 'Taxa de administração do pagamento', type: 'money', width: 22 },
      { key: 'cobranca', header: 'ID da cobrança', width: 28 }, { key: 'notaId', header: 'ID da nota (Cora)', width: 28 }, { key: 'pdf', header: 'PDF', width: 40 }, { key: 'erro', header: 'Erro', width: 40 }, { key: 'observacao', header: 'Observação', width: 30 },
    ];
    const pendingCount = await this.prisma.pagamento.count({ where: { status: StatusPagamento.confirmado, notaFiscal: null, ...(query.busca?{cota:this.person(query)}:{}), ...(range ? { confirmadoEm: range } : {}) } });
    const pdf: PdfSpec = {
      title: 'Relatório de notas fiscais de serviço',
      subtitle: 'Notas emitidas sobre a taxa de administração da plataforma.',
      kpis: [
        { label: 'Notas listadas', value: String(rows.length) },
        { label: 'Valor das notas', value: brl(rows.reduce((sum, row) => sum + Number(row.valorNota ?? 0), 0)) },
        { label: 'ISS estimado', value: brl(rows.reduce((sum, row) => sum + Number(row.issEstimado ?? 0), 0)) },
        { label: 'Pagamentos sem nota', value: String(pendingCount) },
      ],
      sections: [{ title: 'Notas fiscais', columns: pick(columns, ['codigoBolao', 'criadoEm', 'emitidaEm', 'status', 'numero', 'participante', 'modalidade', 'concurso', 'valorNota', 'issEstimado'], ['valorNota', 'issEstimado']), rows }],
    };
    const delivered = await this.deliver(admin, 'notas-fiscais', query, 'notas-fiscais-bolao-livre', [{ name: 'Notas fiscais', columns, rows }], pdf);
    return 'json' in delivered ? { colunas: columns, linhas: rows, total: rows.length, pagamentosSemNota: pendingCount } : delivered;
  }

  /* ------------------------------------------------------------------ */
  /* Extratos: afiliado (vendas e comissões) e cliente (compras e notas)  */
  /* ------------------------------------------------------------------ */

  private statementWhere(query: ReportQueryDto): Prisma.CotaWhereInput {
    const range = this.range(query);
    const and: Prisma.CotaWhereInput[] = [];
    if (query.statusPagamento === 'sem_pagamento') and.push({ pagamento: null });
    else if (query.statusPagamento) and.push({ pagamento: { status: query.statusPagamento as StatusPagamento } });
    return { ...(range ? { criadoEm: range } : {}), ...(query.status ? { status: query.status as StatusCota } : {}), ...(query.bolaoId ? { bolaoId: query.bolaoId } : {}), ...(and.length ? { AND: and } : {}) };
  }

  private statementRow(share: ShareFull & { pagamento: (ShareFull['pagamento'] & { notaFiscal?: { status: StatusNotaFiscal; numero: string | null } | null }) | null }, buyerName: string): Row {
    const payment = share.pagamento;
    const paid = payment?.status === StatusPagamento.confirmado;
    const contest = share.bolao.concurso;
    const note = payment?.notaFiscal ?? null;
    return {
      criadoEm: share.criadoEm,
      codigoBolao: poolCode(share.bolaoId), bolao: `${MODALIDADE[contest.modalidade] ?? contest.modalidade}${contest.nomeEspecial ? ` · ${contest.nomeEspecial}` : ''}${contest.numeroConcurso > 0 ? ` ${contest.numeroConcurso}` : ''}`,
      sorteio: contest.dataSorteio,
      participante: buyerName,
      quantidade: share.quantidade,
      valorTotal: share.origemVenda==='cortesia' ? 0 : payment ? Number(payment.valorBruto) : round2(Number(share.bolao.valorCota) * share.quantidade),
      situacao: share.status === StatusCota.estornada ? 'Devolvida' : share.status === StatusCota.cancelada ? 'Cancelada' : PAYMENT_LABEL[payment?.status ?? 'sem'] ?? 'Sem cobrança',
      pagoEm: payment?.confirmadoEm ?? null,
      metodo: payment ? NAMES[payment.metodo] ?? payment.metodo : null,
      taxaAdmin: paid ? Number(payment!.valorTaxaAdmin) : null,
      comissao: share.comissao && share.comissao.status !== StatusComissao.cancelada ? Number(share.comissao.valor) : null,
      statusComissao: share.comissao ? COMMISSION_LABEL[share.comissao.status] ?? share.comissao.status : null,
      afiliado: share.afiliadoReferencia?.usuario?.nome ?? (share.afiliadoReferencia ? share.afiliadoReferencia.codigoAfiliado : 'Venda direta'),
      nota: note ? (note.status === StatusNotaFiscal.emitida ? `Nº ${note.numero ?? '-'}` : NOTE_LABEL[note.status] ?? note.status) : paid && Number(payment!.valorTaxaAdmin) > 0 ? 'A emitir' : null,
    };
  }

  /** Extrato de vendas do afiliado. Pelo painel do afiliado, o comprador aparece só com o primeiro nome e a inicial. */
  async affiliateStatement(affiliateId: string | null, query: ReportQueryDto, user: AuthUser) {
    const ownPanel = affiliateId === null;
    const affiliate = await this.prisma.afiliado.findFirst({ where: ownPanel ? { usuarioId: user.id } : { id: affiliateId! }, include: { usuario: { select: { nome: true, email: true, cpf: true } } } });
    if (!affiliate) throw new NotFoundException(ownPanel ? 'Você ainda não tem cadastro de afiliado.' : 'Afiliado não encontrado.');
    const shares = await this.prisma.cota.findMany({ where: { ...this.statementWhere(query), afiliadoReferenciaId: affiliate.id }, include: SHARE_INCLUDE, orderBy: { criadoEm: 'desc' }, take: this.limit(query) });
    const name = (full: string) => { if (!ownPanel) return full; const [first = '', ...rest] = full.trim().split(/\s+/); return `${first}${rest.length ? ` ${rest[rest.length - 1]!.charAt(0).toUpperCase()}.` : ''}`; };
    const rows = sortReportRows(shares.map((share) => this.statementRow(share as never, name(share.titularNome))), query.ordem ?? 'data');
    const paid = shares.filter((share) => share.pagamento?.status === StatusPagamento.confirmado && PAID_STATUSES.includes(share.status));
    const sum = (list: Array<number | null | undefined>) => round2(list.reduce<number>((total, value) => total + Number(value ?? 0), 0));
    const commissions = shares.filter((share) => share.comissao && share.comissao.status !== StatusComissao.cancelada);
    const resumo = {
      vendas: paid.length,
      cotas: paid.reduce((total, share) => total + share.quantidade, 0),
      valorVendido: sum(paid.map((share) => Number(share.pagamento!.valorBruto))),
      clientes: new Set(paid.map((share) => share.compradorId)).size,
      comissaoTotal: sum(commissions.map((share) => Number(share.comissao!.valor))),
      comissaoAPagar: sum(commissions.filter((share) => share.comissao!.status === StatusComissao.pendente).map((share) => Number(share.comissao!.valor))),
      comissaoPaga: sum(commissions.filter((share) => share.comissao!.status === StatusComissao.paga).map((share) => Number(share.comissao!.valor))),
      aguardando: shares.filter((share) => share.pagamento?.status === StatusPagamento.pendente).length,
    };
    const columns = STATEMENT_COLUMNS.filter((column) => !['nota', 'metodo', 'afiliado'].includes(column.key));
    const who = `${affiliate.usuario.nome} (${affiliate.codigoAfiliado})`;
    const pdf: PdfSpec = {
      title: 'Extrato de vendas do afiliado',
      subtitle: `${who} · comissão de ${Number(affiliate.comissaoPadraoPct).toLocaleString('pt-BR')}% sobre a taxa de administração`,
      kpis: [
        { label: 'Vendas pagas', value: String(resumo.vendas), hint: `${resumo.cotas} cota(s) · ${resumo.clientes} cliente(s)` },
        { label: 'Valor vendido', value: brl(resumo.valorVendido) },
        { label: 'Comissão total', value: brl(resumo.comissaoTotal) },
        { label: 'A receber', value: brl(resumo.comissaoAPagar) },
        { label: 'Já recebido', value: brl(resumo.comissaoPaga) },
      ],
      sections: [{ title: 'Vendas', columns: pick(columns, ['criadoEm', 'codigoBolao', 'bolao', 'participante', 'quantidade', 'valorTotal', 'situacao', 'pagoEm', 'comissao', 'statusComissao'], ['quantidade', 'valorTotal', 'comissao']), rows, emptyText: 'Nenhuma venda no período.' }],
      ...(ownPanel ? { footerNote: 'Documento gerado pela plataforma Bolão Livre para o afiliado. Os compradores aparecem só com o primeiro nome.' } : {}),
    };
    const base = `extrato-afiliado-${affiliate.codigoAfiliado.toLowerCase()}`;
    const delivered = await this.deliver(user, ownPanel ? 'extrato-afiliado-proprio' : 'extrato-afiliado', query, base, [{ name: 'Vendas', columns, rows }], pdf);
    return 'json' in delivered ? { titulo: who, resumo, colunas: columns, linhas: rows, total: rows.length } : delivered;
  }

  /** Extrato do cliente: tudo o que comprou, com pagamento, nota fiscal e afiliado. */
  async clientStatement(userId: string, query: ReportQueryDto, admin: AuthUser) {
    const client = await this.prisma.usuario.findUnique({ where: { id: userId }, select: { id: true, nome: true, cpf: true, email: true, telefone: true } });
    if (!client) throw new NotFoundException('Cliente não encontrado.');
    const shares = await this.prisma.cota.findMany({
      where: { ...this.statementWhere(query), compradorId: client.id },
      include: { ...SHARE_INCLUDE, pagamento: { include: { notaFiscal: { select: { status: true, numero: true } } } } },
      orderBy: { criadoEm: 'desc' }, take: this.limit(query),
    });
    const rows = sortReportRows(shares.map((share) => this.statementRow(share as never, share.titularNome)), query.ordem ?? 'data');
    const paid = shares.filter((share) => share.pagamento?.status === StatusPagamento.confirmado && PAID_STATUSES.includes(share.status));
    const sum = (list: number[]) => round2(list.reduce((total, value) => total + value, 0));
    const resumo = {
      compras: paid.length,
      cotas: paid.reduce((total, share) => total + share.quantidade, 0),
      valorPago: sum(paid.map((share) => Number(share.pagamento!.valorBruto))),
      boloes: new Set(paid.map((share) => share.bolaoId)).size,
      aguardando: shares.filter((share) => share.pagamento?.status === StatusPagamento.pendente).length,
      notasEmitidas: paid.filter((share) => share.pagamento?.notaFiscal?.status === StatusNotaFiscal.emitida).length,
    };
    const columns = STATEMENT_COLUMNS.filter((column) => !['participante', 'comissao', 'statusComissao', 'taxaAdmin'].includes(column.key));
    const who = `${client.nome} · CPF ${formatCpf(client.cpf)}`;
    const pdf: PdfSpec = {
      title: 'Extrato do cliente',
      subtitle: `${who}${client.email ? ` · ${client.email}` : ''}`,
      kpis: [
        { label: 'Compras pagas', value: String(resumo.compras), hint: `${resumo.cotas} cota(s) em ${resumo.boloes} bolão(ões)` },
        { label: 'Total pago', value: brl(resumo.valorPago) },
        { label: 'Aguardando pagamento', value: String(resumo.aguardando) },
        { label: 'Notas emitidas', value: String(resumo.notasEmitidas) },
      ],
      sections: [{ title: 'Compras', columns: pick(columns, ['criadoEm', 'codigoBolao', 'bolao', 'sorteio', 'quantidade', 'valorTotal', 'situacao', 'pagoEm', 'nota', 'afiliado'], ['quantidade', 'valorTotal']), rows, emptyText: 'Nenhuma compra no período.' }],
    };
    const slug = client.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'cliente';
    const delivered = await this.deliver(admin, 'extrato-cliente', query, `extrato-cliente-${slug}`, [{ name: 'Compras', columns, rows }], pdf);
    return 'json' in delivered ? { titulo: who, resumo, colunas: columns, linhas: rows, total: rows.length } : delivered;
  }
}
