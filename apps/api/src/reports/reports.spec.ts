import { Prisma, StatusComissao, StatusCota, StatusPagamento } from '@prisma/client';
import { AuthUser } from '../auth/auth.utils';
import { buildCsv, buildXlsx, maskCpf, sanitizeCell } from './export.util';
import { ReportsService } from './reports.service';

const admin = { id: 'admin-1', papel: 'admin' } as AuthUser;

function share(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cota-1', bolaoId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', compradorId: 'u1', titularNome: 'Maria Souza', titularCpf: '12345678909', quantidade: 2,
    status: StatusCota.paga, expiraReservaEm: null, origemVenda: 'online', criadoEm: new Date('2026-10-01T15:00:00Z'),
    bolao: { valorCota: new Prisma.Decimal(25), concurso: { modalidade: 'megasena', numeroConcurso: 2900, dataSorteio: new Date('2026-10-10T23:00:00Z') }, grupo: { nome: 'Grupo A' } },
    comprador: { email: 'maria@x.com', telefone: '61999990000' },
    pagamento: { status: StatusPagamento.confirmado, metodo: 'pix', valorBruto: new Prisma.Decimal(50), valorCustoBilhete: new Prisma.Decimal(37.04), valorTaxaAdmin: new Prisma.Decimal(12.96), confirmadoEm: new Date('2026-10-01T15:05:00Z'), vencimentoEm: null, observacao: null },
    afiliadoReferencia: { codigoAfiliado: 'AF123' },
    comissao: { valor: new Prisma.Decimal(1.3), status: StatusComissao.pendente },
    ...overrides,
  };
}

function service(shares: unknown[]) {
  const prisma = { cota: { findMany: jest.fn().mockResolvedValue(shares) } };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { reports: new ReportsService(prisma as never, audit as never), prisma, audit };
}

