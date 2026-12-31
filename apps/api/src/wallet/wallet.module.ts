import { PaymentsModule } from '../payments/payments.module';
import { OwnerOperations } from './owner-operations';
import { Module } from '@nestjs/common';
import { WalletAdminController, WalletController } from './wallet.controller';

@Module({ imports:[PaymentsModule], providers:[OwnerOperations], controllers: [WalletController, WalletAdminController] })
export class WalletModule {}
