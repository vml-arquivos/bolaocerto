import { PricingService } from '../pricing/pricing.service';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { Request } from 'express';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { AuthUser } from '../auth/auth.utils';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { CreatePoolDto, DefinePoolNumbersDto, GenerateGamesDto, UpdatePoolDto } from './pools.dto';
import { PoolDistributionService } from './pool-distribution.service';
import { PoolTransferService } from './pool-transfer.service';
import { PoolsService } from './pools.service';
import { PoolControlsService } from './pool-controls.service';

class MoveContestDto {
  @IsUUID()
  concursoId!: string;
}

class RejectPoolDto {
  @IsString() @Length(3, 300)
  motivo!: string;
}

class OfferToBlDto { @IsUUID() grupoId!: string; }

/** Controle do bolão no painel: teste, vitrine e arquivo. */
class PoolControlDto {
  @IsOptional() @IsBoolean() teste?: boolean;
  @IsOptional() @IsBoolean() vitrine?: boolean;
  @IsOptional() @IsBoolean() arquivado?: boolean;
}

class CreateDistributionDto { @IsOptional() @IsUUID() afiliadoId?: string; }
class AcceptDistributionDto { @IsString() @Length(6, 40) codigo!: string; @IsOptional() @IsBoolean() aceiteTermo?: boolean; }

class TransferSharesDto {
  @IsUUID() destinoBolaoId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) cotaIds?: string[];
  @IsOptional() @IsString() @Length(0, 300) motivo?: string;
  @IsOptional() @IsBoolean() confirmarJogosDiferentes?: boolean;
  @IsOptional() @IsBoolean() confirmarOutroConcurso?: boolean;
  @IsOptional() @IsBoolean() confirmarSorteioPassado?: boolean;
  @IsOptional() @IsBoolean() simular?: boolean;
}

@Controller()
export class PoolsController {
  constructor(private readonly pools: PoolsService, private readonly pricing: PricingService, private readonly transfers: PoolTransferService, private readonly distribution: PoolDistributionService, private readonly controls: PoolControlsService) {}

  @Get('loterias/precos')
  prices() { return this.pricing.catalog(); }

