import { Module } from '@nestjs/common';
import { AttachmentsModule } from '../attachments/attachments.module';
import { OperationModule } from '../operation/operation.module';
import { LotteryAreaController, LotteryStaffController } from './lotericas.controller';
import { LotericasService } from './lotericas.service';

@Module({
  imports: [AttachmentsModule, OperationModule],
  controllers: [LotteryAreaController, LotteryStaffController],
  providers: [LotericasService],
})
export class LotericasModule {}
