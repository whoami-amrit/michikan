import {
  CLEANUP_EXPIRED_DRAFTS_JOB_NAME,
  EXTRACT_GUEST_RESUME_JOB_NAME,
  EXTRACT_RESUME_JOB_NAME,
  RESUME_EXTRACT_QUEUE_NAME,
} from '@common/constants';
import aiConfig, { type IAIConfig } from '@config/ai.config';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { AiRunStatus, ResumeExtractionError, ResumeExtractionStatus } from 'db';

import { AiFatalError, AiRetryableError } from '@/infra/ai/ai.errors';
import { AiService } from '@/infra/ai/ai.service';
import { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { IOpenRouterPlugin, OpenRouterContentPart } from '@/infra/ai/openrouter.types';
import { PrismaService } from '@/infra/database/prisma.service';
import { S3Service } from '@/infra/storage/s3.service';

import { extractDocxContent } from './docx-extractor';
import { InvalidResumeFileError, type SupportedResumeMime } from './file-validator';
import { GuestExtractionStore } from './guest-extraction.store';
import { extractPdfMetadata } from './pdf-helper';
import {
  buildHarvestedLinksBlock,
  RESUME_EXTRACTION_SYSTEM_PROMPT,
  RESUME_EXTRACTION_USER_INSTRUCTIONS,
} from './resume-extraction.prompt';
import {
  RawLlmResumeExtractionSchema,
  RESUME_EXTRACTION_JSON_SCHEMA,
  RESUME_EXTRACTION_SCHEMA_NAME,
} from './resume-extraction.zod';
import { normalizeExtractedResume } from './resume-normalizer';
import type {
  ExtractQueueJobData,
  IExtractGuestResumeJobData,
  IExtractResumeJobData,
} from './types';

/** @internal */
export const RESUME_EXTRACTION_MODEL = 'openai/gpt-6-luna';
/** @internal */
export const RESUME_EXTRACTION_TIMEOUT_MS = 45_000;
/** @internal */
export const RESUME_EXTRACTION_MAX_TOKENS = 4_096;

interface IPreparedExtractionInput {
  user: OpenRouterContentPart[];
  plugins?: IOpenRouterPlugin[];
  sourceTextForRecall: string | null;
}

const findInCauseChain = <T extends Error>(
  error: unknown,
  predicate: (err: unknown) => err is T,
  visited = new Set<unknown>(),
): T | undefined => {
  if (error === null || error === undefined || visited.has(error)) {
    return undefined;
  }
  visited.add(error);

  if (predicate(error)) {
    return error;
  }

  if (error instanceof Error && error.cause !== undefined) {
    return findInCauseChain(error.cause, predicate, visited);
  }

  return undefined;
};

const isAiError = (error: unknown): error is AiFatalError | AiRetryableError =>
  error instanceof AiFatalError || error instanceof AiRetryableError;

const isInvalidResumeFileError = (error: unknown): error is InvalidResumeFileError =>
  error instanceof InvalidResumeFileError;

const findAiError = (error: unknown): AiFatalError | AiRetryableError | undefined =>
  findInCauseChain(error, isAiError);

const toExtractionError = (error: unknown): ResumeExtractionError => {
  if (findInCauseChain(error, isInvalidResumeFileError)) {
    return ResumeExtractionError.INVALID_FILE;
  }

  const aiError = findAiError(error);
  if (aiError && (aiError.reason === 'provider' || aiError.reason === 'credits')) {
    return ResumeExtractionError.PROVIDER_UNAVAILABLE;
  }

  return ResumeExtractionError.INTERNAL;
};

async function buildExtractionInput(
  buffer: Buffer,
  mimeType: SupportedResumeMime,
  originalFilename: string,
): Promise<IPreparedExtractionInput> {
  switch (mimeType) {
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
      const { text: combinedText, harvestedLinks } = await extractDocxContent(buffer);
      return {
        user: [{ type: 'text', text: combinedText + buildHarvestedLinksBlock(harvestedLinks) }],
        sourceTextForRecall: combinedText,
      };
    }

    case 'application/pdf': {
      const { harvestedLinks, textLayer } = await extractPdfMetadata(buffer);
      return {
        user: [
          {
            type: 'file',
            file: {
              filename: originalFilename,
              file_data: `data:application/pdf;base64,${buffer.toString('base64')}`,
            },
          },
          {
            type: 'text',
            text: RESUME_EXTRACTION_USER_INSTRUCTIONS + buildHarvestedLinksBlock(harvestedLinks),
          },
        ],
        plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }],
        sourceTextForRecall: textLayer,
      };
    }

    case 'image/png':
    case 'image/jpeg':
      return {
        user: [
          {
            type: 'image_url',
            image_url: {
              url: `data:${mimeType};base64,${buffer.toString('base64')}`,
            },
          },
          {
            type: 'text',
            text: RESUME_EXTRACTION_USER_INSTRUCTIONS,
          },
        ],
        sourceTextForRecall: null,
      };

    default:
      throw new InvalidResumeFileError(`Unsupported resume MIME type: ${String(mimeType)}`);
  }
}

