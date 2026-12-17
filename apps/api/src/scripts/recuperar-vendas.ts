/**
 * Recupera vendas que se perderam do banco (ex.: migração de servidor) usando as cobranças da Cora.
 *
 * Cada venda gera na Cora uma cobrança com: código = id do pagamento no BL, nome, CPF e e-mail do comprador,
 * descrição "Cota de bolão <modalidade> <início do id da cota>" e o valor. Com isso dá para refazer a venda.
 *
 * 1) Relatório (só lê, não grava nada):
 *    cd apps/api && node dist/scripts/recuperar-vendas.js relatorio --de 2026-11-30 --ate 2026-12-09 --saida /data/uploads/recuperacao.csv
 *
 * 2) Conferir o arquivo. Linhas "pronta" já têm bolão e quantidade. Linhas "revisar" precisam que alguém
 *    preencha bolao_id e quantidade (a coluna candidatos ajuda). Linhas "no_sistema" são ignoradas.
 *
 * 3) Simular a gravação (não grava):
 *    node dist/scripts/recuperar-vendas.js aplicar --arquivo /data/uploads/recuperacao.csv
 *
 * 4) Gravar de verdade:
 *    node dist/scripts/recuperar-vendas.js aplicar --arquivo /data/uploads/recuperacao.csv --confirmar
 *
 * É seguro rodar de novo: venda que já existe (mesmo pagamento ou mesma cobrança da Cora) nunca é duplicada.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as argon2 from 'argon2';
import { ConfigService } from '@nestjs/config';
import { MetodoPagamento, Prisma, PrismaClient, StatusCota, StatusNotaFiscal, StatusPagamento } from '@prisma/client';
import { CoraProvider } from '../payments/payment.provider';
import { amountsForPool } from '../payments/payments.service';
import { FocusInfo, FocusNfseClient, focusFetch } from '../fiscal/nfse.focus';

const COLUNAS = ['situacao', 'cora_id', 'codigo_pagamento', 'pago_em', 'valor', 'nome', 'cpf', 'email', 'modalidade', 'cota_prefixo', 'bolao_id', 'quantidade', 'candidatos', 'observacao'] as const;
type Linha = Record<(typeof COLUNAS)[number], string>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const flag = (nome: string) => process.argv.includes(`--${nome}`);

function csvCampo(v: string): string {
  return /[";,\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
function paraCsv(linhas: Linha[]): string {
  return '﻿' + [COLUNAS.join(';'), ...linhas.map((l) => COLUNAS.map((c) => csvCampo(l[c] ?? '')).join(';'))].join('\r\n') + '\r\n';
}
function lerCsv(texto: string): Linha[] {
  const t = texto.replace(/^﻿/, '');
  const registros: string[][] = [];
  let campo = '', linha: string[] = [], aspas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (aspas) {
      if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') aspas = false; else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === ';' || ch === ',') { linha.push(campo); campo = ''; }
    else if (ch === '\n') { linha.push(campo); registros.push(linha); linha = []; campo = ''; }
    else if (ch !== '\r') campo += ch;
  }
  if (campo || linha.length) { linha.push(campo); registros.push(linha); }
  const [cab = [], ...resto] = registros.filter((r) => r.some((c) => c.trim()));
  const nomes = cab.map((c) => c.trim().toLowerCase());
  return resto.map((r) => Object.fromEntries(COLUNAS.map((c) => [c, (r[nomes.indexOf(c)] ?? '').trim()])) as Linha);
}

/* ------------------------------------------------------------------ */
/* Cora                                                                */
/* ------------------------------------------------------------------ */

interface CoraDetalhe {
  id?: string; code?: string; status?: string; total_amount?: number; total_paid?: number; created_at?: string;
  customer?: { name?: string; email?: string; document?: { identity?: string } };
  services?: { name?: string; description?: string; amount?: number }[];
  payments?: { finalized_at?: string; created_at?: string }[];
  occurrence_date?: string;
}

async function listarCora(cora: CoraProvider, de: string, ate: string): Promise<string[]> {
  const ids: string[] = [];
  for (let pagina = 1; pagina < 500; pagina++) {
    const res = await cora.request('GET', `/v2/invoices?state=PAID&start=${de}&end=${ate}&page=${pagina}&perPage=100`);
    if (res.status >= 300) throw new Error(`A Cora recusou a listagem (HTTP ${res.status}): ${res.body.slice(0, 300)}`);
    const body = JSON.parse(res.body) as { items?: { id?: string }[]; totalItems?: number };
    const itens = body.items ?? [];
    for (const it of itens) if (it.id) ids.push(it.id);
    if (itens.length < 100) break;
  }
  return [...new Set(ids)];
}

