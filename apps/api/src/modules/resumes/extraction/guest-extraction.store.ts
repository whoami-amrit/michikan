import { RESUME_EXTRACT_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { IGuestExtractResumeResponse } from 'shared';

import { GuestJobStore } from '../guest-job-store.service';
import type { ExtractQueueJobData } from './types';

const GUEST_EXTRACT_RATE_LIMIT = 3;
const GUEST_EXTRACT_RATE_WINDOW_SECONDS = 24 * 60 * 60;
const GUEST_EXTRACT_JOB_TTL_SECONDS = 15 * 60;

@Injectable()
export class GuestExtractionStore extends GuestJobStore<IGuestExtractResumeResponse> {
  constructor(
    @InjectQueue(RESUME_EXTRACT_QUEUE_NAME)
    extractQueue: Queue<ExtractQueueJobData>,
  ) {
    super(extractQueue, {
      namespace: 'guest-extract',
      clientLabel: 'Extraction queue',
      rateLimit: GUEST_EXTRACT_RATE_LIMIT,
      rateLimitMessage:
        'Guest import limit reached. Create a free account for 12 daily resume uploads.',
      rateWindowSeconds: GUEST_EXTRACT_RATE_WINDOW_SECONDS,
      jobTtlSeconds: GUEST_EXTRACT_JOB_TTL_SECONDS,
    });
  }
}
