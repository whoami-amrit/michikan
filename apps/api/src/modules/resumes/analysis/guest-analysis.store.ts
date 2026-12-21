import { ANALYSER_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { IGuestAnalysisResponse } from 'shared';

import { GuestJobStore } from '../guest-job-store.service';
import type { IAnalyzerJobData } from './types';

const GUEST_ANALYSIS_UNGATED_WINDOW_MS = 48 * 60 * 60 * 1000;
const GUEST_ANALYSIS_RATE_LIMIT = 5;
const GUEST_ANALYSIS_RATE_WINDOW_SECONDS = 24 * 60 * 60;
const GUEST_ANALYSIS_JOB_TTL_SECONDS = 15 * 60;
const GUEST_ANALYSIS_UNGATED_UNTIL_KEY = 'guest-analysis:ungated-until';

@Injectable()
export class GuestAnalysisStore extends GuestJobStore<IGuestAnalysisResponse> {
  constructor(
    @InjectQueue(ANALYSER_QUEUE_NAME)
    analyserQueue: Queue<IAnalyzerJobData>,
  ) {
    super(analyserQueue, {
      namespace: 'guest-analysis',
      clientLabel: 'Analyser queue',
      rateLimit: GUEST_ANALYSIS_RATE_LIMIT,
      rateLimitMessage:
        'Guest analysis limit reached. Create a free account for 10 daily AI analysis runs.',
      rateWindowSeconds: GUEST_ANALYSIS_RATE_WINDOW_SECONDS,
      jobTtlSeconds: GUEST_ANALYSIS_JOB_TTL_SECONDS,
    });
  }

  async getOrInitializeUngatedUntil(nowMs = Date.now()): Promise<string> {
    const client = await this.getClient();
    const defaultUntil = new Date(nowMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS).toISOString();

    await client.set(GUEST_ANALYSIS_UNGATED_UNTIL_KEY, defaultUntil, 'NX');
    const stored = await client.get(GUEST_ANALYSIS_UNGATED_UNTIL_KEY);

    if (stored && !Number.isNaN(Date.parse(stored))) {
      return stored;
    }

    await client.set(GUEST_ANALYSIS_UNGATED_UNTIL_KEY, defaultUntil);
    return defaultUntil;
  }
}
