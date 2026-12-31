import { creditAccess } from '../access/credit-access';
import { buyerName, collectCredit, creditMovement } from './credit-sale';
import { PaymentsService } from '../payments/payments.service';
import { Optional } from '@nestjs/common';
import { Transform } from 'class-transformer';
const strictFlag = () => Transform(({obj,key})=>obj[key],{toClassOnly:true});
import { checkPurchase } from '../shares/credit';
import { amountsForPool } from '../payments/payments.service';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, Equals } from 'class-validator';
import { Prisma } from '@prisma/client';
import { isSuperAdmin } from '../admin/superadmin';
import { assertAdult, AuthUser, isValidCpf } from '../auth/auth.utils';
import { PrismaService } from '../common/prisma.service';
import { ResponsiblePlayService } from '../common/responsible-play.service';
import { approvedDocument } from '../legal/documents';
import { hasSaleProof } from '../attachments/proof';
import { evaluateReleaseGate } from '../pools/release-gate';
import { insideSale, saleDeadline } from '../pools/deadline';
import { addEntry, lockWallet, WALLET_KINDS, walletBalance } from './wallet';

export class LookupDto {
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsUUID() bolaoId?: string;
}
class ActionDto {
  @IsUUID('4') operacaoId!: string;
  @IsUUID() usuarioId!: string;
  @IsEmail() email!: string;
  @IsString() @Length(5,160) motivo!: string;
  @IsBoolean() @strictFlag() @Equals(true) confirmado!: boolean;
}
export class GrantDto extends ActionDto {
  @IsOptional() @IsString() @Length(3,150) titular?:string;
  @IsUUID() bolaoId!: string;
  @IsInt() @Min(1) @Max(1000) quantidade!: number;
  @IsString() @Length(64,64) termoMandatoHash!: string;
  @IsBoolean() @strictFlag() @Equals(true) aceiteTermoConfirmado!: boolean;
  @IsString() limite!: string;
  @IsInt() concurso!: number;
  @IsString() valorCota!: string;
}
export class CreditDto extends GrantDto {
  // Compatibilidade com versões anteriores do PWA. O servidor calcula a venda.
  @IsOptional() @IsInt() @Min(1) @Max(1000000) tetoCentavos?:number;
  @IsString() @Length(10,10) vencimento!:string;
  @strictFlag() @Equals(true) aceitePrazo!:boolean;
}
export class SettlementDto extends ActionDto {
  @IsUUID() cotaId!:string;
  @IsInt() @Min(1) valorCentavos!:number;
  @IsIn(['pix','dinheiro','transferencia']) forma!:string;
}
export class ManageCreditDto extends ActionDto {
  @IsUUID() cotaId!:string;
  @IsInt() @Min(1) valorCentavos!:number;
  @IsIn(['editar','cancelar','excluir','boleto','estornar','baixar_boleto']) acao!:string;
  @IsString() titularAtual!:string;
  @IsString() vencimentoAtual!:string;
  @IsOptional() @IsString() titular?:string;
  @IsOptional() @IsString() vencimento?:string;
  @IsOptional() @strictFlag() @Equals(true) devolvido?:boolean;
}
export class WalletAdjustDto extends ActionDto {
  @IsInt() @Min(-1_000_000) @Max(1_000_000) valorCentavos!: number;
  @IsInt() saldoAnterior!: number;
  @IsIn(['bonus','reembolso','desconto']) tipo!: 'bonus'|'reembolso'|'desconto';
}
export class LedgerFilter {
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @IsUUID() bolaoId?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsIn(['cortesia','credito','debito','prazo','quitacao','pendente','quitadas','editar','cancelar','excluir','estornar','boleto']) tipo?: string;
}
const ENTITY = 'gestao_privada';
const personFields = { id:true, email:true, nome:true, papel:true, desativadoEm:true } as const;
const occupied = ['paga','registrada','apurada','premiada','reservada'] as const;
export const privateWalletKinds:string[] = ['compra_prazo','quitacao_prazo','estorno_prazo',WALLET_KINDS.adminCredit,WALLET_KINDS.adminDebit,WALLET_KINDS.refundCredit];

