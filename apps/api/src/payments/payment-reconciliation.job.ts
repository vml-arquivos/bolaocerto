import { PrismaService } from '../common/prisma.service';
import { recordRun } from '../common/routine-health';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PaymentsService } from './payments.service';

/** Garante a baixa de pagamentos mesmo se o webhook falhar e cancela cobranças de reservas expiradas. */
@Injectable()
export class PaymentReconciliationJob {
  private readonly logger = new Logger(PaymentReconciliationJob.name);
  private running = false;

  constructor(private readonly payments: PaymentsService, private readonly db: PrismaService) {}

  @Cron('*/3 * * * *')
  async run() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.payments.reconcilePending();
      await recordRun(this.db, 'conciliacao', !this.payments.reconciliationEnabled ? 'desativada' :
        result.erros ? 'parcial' : 'normal', result.erros);
      if (result.verificados > 0) this.logger.log(`Conciliação: ${JSON.stringify(result)}`);
    } catch (error) {
      await recordRun(this.db, 'conciliacao', 'falha');
      this.logger.error(`Conciliação falhou: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
