import { OwnerOperations } from './owner-operations';
import { Module } from '@nestjs/common';
import { WalletAdminController, WalletController } from './wallet.controller';

@Module({ providers:[OwnerOperations], controllers: [WalletController, WalletAdminController] })
export class WalletModule {}