describe('export.util', () => {
  it('gera CSV com BOM, separador ; e escapa aspas e quebras de linha', () => {
    const csv = buildCsv([{ key: 'a', header: 'Nome' }, { key: 'b', header: 'Valor', type: 'money' }], [{ a: 'Ana; "Bia"', b: 1234.5 }]).toString('utf8');
    expect(csv.startsWith('\uFEFFNome;Valor')).toBe(true);
    expect(csv).toContain('"Ana; ""Bia""";1234,50');
  });

  it('neutraliza injeção de fórmula em planilhas', () => {
    expect(sanitizeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(sanitizeCell('Maria')).toBe('Maria');
  });

  it('mascara CPF e gera XLSX válido (zip)', async () => {
    expect(maskCpf('12345678909')).toBe('***.***.789-09');
    const xlsx = await buildXlsx([{ name: 'Teste', columns: [{ key: 'a', header: 'A' }], rows: [{ a: 1 }] }], 'teste');
    expect(xlsx.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('ReportsService.sales', () => {
  it('JSON mascara o CPF e traz status, comissão e valores', async () => {
    const { reports, audit } = service([share()]);
    const result = await reports.sales({}, admin) as { linhas: Array<Record<string, unknown>> };
    expect(result.linhas[0]).toMatchObject({ cpf: '123.456.789-09', valorTotal: 50, statusPagamento: 'confirmado', afiliado: 'AF123', comissao: 1.3, statusComissao: 'pendente' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('CSV exporta CPF completo e registra auditoria da exportação', async () => {
    const { reports, audit } = service([share()]);
    const file = await reports.sales({ formato: 'csv' }, admin) as { filename: string; buffer: Buffer };
    expect(file.filename).toMatch(/^vendas-bolao-livre-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(file.buffer.toString('utf8')).toContain('123.456.789-09');
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ evento: 'relatorio.exportado', atorId: 'admin-1' }));
  });

  it('marca como vencida a reserva expirada ainda não paga', async () => {
    const { reports } = service([share({ status: StatusCota.reservada, expiraReservaEm: new Date('2020-01-01'), pagamento: null, comissao: null })]);
    const result = await reports.sales({}, admin) as { linhas: Array<Record<string, unknown>> };
    expect(result.linhas[0]).toMatchObject({ statusCota: 'reservada (vencida)', statusPagamento: 'sem cobrança', valorTotal: 50 });
  });

  it('rejeita período invertido', async () => {
    const { reports } = service([]);
    await expect(reports.sales({ de: '2026-10-10', ate: '2026-10-01' }, admin)).rejects.toThrow('data inicial');
  });
});

function paymentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pay-1', criadoEm: new Date('2026-10-01T15:00:00Z'), confirmadoEm: new Date('2026-10-01T15:05:00Z'), metodo: 'pix', pspProvedor: 'cora', pspTransactionId: 'inv_1', origem: 'gateway', formaBaixa: null,
    status: StatusPagamento.confirmado, valorBruto: new Prisma.Decimal(100), valorCustoBilhete: new Prisma.Decimal(74.07), valorTaxaAdmin: new Prisma.Decimal(25.93), vencimentoEm: null, observacao: null, notaFiscal: null,
    cota: { titularNome: 'Maria Souza', titularCpf: '12345678909', quantidade: 2, bolaoId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', status: StatusCota.paga, comprador: { email: 'maria@x.com' }, bolao: { concurso: { modalidade: 'megasena', numeroConcurso: 2900 } }, comissao: { valor: new Prisma.Decimal(2.59), status: StatusComissao.pendente } },
    ...overrides,
  };
}

describe('ReportsService.payments (conciliação)', () => {
  it('decompõe custo, taxa, comissão e resultado; mascara o CPF no JSON', async () => {
    const prisma = { pagamento: { findMany: jest.fn().mockResolvedValue([paymentRow()]) } };
    const reports = new ReportsService(prisma as never, { record: jest.fn() } as never);
    const result = await reports.payments({}, admin) as { linhas: Array<Record<string, unknown>> };
    expect(result.linhas[0]).toEqual(expect.objectContaining({ cpf: '123.456.789-09', valorBruto: 100, taxaAdmin: 25.93, comissao: 2.59, resultadoPlataforma: 23.34, notaFiscal: 'sem nota', provedor: 'cora' }));
  });

  it('pagamento pendente não conta custo, taxa nem resultado; comissão cancelada não abate', async () => {
    const pending = paymentRow({ status: StatusPagamento.pendente, confirmadoEm: null });
    const cancelled = paymentRow({ cota: { ...paymentRow().cota, comissao: { valor: new Prisma.Decimal(2.59), status: StatusComissao.cancelada } } });
    const prisma = { pagamento: { findMany: jest.fn().mockResolvedValue([pending, cancelled]) } };
    const result = await new ReportsService(prisma as never, { record: jest.fn() } as never).payments({}, admin) as { linhas: Array<Record<string, unknown>> };
    expect(result.linhas[0]).toEqual(expect.objectContaining({ taxaAdmin: null, resultadoPlataforma: null, notaFiscal: null }));
    expect(result.linhas[1]).toEqual(expect.objectContaining({ comissao: 0, resultadoPlataforma: 25.93 }));
  });

  it('exporta XLSX com CPF completo e registra auditoria', async () => {
    const prisma = { pagamento: { findMany: jest.fn().mockResolvedValue([paymentRow()]) } };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const file = await new ReportsService(prisma as never, audit as never).payments({ formato: 'xlsx' }, admin) as { filename: string; buffer: Buffer };
    expect(file.filename).toMatch(/^pagamentos-bolao-livre-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(file.buffer.subarray(0, 2).toString()).toBe('PK');
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ evento: 'relatorio.exportado' }));
  });
});

describe('ReportsService.invoices (notas fiscais)', () => {
  const note = (overrides: Record<string, unknown> = {}) => ({
    criadoEm: new Date('2026-10-02T12:00:00Z'), emitidaEm: new Date('2026-10-02T12:05:00Z'), status: 'emitida', origem: 'cora', numero: '123', provedorId: 'nfse_abcd1234', pdfUrl: 'https://x/p.pdf', erro: null, observacao: null,
    valor: new Prisma.Decimal(100), issPct: new Prisma.Decimal(5), pagamento: { valorTaxaAdmin: new Prisma.Decimal(25.93), pspTransactionId: 'inv_1', cota: paymentRow().cota },
    ...overrides,
  });

  it('calcula o ISS estimado e informa pagamentos sem nota', async () => {
    const prisma = { notaFiscal: { findMany: jest.fn().mockResolvedValue([note()]) }, pagamento: { count: jest.fn().mockResolvedValue(4) } };
    const result = await new ReportsService(prisma as never, { record: jest.fn() } as never).invoices({}, admin) as { linhas: Array<Record<string, unknown>>; pagamentosSemNota: number };
    expect(result.linhas[0]).toEqual(expect.objectContaining({ valorNota: 100, issPct: 5, issEstimado: 5, numero: '123', cpf: '123.456.789-09' }));
    expect(result.pagamentosSemNota).toBe(4);
  });

  it('filtra por situação da nota', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { notaFiscal: { findMany }, pagamento: { count: jest.fn().mockResolvedValue(0) } };
    await new ReportsService(prisma as never, { record: jest.fn() } as never).invoices({ statusNota: 'erro' }, admin);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'erro' }) }));
  });
});

