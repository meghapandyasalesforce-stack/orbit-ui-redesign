import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CommunicationsService } from './communications.service';

/**
 * Sends scheduled messages when they come due.
 *
 * A minute of granularity is right for this product: nobody schedules a
 * follow-up to the second, and polling every minute costs one indexed query.
 *
 * Correctness across instances does not live here. The in-process flag below
 * only avoids pointless work when a slow provider makes one run overlap the
 * next; what actually stops two containers sending the same message is the
 * atomic claim in `CommunicationRepository.claimDue`. A flag on one process
 * cannot coordinate anything the other process does.
 */
@Injectable()
export class CommunicationsScheduler {
  private readonly logger = new Logger(CommunicationsScheduler.name);
  private running = false;

  constructor(private readonly communications: CommunicationsService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async dispatch(): Promise<void> {
    // Skipping is safe: the next tick is a minute away and the rows this run
    // has not claimed are still due.
    if (this.running) return;
    this.running = true;
    try {
      await this.communications.dispatchDue();
    } catch (error) {
      this.logger.error(`Scheduled dispatch failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
