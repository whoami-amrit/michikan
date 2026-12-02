import { COMMON_BULL_QUEUE_OPTIONS, RESUME_EXTRACT_QUEUE_NAME } from '@common/constants';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AiQuotaModule } from '@/infra/ai/ai-quota.module';

import { CleanupExpiredDraftsScheduler } from './cleanup-expired-drafts.scheduler';
import { ExtractResumeProcessor } from './extract-resume.processor';

@Module({
  imports: [
    AiQuotaModule,
    BullModule.registerQueue({
      name: RESUME_EXTRACT_QUEUE_NAME,
      ...COMMON_BULL_QUEUE_OPTIONS,
    }),
  ],
  providers: [ExtractResumeProcessor, CleanupExpiredDraftsScheduler],
})
export class ExtractionModule {}