/**
 * BullMQ worker processor that executes multimodal resume extraction jobs
 * and periodic cleanup of expired resume drafts.
 */
@Injectable()
@Processor(RESUME_EXTRACT_QUEUE_NAME, { concurrency: 5, lockDuration: 60_000 })
export class ExtractResumeProcessor extends WorkerHost {
  private readonly logger = new Logger(ExtractResumeProcessor.name);

  constructor(
    private readonly aiService: AiService,
    private readonly prismaService: PrismaService,
    private readonly aiQuotaService: AiQuotaService,
    private readonly s3Service: S3Service,
    @Inject(aiConfig.KEY)
    private readonly aiCfg: IAIConfig,
    @Optional()
    private readonly guestExtractionStore?: GuestExtractionStore,
  ) {
    super();
  }

  async process(job: Job<ExtractQueueJobData>): Promise<void> {
    switch (job.name) {
      case EXTRACT_RESUME_JOB_NAME:
        await this.handleExtractResume(job as Job<IExtractResumeJobData>);
        break;
      case EXTRACT_GUEST_RESUME_JOB_NAME:
        await this.handleExtractGuestResume(job as Job<IExtractGuestResumeJobData>);
        break;
      case CLEANUP_EXPIRED_DRAFTS_JOB_NAME:
        await this.handleCleanupExpiredDrafts();
        break;
      default:
        this.logger.error(`Received extraction job with unknown name: ${job.name}`);
        throw new UnrecoverableError(`Unknown job name: ${job.name}`);
    }
  }

  private async handleCleanupExpiredDrafts(): Promise<void> {
    const result = await this.prismaService.resumeDraft.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
    this.logger.log(`Cleaned up ${result?.count ?? 0} expired resume drafts`);
  }

