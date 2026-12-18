import { EXTRACT_RESUME_JOB_NAME, RESUME_EXTRACT_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createId } from '@paralleldrive/cuid2';
import type { Queue } from 'bullmq';
import { AiRunKind, Prisma, Resume, ResumeDraft, ResumeExtractionStatus } from 'db';
import { ZodValidationException } from 'nestjs-zod';
import {
  CreateResumeSchema,
  ICreateResumeDraftDto,
  ICreateResumeDraftResponse,
  IDraftResumeJson,
  IExtractionWarning,
  IExtractResumeDraftResponse,
  IResumeDraftListItem,
  IResumeDraftResponse,
  IUnclassifiedBlock,
  IUpdateResumeDraftDto,
} from 'shared';

import { AiQuotaService } from '@/infra/ai/ai-quota.service';
import { PrismaService } from '@/infra/database/prisma.service';
import { S3Service } from '@/infra/storage/s3.service';

import { validateDocxBuffer } from './extraction/docx-extractor';
import {
  detectFileMime,
  InvalidResumeFileError,
  MAX_RESUME_FILE_BYTES,
  type SupportedResumeMime,
} from './extraction/file-validator';
import { getPdfPageCount } from './extraction/pdf-helper';
import type { IExtractResumeJobData } from './extraction/types';
import { ResumeService } from './resumes.service';

/** @internal */
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DRAFT_NAME_LENGTH = 50;

function sanitizeFilenameToDraftName(filename?: string | null): string {
  if (!filename) {
    return 'Untitled';
  }

  const basename = filename.split(/[\\/]/).pop() ?? '';
  const withoutExtension = basename.trim().replace(/\.[^/.]+$/, '');
  const collapsed = withoutExtension.replace(/\s+/g, ' ').trim();

  if (!collapsed) {
    return 'Untitled';
  }

  return collapsed.slice(0, MAX_DRAFT_NAME_LENGTH).trim() || 'Untitled';
}

/**
 * Manages persisted resume drafts and transactional promotion into saved resumes.
 */
@Injectable()
export class ResumeDraftsService {
  private readonly logger = new Logger(ResumeDraftsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly resumeService: ResumeService,
    private readonly aiQuotaService: AiQuotaService,
    private readonly s3Service: S3Service,
    @InjectQueue(RESUME_EXTRACT_QUEUE_NAME)
    private readonly extractQueue: Queue<IExtractResumeJobData>,
  ) {}

  /**
   * Validates an uploaded resume file fail-fast, reserves AI quota, stages the
   * file in S3, creates a QUEUED draft, and enqueues asynchronous extraction.
   */
  async startExtraction(
    userId: number,
    file: Express.Multer.File | undefined,
  ): Promise<IExtractResumeDraftResponse> {
    const { buffer, mimeType, originalFilename, sourceFilename, draftName } =
      await this.validateAndDetectResumeFile(file);

    const aiRun = await this.aiQuotaService.withUserLock(userId, (tx) =>
      this.aiQuotaService.reserve(userId, AiRunKind.RESUME_EXTRACTION, tx),
    );

    const draftId = createId();
    const s3Key = `extract-tmp/${userId}/${draftId}`;
    let uploaded = false;
    let draftCreated = false;

    try {
      await this.s3Service.uploadBuffer(s3Key, buffer, mimeType);
      uploaded = true;

      const draft = await this.prisma.resumeDraft.create({
        data: {
          id: draftId,
          userId,
          name: draftName,
          json: {},
          extractionStatus: ResumeExtractionStatus.QUEUED,
          extractionError: null,
          extractionAiRunId: aiRun.id,
          sourceFilename,
          expiresAt: this.buildExpiresAt(),
        },
      });
      draftCreated = true;

      await this.extractQueue.add(
        EXTRACT_RESUME_JOB_NAME,
        {
          draftId,
          userId,
          aiRunId: aiRun.id,
          s3Key,
          mimeType,
          originalFilename,
        },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 2000 },
        },
      );

