import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth.utils';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { ReportsService } from './reports.service';

// Rota independente dos relatórios financeiros. Somente leitura, sem dados de clientes.
@Controller('admin/pendencias')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'operacao')
export class PendingController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() actor: AuthUser) {
    return this.reports.pending(actor);
  }
}