  @Post('admin/boloes/cotacao')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'afiliado')
  async quote(@Body() dto: CreatePoolDto) { return this.pools.quote(dto); }

  /** Gera de 1 a 100 jogos e calcula o custo do registro na CAIXA. */
  @Post('admin/boloes/gerar-jogos')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'afiliado')
  generateGames(@Body() dto: GenerateGamesDto) { return this.pools.generateGames(dto); }

  @Get('boloes')
  list() {
    return this.pools.listPublic();
  }

  @Get('grupos/:slug')
  group(@Param('slug') slug: string) {
    return this.pools.getGroupBySlug(slug);
  }

  @Get('grupos/:slug/minha-participacao')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('cotista', 'afiliado', 'admin', 'operacao')
  groupMembership(@Param('slug') slug: string, @CurrentUser() user: AuthUser) { return this.pools.groupMembership(slug, user.id); }

  @Post('grupos/:slug/entrar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('cotista', 'afiliado', 'admin', 'operacao')
  joinGroup(@Param('slug') slug: string, @CurrentUser() user: AuthUser) { return this.pools.joinGroup(slug, user); }

  @Delete('grupos/:slug/sair')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('cotista', 'afiliado', 'admin', 'operacao')
  leaveGroup(@Param('slug') slug: string, @CurrentUser() user: AuthUser) { return this.pools.leaveGroup(slug, user); }

  /** Admin devolve ao afiliado um bolão que pediu aprovação, com o motivo. */
  @Post('admin/boloes/:id/recusar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  rejectApproval(@Param('id') id: string, @Body() dto: RejectPoolDto, @CurrentUser() user: AuthUser) { return this.pools.rejectApproval(id, dto.motivo.trim(), user); }

  @Get('boloes/disponiveis')
  available() { return this.pools.listAvailable(); }

  @Get('boloes/sorteados')
  drawn() { return this.pools.listDrawn(); }

  @Get('boloes/historico')
  history() { return this.pools.listHistory(); }

  @Get('boloes/:id')
  get(@Param('id') id: string) {
    return this.pools.getPublicById(id);
  }

  @Post('afiliados/me/boloes')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  createAffiliatePool(@Body() dto: CreatePoolDto, @CurrentUser() user: AuthUser) {
    return this.pools.create(dto, user);
  }

  @Post('admin/boloes')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  create(@Body() dto: CreatePoolDto, @CurrentUser() user: AuthUser) {
    return this.pools.create(dto, user);
  }

  @Patch('afiliados/me/boloes/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  updateAffiliatePool(@Param('id') id: string, @Body() dto: UpdatePoolDto, @CurrentUser() user: AuthUser) {
    return this.pools.update(id, dto, user);
  }

  @Patch('admin/boloes/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  update(@Param('id') id: string, @Body() dto: UpdatePoolDto, @CurrentUser() user: AuthUser) {
    return this.pools.update(id, dto, user);
  }

  @Post('afiliados/me/boloes/:id/publicar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  publishAffiliatePool(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.publish(id, user);
  }

  @Post('admin/boloes/:id/publicar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  publish(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.publish(id, user);
  }

  @Post('admin/boloes/:id/liberar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  release(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.release(id, user);
  }

  // ---- Distribuição de bolão para afiliados ----
  @Get('admin/boloes/:id/distribuicao')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operacao')
  distributionOverview(@Param('id') id: string) {
    return this.distribution.overview(id);
  }

  @Post('admin/boloes/:id/distribuicao')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operacao')
  createDistribution(@Param('id') id: string, @Body() dto: CreateDistributionDto, @CurrentUser() user: AuthUser) {
    return this.distribution.createLink(id, dto, user);
  }

  @Delete('admin/boloes/:id/distribuicao/:linkId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operacao')
  revokeDistribution(@Param('id') id: string, @Param('linkId') linkId: string, @CurrentUser() user: AuthUser) {
    return this.distribution.revokeLink(id, linkId, user);
  }

  @Delete('admin/boloes/:id/distribuicao/afiliados/:afiliadoId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operacao')
  removeDistributionAffiliate(@Param('id') id: string, @Param('afiliadoId') afiliadoId: string, @CurrentUser() user: AuthUser) {
    return this.distribution.removeAffiliate(id, afiliadoId, user);
  }

  @Get('bolao-distribuicao/:codigo')
  distributionPreview(@Param('codigo') codigo: string) {
    return this.distribution.preview(codigo);
  }

  @Post('afiliados/me/boloes-recebidos/aceitar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  acceptDistribution(@Body() dto: AcceptDistributionDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.distribution.accept(dto.codigo, user, { aceiteTermo: dto.aceiteTermo, ip: req.ip ?? req.socket?.remoteAddress ?? undefined, userAgent: String(req.headers['user-agent'] ?? '') || undefined });
  }

  @Get('afiliados/me/boloes-recebidos')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  receivedPools(@CurrentUser() user: AuthUser) {
    return this.distribution.received(user);
  }

  @Get('admin/boloes/:id/destinos-transferencia')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  transferOptions(@Param('id') id: string) {
    return this.transfers.options(id);
  }

  @Post('admin/boloes/:id/transferir-cotas')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  transferShares(@Param('id') id: string, @Body() dto: TransferSharesDto, @CurrentUser() user: AuthUser) {
    return this.transfers.transfer(id, dto, user);
  }

  @Post('admin/boloes/:id/oferta-bl')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  offerToBl(@Param('id') id: string, @Body() dto: OfferToBlDto, @CurrentUser() user: AuthUser) {
    return this.pools.offerToBl(id, dto.grupoId, user);
  }

  @Delete('admin/boloes/:id/oferta-bl')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  withdrawBlOffer(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.withdrawBlOffer(id, user);
  }

  @Post('afiliados/me/boloes/:id/fechar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  closeAffiliatePool(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.close(id, user);
  }

  @Post('admin/boloes/:id/fechar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  close(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.close(id, user);
  }

  /** Volta a vender um bolão fechado, desde que o concurso ainda não tenha passado do horário limite. */
  @Post('admin/boloes/:id/reabrir')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  reopen(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.pools.reopen(id, user);
  }

  @Post('afiliados/me/boloes/:id/duplicar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  duplicateAffiliatePool(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.duplicate(id, user);
  }

  @Post('admin/boloes/:id/duplicar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.duplicate(id, user);
  }

  @Delete('afiliados/me/boloes/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  cancelAffiliatePool(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.cancel(id, user);
  }

  @Delete('admin/boloes/:id/sem-movimentacao')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  removeUnused(@Param('id') id: string, @Query('forcar') force: string | undefined, @CurrentUser() user: AuthUser) {
    return this.pools.removeUnused(id, user, force === 'true' || force === '1');
  }

  @Post('afiliados/me/boloes/:id/numeros')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('afiliado')
  defineAffiliateNumbers(@Param('id') id: string, @Body() dto: DefinePoolNumbersDto, @CurrentUser() user: AuthUser) {
    return this.pools.defineNumbers(id, dto, user);
  }

  @Post('admin/boloes/:id/numeros')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  defineNumbers(@Param('id') id: string, @Body() dto: DefinePoolNumbersDto, @CurrentUser() user: AuthUser) {
    return this.pools.defineNumbers(id, dto, user);
  }

  @Post('admin/boloes/:id/trocar-concurso')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  moveToContest(@Param('id') id: string, @Body() dto: MoveContestDto, @CurrentUser() user: AuthUser) {
    return this.pools.moveToContest(id, dto.concursoId, user);
  }

  @Get('admin/boloes/:id/exclusao')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  previewRemoval(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.previewRemoval(id, user);
  }

  @Delete('admin/boloes/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  cancel(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.pools.cancel(id, user);
  }

  @Patch('admin/boloes/:id/controle')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  control(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PoolControlDto, @CurrentUser() user: AuthUser) {
    return this.controls.update(id, dto, user);
  }

  @Get('admin/boloes/:id/conferencia')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  check(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.controls.check(id, user);
  }

  @Post('admin/boloes/:id/conferencia/corrigir-contador')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  fixCounter(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.controls.fixCounter(id, user);
  }
}
