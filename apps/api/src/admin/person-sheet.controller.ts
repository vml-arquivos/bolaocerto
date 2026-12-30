import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  UseGuards,
  StreamableFile,
  ForbiddenException,
  NotFoundException,
  Injectable,
} from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { AuthUser } from '../auth/auth.utils';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AccessService } from '../access/access.service';
import { ACCESS_MODULES } from '../access/access.catalog';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { assertCanManage, isSuperAdmin } from './superadmin';
import { formatDateBr, formatCpf } from '../reports/export.util';
import { brl, collect, pdfText, MODALITY_NAMES } from '../reports/pdf.util';
import { poolCode } from '../pools/pool-code';

type Section = { title: string; rows: [string, string][] };
type Sheet = { name: string; role: string; issued: string; sections: Section[] };
const date = (v: Date | null) => (v ? formatDateBr(v) : '—');
const roles = { cotista: 'Cotista', afiliado: 'Afiliado', operacao: 'Operação', admin: 'Administrador' };
export async function personPdf(sheet: Sheet) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 42,
    bufferPages: true,
    info: { Title: 'Ficha cadastral', Author: 'Bolão Livre' },
  });
  const result = collect(doc);
  const width = doc.page.width - 84;
  const space = (n: number) => {
    if (doc.y + n > doc.page.height - 68) doc.addPage();
  };
  doc.font('Helvetica-Bold').fillColor('#15594e').fontSize(11).text('BOLÃO LIVRE   /   FICHA CADASTRAL');
  doc.moveDown(0.5).fontSize(18).fillColor('#193651').text(pdfText(sheet.name));
  doc
    .moveDown(0.25)
    .font('Helvetica')
    .fontSize(10)
    .text(sheet.role + '   •   ' + sheet.issued + ' (Brasília)');
  for (const part of sheet.sections) {
    space(65);
    doc.moveDown(0.85).font('Helvetica-Bold').fillColor('#15594e').fontSize(12).text(part.title).moveDown(0.4);
    for (const [label, value] of part.rows) {
      doc.font('Helvetica').fontSize(10);
      const text = pdfText(value).replace(/\s+/g, ' ').trim() || '—';
      const parts = text.match(/.{1,440}/gu) ?? ['—'];
      for (const [i, chunk] of parts.entries()) {
        const h = Math.max(15, doc.heightOfString(chunk, { width: width - 145 })) + 8;
        space(h);
        const y = doc.y;
        doc
          .moveTo(42, y)
          .lineTo(42 + width, y)
          .strokeColor('#dce5ec')
          .stroke();
        doc
          .fillColor('#526a80')
          .fontSize(9)
          .text(i ? 'Continuação' : pdfText(label), 42, y + 4, { width: 138 });
        doc
          .fillColor('#172d40')
          .fontSize(10)
          .text(chunk, 187, y + 4, { width: width - 145 });
        doc.x = 42;
        doc.y = y + h;
      }
    }
  }
  const total = doc.bufferedPageRange().count;
  for (let i = 0; i < total; i++) {
    doc.switchToPage(i);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#526a80')
      .text(
        'Uso interno   •   Dados pessoais   /   ' + sheet.issued + '   /   Página ' + (i + 1) + ' de ' + total,
        42,
        doc.page.height - 51,
        { lineBreak: false },
      );
  }
  doc.end();
  return result;
}
@Injectable()
export class PersonSheets {
  constructor(
    private readonly db: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}
  async read(id: string, actor: AuthUser, format: 'pdf' | 'tela'): Promise<Sheet> {
    const modules = await this.access.effectiveModules(actor);
    const user = await this.db.usuario.findUnique({
      where: { id },
      select: {
        id: true,
        nome: true,
        papel: true,
        email: true,
        telefone: true,
        cpf: true,
        statusKyc: true,
        dataNascimento: true,
        criadoEm: true,
        atualizadoEm: true,
        desativadoEm: true,
        enderecoCep: true,
        enderecoLogradouro: true,
        enderecoNumero: true,
        enderecoComplemento: true,
        enderecoBairro: true,
        enderecoCidade: true,
        enderecoUf: true,
        _count: { select: { boloesCriados: true, gruposCriados: true, cotasCompradas: true } },
      },
    });
    if (!user) throw new NotFoundException('Conta não encontrada.');
    assertCanManage(actor, user);
    const client = user.papel === 'cotista',
      affiliate = user.papel === 'afiliado';
    if (
      !modules.includes('usuarios') &&
      !(client && modules.includes('crm')) &&
      !(affiliate && modules.includes('afiliados'))
    )
      throw new ForbiddenException('Ficha não liberada para este acesso.');
    const role = isSuperAdmin(user) ? 'Administrador principal' : roles[user.papel];
    const sections: Section[] = [];
    const add = (title: string, rows: [string, string][]) => {
      if (rows.length) sections.push({ title, rows });
    };
    add('Identificação', [
      ['Código da conta', id],
      ['Nome', user.nome],
      ['Perfil', role],
      ['Situação', user.desativadoEm ? 'Inativa desde ' + date(user.desativadoEm) : 'Ativa'],
      ['CPF', formatCpf(user.cpf)],
      ['Nascimento', user.dataNascimento?.toISOString().slice(0, 10).split('-').reverse().join('/') ?? '—'],
      ['E-mail', user.email],
      ['Telefone', user.telefone || '—'],
      ['Verificação', user.statusKyc.replaceAll('_', ' ')],
      ['Cadastro', date(user.criadoEm)],
      ['Última atualização', date(user.atualizadoEm)],
    ]);
    add('Endereço', [
      [
        'Logradouro',
        [user.enderecoLogradouro, user.enderecoNumero, user.enderecoComplemento].filter(Boolean).join(', ') || '—',
      ],
      ['Bairro', user.enderecoBairro || '—'],
      ['Cidade e UF', [user.enderecoCidade, user.enderecoUf].filter(Boolean).join(' / ') || '—'],
      ['CEP', user.enderecoCep || '—'],
    ]);
    if (client && modules.includes('crm')) {
      const profile = await this.db.crmPerfil.findUnique({
        where: { usuarioId: id },
        select: { etiquetas: true, proximoContatoEm: true },
      });
      const notes = await this.db.crmNota.findMany({
        where: { usuarioId: id },
        select: { criadoEm: true, texto: true },
        orderBy: { criadoEm: 'desc' },
      });
      add('Acompanhamento', [
        ['Etiquetas', profile?.etiquetas.join(', ') || '—'],
        ['Próximo contato', date(profile?.proximoContatoEm ?? null)],
      ]);
      add(
        'Notas de atendimento',
        notes.map((n) => [date(n.criadoEm), n.texto]),
      );
    }
    if (affiliate && modules.includes('afiliados')) {
      const a = await this.db.afiliado.findUnique({
        where: { usuarioId: id },
        select: {
          codigoAfiliado: true,
          statusAprovacao: true,
          aprovadoEm: true,
          comissaoPadraoPct: true,
          grupos: { select: { nome: true } },
          contratos: { select: { numero: true, status: true, titulo: true, assinadoEm: true } },
          comissoes: { select: { criadoEm: true, status: true, valor: true }, orderBy: { criadoEm: 'desc' } },
          cotasReferenciadas: {
            select: { quantidade: true, status: true, valorPago: true, bolaoId: true, criadoEm: true },
            orderBy: { criadoEm: 'desc' },
          },
        },
      });
      if (a) {
        add('Afiliação', [
          ['Código', a.codigoAfiliado],
          ['Situação', a.statusAprovacao],
          ['Aprovação', date(a.aprovadoEm)],
          ['Comissão padrão', a.comissaoPadraoPct.toFixed(2) + '%'],
          ['Grupos', a.grupos.map((g) => g.nome).join(', ') || '—'],
        ]);
        add(
          'Contratos',
          a.contratos.map((c) => [String(c.numero), [c.titulo, c.status, date(c.assinadoEm)].join(' · ')]),
        );
        add(
          'Vendas vinculadas',
          a.cotasReferenciadas.map((s) => [
            date(s.criadoEm),
            [poolCode(s.bolaoId), s.quantidade + ' cota(s)', s.status, brl(s.valorPago?.toString())]
              .filter(Boolean)
              .join(' · '),
          ]),
        );
        add(
          'Comissões',
          a.comissoes.map((c) => [date(c.criadoEm), c.status + ' · ' + brl(c.valor.toString())]),
        );
      }
    }
    if (!client && !affiliate) {
      const keys = await this.access.effectiveModules(user);
      add('Equipe e acessos', [
        ['Bolões criados', String(user._count.boloesCriados)],
        ['Grupos criados', String(user._count.gruposCriados)],
        [
          'Funções liberadas',
          ACCESS_MODULES.filter((m) => keys.includes(m.key))
            .map<string>((m) => m.label)
            .concat('Pendências')
            .join(' · '),
        ],
      ]);
    }
    if ((client && modules.includes('crm')) || (affiliate && modules.includes('afiliados'))) {
      const shares = await this.db.cota.findMany({
        where: { compradorId: id },
        select: {
          id: true,
          quantidade: true,
          valorPago: true,
          valorPremio: true,
          status: true,
          criadoEm: true,
          bolaoId: true,
          bolao: { select: { concurso: { select: { modalidade: true, numeroConcurso: true } } } },
          pagamento: { select: { status: true, metodo: true, confirmadoEm: true } },
        },
        orderBy: { criadoEm: 'desc' },
      });
      add('Participações', [
        ['Quantidade de registros', String(shares.length)],
        [
          'Total pago',
          brl(
            shares.reduce(
              (n, s) =>
                n +
                (['paga', 'registrada', 'apurada', 'premiada'].includes(s.status)
                  ? Math.round(Number(s.valorPago) * 100)
                  : 0),
              0,
            ) / 100,
          ),
        ],
      ]);
      add(
        'Cotas e recibos',
        shares.map((s) => {
          const c = s.bolao.concurso,
            p = s.pagamento;
          return [
            date(s.criadoEm),
            [
              poolCode(s.bolaoId),
              (MODALITY_NAMES[c.modalidade] || c.modalidade) + ' #' + c.numeroConcurso,
              s.quantidade + ' cota(s)',
              s.status,
              brl(s.valorPago?.toString()),
              p?.metodo,
              p?.status,
              p?.confirmadoEm && date(p.confirmadoEm),
              p?.status === 'confirmado' ? 'Recibo BL-' + s.id.slice(0, 8).toUpperCase() : '',
              s.valorPremio ? 'Prêmio ' + brl(s.valorPremio.toString()) : '',
            ]
              .filter(Boolean)
              .join(' · '),
          ];
        }),
      );
    }
    await this.audit.record(this.db, {
      atorId: actor.verComoPor ?? actor.id,
      entidade: 'usuario',
      entidadeId: id,
      evento: format === 'pdf' ? 'ficha.pdf_solicitado' : 'ficha.consultada',
      payloadDepois: { formato: format },
    });
    return { name: user.nome, role, issued: date(new Date()), sections };
  }
}
@Controller('admin/fichas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'operacao')
export class PersonSheetController {
  constructor(private readonly sheets: PersonSheets) {}
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.sheets.read(id, actor, 'tela');
  }
  @Get(':id/pdf')
  @Header('Cache-Control', 'private, no-store')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    const data = await this.sheets.read(id, actor, 'pdf');
    return new StreamableFile(await personPdf(data), {
      type: 'application/pdf',
      disposition: 'attachment; filename="ficha-' + id + '.pdf"',
    });
  }
}
