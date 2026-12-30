import { PendingController } from './pending.controller';
import { Module } from '@nestjs/common';
import { AffiliateStatementController, ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({ controllers: [PendingController, ReportsController, AffiliateStatementController], providers: [ReportsService] })
export class ReportsModule {}
