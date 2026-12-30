import { Body, Post, Controller, Get, Header, UseGuards } from '@nestjs/common';
import { SuperAdminGuard } from '../auth/superadmin.guard';
import { AuthUser } from '../auth/auth.utils';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { ReportsService } from './reports.service';

// Rota independente dos relatórios financeiros. A lista operacional não inclui dados de clientes. A busca exige a conta principal.
@Controller('admin/pendencias')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'operacao')
export class PendingController {
  constructor(private readonly reports: ReportsService) {}

  @Post('busca')
  @UseGuards(SuperAdminGuard)
  @Header('Cache-Control', 'private, no-store')
  search(@CurrentUser() actor: AuthUser, @Body('termo') term: unknown, @Body('pagina') page?: unknown) {
    return this.reports.search360(actor, term, page);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() actor: AuthUser) {
    return this.reports.pending(actor);
  }
}
