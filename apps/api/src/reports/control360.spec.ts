import { integrity, transfers, operationalStages, auditTrail } from './integrity';
import { universalSearch, parseSearch } from './universal-search';
import { ForbiddenException } from '@nestjs/common';
const owner = { id: 'principal', papel: 'admin' as const, email: 'principal@example.test' };
const other = { ...owner, id: 'outra', email: 'outra@example.test' };
const before = process.env.ADMIN_BOOTSTRAP_EMAIL;
beforeAll(() => {
  process.env.ADMIN_BOOTSTRAP_EMAIL = owner.email;
});
afterAll(() => {
  if (before == null) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
  else process.env.ADMIN_BOOTSTRAP_EMAIL = before;
});
const p = {
  id: 'p',
  cotasVendidas: 3,
  totalCotas: 3,
  cotasIlimitadas: false,
  premioTotal: '0.30',
  status: 'apurado',
};
const s = { id: 's', bolaoId: 'p', status: 'premiada', quantidade: 2, valorPremio: '0.20' };
const s2 = { ...s, id: 's2', quantidade: 1, valorPremio: '0.10' };
it('conta unidades e soma os centavos das cotas ativas', () => {
  expect(integrity(p, [s, s2, { ...s, status: 'cancelada' }], new Set())).toEqual({
    contadorDivergente: false,
    capacidadeExcedida: false,
    rateioPendente: false,
    transferenciasIncompletas: 0,
    referenciasRepetidas: 0,
  });
});
it('distingue reserva, limite e contador', () => {
  expect(integrity(p, [s, { ...s, status: 'reservada' }], new Set())).toMatchObject({
    contadorDivergente: true,
    capacidadeExcedida: true,
  });
  expect(integrity({ ...p, cotasIlimitadas: true }, [s, s], new Set()).capacidadeExcedida).toBe(false);
});
it('detecta um centavo em falta ou parcela ausente, sem antecipar apuração', () => {
  expect(integrity({ ...p, premioTotal: '0.31' }, [s, s2], new Set()).rateioPendente).toBe(true);
  expect(
    integrity({ ...p, premioTotal: '0.20' }, [s, { ...s2, valorPremio: null }], new Set()).rateioPendente,
  ).toBe(true);
  expect(integrity({ ...p, status: 'registrado' }, [s], new Set()).rateioPendente).toBe(false);
});
it('referências repetidas exigem confirmação, não só o mesmo valor', () => {
  const pagamento = { pspTransactionId: 'inv_x', valorBruto: 25, status: 'confirmado' };
  const x = { ...s, pagamento };
  expect(integrity(p, [x, { ...s2, pagamento }], new Set()).referenciasRepetidas).toBe(1);
  expect(
    integrity(p, [x, { ...s2, pagamento: { ...pagamento, status: 'pendente' } }], new Set())
      .referenciasRepetidas,
  ).toBe(0);
});
it('agrupa transferências incompletas pela cota, sem exibir o motivo', async () => {
  const row = {
    entidadeId: 's',
    atorId: 'a',
    payloadAntes: { afiliadoId: null },
    payloadDepois: { motivo: 'ajuste' },
  };
  const findMany = jest
    .fn()
    .mockResolvedValue([
      row,
      { ...row, entidadeId: 's2', atorId: null },
      { ...row, entidadeId: 's2', payloadDepois: {} },
    ]);
  const missing = await transfers({ auditoriaEvento: { findMany } } as never, ['s', 's2']);
  expect(integrity(p, [s, s2], missing).transferenciasIncompletas).toBe(1);
  expect(findMany.mock.calls[0][0].where.evento).toBe('cota.venda_transferida');
});
it('oculta a autoria superior e não entrega a auditoria à equipe', async () => {
  const findMany = jest
    .fn()
    .mockResolvedValue([{ evento: 'bolao.publicado', ator: { ...owner, nome: 'Nome privado' } }]);
  const db = { auditoriaEvento: { findMany } } as never;
  expect(await auditTrail(db, other, 'p', [])).toBeNull();
  expect(findMany).not.toHaveBeenCalled();
  const result = await operationalStages(db, other, 'p');
  expect(result.items[0]?.title).toBe('Publicado');
  expect(JSON.stringify(result)).not.toMatch(/privado|example/);
});
it.each([
  other,
  { ...owner, verComoPor: 'x' },
  { ...owner, papel: 'operacao' as const },
  { ...owner, papel: 'cotista' as const },
])('rejeita busca global sem sessão principal direta %#', async (actor) => {
  await expect(universalSearch({} as never, actor, '#3100')).rejects.toThrow(ForbiddenException);
});
it('separa CPF, concurso, recibo e código do bolão', () => {
  expect(parseSearch('#3100').contest).toBe(3100);
  expect(parseSearch('123.456.789-00').digits).toBe('12345678900');
  expect(parseSearch('BL-ABCDEF01').receipt).toBeTruthy();
  expect(parseSearch('BL-ABCDEF01-2345').code).toBeTruthy();
  for (const x of ['  ', '%%%', null, 'x'.repeat(111)]) expect(() => parseSearch(x)).toThrow();
});
it('mantém os resultados de recibos distintos e a pesquisa Pix exata, sem dados bancários', async () => {
  const empty = { findMany: jest.fn().mockResolvedValue([]) };
  const findMany = jest.fn().mockResolvedValue(
    ['1111', '2222'].map((suffix) => ({
      id: 'abcdef01-' + suffix,
      bolaoId: 'pool',
      pagamento: { id: 'pay', status: 'confirmado', qrCodePix: 'privado' },
    })),
  );
  const db = {
    usuario: empty,
    bolao: empty,
    anexo: empty,
    lotericaParceira: empty,
    auditoriaEvento: empty,
    cota: { findMany },
  } as never;
  const r = await universalSearch(db, owner, 'BL-ABCDEF01');
  expect(r.results).toHaveLength(2);
  expect(JSON.stringify(r)).not.toContain('privado');
  await universalSearch(db, owner, 'inv_AbC');
  expect(findMany.mock.calls[1][0].where.OR).toContainEqual({ pagamento: { pspTransactionId: 'inv_AbC' } });
});
it('pagina o mesmo concurso sem truncar no primeiro lote nem repetir a linha sentinela', async () => {
  const pools = Array.from({ length: 13 }, (_, i) => ({
    id: 'pool' + i,
    concurso: { numeroConcurso: 3100, modalidade: 'megasena' },
  }));
  const empty = { findMany: async () => [] };
  const findMany = jest.fn(async ({ skip, take }: { skip: number; take: number }) =>
    pools.slice(skip, skip + take),
  );
  const db = {
    usuario: empty,
    bolao: { findMany },
    anexo: empty,
    lotericaParceira: empty,
    auditoriaEvento: empty,
    cota: empty,
  } as never;
  const first = await universalSearch(db, owner, '#3100');
  const last = await universalSearch(db, owner, '#3100', 2);
  expect(first.limited).toBe(true);
  expect(first.results).toHaveLength(12);
  expect(last.limited).toBe(false);
  expect(last.results).toMatchObject([{ pool: 'pool12' }]);
  expect(findMany.mock.calls[0]?.[0]).toMatchObject({ where: { concurso: { numeroConcurso: 3100 } } });
  await expect(universalSearch(db, owner, '#3100', -1)).rejects.toThrow();
});
