import { Module } from '@nestjs/common';
import { AffiliateStatementController, ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({ controllers: [ReportsController, AffiliateStatementController], providers: [ReportsService] })
export class ReportsModule {}