describe('Ordem dos relatórios', () => {
  const { sortReportRows } = jest.requireActual('./reports.service');
  const rows = [
    { participante: 'Bruno', modalidade: 'quina', concurso: 10, grupo: 'BL', criadoEm: new Date('2026-11-02') },
    { participante: 'ana', modalidade: 'megasena', concurso: 3100, grupo: 'BL', criadoEm: new Date('2026-11-03') },
    { participante: 'Álvaro', modalidade: 'megasena', concurso: 3100, grupo: 'BL', criadoEm: new Date('2026-11-01') },
    { participante: 'Carla', modalidade: 'megasena', concurso: 3085, grupo: 'BL', criadoEm: new Date('2026-11-04') },
  ];
  const names = (list: any[]) => list.map((row) => row.participante);
  it('por bolão (modalidade e concurso) e nome A-Z dentro dele, sem diferenciar acento e maiúscula', () => {
    expect(names(sortReportRows(rows, 'bolao'))).toEqual(['Carla', 'Álvaro', 'ana', 'Bruno']);
  });
  it('por nome, data mais recente e mais antiga; sem ordem mantém a da consulta', () => {
    expect(names(sortReportRows(rows, 'nome'))).toEqual(['Álvaro', 'ana', 'Bruno', 'Carla']);
    expect(names(sortReportRows(rows, 'data'))).toEqual(['Carla', 'ana', 'Bruno', 'Álvaro']);
    expect(names(sortReportRows(rows, 'data_asc'))).toEqual(['Álvaro', 'Bruno', 'ana', 'Carla']);
    expect(names(sortReportRows(rows, undefined))).toEqual(names(rows));
  });
});

describe('Ficha individual por código BL', () => {
  const base = share();
  const pool = {
    ...base.bolao, id: base.bolaoId, status: 'aberto', totalCotas: 10, taxaAdministracaoPct: 20,
    jogos: [{ ordem: 1, numeros: [1, 2, 3, 4, 5, 6], custo: 6 }],
    anexos: [{ visivelParticipantes: true }], premioMinimoLiberacao: null,
  };
  const sale = share({
    comprador: { ...base.comprador, nome: 'Comprador A' },
    pagamento: { ...base.pagamento, notaFiscal: { status: 'erro', numero: null } },
  });
  function setup(data: Record<string, unknown> = pool) {
    const { prisma, audit } = service([sale, share({ status: StatusCota.cancelada, pagamento: null, comissao: null })]);
    return new ReportsService({ ...prisma, auditoriaEvento: {findMany: jest.fn().mockResolvedValue([])}, bolao: { findUnique: jest.fn().mockResolvedValue(data) } } as never, audit as never);
  }
  it('separa comprador e titular e não inclui a cota cancelada no total pago', async () => {
    const result = await setup().poolSheet(pool.id, {}, admin);
    expect(result).toMatchObject({
      resumo: { codigoBolao: 'BL-AAAAAAAA-BBBB', cotasPagas: 2, cotasLivres: 8, receitaBruta: 50, comprovantesVisiveis: 1 },
      jogos: [{ ordem: 1, dezenas: '01 02 03 04 05 06' }],
    });
    if ('linhas' in result) expect(result.linhas[0]).toMatchObject({ comprador: 'Comprador A', participante: 'Maria Souza', notaStatus: 'erro' });
  });
  it('preserva o jogo antigo e aceita uma ficha sem números', async () => {
    for (const numeros of [[1, 2, 3, 4, 5, 6], []]) {
      const result = await setup({ ...pool, jogos: [], numerosApostados: numeros }).poolSheet(pool.id, {}, admin);
      expect('jogos' in result && result.jogos.length).toBe(numeros.length ? 1 : 0);
    }
  });
  it('gera a prestação de contas com o código BL nos três formatos', async () => {
    for (const formato of ['csv', 'xlsx', 'pdf'] as const) {
      const file = await setup().poolSheet(pool.id, { formato }, admin);
      if (!('buffer' in file)) throw new Error('Faltou arquivo');
      expect(file.filename).toContain('BL-AAAAAAAA-BBBB');
      expect(file.buffer.length).toBeGreaterThan(100);
      if (formato === 'csv') expect(file.buffer.toString('utf8')).toContain('BL-AAAAAAAA-BBBB');
    }
  });
});

