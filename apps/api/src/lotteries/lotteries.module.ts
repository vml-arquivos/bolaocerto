import { ContestIntegrity } from './contest-integrity';
import { Module } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { LotteriesController } from './lotteries.controller';
import { LotteriesService } from './lotteries.service';

@Module({
  controllers: [LotteriesController],
  providers: [PrismaService, LotteriesService, ContestIntegrity],
  exports: [LotteriesService],
})
export class LotteriesModule {}
