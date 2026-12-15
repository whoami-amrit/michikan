import {
  ANALYSER_QUEUE_NAME,
  COMMON_BULL_QUEUE_OPTIONS,
  RENDER_QUEUE_NAME,
  RESUME_EXTRACT_QUEUE_NAME,
} from '@common/constants';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AiQuotaModule } from '@/infra/ai/ai-quota.module';

import { GuestAnalysisService } from './analysis/guest-analysis.service';
import { GuestAnalysisStore } from './analysis/guest-analysis.store';
import { GuestExtractionService } from './extraction/guest-extraction.service';
import { GuestExtractionStore } from './extraction/guest-extraction.store';
import { ResumeDraftsController } from './resume-drafts.controller';
import { ResumeDraftsService } from './resume-drafts.service';
import { ResumeController } from './resumes.controller';
import { ResumeService } from './resumes.service';

@Module({
  imports: [
    AiQuotaModule,
    BullModule.registerQueue({
      name: RENDER_QUEUE_NAME,
      ...COMMON_BULL_QUEUE_OPTIONS,
    }),
    BullModule.registerQueue({
      name: ANALYSER_QUEUE_NAME,
      ...COMMON_BULL_QUEUE_OPTIONS,
    }),
    BullModule.registerQueue({
      name: RESUME_EXTRACT_QUEUE_NAME,
      ...COMMON_BULL_QUEUE_OPTIONS,
    }),
  ],
  controllers: [ResumeDraftsController, ResumeController],
  providers: [
    ResumeService,
    ResumeDraftsService,
    GuestExtractionStore,
    GuestExtractionService,
    GuestAnalysisStore,
    GuestAnalysisService,
  ],
  exports: [ResumeService],
})
export class ResumeModule {}
