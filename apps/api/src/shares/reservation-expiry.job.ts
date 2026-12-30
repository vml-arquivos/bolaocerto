import { PrismaService } from '../common/prisma.service';
import { recordRun } from '../common/routine-health';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SharesService } from './shares.service';

@Injectable()
export class ReservationExpiryJob {
  private readonly logger = new Logger(ReservationExpiryJob.name);

  constructor(private readonly shares: SharesService, private readonly db: PrismaService) {}

  @Cron('*/1 * * * *')
  async expire(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      let erros = 0;
      const count = await this.shares.expireReservations(id => {
        erros++;
        this.logger.error('Falha na expiração da cota ' + id);
      });
      if (count > 0) this.logger.log(`Reservas expiradas: ${count}`);
      await recordRun(this.db, 'reservas', erros ? 'parcial' : 'normal', erros);
    } catch {
      this.logger.error('Falha no processamento de reservas vencidas');
      await recordRun(this.db, 'reservas', 'falha');
    } finally {
      this.running = false;
    }
  }
  private running = false;
}