export function requireOwner(actor: AuthUser) {
  if (!actor || actor.verComoPor || actor.espelho || !isSuperAdmin(actor))
    throw new ForbiddenException('Área exclusiva da conta principal.');
}

@Injectable()
export class OwnerOperations {
  constructor(private readonly db: PrismaService, private readonly responsible: ResponsiblePlayService,@Optional() private readonly payments?:PaymentsService) {}

  async owner(actor: AuthUser) {
    requireOwner(actor);
    const row = await this.db.usuario.findUnique({where:{id:actor.id},select:personFields});
    if (!row || row.desativadoEm || !isSuperAdmin(row)) throw new ForbiddenException('Sessão sem acesso à área privada.');
    return row;
  }

  private async seller(actor:AuthUser) {
    if(isSuperAdmin(actor))return this.owner(actor);
    if(!await creditAccess(this.db,actor,'vender-prazo'))throw new ForbiddenException();
    const current=await this.db.usuario.findUnique({where:{id:actor.id},select:personFields});
    if(!current||current.desativadoEm||current.papel!==actor.papel)throw new ForbiddenException();
    return current;
  }

  async lookup(actor: AuthUser, dto: LookupDto) {
    const owner = dto.bolaoId ? await this.seller(actor) : await this.owner(actor);
    const person = dto.email ? await this.db.usuario.findUnique({
      where:{email:dto.email.toLowerCase().trim()},select:personFields,
    }) : owner;
    if (!person || person.desativadoEm) throw new NotFoundException('Conta ativa não encontrada.');
    if(!isSuperAdmin(actor)&&person.papel!=='cotista')throw new ForbiddenException('A venda delegada exige um cotista.');
    const saldoCentavos = isSuperAdmin(actor)?await walletBalance(this.db, person.id):undefined;
    const conta = {id:person.id,nome:person.nome,email:person.email,propria:person.id===actor.id,saldoCentavos};
    if (!dto.bolaoId) return {conta};
    const pool = await this.db.bolao.findUnique({where:{id:dto.bolaoId},include:{concurso:{include:{resultado:true}}}});
    if (!pool || pool.arquivadoEm || pool.status!=='aberto' || pool.concurso.status!=='aberto' ||
        pool.concurso.resultado || !insideSale(pool)) throw new ConflictException('Bolão indisponível ou prazo encerrado.');
    const document = approvedDocument('participacao');
    return {conta, termo:{texto:document.texto,hash:document.hash,versao:document.versao},
      bolao:{id:pool.id,modalidade:pool.concurso.modalidade,concurso:pool.concurso.numeroConcurso,
        limite:saleDeadline(pool,pool.concurso).toISOString(),valorCota:pool.valorCota.toFixed(2),
        livres:pool.cotasIlimitadas ? null : Math.max(0,(pool.totalCotas??0)-pool.cotasVendidas)}};
  }

