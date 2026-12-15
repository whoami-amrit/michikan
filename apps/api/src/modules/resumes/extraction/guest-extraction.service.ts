import { EXTRACT_GUEST_RESUME_JOB_NAME, RESUME_EXTRACT_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ResumeExtractionStatus } from 'db';
import type { IGuestExtractResumeResponse } from 'shared';

import { S3Service } from '@/infra/storage/s3.service';

import { generateGuestExtractionJobId, GuestExtractionStore } from './guest-extraction.store';
import type { ExtractQueueJobData } from './types';
import { validateAndDetectResumeFile } from './validate-resume-file';

/**
 * Orchestrates ephemeral, IP rate-limited resume extraction for unauthenticated
 * /try guests using the shared BullMQ extraction pipeline.
 */
@Injectable()
export class GuestExtractionService {
  private readonly logger = new Logger(GuestExtractionService.name);

  constructor(
    private readonly s3Service: S3Service,
    @InjectQueue(RESUME_EXTRACT_QUEUE_NAME)
    private readonly extractQueue: Queue<ExtractQueueJobData>,
    private readonly guestExtractionStore: GuestExtractionStore,
  ) {}

  async startExtraction(
    clientIp: string,
    file: Express.Multer.File | undefined,
  ): Promise<IGuestExtractResumeResponse> {
    const { buffer, mimeType, originalFilename, sourceFilename, draftName } =
      await validateAndDetectResumeFile(file);

    await this.guestExtractionStore.reserveRateLimit(clientIp);

    const jobId = generateGuestExtractionJobId();
    const s3Key = `guest-extract-tmp/${jobId}`;
    let uploaded = false;
    let stateCreated = false;

    const initialRecord: IGuestExtractResumeResponse = {
      jobId,
      status: ResumeExtractionStatus.QUEUED,
      name: draftName,
      json: {},
      unclassified: null,
      warnings: null,
      extractionError: null,
      sourceFilename,
    };

    try {
      await this.s3Service.uploadBuffer(s3Key, buffer, mimeType);
      uploaded = true;

      await this.guestExtractionStore.setJob(initialRecord);
      stateCreated = true;

      await this.extractQueue.add(
        EXTRACT_GUEST_RESUME_JOB_NAME,
        {
          jobId,
          s3Key,
          mimeType,
          originalFilename,
          clientIp,
        },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 2000 },
        },
      );

      return initialRecord;
    } catch (error) {
      await this.compensateFailedExtraction(clientIp, jobId, s3Key, uploaded, stateCreated);
      throw error;
    }
  }

  async getExtraction(jobId: string): Promise<IGuestExtractResumeResponse> {
    const job = await this.guestExtractionStore.getJob(jobId);
    if (!job) {
      throw new NotFoundException('Extraction job not found or expired');
    }

    return job;
  }

  private async compensateFailedExtraction(
    clientIp: string,
    jobId: string,
    s3Key: string,
    uploaded: boolean,
    stateCreated: boolean,
  ): Promise<void> {
    await this.runBestEffortCompensation('release guest extraction rate limit', () =>
      this.guestExtractionStore.releaseRateLimit(clientIp),
    );
    if (uploaded) {
      await this.runBestEffortCompensation('delete temp guest S3 object', () =>
        this.s3Service.deleteObject(s3Key),
      );
    }
    if (stateCreated) {
      await this.runBestEffortCompensation('delete orphaned guest extraction state', () =>
        this.guestExtractionStore.deleteJob(jobId),
      );
    }
  }

  private async runBestEffortCompensation(
    action: string,
    task: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await task();
    } catch (error) {
      this.logger.warn(
        `Failed to ${action} during guest extraction rollback`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
