import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import type { UploadedFileLike } from '../attachments/attachments.service';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.utils';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { LotericasService } from './lotericas.service';

const HARD_LIMIT = 50 * 1024 * 1024;

export class LotteryMessageDto {
  @IsString() @Length(1, 2000) texto!: string;
  @IsOptional() @IsUUID() bolaoId?: string;
}
export class CompleteRegistrationDto {
  @IsOptional() @IsString() @MaxLength(80) codigoBilhete?: string;
  @IsBoolean() confirmo!: boolean;
}
export class LotteryGamesQueryDto {
  @IsOptional() @IsIn(['pendentes', 'registrados']) situacao?: 'pendentes' | 'registrados';
}
export class LotteryUploadDto {
  @IsOptional() @IsIn(['comprovante_aposta', 'jogos_registrados']) tipo?: 'comprovante_aposta' | 'jogos_registrados';
}
export class SendPoolDto {
  /** Lotérica que vai registrar (null = tirar da lotérica). */
  @ValidateIf((_, value) => value !== null) @IsUUID() lotericaId!: string | null;
}
export class PartnerDto {
  @IsOptional() @IsString() @Length(2, 180) razaoSocial?: string;
  @IsOptional() @IsString() @Length(14, 18) cnpj?: string;
  @IsOptional() @IsString() @MaxLength(30) codigoCaixa?: string;
  @IsOptional() @IsString() @Length(2, 120) cidade?: string;
  @IsOptional() @IsString() @Length(2, 2) uf?: string;
  @IsOptional() @IsString() @MaxLength(20) telefone?: string;
  @IsOptional() @ValidateIf((_, value) => value !== '') @IsEmail() email?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) percentualRepasse?: number;
  @IsOptional() @IsIn(['ativo', 'suspenso']) statusContrato?: 'ativo' | 'suspenso';
  /** E-mail da conta do BL que vai acessar a área da lotérica ('' = sem acesso). */
  @IsOptional() @ValidateIf((_, value) => value !== '') @IsEmail() acessoEmail?: string;
}

/** Área da lotérica parceira (qualquer conta ligada a uma lotérica ativa). */
@Controller('loterica')
@UseGuards(JwtAuthGuard)
export class LotteryAreaController {
  constructor(private readonly lotericas: LotericasService) {}

  @Get('me')
  me(@CurrentUser() user: AuthUser) { return this.lotericas.me(user); }

  @Get('jogos')
  games(@Query() query: LotteryGamesQueryDto, @CurrentUser() user: AuthUser) { return this.lotericas.listGames(user, query.situacao ?? 'pendentes'); }

  @Get('jogos/:id')
  game(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) { return this.lotericas.gameDetail(user, id); }

  @Post('jogos/:id/comprovante')
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: HARD_LIMIT, files: 1 } }))
  upload(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: UploadedFileLike | undefined, @Body() dto: LotteryUploadDto, @CurrentUser() user: AuthUser) {
    return this.lotericas.uploadProof(user, id, file, dto.tipo);
  }

  @Post('jogos/:id/registrar')
  register(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteRegistrationDto, @CurrentUser() user: AuthUser) {
    return this.lotericas.completeRegistration(user, id, dto);
  }

  @Get('mensagens')
  messages(@CurrentUser() user: AuthUser) { return this.lotericas.lotteryMessages(user); }

  @Post('mensagens')
  send(@Body() dto: LotteryMessageDto, @CurrentUser() user: AuthUser) { return this.lotericas.lotterySend(user, dto); }
}

/** Equipe: lotéricas, envio dos jogos e conversa. */
@Controller('admin/lotericas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'operacao')
export class LotteryStaffController {
  constructor(private readonly lotericas: LotericasService) {}

  @Get('painel')
  list() { return this.lotericas.staffList(); }

  @Post('cadastro')
  @Roles('admin')
  create(@Body() dto: PartnerDto, @CurrentUser() user: AuthUser) { return this.lotericas.savePartner(null, dto, user); }

  @Patch(':id')
  @Roles('admin')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PartnerDto, @CurrentUser() user: AuthUser) { return this.lotericas.savePartner(id, dto, user); }

  @Get(':id/mensagens')
  thread(@Param('id', ParseUUIDPipe) id: string) { return this.lotericas.staffThread(id); }

  @Post(':id/mensagens')
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LotteryMessageDto, @CurrentUser() user: AuthUser) { return this.lotericas.staffSend(id, dto, user); }

  @Post('boloes/:id/enviar')
  sendPool(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendPoolDto, @CurrentUser() user: AuthUser) { return this.lotericas.sendPool(id, dto.lotericaId, user); }
}
