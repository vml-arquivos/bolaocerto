import { ShareSaleTransferService } from './share-sale-transfer.service';
import { AdminUsersService } from './admin-users.service';
import { AdminUsersController } from './admin-users.controller';
import { Module } from '@nestjs/common';
import { AffiliateRulesController, PublicRankingController } from '../affiliate-rules/affiliate-rules.controller';
import { InviteCommissionController } from '../affiliate-rules/invite-commission.controller';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  controllers: [AdminController, AdminUsersController, AffiliateRulesController, PublicRankingController, InviteCommissionController],
  providers: [AdminService, AdminUsersService, ShareSaleTransferService],
  exports: [AdminService],
})
export class AdminModule {}