  private async begin(tx:Prisma.TransactionClient, actor:AuthUser, dto:ActionDto) {
    if (dto.confirmado!==true || dto.motivo.trim().length<5) throw new BadRequestException('Confirme e informe o motivo.');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'owner:'+dto.operacaoId.toLowerCase()}))::text`;
    const prior = await tx.auditoriaEvento.findUnique({where:{id:dto.operacaoId},select:{id:true}});
    if (prior) throw new ConflictException('Operação já registrada. Confira o relatório antes de continuar.');
    await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${dto.usuarioId}::uuid FOR UPDATE`;
    const person = await tx.usuario.findUnique({where:{id:dto.usuarioId},select:{...personFields,cpf:true,
      dataNascimento:true,pausaPermanente:true,pausaAte:true,statusKyc:true}});
    if (!person || person.desativadoEm || person.email.toLowerCase()!==dto.email.toLowerCase().trim())
      throw new ConflictException('A conta mudou ou está indisponível. Confira novamente.');
    const current = await tx.usuario.findUnique({where:{id:actor.id},select:personFields});
    if (!current || current.desativadoEm || current.papel!==actor.papel) throw new ForbiddenException();
    if(!isSuperAdmin(current)||!isSuperAdmin(actor)){
      if(!(dto instanceof CreditDto)||person.papel!=='cotista'||!await creditAccess(tx,actor,'vender-prazo'))throw new ForbiddenException();
    }
    return {person,base:{autor:current.nome,autorEmail:current.email,usuarioId:person.id,
      nome:person.nome,email:person.email,motivo:dto.motivo.trim()}};
  }

  async adjust(actor:AuthUser,dto:WalletAdjustDto) {
    await this.owner(actor);
    const delta=dto.valorCentavos;
    if (!Number.isSafeInteger(delta) || !delta || Math.abs(delta)>1_000_000 || (delta<0)!==(dto.tipo==='desconto'))
      throw new BadRequestException('Valor ou direção inválida para o lançamento.');
    return this.db.$transaction(async tx=>{
      await lockWallet(tx, dto.usuarioId.toLowerCase());
      const {person,base}=await this.begin(tx,actor,dto);
      const before=await walletBalance(tx,person.id);
      if (before!==dto.saldoAnterior) throw new ConflictException('Saldo alterado. Consulte a conta novamente.');
      const after=before+delta;
      if (delta<0 && after<0) throw new ConflictException('Saldo insuficiente para este débito.');
      const tipo=delta<0 ? WALLET_KINDS.adminDebit : dto.tipo==='reembolso' ? WALLET_KINDS.refundCredit : WALLET_KINDS.adminCredit;
      const chave='privado:'+dto.operacaoId.toLowerCase();
      if (!await addEntry(tx,{usuarioId:person.id,tipo,valorCentavos:delta,
        descricao:delta<0?'Débito administrativo':dto.tipo==='reembolso'?'Reembolso em crédito':'Crédito administrativo',
        chave,criadoPor:actor.id})) throw new ConflictException('Lançamento já registrado.');
      const record = await tx.carteiraMovimento.findUniqueOrThrow({where:{chave},select:{id:true}});
      const payload={...base,tipo,valorCentavos:delta,saldoAnterior:before,saldoAtual:after,movimentoId:record.id};
      await tx.auditoriaEvento.create({data:{id:dto.operacaoId,entidade:ENTITY,entidadeId:person.id,atorId:actor.id,
        evento:delta<0?'privado.debito':'privado.credito',payloadDepois:payload}});
      if (delta>0) await tx.notificacao.create({data:{usuarioId:person.id,canal:'push',tipo:'carteira.credito',
        payload:{titulo:'Crédito na sua carteira',mensagem:'Você recebeu um crédito. Confira seu extrato.',link:'/minha-conta?aba=carteira'}}});
      return {operacaoId:dto.operacaoId,cliente:person.nome,saldoCentavos:after};
    });
  }

  async grant(actor:AuthUser,dto:GrantDto) {
    const credit=dto instanceof CreditDto ? dto : null;
    if(credit)await this.seller(actor);else await this.owner(actor);
    const doc=approvedDocument('participacao');
    if (!dto.aceiteTermoConfirmado || dto.termoMandatoHash!==doc.hash)
      throw new ConflictException('Confira a versão atual do termo e o aceite do participante.');
    const qty=dto.quantidade;
    if (!Number.isInteger(qty)||qty<1||qty>1000) throw new BadRequestException('Quantidade inválida.');
    await this.responsible.assertCanBuy(dto.usuarioId,dto.bolaoId,qty);
    return this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${dto.bolaoId}::uuid FOR UPDATE`;
      if(credit)await lockWallet(tx,dto.usuarioId.toLowerCase());
      const {person,base}=await this.begin(tx,actor,dto);
      await checkPurchase(tx,person.id);
      const name=buyerName(dto.titular??person.nome);
      if(name!==person.nome.trim().replace(/\s+/g,' ') && !/^(administrador|admin|superadmin|super admin|bolão livre|sistema|sem nome|cotista|cliente)( |$)/i.test(person.nome.trim()) && person.nome.trim())
        throw new ConflictException('O nome mudou. Atualize o cadastro ou consulte a conta novamente.');
      base.nome=name;
      if (!person.dataNascimento || !isValidCpf(person.cpf) || person.statusKyc==='reprovado')
        throw new ConflictException('Confira o CPF, a data de nascimento e a situação do cadastro.');
      assertAdult(person.dataNascimento);
      if (person.pausaPermanente || (person.pausaAte && person.pausaAte>new Date())) throw new ForbiddenException('Participação em pausa.');
      const ref=await tx.bolao.findUniqueOrThrow({where:{id:dto.bolaoId},select:{concursoId:true}});
      await tx.$queryRaw`SELECT id FROM concursos WHERE id = ${ref.concursoId}::uuid FOR SHARE`;
      const pool=await tx.bolao.findUniqueOrThrow({where:{id:dto.bolaoId},include:{concurso:{include:{resultado:true}}}});
      if (pool.arquivadoEm || pool.status!=='aberto' || (pool.teste && person.papel!=='admin') ||
          pool.concurso.status!=='aberto' || pool.concurso.resultado || !insideSale(pool) ||
          saleDeadline(pool,pool.concurso).toISOString()!==dto.limite ||
          pool.concurso.numeroConcurso!==dto.concurso || pool.valorCota.toFixed(2)!==dto.valorCota)
        throw new ConflictException('Bolão indisponível, sorteio alterado ou prazo encerrado. Atualize a prévia.');
      if (pool.comprovanteAntesVenda && !await hasSaleProof(tx,pool.id)) throw new ConflictException('Falta o comprovante oficial.');
      const gate=evaluateReleaseGate({premioMinimoLiberacao:pool.premioMinimoLiberacao,liberadoEm:pool.liberadoEm,premioAtual:pool.concurso.valorEstimadoPremio});
      if (!gate.liberado) throw new ConflictException('As cotas ainda não foram liberadas.');
      const counted=await tx.cota.aggregate({where:{bolaoId:pool.id,status:{in:[...occupied]}},_sum:{quantidade:true}});
      if ((counted._sum.quantidade??0)!==pool.cotasVendidas) throw new ConflictException('Contador divergente. Confira o estoque antes de conceder cotas.');
      if (!pool.cotasIlimitadas && (pool.totalCotas===null || pool.cotasVendidas+qty>pool.totalCotas))
        throw new ConflictException('Quantidade superior ao estoque disponível.');
      if (pool.maxCotasPorPessoa!=null) {
        const held=await tx.cota.aggregate({where:{bolaoId:pool.id,compradorId:person.id,status:{in:[...occupied]}},_sum:{quantidade:true}});
        if ((held._sum.quantidade??0)+qty>pool.maxCotasPorPessoa) throw new ConflictException('Limite de cotas por pessoa excedido.');
      }
      if (!insideSale(pool)) throw new ConflictException('Prazo encerrado.');
      const amounts=amountsForPool(pool,qty,0);
      const cents=Math.round(amounts.gross*100);
      const due=credit ? new Date(credit.vencimento+'T23:59:59.999-03:00') : null;
      if (credit && due) {
        if(!credit.aceitePrazo || !Number.isSafeInteger(cents) || cents<1 || cents>2147483647 ||
          !pool.valorCota.times(qty).times(100).equals(cents))
          throw new ConflictException('Revise o preço e o aceite da venda.');
        if(credit.tetoCentavos!=null && cents>credit.tetoCentavos)
          throw new ConflictException('Valor acima do limite informado. Atualize o aplicativo e confira a venda.');
        if(!Number.isFinite(+due) || +due<=Date.now() || new Date(+due-10800000).toISOString().slice(0,10)!==credit.vencimento)
          throw new ConflictException('Vencimento inválido ou já encerrado.');
        if(await tx.cota.findFirst({where:{compradorId:person.id,status:'reservada'},select:{id:true}}))
          throw new ConflictException('Finalize ou cancele as reservas do titular antes de vender a prazo.');
      }
      if (!insideSale(pool)) throw new ConflictException('Prazo encerrado.');
      const terms=credit && due ? {vencimento:due.toISOString(),...(credit.tetoCentavos!=null?{tetoCentavos:credit.tetoCentavos}:{}),aceitePrazo:true,dividaCentavos:cents} : {};
      // O ciclo de apuração usa "paga" para participações efetivas. A origem e o valor
      // distinguem a cortesia. Não existe recebimento, comissão nem lançamento bancário.
      const share=await tx.cota.create({data:{bolaoId:pool.id,compradorId:person.id,titularNome:name,
        titularCpf:person.cpf,quantidade:qty,status:'paga',origemVenda:credit?'a_prazo':'cortesia',valorPago:new Prisma.Decimal(credit?amounts.gross:0),
        mandato:{create:{usuarioId:person.id,textoHash:doc.hash,textoSnapshot:doc.texto,versao:doc.versao,
          pedidoSnapshot:{titular:name,...terms,origemAceite:person.id===actor.id?'proprio_titular':'ateste_do_operador',bolaoId:pool.id,
            concursoId:pool.concursoId,quantidade:qty,valorPago:0,valorCota:dto.valorCota},
          ipAceite:'admin-manual',userAgent:'painel-administrativo'}}}});
      const payment=credit ? await tx.pagamento.create({data:{cotaId:share.id,metodo:'manual',origem:'a_prazo',
        pspProvedor:'manual',status:'confirmado',formaBaixa:'credito_bl',confirmadoEm:new Date(),valorBruto:amounts.gross,valorTaxaAdmin:amounts.adminFee,
        valorCustoBilhete:amounts.cost,vencimentoEm:due}}) : null;
      if(payment) await creditMovement(tx,payment.id,person.id,share.id,cents,'compra_prazo',actor.id);
      if(payment) await tx.notificacao.create({data:{usuarioId:person.id,canal:'push',tipo:'cota.prazo',
        payload:{titulo:'Cota a prazo',mensagem:'Confira o vencimento em Minhas cotas. Novas compras dependem da quitação.',link:'/minha-conta'}}});
      await tx.bolao.update({where:{id:pool.id},data:{cotasVendidas:{increment:qty}}});
      await tx.auditoriaEvento.create({data:{id:dto.operacaoId,entidade:ENTITY,entidadeId:pool.id,
        evento:credit?'privado.prazo':'privado.cortesia',atorId:actor.id,payloadDepois:{...base,bolaoId:pool.id,cotaId:share.id,
        quantidade:qty,modalidade:pool.concurso.modalidade,concurso:dto.concurso,limite:dto.limite,valorCota:dto.valorCota,
        ...terms,pagamentoId:payment?.id??null,valorCentavos:credit?cents:0,ocupadasAntes:pool.cotasVendidas,ocupadasDepois:pool.cotasVendidas+qty,
        totalCotas:pool.totalCotas,versaoTermo:doc.versao,hashTermo:doc.hash,aceiteProprio:person.id===actor.id}}});
      return {operacaoId:dto.operacaoId,cotaId:share.id,quantidade:qty,cliente:name,valorCentavos:credit?cents:0};
    });
  }

  async settle(actor:AuthUser,dto:SettlementDto) {
    await this.owner(actor);
    return this.db.$transaction(async tx=>{
      await lockWallet(tx,dto.usuarioId.toLowerCase());
      const {person,base}=await this.begin(tx,actor,dto);
      const share=await tx.cota.findUnique({where:{id:dto.cotaId},include:{pagamento:true}});
      const p=share?.pagamento;
      if(!share || share.compradorId!==person.id || share.origemVenda!=='a_prazo' ||
        !['paga','registrada','apurada','premiada'].includes(share.status) ||
        !p || p.origem!=='a_prazo' || p.status!=='confirmado' || dto.valorCentavos<=0 ||
        !p.valorBruto.times(100).equals(dto.valorCentavos)) throw new ConflictException('Pendência alterada ou já quitada.');
      await collectCredit(tx,p.id,person.id,dto.valorCentavos,dto.forma,actor.id);
      base.nome=share.titularNome;
      await tx.auditoriaEvento.create({data:{id:dto.operacaoId,entidade:ENTITY,entidadeId:share.bolaoId,
        evento:'privado.quitacao',atorId:actor.id,payloadDepois:{...base,bolaoId:share.bolaoId,cotaId:share.id,
        pagamentoId:p.id,valorCentavos:dto.valorCentavos,forma:dto.forma}}});
      return {operacaoId:dto.operacaoId,pagamentoId:p.id};
    });
  }

  async manage(actor:AuthUser,dto:ManageCreditDto) {
    await this.owner(actor);
    const result=await this.db.$transaction(async tx=>{
      const ref=await tx.cota.findUniqueOrThrow({where:{id:dto.cotaId},select:{bolaoId:true}});
      await tx.$queryRaw`SELECT id FROM boloes WHERE id=${ref.bolaoId}::uuid FOR UPDATE`;
      await lockWallet(tx,dto.usuarioId.toLowerCase());
      const {person,base}=await this.begin(tx,actor,dto);
      const share=await tx.cota.findUniqueOrThrow({where:{id:dto.cotaId},include:{
        pagamento:{include:{notaFiscal:true}},bolao:{include:{concurso:{include:{resultado:true}}}}}});
      const p=share.pagamento, b=share.bolao, paid=share.origemVenda==='prazo_quitado';
      if(share.compradorId!==person.id || share.bolaoId!==ref.bolaoId || share.titularCpf!==person.cpf ||
        !p || p.origem!=='a_prazo'||p.status!=='confirmado'||(!paid&&share.origemVenda!=='a_prazo') ||
        !p.valorBruto.times(100).equals(dto.valorCentavos)||!p.vencimentoEm||
        p.vencimentoEm.toISOString()!==dto.vencimentoAtual || share.titularNome!==dto.titularAtual)
        throw new ConflictException('Venda alterada. Atualize a lista.');
      if(paid && dto.acao!=='estornar') throw new ConflictException('Venda já liquidada.');
      if(!paid && dto.acao!=='baixar_boleto' && p.pspProvedor!=='manual' && !(p.pspProvedor==='emitindo' && dto.acao==='boleto'))
        throw new ConflictException('Boleto vinculado. Confira a liquidação antes de alterar.');
      const cents=dto.valorCentavos;
      let name=share.titularNome, due=p.vencimentoEm;
      if(dto.acao==='editar'){
        name=buyerName(dto.titular??'');
        if(p.notaFiscal || share.status!=='paga'||b.registradoEm||b.concurso.resultado||b.lotericaEnviadoEm||share.comprovanteIndividualUrl)
          throw new ConflictException('Cota já documentada. Não altere a titularidade.');
        if(dto.vencimento){
          due=new Date(dto.vencimento+'T23:59:59.999-03:00');
          if(!Number.isFinite(+due)||+due<=Date.now()||new Date(+due-10800000).toISOString().slice(0,10)!==dto.vencimento)
            throw new ConflictException('Vencimento inválido.');
        }
        await tx.cota.update({where:{id:share.id},data:{titularNome:name}});
        await tx.pagamento.update({where:{id:p.id},data:{vencimentoEm:due}});
      }else if(dto.acao==='baixar_boleto'){
        if(!this.payments?.creditProvider()||p.pspProvedor!=='cora'||!p.pspTransactionId)
          throw new ConflictException('Não há boleto ativo para cancelar.');
      }else if(dto.acao==='boleto'){
        if(p.observacao==='boleto_cancelado')throw new ConflictException('Boleto já cancelado. Utilize a baixa manual.');
        buyerName(name);
        if(!this.payments?.creditProvider()||+due<=Date.now())throw new ConflictException('Confira a Cora e o vencimento.');
        await tx.pagamento.update({where:{id:p.id},data:{pspProvedor:'emitindo'}});
      }else{
        if(paid!== (dto.acao==='estornar') || (paid && !dto.devolvido))
          throw new ConflictException('Confirme a devolução integral já realizada.');
        if(share.status!=='paga'||b.status!=='aberto'||!insideSale(b)||b.concurso.resultado||b.registradoEm||
          b.lotericaEnviadoEm||b.codigoBilhete||b.comprovanteUrl||share.comprovanteIndividualUrl||(p.notaFiscal&&!["cancelada","erro"].includes(p.notaFiscal.status))||b.cotasVendidas<share.quantidade)
          throw new ConflictException('Estorno indisponível após o prazo, registro, envio, emissão fiscal ou divergência de estoque.');
        if(!paid)await creditMovement(tx,p.id,person.id,share.id,cents,'estorno_prazo',actor.id);
        await tx.pagamento.update({where:{id:p.id},data:{status:'estornado'}});
        await tx.cota.update({where:{id:share.id},data:{origemVenda:dto.acao==='excluir'?'prazo_excluido':'prazo_estornado',
          status:paid?'estornada':'cancelada',valorPago:0}});
        await tx.bolao.update({where:{id:b.id},data:{cotasVendidas:{decrement:share.quantidade}}});
      }
      await tx.auditoriaEvento.create({data:{id:dto.operacaoId,entidade:ENTITY,entidadeId:b.id,evento:'privado.'+dto.acao,
        atorId:actor.id,payloadDepois:{...base,nome:name,nomeAnterior:share.titularNome,vencimentoAntes:dto.vencimentoAtual,
        vencimento:due.toISOString(),cotaId:share.id,pagamentoId:p.id,bolaoId:b.id,valorCentavos:cents,
        quantidade:share.quantidade,devolvido:!!dto.devolvido}}});
      return {id:p.id,operacaoId:dto.operacaoId};
    });
    if(dto.acao==='baixar_boleto')await this.payments!.cancelCreditBill(result.id);
    if(dto.acao==='boleto')await this.payments!.issueCreditBill(result.id);
    return result;
  }

  async ledger(actor:AuthUser,filter:LedgerFilter) {
    const delegated=!isSuperAdmin(actor);
    if(delegated){
      if(filter.tipo!=='pendente'||!await creditAccess(this.db,actor,'ver-recebiveis'))throw new ForbiddenException();
    }else await this.owner(actor);
    if(filter.tipo==='pendente'||filter.tipo==='quitadas'){
      const rows=await this.db.pagamento.findMany({where:{origem:'a_prazo',status:'confirmado',cota:{
        origemVenda:filter.tipo==='quitadas'?'prazo_quitado':'a_prazo',bolaoId:filter.bolaoId,comprador:filter.email?{email:filter.email.toLowerCase()}:undefined}},
        include:{cota:{include:{comprador:{select:personFields},bolao:{select:{concurso:true}}}}},
        orderBy:[{vencimentoEm:'asc'},{id:'asc'}],take:51,...(filter.cursor?{cursor:{id:filter.cursor},skip:1}:{})});
      if(delegated)return {items:rows.slice(0,50).map(p=>({id:p.id,criadoEm:p.criadoEm,evento:'consulta',payloadDepois:{
        nome:p.cota.titularNome,bolaoId:p.cota.bolaoId,quantidade:p.cota.quantidade,concurso:p.cota.bolao.concurso.numeroConcurso,
        vencimento:p.vencimentoEm,valorCentavos:p.valorBruto.times(100).toNumber()
      }})),cursor:rows.length>50?rows[49]!.id:null};
      return {items:rows.slice(0,50).map(p=>({id:p.id,criadoEm:p.criadoEm,evento:'pendente',payloadDepois:{
        nome:p.cota.titularNome,quitada:filter.tipo==='quitadas',cancelado:p.observacao==='boleto_cancelado',boleto:p.boletoUrl,linha:p.linhaDigitavel,provedor:p.pspProvedor,email:p.cota.comprador.email,usuarioId:p.cota.compradorId,bolaoId:p.cota.bolaoId,
        cotaId:p.cotaId,quantidade:p.cota.quantidade,concurso:p.cota.bolao.concurso.numeroConcurso,
        modalidade:p.cota.bolao.concurso.modalidade,vencimento:p.vencimentoEm,valorCentavos:p.valorBruto.times(100).toNumber()
      }})),cursor:rows.length>50?rows[49]!.id:null};
    }
    const rows=await this.db.auditoriaEvento.findMany({
      where:{entidade:ENTITY,...(filter.tipo?{evento:'privado.'+filter.tipo}:{}),
        ...(filter.bolaoId?{entidadeId:filter.bolaoId}:{}),
        ...(filter.email?{payloadDepois:{path:['email'],equals:filter.email.trim().toLowerCase()}}:{})},
      orderBy:[{criadoEm:'desc'},{id:'desc'}],take:51,
      ...(filter.cursor?{cursor:{id:filter.cursor},skip:1}:{}),
      select:{id:true,atorId:true,criadoEm:true,evento:true,payloadDepois:true}});
    return {items:rows.slice(0,50),cursor:rows.length>50?rows[49]!.id:null};
  }
}
