import { NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';

const share = (extra: Record<string, unknown> = {}) => ({
  id: 's1', criadoEm: new Date('2026-12-04T14:07:00Z'), status: 'paga', quantidade: 1, titularNome: 'Vanessa Caroline Batista Pereira', titularCpf: '05574697165', compradorId: 'u1', bolaoId: 'b1', origemVenda: 'online', expiraReservaEm: null,
  bolao: { valorCota: 36, concurso: { modalidade: 'megasena', nomeEspecial: 'Mega da Virada', numeroConcurso: 3100, dataSorteio: new Date('2026-12-31T23:00:00Z') }, grupo: { nome: 'BL Oficial' } },
  comprador: { email: 'v@x.com', telefone: null },
  pagamento: { status: 'confirmado', valorBruto: 36, valorTaxaAdmin: 10.8, metodo: 'pix', confirmadoEm: new Date('2026-12-04T14:07:00Z'), notaFiscal: { status: 'emitida', numero: '40' } },
  afiliadoReferencia: { codigoAfiliado: 'BL-W', usuario: { nome: 'Wesley Batista Pereira' } },
  comissao: { status: 'pendente', valor: 2.16 },
  ...extra,
});

function setup(rows: Record<string, unknown>[]) {
  const findMany = jest.fn(async () => rows);
  const prisma = {
    afiliado: { findFirst: jest.fn(async ({ where }) => (where.id === 'missing' ? null : { id: 'af1', codigoAfiliado: 'BL-W', comissaoPadraoPct: 20, usuario: { nome: 'Wesley Batista Pereira', email: 'w@x.com', cpf: '1' } })) },
    usuario: { findUnique: jest.fn(async ({ where }) => (where.id === 'missing' ? null : { id: 'u1', nome: 'Vanessa Caroline Batista Pereira', cpf: '05574697165', email: 'v@x.com', telefone: null })) },
    cota: { findMany },
  };
  return { service: new ReportsService(prisma as never, { record: jest.fn() } as never), findMany };
}
const admin = { id: 'adm', papel: 'admin', email: 'a@x.com' } as never;

describe('extratos', () => {
  it('extrato do afiliado pelo painel: só as vendas dele, com resumo e comprador com primeiro nome e inicial', async () => {
    const { service, findMany } = setup([share(), share({ id: 's2', pagamento: { status: 'pendente', valorBruto: 36, valorTaxaAdmin: 10.8, metodo: 'pix', confirmadoEm: null }, comissao: null })]);
    const result = await service.affiliateStatement(null, { de: '2026-12-01', ate: '2026-12-07' }, { id: 'uw', papel: 'afiliado', email: 'w@x.com' } as never) as Record<string, any>;
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ afiliadoReferenciaId: 'af1', criadoEm: { gte: new Date('2026-12-01T03:00:00.000Z'), lte: expect.any(Date) } }) }));
    expect(result.resumo).toMatchObject({ vendas: 1, cotas: 1, valorVendido: 36, comissaoAPagar: 2.16, aguardando: 1 });
    expect(result.linhas[0].participante).toBe('Vanessa P.');
    expect(result.colunas.map((c: { key: string }) => c.key)).not.toContain('nota');
  });
  it('extrato do afiliado pela administração mostra o nome completo', async () => {
    const result = await setup([share()]).service.affiliateStatement('af1', {}, admin) as Record<string, any>;
    expect(result.linhas[0]).toMatchObject({ participante: 'Vanessa Caroline Batista Pereira', situacao: 'Paga', statusComissao: 'A pagar', bolao: 'Mega-Sena · Mega da Virada 3100' });
  });
  it('extrato do cliente: compras, nota fiscal e quem vendeu', async () => {
    const { service, findMany } = setup([share()]);
    const result = await service.clientStatement('u1', {}, admin) as Record<string, any>;
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ compradorId: 'u1' }) }));
    expect(result.resumo).toMatchObject({ compras: 1, valorPago: 36, notasEmitidas: 1 });
    expect(result.linhas[0]).toMatchObject({ nota: 'Nº 40', afiliado: 'Wesley Batista Pereira' });
  });
  it('gera o PDF e a planilha', async () => {
    const { service } = setup([share()]);
    const pdf = await service.clientStatement('u1', { formato: 'pdf' }, admin) as { contentType: string; buffer: Buffer };
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.buffer.length).toBeGreaterThan(500);
    const xlsx = await service.affiliateStatement('af1', { formato: 'xlsx' }, admin) as { filename: string };
    expect(xlsx.filename).toMatch(/^extrato-afiliado-bl-w-.*\.xlsx$/);
  });
  it('afiliado ou cliente que não existe', async () => {
    await expect(setup([]).service.affiliateStatement('missing', {}, admin)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup([]).service.clientStatement('missing', {}, admin)).rejects.toBeInstanceOf(NotFoundException);
  });
});