async function detalheCora(cora: CoraProvider, id: string): Promise<CoraDetalhe> {
  const res = await cora.request('GET', `/v2/invoices/${id}`);
  if (res.status >= 300) throw new Error(`Cobrança ${id}: HTTP ${res.status}`);
  return JSON.parse(res.body) as CoraDetalhe;
}

/* ------------------------------------------------------------------ */
/* Focus NFe: a nota de cada venda tem a referência bl-<id do pagamento> */
/* ------------------------------------------------------------------ */

type NotaFocus = { achou: true; info: FocusInfo } | { achou: false } | { achou: null; erro: string };

function clienteFocus(): FocusNfseClient | null {
  const token = (process.env.NFSE_FOCUS_TOKEN ?? '').trim();
  if (!token) return null;
  const env = process.env.NFSE_FOCUS_ENV === 'producao' ? 'producao' : 'homologacao';
  return new FocusNfseClient(focusFetch(token, env, 20_000, (process.env.NFSE_FOCUS_BASE_URL ?? '').trim()));
}

async function notaNaFocus(focus: FocusNfseClient | null, pagamentoId: string): Promise<NotaFocus> {
  if (!focus || !UUID.test(pagamentoId)) return { achou: null, erro: focus ? 'código do pagamento inválido' : 'NFSE_FOCUS_TOKEN não configurado' };
  try {
    return { achou: true, info: await focus.get(`bl-${pagamentoId}`) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/HTTP 404/.test(msg)) return { achou: false };
    return { achou: null, erro: msg.slice(0, 160) };
  }
}

const resumoNota = (n: NotaFocus) => n.achou === true ? `nota ${n.info.numero ?? '?'} (${n.info.status}) na Focus` : n.achou === false ? 'sem nota na Focus: o sistema emite' : `Focus não respondeu: ${n.erro}`;

/* ------------------------------------------------------------------ */
/* Relatório                                                           */
/* ------------------------------------------------------------------ */

async function relatorio(prisma: PrismaClient) {
  const de = arg('de'), ate = arg('ate'), saida = arg('saida') ?? 'recuperacao-vendas.csv';
  if (!de || !ate) throw new Error('Informe --de AAAA-MM-DD e --ate AAAA-MM-DD.');
  const cora = new CoraProvider(new ConfigService(process.env as Record<string, string>));
  const focus = clienteFocus();
  const ids = await listarCora(cora, de, ate);
  console.log(`Cobranças pagas na Cora entre ${de} e ${ate}: ${ids.length}`);

  const linhas: Linha[] = [];
  const cont = { no_sistema: 0, pronta: 0, revisar: 0 };
  for (const id of ids) {
    const d = await detalheCora(cora, id);
    const codigo = String(d.code ?? '');
    const valor = ((d.total_paid || d.total_amount || 0) / 100).toFixed(2);
    const pagoEm = d.payments?.find((p) => p.finalized_at)?.finalized_at ?? d.occurrence_date ?? d.created_at ?? '';
    const descricao = d.services?.[0]?.description ?? '';
    const m = /Cota de bol[aã]o\s+(\S+)\s+([0-9a-f]{8})/i.exec(descricao);
    const base: Linha = {
      situacao: '', cora_id: id, codigo_pagamento: codigo, pago_em: pagoEm, valor,
      nome: d.customer?.name ?? '', cpf: (d.customer?.document?.identity ?? '').replace(/\D/g, ''), email: (d.customer?.email ?? '').toLowerCase(),
      modalidade: m?.[1] ?? '', cota_prefixo: m?.[2] ?? '', bolao_id: '', quantidade: '', candidatos: '', observacao: '',
    };

    const existe = await prisma.pagamento.findFirst({ where: { OR: [{ pspProvedor: 'cora', pspTransactionId: id }, ...(UUID.test(codigo) ? [{ id: codigo }] : [])] }, select: { id: true, status: true } });
    if (existe) { base.situacao = 'no_sistema'; base.observacao = `pagamento ${existe.id.slice(0, 8)} (${existe.status})`; cont.no_sistema++; linhas.push(base); continue; }
    const nota = resumoNota(await notaNaFocus(focus, codigo));
    if (!m) { base.situacao = 'revisar'; base.observacao = `descrição fora do padrão: ${descricao.slice(0, 80)}; ${nota}`; cont.revisar++; linhas.push(base); continue; }

    const quando = pagoEm ? new Date(pagoEm) : new Date();
    const boloes = await prisma.bolao.findMany({
      where: { concurso: { modalidade: base.modalidade, cutoffAt: { gte: new Date(quando.getTime() - 86_400_000) } }, criadoEm: { lte: quando } },
      select: { id: true, valorCota: true, taxaAdministracaoPct: true, precificacao: true, totalCotas: true, cotasVendidas: true, concurso: { select: { numeroConcurso: true, nomeEspecial: true } } },
      orderBy: { criadoEm: 'desc' }, take: 40,
    });
    const casam: { id: string; q: number; rotulo: string }[] = [];
    for (const b of boloes) {
      for (let q = 1; q <= 100; q++) {
        if (Math.abs(amountsForPool(b, q, 0).gross - Number(valor)) < 0.005) { casam.push({ id: b.id, q, rotulo: `${b.concurso.nomeEspecial ?? b.concurso.numeroConcurso} R$${Number(b.valorCota).toFixed(2)}` }); break; }
      }
    }
    base.candidatos = (casam.length ? casam.map((c) => `${c.id}:${c.q}x(${c.rotulo})`) : boloes.slice(0, 6).map((b) => `${b.id}:?(${b.concurso.nomeEspecial ?? b.concurso.numeroConcurso} R$${Number(b.valorCota).toFixed(2)})`)).join(' | ');
    const unico = casam.length === 1 ? casam[0] : undefined;
    if (unico) { base.situacao = 'pronta'; base.bolao_id = unico.id; base.quantidade = String(unico.q); base.observacao = nota; cont.pronta++; }
    else { base.situacao = 'revisar'; base.observacao = `${casam.length ? 'mais de um bolão possível: escolha um' : 'nenhum bolão com esse valor: informe bolao_id e quantidade'}; ${nota}`; cont.revisar++; }
    linhas.push(base);
  }
  writeFileSync(saida, paraCsv(linhas));
  console.log(`Já no sistema: ${cont.no_sistema} | Prontas para recuperar: ${cont.pronta} | Para revisar: ${cont.revisar}`);
  console.log(`Arquivo salvo em ${saida}`);
}

