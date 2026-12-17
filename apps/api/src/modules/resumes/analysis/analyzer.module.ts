import { ANALYSER_QUEUE_NAME, COMMON_BULL_QUEUE_OPTIONS } from '@common/constants';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AiQuotaModule } from '@/infra/ai/ai-quota.module';

import { AnalyzerService } from './analyzer.processor';
import { GuestAnalysisStore } from './guest-analysis.store';

@Module({
  imports: [
    AiQuotaModule,
    BullModule.registerQueue({
      name: ANALYSER_QUEUE_NAME,
      ...COMMON_BULL_QUEUE_OPTIONS,
    }),
  ],
  providers: [AnalyzerService, GuestAnalysisStore],
})
export class AnalyzerModule {}