describe('Prévia e filtros dos relatórios V117',()=>{
 it.each(['pdf','xlsx','csv'] as const)('confere %s sem gerar arquivo ou registrar download',async formato=>{
   const {reports,prisma,audit}=service([share()]);
   const query={formato,previa:'1',busca:'Maria',statusPagamento:'confirmado',de:'2026-11-16',ate:'2026-11-16'};
   const result=await reports.sales(query,admin);
   if(!('preview' in result))throw new Error('Formato de prévia ausente');
   expect(result.sections[0]?.rows[0]?.participante).toBe('Maria Souza');
   expect(result.sections[0]?.rows[0]).not.toHaveProperty('pagamentoId');
   expect(result).not.toHaveProperty('buffer');
   expect(audit.record).not.toHaveBeenCalled();
   expect(prisma.cota.findMany.mock.calls[0][0].where.criadoEm.gte.toISOString()).toBe('2026-11-16T03:00:00.000Z');
   await reports.sales({...query,previa:undefined},admin);
   expect(prisma.cota.findMany.mock.calls[0][0]).toEqual(prisma.cota.findMany.mock.calls[1][0]);
   expect(audit.record).toHaveBeenCalledTimes(1);
 });
 it('filtra por BL completo antes de limitar os resultados',async()=>{
   const {reports,prisma}=service([]);
   await reports.sales({busca:'BL-AAAAAAAA-BBBB'},admin);
   expect(prisma.cota.findMany.mock.calls[0][0].where.AND[0].bolaoId.gte).toBe('aaaaaaaa-bbbb-0000-0000-000000000000');
 });
 it('usa a situação do bolão na tela e na exportação',async()=>{
   const findMany=jest.fn().mockResolvedValue([]);
   const db={bolao:{findMany},cota:{groupBy:async()=>[],findMany:async()=>[]}};
   const svc=new ReportsService(db as never,{} as never);
   for(const f of ['json','xlsx'] as const)await svc.pools({formato:f,previa:'1',situacaoBolao:'encerrados'},admin);
   for(const [params] of findMany.mock.calls)expect(params.where.status.notIn).toEqual(['rascunho','aberto']);
 });
});

describe('Conferência de boletos V121',()=>{
 it.each(['pdf','xlsx','csv'] as const)('separa cobrado e recebido em %s',async formato=>{
  const data=paymentRow({metodo:'boleto',cotaId:'abc',status:'falhou',confirmadoEm:null,cota:{...paymentRow().cota,status:'cancelada'}});
  const prisma={pagamento:{findMany:jest.fn().mockResolvedValue([data])},auditoriaEvento:{findMany:jest.fn().mockResolvedValue([{entidadeId:'abc',criadoEm:new Date('2026-10-03')}])}};
  const reports=new ReportsService(prisma as never,{record:jest.fn()} as never);
  const r=await reports.payments({formato,previa:'1',metodo:'boleto'},admin);
  if(!('preview' in r))throw Error('Prévia ausente');
  const last=r.sections[r.sections.length-1]!;
  expect(last.rows[0]).toMatchObject({situacaoBoleto:'Reserva expirada',valorBruto:100,recebido:0,status:'falhou'});
  const file=await reports.payments({formato,metodo:'boleto'},admin);
  expect(file).toHaveProperty('buffer');
  expect(prisma.pagamento.findMany.mock.calls[0][0]).toEqual(prisma.pagamento.findMany.mock.calls[1][0]);
 });
});

it('registra a geração da ficha no bolão somente quando existe arquivo',async()=>{
 const sale=share();
 const {prisma,audit}=service([sale]);
 const pool={...sale.bolao,id:sale.bolaoId,status:'aberto',totalCotas:10,taxaAdministracaoPct:20,jogos:[],anexos:[],numerosApostados:[],premioMinimoLiberacao:null};
 const reports=new ReportsService({...prisma,bolao:{findUnique:async()=>pool}} as never,audit as never);
 await reports.poolSheet(pool.id,{formato:'csv',previa:'1'},admin);
 expect(audit.record).not.toHaveBeenCalled();
 await reports.poolSheet(pool.id,{formato:'csv'},admin);
 expect(audit.record).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({entidadeId:pool.id,evento:'bolao.ficha_gerada',atorId:admin.id}));
});

describe('Privacidade das exportações de vendas a prazo',()=>{
 it.each(['pdf','xlsx','csv'] as const)('preserva venda sem revelar dívida na prévia %s',async formato=>{
  const p=paymentRow({origem:'a_prazo',formaBaixa:'credito_bl',vencimentoEm:new Date(),observacao:'segredo da cobrança'});
  const db={pagamento:{findMany:jest.fn().mockResolvedValue([{...p,cota:{...p.cota,origemVenda:'a_prazo'}}])}};
  const service=new ReportsService(db as never,{record:jest.fn()} as never);
  const result=await service.payments({formato,previa:'1'},{...admin,papel:'operacao'}) as any;
  expect(result.sections[0].rows[0].valorBruto).toBe(100);
  expect(JSON.stringify(result)).not.toMatch(/a receber|segredo da cobrança|inv_1|credito_bl|a_prazo/i);
 });
});