/* ------------------------------------------------------------------ */
/* Aplicar                                                             */
/* ------------------------------------------------------------------ */

async function aplicar(prisma: PrismaClient) {
  const arquivo = arg('arquivo');
  if (!arquivo) throw new Error('Informe --arquivo com o CSV do relatório.');
  const gravar = flag('confirmar');
  const linhas = lerCsv(readFileSync(arquivo, 'utf8')).filter((l) => l.situacao !== 'no_sistema');
  const focus = clienteFocus();
  console.log(gravar ? 'MODO GRAVAÇÃO' : 'SIMULAÇÃO (nada será gravado; use --confirmar para gravar)');
  const r = { criadas: 0, puladas: 0, erros: 0, usuariosNovos: 0 };

  for (const l of linhas) {
    const valorNum = Number(String(l.valor).replace(/\s|R\$/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    const quem = `${l.nome || '?'} R$${l.valor} (${l.cora_id})`;
    const q = Number(l.quantidade);
    if (!UUID.test(l.bolao_id) || !Number.isSafeInteger(q) || q < 1) { console.log(`PULADA  ${quem}: falta bolao_id/quantidade`); r.puladas++; continue; }
    const cpf = l.cpf.replace(/\D/g, '').padStart(11, '0');
    if (cpf.length !== 11) { console.log(`PULADA  ${quem}: CPF inválido`); r.puladas++; continue; }
    const nota = await notaNaFocus(focus, l.codigo_pagamento);
    try {
      const resultado = await prisma.$transaction(async (tx) => {
        const ja = await tx.pagamento.findFirst({ where: { OR: [{ pspProvedor: 'cora', pspTransactionId: l.cora_id }, ...(UUID.test(l.codigo_pagamento) ? [{ id: l.codigo_pagamento }] : [])] } });
        if (ja) return 'já existe';
        const bolao = await tx.bolao.findUnique({ where: { id: l.bolao_id }, include: { concurso: true } });
        if (!bolao) throw new Error('bolão não encontrado');
        const valores = amountsForPool(bolao, q, 0);
        if (!Number.isFinite(valorNum) || Math.abs(valores.gross - valorNum) >= 0.005) throw new Error(`valor não confere: ${q} cota(s) deste bolão = R$${valores.gross.toFixed(2)}`);
        if (bolao.totalCotas && !bolao.cotasIlimitadas && bolao.cotasVendidas + q > bolao.totalCotas && !flag('permitir-acima-do-limite')) throw new Error(`bolão sem vaga (${bolao.cotasVendidas}/${bolao.totalCotas})`);

        let usuario = await tx.usuario.findUnique({ where: { cpf } });
        let novo = false;
        if (!usuario) {
          const email = l.email && !(await tx.usuario.findUnique({ where: { email: l.email } })) ? l.email : `recuperado+${cpf}@bolaolivre.com`;
          if (gravar) usuario = await tx.usuario.create({ data: { nome: l.nome.slice(0, 150) || 'Cliente', cpf, email, senhaHash: await argon2.hash(randomBytes(24).toString('hex'), { type: argon2.argon2id }) } });
          novo = true;
        }
        if (!gravar) return `${novo ? 'simulada (cliente novo)' : 'simulada'}; ${resumoNota(nota)}`;

        const quando = l.pago_em ? new Date(l.pago_em) : new Date();
        const cota = await tx.cota.create({ data: { bolaoId: bolao.id, compradorId: usuario!.id, titularCpf: cpf, titularNome: l.nome.slice(0, 150) || usuario!.nome, quantidade: q, valorPago: new Prisma.Decimal(valores.gross), status: StatusCota.paga, origemVenda: 'recuperada', reservadaEm: quando, criadoEm: quando } });
        const pagamento = await tx.pagamento.create({ data: {
          ...(UUID.test(l.codigo_pagamento) ? { id: l.codigo_pagamento } : {}),
          cotaId: cota.id, metodo: MetodoPagamento.pix, status: StatusPagamento.confirmado,
          valorBruto: new Prisma.Decimal(valores.gross), valorTaxaAdmin: new Prisma.Decimal(valores.adminFee), valorComissaoAfiliado: new Prisma.Decimal(0), valorCustoBilhete: new Prisma.Decimal(valores.cost),
          pspProvedor: 'cora', pspTransactionId: l.cora_id, origem: 'gateway', formaBaixa: 'recuperacao', observacao: 'Venda recuperada da Cora após a migração do servidor', confirmadoEm: quando, criadoEm: quando,
        } });
        if (nota.achou !== false) {
          // Nota já emitida (ou sem resposta da Focus): registra para o sistema não emitir de novo.
          const info = nota.achou === true ? nota.info : null;
          await tx.notaFiscal.create({ data: {
            pagamentoId: pagamento.id, origem: 'focus', provedorId: `bl-${pagamento.id}`, valor: new Prisma.Decimal(valores.adminFee),
            status: (info?.status ?? StatusNotaFiscal.aguardando) as StatusNotaFiscal, numero: info?.numero ?? null, pdfUrl: info?.pdf ?? null, xmlUrl: info?.xml ?? null, erro: info?.erro ?? null,
            emitidaEm: info?.status === 'emitida' ? quando : null, observacao: 'Nota da venda recuperada após a migração do servidor',
          } });
        }
        await tx.bolao.update({ where: { id: bolao.id }, data: { cotasVendidas: { increment: q } } });
        await tx.auditoriaEvento.create({ data: { entidade: 'cota', entidadeId: cota.id, evento: 'cota.recuperada', payloadDepois: { coraId: l.cora_id, pagamentoId: pagamento.id, valor: valores.gross, quantidade: q } } });
        return `${novo ? 'criada (cliente novo)' : 'criada'}; ${resumoNota(nota)}`;
      });
      if (resultado === 'já existe') { console.log(`PULADA  ${quem}: já está no sistema`); r.puladas++; continue; }
      if (resultado.includes('cliente novo')) r.usuariosNovos++;
      console.log(`${gravar ? 'GRAVADA' : 'OK     '} ${quem}: ${q} cota(s) ${resultado}`);
      r.criadas++;
    } catch (e) {
      console.log(`ERRO    ${quem}: ${e instanceof Error ? e.message : e}`);
      r.erros++;
    }
  }
  console.log(`${gravar ? 'Gravadas' : 'Prontas para gravar'}: ${r.criadas} | Clientes novos: ${r.usuariosNovos} | Puladas: ${r.puladas} | Erros: ${r.erros}`);
  if (r.usuariosNovos && gravar) console.log('Clientes novos entram com "Esqueci minha senha" usando o e-mail da compra.');
}

async function main() {
  const modo = process.argv[2];
  if (modo !== 'relatorio' && modo !== 'aplicar') {
    console.log('Uso: node dist/scripts/recuperar-vendas.js relatorio --de AAAA-MM-DD --ate AAAA-MM-DD [--saida arquivo.csv]\n     node dist/scripts/recuperar-vendas.js aplicar --arquivo arquivo.csv [--confirmar]');
    return;
  }
  const prisma = new PrismaClient();
  try {
    if (modo === 'relatorio') await relatorio(prisma);
    else await aplicar(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error('FALHA:', e instanceof Error ? e.message : e); process.exit(1); });