  private async handleExtractResume(job: Job<IExtractResumeJobData>): Promise<void> {
    const { draftId, aiRunId, s3Key, mimeType, originalFilename } = job.data;

    if (typeof aiRunId !== 'number') {
      throw new UnrecoverableError(`Job for draft ${draftId} has no aiRunId`);
    }

    const aiRun = await this.prismaService.aiRun.findUnique({ where: { id: aiRunId } });
    if (!aiRun) {
      throw new UnrecoverableError(`No AiRun ${aiRunId} for draft ${draftId}`);
    }

    if (aiRun.status === AiRunStatus.SUCCEEDED) {
      this.logger.warn(`AiRun ${aiRunId} already succeeded, skipping duplicate job`);
      return;
    }

    if (aiRun.status !== AiRunStatus.RESERVED) {
      throw new UnrecoverableError(`AiRun ${aiRunId} is ${aiRun.status}, not RESERVED`);
    }

    const draft = await this.prismaService.resumeDraft.findUnique({ where: { id: draftId } });
    if (!draft) {
      const errorString = `No ResumeDraft for job draftId ${draftId}`;
      this.logger.error(errorString);
      throw new UnrecoverableError(errorString);
    }

    try {
      const processing = await this.prismaService.resumeDraft.updateMany({
        where: { id: draftId, extractionAiRunId: aiRunId },
        data: {
          extractionStatus: ResumeExtractionStatus.PROCESSING,
          extractionError: null,
        },
      });

      if (processing.count === 0) {
        throw new UnrecoverableError(`AiRun ${aiRunId} is not the current run of draft ${draftId}`);
      }

      const buffer = await this.s3Service.getObjectBuffer(s3Key);
      const { user, plugins, sourceTextForRecall } = await buildExtractionInput(
        buffer,
        mimeType,
        originalFilename,
      );

      const { data, usage } = await this.aiService.generateJson({
        apiKey: this.aiCfg.openRouterOcrApiKey,
        model: RESUME_EXTRACTION_MODEL,
        reasoning: { effort: 'none' },
        temperature: null,
        timeoutMs: RESUME_EXTRACTION_TIMEOUT_MS,
        maxTokens: RESUME_EXTRACTION_MAX_TOKENS,
        system: RESUME_EXTRACTION_SYSTEM_PROMPT,
        user,
        schemaName: RESUME_EXTRACTION_SCHEMA_NAME,
        jsonSchema: RESUME_EXTRACTION_JSON_SCHEMA,
        zodSchema: RawLlmResumeExtractionSchema,
        ...(plugins ? { plugins } : {}),
      });

      const normalized = normalizeExtractedResume(data, {
        sourceFilename: originalFilename,
        sourceTextForRecall,
      });

      await this.prismaService.$transaction(async (tx) => {
        const done = await tx.resumeDraft.updateMany({
          where: { id: draftId, extractionAiRunId: aiRunId },
          data: {
            extractionStatus: ResumeExtractionStatus.DONE,
            extractionError: null,
            name: normalized.name,
            json: normalized.json,
            unclassified: normalized.unclassified,
            warnings: normalized.warnings,
          },
        });

        if (done.count === 0) {
          throw new UnrecoverableError(
            `AiRun ${aiRunId} is no longer the current run of draft ${draftId}`,
          );
        }

        await this.aiQuotaService.settleSucceeded(aiRunId, usage, tx);
      });

      await this.deleteTempObjectBestEffort(s3Key);
    } catch (error) {
      this.logger.error(
        `Failed to extract resume for draft ${draftId}: ${String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );

      if (error instanceof AiFatalError || error instanceof InvalidResumeFileError) {
        const unrecoverableError = new UnrecoverableError(error.message);
        unrecoverableError.cause = error;
        throw unrecoverableError;
      }

      throw error;
    }
  }

  private async handleExtractGuestResume(job: Job<IExtractGuestResumeJobData>): Promise<void> {
    const { jobId, s3Key, mimeType, originalFilename } = job.data;

    if (!this.guestExtractionStore) {
      throw new UnrecoverableError('GuestExtractionStore is not configured');
    }

    const existing = await this.guestExtractionStore.getJob(jobId);
    if (!existing) {
      const errorString = `No guest extraction job state found for jobId ${jobId}`;
      this.logger.error(errorString);
      throw new UnrecoverableError(errorString);
    }

    if (existing.status === ResumeExtractionStatus.DONE) {
      this.logger.warn(`Guest extraction job ${jobId} already succeeded, skipping duplicate job`);
      return;
    }

    try {
      await this.guestExtractionStore.updateJob(jobId, {
        status: ResumeExtractionStatus.PROCESSING,
        extractionError: null,
      });

      const buffer = await this.s3Service.getObjectBuffer(s3Key);
      const { user, plugins, sourceTextForRecall } = await buildExtractionInput(
        buffer,
        mimeType,
        originalFilename,
      );

      const { data } = await this.aiService.generateJson({
        apiKey: this.aiCfg.openRouterOcrApiKey,
        model: RESUME_EXTRACTION_MODEL,
        reasoning: { effort: 'none' },
        temperature: null,
        timeoutMs: RESUME_EXTRACTION_TIMEOUT_MS,
        maxTokens: RESUME_EXTRACTION_MAX_TOKENS,
        system: RESUME_EXTRACTION_SYSTEM_PROMPT,
        user,
        schemaName: RESUME_EXTRACTION_SCHEMA_NAME,
        jsonSchema: RESUME_EXTRACTION_JSON_SCHEMA,
        zodSchema: RawLlmResumeExtractionSchema,
        ...(plugins ? { plugins } : {}),
      });

      const normalized = normalizeExtractedResume(data, {
        sourceFilename: originalFilename,
        sourceTextForRecall,
      });

      await this.guestExtractionStore.updateJob(jobId, {
        status: ResumeExtractionStatus.DONE,
        extractionError: null,
        name: normalized.name,
        json: normalized.json,
        unclassified: normalized.unclassified,
        warnings: normalized.warnings,
      });

      await this.deleteTempObjectBestEffort(s3Key);
    } catch (error) {
      this.logger.error(
        `Failed to extract guest resume for job ${jobId}: ${String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );

      if (error instanceof AiFatalError || error instanceof InvalidResumeFileError) {
        const unrecoverableError = new UnrecoverableError(error.message);
        unrecoverableError.cause = error;
        throw unrecoverableError;
      }

      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ExtractQueueJobData> | undefined, error: Error): Promise<void> {
    if (job?.name !== EXTRACT_RESUME_JOB_NAME && job?.name !== EXTRACT_GUEST_RESUME_JOB_NAME) {
      return;
    }

    const attempts = job.opts.attempts ?? 1;
    const isFinal = error instanceof UnrecoverableError || job.attemptsMade >= attempts;

    if (!isFinal) {
      return;
    }

    if (job.name === EXTRACT_GUEST_RESUME_JOB_NAME) {
      const { jobId, s3Key, clientIp } = job.data as IExtractGuestResumeJobData;

      await this.deleteTempObjectBestEffort(s3Key);

      if (this.guestExtractionStore) {
        try {
          await this.guestExtractionStore.releaseRateLimit(clientIp);
        } catch (releaseError) {
          this.logger.error(
            `Failed to release guest extraction rate limit for job ${jobId}: ${String(releaseError)}`,
          );
        }

        try {
          await this.guestExtractionStore.updateJob(jobId, {
            status: ResumeExtractionStatus.FAILED,
            extractionError: toExtractionError(error),
          });
        } catch (updateError) {
          this.logger.error(
            `Failed to mark guest extraction job ${jobId} as FAILED: ${String(updateError)}`,
          );
        }
      }

      return;
    }

    const { aiRunId, draftId, s3Key } = job.data as IExtractResumeJobData;

    await this.deleteTempObjectBestEffort(s3Key);

    if (typeof aiRunId !== 'number') {
      return;
    }

    const generationId = findAiError(error)?.generationId;

    try {
      await this.aiQuotaService.settleFailed(aiRunId, generationId);
    } catch (settleError) {
      this.logger.error(`Failed to settle AiRun ${aiRunId}: ${String(settleError)}`);
    }

    try {
      await this.prismaService.resumeDraft.updateMany({
        where: { id: draftId, extractionAiRunId: aiRunId },
        data: {
          extractionStatus: ResumeExtractionStatus.FAILED,
          extractionError: toExtractionError(error),
        },
      });
    } catch (updateError) {
      this.logger.error(`Failed to mark draft ${draftId} as FAILED: ${String(updateError)}`);
    }
  }

  private async deleteTempObjectBestEffort(s3Key: string): Promise<void> {
    if (!s3Key) {
      return;
    }

    try {
      await this.s3Service.deleteObject(s3Key);
    } catch (deleteError) {
      this.logger.warn(`Failed to delete temp S3 object ${s3Key}: ${String(deleteError)}`);
    }
  }
}