      return { draft: this.toDraftResponse(draft) };
    } catch (error) {
      await this.compensateFailedExtraction(
        aiRun.id,
        userId,
        draftId,
        s3Key,
        uploaded,
        draftCreated,
      );
      throw error;
    }
  }

  /**
   * Lists non-expired drafts owned by the user ordered by most recently updated.
   */
  listDrafts(userId: number): Promise<IResumeDraftListItem[]> {
    return this.prisma.resumeDraft.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        extractionStatus: true,
        extractionError: true,
        sourceFilename: true,
        updatedAt: true,
        expiresAt: true,
      },
    });
  }

  /**
   * Creates a manual resume draft with a 30-day rolling expiration window.
   */
  async createDraft(
    userId: number,
    dto: ICreateResumeDraftDto,
  ): Promise<ICreateResumeDraftResponse> {
    const draft = await this.prisma.resumeDraft.create({
      data: {
        id: createId(),
        userId,
        name: dto.name ?? 'Untitled',
        json: dto.json ?? {},
        extractionStatus: ResumeExtractionStatus.NONE,
        expiresAt: this.buildExpiresAt(),
      },
    });

    return { draft: this.toDraftResponse(draft) };
  }

  /**
   * Fetches a single non-expired draft owned by the user.
   */
  async getDraft(userId: number, draftId: string): Promise<IResumeDraftResponse> {
    const draft = await this.findOwnedActiveDraft(userId, draftId);
    return this.toDraftResponse(draft);
  }

  /**
   * Partially updates an owned non-expired draft and refreshes its 30-day TTL.
   */
  async updateDraft(
    userId: number,
    draftId: string,
    dto: IUpdateResumeDraftDto,
  ): Promise<IResumeDraftResponse> {
    await this.findOwnedActiveDraft(userId, draftId);

    const data: Prisma.ResumeDraftUpdateInput = {
      expiresAt: this.buildExpiresAt(),
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.json !== undefined && { json: dto.json }),
      ...(dto.unclassified !== undefined && {
        unclassified: dto.unclassified,
      }),
      ...(dto.warnings !== undefined && { warnings: dto.warnings }),
      ...(dto.extractionStatus === ResumeExtractionStatus.NONE && {
        extractionStatus: ResumeExtractionStatus.NONE,
        extractionError: null,
      }),
    };

    const updated = await this.prisma.resumeDraft.update({
      where: { id: draftId, userId },
      data,
    });

    return this.toDraftResponse(updated);
  }

  /**
   * Validates and atomically promotes an active draft into a saved Resume,
   * deleting the draft in the same transaction before triggering auto-analysis.
   */
  async publishDraft(userId: number, draftId: string, body?: unknown): Promise<Resume> {
    const draft = await this.findOwnedActiveDraft(userId, draftId);

    // Allow publishing with stored draft fields (empty body) or latest editor payload override.
    const bodyObj =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : undefined;
    const candidate = {
      name: bodyObj?.name !== undefined ? bodyObj.name : draft.name,
      json: bodyObj?.json !== undefined ? bodyObj.json : draft.json,
    };

    const parsed = CreateResumeSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new ZodValidationException(parsed.error);
    }

    const createdResume = await this.prisma.$transaction(async (tx) => {
      // Delete first inside the transaction so concurrent publish requests cannot create duplicates.
      const deleted = await tx.resumeDraft.deleteMany({
        where: { id: draftId, userId, expiresAt: { gt: new Date() } },
      });

      if (deleted.count === 0) {
        throw new NotFoundException('Draft not found');
      }

      return tx.resume.create({
        data: {
          userId,
          name: parsed.data.name,
          json: parsed.data.json,
        },
      });
    });

    await this.resumeService.triggerAutoAnalyse(userId, createdResume);

    return this.prisma.resume.findUniqueOrThrow({ where: { id: createdResume.id } });
  }

  /**
   * Hard-deletes a draft owned by the user.
   */
  async deleteDraft(userId: number, draftId: string): Promise<void> {
    const result = await this.prisma.resumeDraft.deleteMany({
      where: { id: draftId, userId },
    });

    if (result.count === 0) {
      throw new NotFoundException('Draft not found');
    }
  }

  private async validateAndDetectResumeFile(file: Express.Multer.File | undefined): Promise<{
    buffer: Buffer;
    mimeType: SupportedResumeMime;
    originalFilename: string;
    sourceFilename: string | null;
    draftName: string;
  }> {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('File is required');
    }

    if (
      typeof file.size !== 'number' ||
      !Number.isFinite(file.size) ||
      file.size <= 0 ||
      file.buffer.length === 0
    ) {
      throw new BadRequestException('Empty file is not allowed');
    }

    if (file.size > MAX_RESUME_FILE_BYTES || file.buffer.length > MAX_RESUME_FILE_BYTES) {
      throw new BadRequestException(
        `File exceeds maximum allowed size of ${MAX_RESUME_FILE_BYTES} bytes`,
      );
    }

    const mimeType = detectFileMime(file.buffer);
    if (!mimeType) {
      throw new BadRequestException('Unsupported or invalid resume file format');
    }

    try {
      if (mimeType === 'application/pdf') {
        await getPdfPageCount(file.buffer);
      } else if (
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) {
        await validateDocxBuffer(file.buffer);
      }
    } catch (error) {
      if (error instanceof InvalidResumeFileError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    return {
      buffer: file.buffer,
      mimeType,
      originalFilename: file.originalname || 'resume',
      sourceFilename: file.originalname || null,
      draftName: sanitizeFilenameToDraftName(file.originalname),
    };
  }

  private async compensateFailedExtraction(
    aiRunId: number,
    userId: number,
    draftId: string,
    s3Key: string,
    uploaded: boolean,
    draftCreated: boolean,
  ): Promise<void> {
    await this.runBestEffortCompensation('settle failed AiRun', () =>
      this.aiQuotaService.settleFailed(aiRunId),
    );
    if (uploaded) {
      await this.runBestEffortCompensation('delete temp S3 object', () =>
        this.s3Service.deleteObject(s3Key),
      );
    }
    if (draftCreated) {
      await this.runBestEffortCompensation('delete orphaned ResumeDraft', () =>
        this.prisma.resumeDraft.deleteMany({ where: { id: draftId, userId } }),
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
        `Failed to ${action} during extraction rollback`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private buildExpiresAt(): Date {
    return new Date(Date.now() + DRAFT_TTL_MS);
  }

  private async findOwnedActiveDraft(userId: number, draftId: string): Promise<ResumeDraft> {
    const draft = await this.prisma.resumeDraft.findFirst({
      where: { id: draftId, userId, expiresAt: { gt: new Date() } },
    });

    if (!draft) {
      throw new NotFoundException('Draft not found');
    }

    return draft;
  }

  private toDraftResponse(draft: ResumeDraft): IResumeDraftResponse {
    return {
      id: draft.id,
      name: draft.name,
      json: (draft.json ?? {}) as IDraftResumeJson,
      unclassified: (draft.unclassified ?? null) as IUnclassifiedBlock[] | null,
      warnings: (draft.warnings ?? null) as IExtractionWarning[] | null,
      extractionStatus: draft.extractionStatus,
      extractionError: draft.extractionError,
      sourceFilename: draft.sourceFilename,
      expiresAt: draft.expiresAt,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
    };
  }
}
