import { CLEANUP_EXPIRED_DRAFTS_JOB_NAME, RESUME_EXTRACT_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';

/**
 * Registers the daily BullMQ repeatable scheduler that purges expired resume drafts.
 */
@Injectable()
export class CleanupExpiredDraftsScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(RESUME_EXTRACT_QUEUE_NAME)
    private readonly extractQueue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.extractQueue.upsertJobScheduler(
      'cleanup-expired-drafts-daily',
      { pattern: '0 3 * * *' },
      { name: CLEANUP_EXPIRED_DRAFTS_JOB_NAME },
    );
  }
}
