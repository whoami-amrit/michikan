import type { IAppConfig } from '@config/app.config';
import { NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  Prisma,
  Resume,
  ResumeAnalysisStatus,
  ResumeDraft,
  ResumeExtractionError,
  ResumeExtractionStatus,
} from 'db';
import { ZodValidationException } from 'nestjs-zod';
import { CreateResumeSchema, type IExtractionWarning, type IUnclassifiedBlock } from 'shared';

import type { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { PrismaService } from '@/infra/database/prisma.service';
import type { S3Service } from '@/infra/storage/s3.service';

import type { IAnalyzerJobData } from './analysis/types';
import type { IExtractResumeJobData } from './extraction/types';
import { ResumeDraftsService } from './resume-drafts.service';
import { ResumeService } from './resumes.service';
import type { IRenderPreviewPdfResult, RenderQueueJobData } from './types';

const mockCreateId = jest.fn(() => 'generated_cuid_123');

jest.mock('@paralleldrive/cuid2', () => ({
  createId: () => mockCreateId(),
}));

const FIXED_NOW = new Date('2026-12-01T12:00:00.000Z');
const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EXPECTED_EXPIRES_AT = new Date(FIXED_NOW.getTime() + DRAFT_TTL_MS);

function makeValidResumeJson(): Prisma.JsonObject {
  return {
    personalInfo: {
      name: 'Jordan Taylor',
      email: 'jordan@example.com',
      github: 'https://github.com/jordantaylor',
    },
    skills: [{ category: 'Languages', skills: 'TypeScript, SQL' }],
    experience: [
      {
        title: 'Senior Engineer',
        company: 'Acme Corp',
        startDate: '2022-01-15',
        isCurrentRole: true,
        highlights: 'Built resume drafting backend',
      },
    ],
    education: [
      {
        institution: 'State University',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDate: '2020-05-15',
      },
    ],
    summary: 'Backend engineer',
  };
}

function makeDraftRecord(overrides: Partial<ResumeDraft> = {}): ResumeDraft {
  return {
    id: 'draft_cuid_123',
    userId: 1,
    name: 'My Draft',
    json: makeValidResumeJson(),
    unclassified: null,
    warnings: null,
    extractionStatus: ResumeExtractionStatus.NONE,
    extractionError: null,
    extractionAiRunId: null,
    sourceFilename: null,
    expiresAt: EXPECTED_EXPIRES_AT,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

function makeResumeRecord(overrides: Partial<Resume> = {}): Resume {
  return {
    id: 42,
    userId: 1,
    name: 'My Draft',
    description: null,
    json: makeValidResumeJson(),
    jsonUpdatedAt: FIXED_NOW,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    analysisReport: null,
    analysisStatus: ResumeAnalysisStatus.IDLE,
    analysisError: null,
    analysisAiRunId: null,
    ...overrides,
  };
}

async function captureRejectedError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error('Expected promise to reject');
}

function asStub<T>(value: unknown): T {
  return value as T;
}

describe('ResumeDraftsService', () => {
  let service: ResumeDraftsService;

  let draftFindMany: jest.Mock;
  let draftFindFirst: jest.Mock;
  let draftCreate: jest.Mock;
  let draftUpdate: jest.Mock;
  let draftDeleteMany: jest.Mock;
  let txDraftDeleteMany: jest.Mock;
  let txResumeCreate: jest.Mock;
  let resumeFindUniqueOrThrow: jest.Mock;
  let prismaTransaction: jest.Mock;
  let triggerAutoAnalyse: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    mockCreateId.mockReturnValue('generated_cuid_123');

    draftFindMany = jest.fn();
    draftFindFirst = jest.fn();
    draftCreate = jest.fn();
    draftUpdate = jest.fn();
    draftDeleteMany = jest.fn();
    txDraftDeleteMany = jest.fn();
    txResumeCreate = jest.fn();
    resumeFindUniqueOrThrow = jest.fn();

    prismaTransaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        resumeDraft: { deleteMany: txDraftDeleteMany },
        resume: { create: txResumeCreate },
      }),
    );

    const prismaMock = asStub<PrismaService>({
      resumeDraft: {
        findMany: draftFindMany,
        findFirst: draftFindFirst,
        create: draftCreate,
        update: draftUpdate,
        deleteMany: draftDeleteMany,
      },
      resume: {
        findUniqueOrThrow: resumeFindUniqueOrThrow,
      },
      $transaction: prismaTransaction,
    });

    triggerAutoAnalyse = jest.fn().mockResolvedValue(undefined);
    const resumeServiceMock = asStub<ResumeService>({
      triggerAutoAnalyse,
    });

    service = new ResumeDraftsService(
      prismaMock,
      resumeServiceMock,
      {} as AiQuotaService,
      {} as S3Service,
      {} as Queue<IExtractResumeJobData>,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('listDrafts', () => {
    it('filters by userId and non-expired expiresAt ordered by updatedAt desc', async () => {
      const items = [
        {
          id: 'd1',
          name: 'Recent Draft',
          extractionStatus: ResumeExtractionStatus.DONE,
          extractionError: null,
          sourceFilename: 'resume.pdf',
          updatedAt: FIXED_NOW,
          expiresAt: EXPECTED_EXPIRES_AT,
        },
      ];
      draftFindMany.mockResolvedValueOnce(items);

      const result = await service.listDrafts(7);

      expect(draftFindMany).toHaveBeenCalledWith({
        where: { userId: 7, expiresAt: { gt: FIXED_NOW } },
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
      expect(result).toEqual(items);
    });
  });

  describe('createDraft', () => {
    it('creates a manual draft with defaults and 30-day TTL', async () => {
      const created = makeDraftRecord({
        id: 'generated_cuid_123',
        userId: 5,
        name: 'Untitled',
        json: {},
      });
      draftCreate.mockResolvedValueOnce(created);

      const result = await service.createDraft(5, {});

      expect(draftCreate).toHaveBeenCalledWith({
        data: {
          id: 'generated_cuid_123',
          userId: 5,
          name: 'Untitled',
          json: {},
          extractionStatus: ResumeExtractionStatus.NONE,
          expiresAt: EXPECTED_EXPIRES_AT,
        },
      });
      expect(result).toEqual({
        draft: {
          id: 'generated_cuid_123',
          name: 'Untitled',
          json: {},
          unclassified: null,
          warnings: null,
          extractionStatus: ResumeExtractionStatus.NONE,
          extractionError: null,
          sourceFilename: null,
          expiresAt: EXPECTED_EXPIRES_AT,
          createdAt: FIXED_NOW,
          updatedAt: FIXED_NOW,
        },
      });
    });

    it('uses provided name and partial json', async () => {
      const created = makeDraftRecord({
        id: 'generated_cuid_123',
        name: 'Frontend Resume',
        json: { personalInfo: { name: 'Ada' } },
      });
      draftCreate.mockResolvedValueOnce(created);

      const result = await service.createDraft(1, {
        name: 'Frontend Resume',
        json: { personalInfo: { name: 'Ada' } },
      });

      expect(draftCreate).toHaveBeenCalledWith({
        data: {
          id: 'generated_cuid_123',
          userId: 1,
          name: 'Frontend Resume',
          json: { personalInfo: { name: 'Ada' } },
          extractionStatus: ResumeExtractionStatus.NONE,
          expiresAt: EXPECTED_EXPIRES_AT,
        },
      });
      expect(result.draft.name).toBe('Frontend Resume');
      expect(result.draft.json).toEqual({ personalInfo: { name: 'Ada' } });
    });
  });

  describe('getDraft', () => {
    it('returns non-expired owned draft with mapped json, unclassified, and warnings', async () => {
      const unclassified: IUnclassifiedBlock[] = [
        {
          id: 'u1',
          suggestedTitle: 'Awards',
          category: 'awards',
          rawText: 'Best Hack 2024',
          reason: 'No awards section',
        },
      ];
      const warnings: IExtractionWarning[] = [
        {
          code: 'DATE_INFERRED',
          fieldPath: 'experience.0.startDate',
          message: 'Year-only date inferred',
        },
      ];
      draftFindFirst.mockResolvedValueOnce(
        makeDraftRecord({
          unclassified: asStub<Prisma.JsonValue>(unclassified),
          warnings: asStub<Prisma.JsonValue>(warnings),
        }),
      );

      const result = await service.getDraft(1, 'draft_cuid_123');

      expect(draftFindFirst).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 1, expiresAt: { gt: FIXED_NOW } },
      });
      expect(result.unclassified).toEqual(unclassified);
      expect(result.warnings).toEqual(warnings);
    });

    it('throws NotFoundException when draft is missing, expired, or owned by another user', async () => {
      draftFindFirst.mockResolvedValueOnce(null);

      await expect(service.getDraft(99, 'draft_cuid_123')).rejects.toThrow(
        new NotFoundException('Draft not found'),
      );
      expect(draftFindFirst).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 99, expiresAt: { gt: FIXED_NOW } },
      });
    });
  });

  describe('updateDraft', () => {
    it('refreshes rolling 30-day TTL and updates partial fields', async () => {
      draftFindFirst.mockResolvedValueOnce(makeDraftRecord());

      const later = new Date(FIXED_NOW.getTime() + 5 * 24 * 60 * 60 * 1000);
      jest.setSystemTime(later);
      const refreshedExpiry = new Date(later.getTime() + DRAFT_TTL_MS);

      const updatedRecord = makeDraftRecord({
        name: 'Updated Name',
        unclassified: [],
        warnings: [],
        expiresAt: refreshedExpiry,
        updatedAt: later,
      });
      draftUpdate.mockResolvedValueOnce(updatedRecord);

      const result = await service.updateDraft(1, 'draft_cuid_123', {
        name: 'Updated Name',
        unclassified: [],
        warnings: [],
      });

      expect(draftFindFirst).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 1, expiresAt: { gt: later } },
      });
      expect(draftUpdate).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 1 },
        data: {
          expiresAt: refreshedExpiry,
          name: 'Updated Name',
          unclassified: [],
          warnings: [],
        },
      });
      expect(result.expiresAt).toEqual(refreshedExpiry);
      expect(result.name).toBe('Updated Name');
    });

    it('clears extractionError to null when extractionStatus is reset to NONE', async () => {
      draftFindFirst.mockResolvedValueOnce(
        makeDraftRecord({
          extractionStatus: ResumeExtractionStatus.FAILED,
          extractionError: ResumeExtractionError.PROVIDER_UNAVAILABLE,
        }),
      );
      draftUpdate.mockResolvedValueOnce(
        makeDraftRecord({
          extractionStatus: ResumeExtractionStatus.NONE,
          extractionError: null,
        }),
      );

      const result = await service.updateDraft(1, 'draft_cuid_123', {
        extractionStatus: ResumeExtractionStatus.NONE,
      });

      expect(draftUpdate).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 1 },
        data: {
          expiresAt: EXPECTED_EXPIRES_AT,
          extractionStatus: ResumeExtractionStatus.NONE,
          extractionError: null,
        },
      });
      expect(result.extractionStatus).toBe(ResumeExtractionStatus.NONE);
      expect(result.extractionError).toBeNull();
    });

    it('throws NotFoundException on ownership mismatch or expired draft without updating', async () => {
      draftFindFirst.mockResolvedValueOnce(null);

      await expect(service.updateDraft(2, 'draft_cuid_123', { name: 'Hijack' })).rejects.toThrow(
        new NotFoundException('Draft not found'),
      );
      expect(draftUpdate).not.toHaveBeenCalled();
    });
  });

  describe('publishDraft', () => {
    it('publishes using stored draft data when body is empty, deletes draft transactionally, and triggers autoAnalyse after commit', async () => {
      const draft = makeDraftRecord({ name: 'Stored Name' });
      const createdResume = makeResumeRecord({ id: 101, name: 'Stored Name' });
      const freshResume = makeResumeRecord({
        id: 101,
        name: 'Stored Name',
        analysisStatus: ResumeAnalysisStatus.QUEUED,
      });

      const callOrder: string[] = [];
      draftFindFirst.mockResolvedValueOnce(draft);
      txDraftDeleteMany.mockImplementationOnce(() => {
        callOrder.push('tx.deleteMany');
        return Promise.resolve({ count: 1 });
      });
      txResumeCreate.mockImplementationOnce(() => {
        callOrder.push('tx.resumeCreate');
        return Promise.resolve(createdResume);
      });
      triggerAutoAnalyse.mockImplementationOnce(() => {
        callOrder.push('triggerAutoAnalyse');
        return Promise.resolve();
      });
      resumeFindUniqueOrThrow.mockImplementationOnce(() => {
        callOrder.push('findUniqueOrThrow');
        return Promise.resolve(freshResume);
      });

      const expectedParsed = CreateResumeSchema.parse({
        name: 'Stored Name',
        json: makeValidResumeJson(),
      });

      const result = await service.publishDraft(1, 'draft_cuid_123', {});

      expect(txDraftDeleteMany).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 1, expiresAt: { gt: FIXED_NOW } },
      });
      expect(txResumeCreate).toHaveBeenCalledWith({
        data: {
          userId: 1,
          name: expectedParsed.name,
          json: expectedParsed.json,
        },
      });
      expect(triggerAutoAnalyse).toHaveBeenCalledWith(1, createdResume);
      expect(resumeFindUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 101 } });
      expect(callOrder).toEqual([
        'tx.deleteMany',
        'tx.resumeCreate',
        'triggerAutoAnalyse',
        'findUniqueOrThrow',
      ]);
      expect(result).toEqual(freshResume);
    });

    it('accepts undefined body and publishes from stored draft', async () => {
      draftFindFirst.mockResolvedValueOnce(makeDraftRecord({ name: 'No Body Draft' }));
      txDraftDeleteMany.mockResolvedValueOnce({ count: 1 });
      const createdResume = makeResumeRecord({ id: 55, name: 'No Body Draft' });
      txResumeCreate.mockResolvedValueOnce(createdResume);
      resumeFindUniqueOrThrow.mockResolvedValueOnce(createdResume);

      const expectedParsed = CreateResumeSchema.parse({
        name: 'No Body Draft',
        json: makeValidResumeJson(),
      });

      const result = await service.publishDraft(1, 'draft_cuid_123');

      expect(txResumeCreate).toHaveBeenCalledWith({
        data: {
          userId: 1,
          name: expectedParsed.name,
          json: expectedParsed.json,
        },
      });
      expect(result).toEqual(createdResume);
    });

    it('overrides stored draft name and json when provided in body', async () => {
      draftFindFirst.mockResolvedValueOnce(makeDraftRecord({ name: 'Old Draft', json: {} }));
      txDraftDeleteMany.mockResolvedValueOnce({ count: 1 });

      const overrideJson = makeValidResumeJson();
      const createdResume = makeResumeRecord({ id: 77, name: 'Edited Publish Name' });
      txResumeCreate.mockResolvedValueOnce(createdResume);
      resumeFindUniqueOrThrow.mockResolvedValueOnce(createdResume);

      const expectedParsed = CreateResumeSchema.parse({
        name: 'Edited Publish Name',
        json: overrideJson,
      });

      const result = await service.publishDraft(1, 'draft_cuid_123', {
        name: 'Edited Publish Name',
        json: overrideJson,
      });

      expect(txResumeCreate).toHaveBeenCalledWith({
        data: {
          userId: 1,
          name: expectedParsed.name,
          json: expectedParsed.json,
        },
      });
      expect(triggerAutoAnalyse).toHaveBeenCalledWith(1, createdResume);
      expect(result).toEqual(createdResume);
    });

    it('throws ZodValidationException on invalid publish data without deleting draft', async () => {
      draftFindFirst.mockResolvedValueOnce(
        makeDraftRecord({
          name: 'Incomplete Draft',
          json: { personalInfo: { name: 'Only Name' } },
        }),
      );

      const error = await captureRejectedError(service.publishDraft(1, 'draft_cuid_123'));

      expect(error).toBeInstanceOf(ZodValidationException);
      expect(prismaTransaction).not.toHaveBeenCalled();
      expect(txDraftDeleteMany).not.toHaveBeenCalled();
      expect(txResumeCreate).not.toHaveBeenCalled();
      expect(triggerAutoAnalyse).not.toHaveBeenCalled();
    });

    it('throws ZodValidationException when explicit body override fails CreateResumeSchema', async () => {
      draftFindFirst.mockResolvedValueOnce(makeDraftRecord());

      const error = await captureRejectedError(
        service.publishDraft(1, 'draft_cuid_123', {
          name: '',
          json: makeValidResumeJson(),
        }),
      );

      expect(error).toBeInstanceOf(ZodValidationException);
      expect(prismaTransaction).not.toHaveBeenCalled();
      expect(triggerAutoAnalyse).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when draft is missing or owned by another user', async () => {
      draftFindFirst.mockResolvedValueOnce(null);

      await expect(service.publishDraft(2, 'draft_cuid_123')).rejects.toThrow(
        new NotFoundException('Draft not found'),
      );
      expect(prismaTransaction).not.toHaveBeenCalled();
      expect(triggerAutoAnalyse).not.toHaveBeenCalled();
    });

    it('throws NotFoundException if atomic delete inside transaction removes 0 rows', async () => {
      draftFindFirst.mockResolvedValueOnce(makeDraftRecord());
      txDraftDeleteMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.publishDraft(1, 'draft_cuid_123')).rejects.toThrow(
        new NotFoundException('Draft not found'),
      );
      expect(txResumeCreate).not.toHaveBeenCalled();
      expect(triggerAutoAnalyse).not.toHaveBeenCalled();
    });
  });

  describe('deleteDraft', () => {
    it('hard-deletes draft owned by user', async () => {
      draftDeleteMany.mockResolvedValueOnce({ count: 1 });

      await expect(service.deleteDraft(1, 'draft_cuid_123')).resolves.toBeUndefined();
      expect(draftDeleteMany).toHaveBeenCalledWith({
        where: { id: 'draft_cuid_123', userId: 1 },
      });
    });

    it('throws NotFoundException when deleteMany affects 0 rows', async () => {
      draftDeleteMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.deleteDraft(99, 'draft_cuid_123')).rejects.toThrow(
        new NotFoundException('Draft not found'),
      );
    });
  });

  describe('ResumeService.triggerAutoAnalyse delegation', () => {
    it('delegates triggerAutoAnalyse to autoAnalyse', async () => {
      const userFindUnique = jest.fn().mockResolvedValueOnce({ autoAnalyseResume: false });
      const prismaForResume = asStub<PrismaService>({
        user: { findUnique: userFindUnique },
      });
      const resumeService = new ResumeService(
        prismaForResume,
        {} as S3Service,
        {} as Queue<RenderQueueJobData, IRenderPreviewPdfResult | void>,
        {} as Queue<IAnalyzerJobData>,
        {} as IAppConfig,
        {} as AiQuotaService,
        { host: '127.0.0.1', port: 6379 },
      );

      const resume = makeResumeRecord({ id: 88, userId: 12 });
      await resumeService.triggerAutoAnalyse(12, resume);

      expect(userFindUnique).toHaveBeenCalledWith({
        where: { id: 12 },
        select: { autoAnalyseResume: true },
      });
    });
  });
});
