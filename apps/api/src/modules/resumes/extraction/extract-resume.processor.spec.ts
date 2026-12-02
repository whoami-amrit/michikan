import { CLEANUP_EXPIRED_DRAFTS_JOB_NAME, EXTRACT_RESUME_JOB_NAME } from '@common/constants';
import type { IAIConfig } from '@config/ai.config';
import { Logger } from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import { AiRunStatus, ResumeExtractionError, ResumeExtractionStatus } from 'db';
import type { IDraftResumeJson, IExtractionWarning, IUnclassifiedBlock } from 'shared';

import { AiFatalError, AiRetryableError } from '@/infra/ai/ai.errors';
import type { AiService, IAiUsage, IGenerateJsonArgs } from '@/infra/ai/ai.service';
import type { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { PrismaService } from '@/infra/database/prisma.service';
import type { S3Service } from '@/infra/storage/s3.service';

import { CleanupExpiredDraftsScheduler } from './cleanup-expired-drafts.scheduler';
import type { IDocxContent } from './docx-extractor';
import {
  ExtractResumeProcessor,
  RESUME_EXTRACTION_MAX_TOKENS,
  RESUME_EXTRACTION_MODEL,
  RESUME_EXTRACTION_TIMEOUT_MS,
} from './extract-resume.processor';
import { InvalidResumeFileError } from './file-validator';
import type { IPdfMetadata } from './pdf-helper';
import {
  RESUME_EXTRACTION_SYSTEM_PROMPT,
  RESUME_EXTRACTION_USER_INSTRUCTIONS,
} from './resume-extraction.prompt';
import {
  type RawLlmResumeExtraction,
  RawLlmResumeExtractionSchema,
  RESUME_EXTRACTION_JSON_SCHEMA,
  RESUME_EXTRACTION_SCHEMA_NAME,
} from './resume-extraction.zod';
import * as resumeNormalizer from './resume-normalizer';
import type { IExtractResumeJobData } from './types';

const mockExtractPdfMetadata = jest.fn<Promise<IPdfMetadata>, [Buffer]>();
const mockExtractDocxContent = jest.fn<Promise<IDocxContent>, [Buffer]>();

jest.mock('./pdf-helper', () => ({
  extractPdfMetadata: (buffer: Buffer) => mockExtractPdfMetadata(buffer),
}));

jest.mock('./docx-extractor', () => ({
  extractDocxContent: (buffer: Buffer) => mockExtractDocxContent(buffer),
}));

function makeRawExtraction(
  overrides: Partial<RawLlmResumeExtraction> = {},
): RawLlmResumeExtraction {
  return {
    suggestedDocumentName: 'Jane Doe - Backend Engineer',
    personalInfo: {
      name: 'Jane Doe',
      email: 'jane@example.com',
      github: 'github.com/janedoe',
      portfolio: 'https://janedoe.dev',
      phone: '+1 555-010-2000',
    },
    summary: 'Backend engineer building distributed systems.',
    skills: [{ category: 'Languages', skills: 'TypeScript, Go, SQL' }],
    experience: [
      {
        title: 'Senior Engineer',
        company: 'Acme Corp',
        location: 'Remote',
        startDateRaw: 'Jan 2022',
        endDateRaw: 'Present',
        highlights: ['• Built scalable job queues'],
      },
    ],
    projects: [
      {
        title: 'Resume Parser',
        url: 'https://github.com/janedoe/resume-parser',
        technologies: 'TypeScript, NestJS',
        highlights: ['- Extracted structured resume fields'],
      },
    ],
    education: [
      {
        institution: 'State University',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDateRaw: 'May 2020',
        specialRemark: 'Magna Cum Laude',
      },
    ],
    unclassifiedSections: [
      {
        title: 'Certifications',
        category: 'certifications',
        rawText: 'AWS Certified Solutions Architect',
      },
    ],
    ...overrides,
  };
}

function makeUsage(overrides: Partial<IAiUsage> = {}): IAiUsage {
  return {
    generationId: 'gen-ocr-123',
    promptTokens: 1200,
    cachedTokens: 400,
    completionTokens: 350,
    cost: 0.0042,
    latencyMs: 950,
    ...overrides,
  };
}

function makeExtractJob(
  dataOverrides: Partial<IExtractResumeJobData> = {},
  jobOverrides: Partial<{
    name: string;
    attemptsMade: number;
    opts: { attempts?: number };
  }> = {},
): Job<IExtractResumeJobData> {
  return {
    name: jobOverrides.name ?? EXTRACT_RESUME_JOB_NAME,
    attemptsMade: jobOverrides.attemptsMade ?? 1,
    opts: jobOverrides.opts ?? { attempts: 2 },
    data: {
      draftId: 'draft_123',
      userId: 7,
      aiRunId: 55,
      s3Key: 'extract-tmp/7/draft_123',
      mimeType: 'application/pdf',
      originalFilename: 'jane-resume.pdf',
      ...dataOverrides,
    },
  } as unknown as Job<IExtractResumeJobData>;
}

async function captureRejectedError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error('Expected promise to reject');
}

interface ITxDraftUpdateCallArg {
  where: { id: string; extractionAiRunId: number };
  data: {
    extractionStatus: ResumeExtractionStatus;
    extractionError: ResumeExtractionError | null;
    name: string;
    json: IDraftResumeJson;
    unclassified: IUnclassifiedBlock[];
    warnings: IExtractionWarning[];
  };
}

describe('ExtractResumeProcessor & CleanupExpiredDraftsScheduler', () => {
  let processor: ExtractResumeProcessor;

  let generateJson: jest.Mock<
    Promise<{ data: RawLlmResumeExtraction; usage: IAiUsage }>,
    [IGenerateJsonArgs<RawLlmResumeExtraction>]
  >;
  let aiRunFindUnique: jest.Mock;
  let resumeDraftFindUnique: jest.Mock;
  let resumeDraftUpdateMany: jest.Mock;
  let resumeDraftDeleteMany: jest.Mock;
  let txResumeDraftUpdateMany: jest.Mock<Promise<{ count: number }>, [ITxDraftUpdateCallArg]>;
  let prismaTransaction: jest.Mock;
  let txMarker: {
    resumeDraft: {
      updateMany: jest.Mock<Promise<{ count: number }>, [ITxDraftUpdateCallArg]>;
    };
  };
  let settleSucceeded: jest.Mock;
  let settleFailed: jest.Mock;
  let getObjectBuffer: jest.Mock;
  let deleteObject: jest.Mock;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    mockExtractPdfMetadata.mockReset();
    mockExtractDocxContent.mockReset();

    generateJson = jest.fn<
      Promise<{ data: RawLlmResumeExtraction; usage: IAiUsage }>,
      [IGenerateJsonArgs<RawLlmResumeExtraction>]
    >();
    aiRunFindUnique = jest.fn().mockResolvedValue({
      id: 55,
      userId: 7,
      status: AiRunStatus.RESERVED,
    });
    resumeDraftFindUnique = jest.fn().mockResolvedValue({
      id: 'draft_123',
      userId: 7,
      extractionAiRunId: 55,
    });
    resumeDraftUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    resumeDraftDeleteMany = jest.fn().mockResolvedValue({ count: 3 });
    txResumeDraftUpdateMany = jest
      .fn<Promise<{ count: number }>, [ITxDraftUpdateCallArg]>()
      .mockResolvedValue({ count: 1 });
    txMarker = {
      resumeDraft: {
        updateMany: txResumeDraftUpdateMany,
      },
    };
    prismaTransaction = jest.fn((work: (tx: typeof txMarker) => Promise<unknown>) =>
      work(txMarker),
    );

    settleSucceeded = jest.fn().mockResolvedValue(undefined);
    settleFailed = jest.fn().mockResolvedValue(undefined);
    getObjectBuffer = jest.fn();
    deleteObject = jest.fn().mockResolvedValue(undefined);

    const aiServiceMock = {
      generateJson,
    } as unknown as AiService;

    const prismaMock = {
      aiRun: { findUnique: aiRunFindUnique },
      resumeDraft: {
        findUnique: resumeDraftFindUnique,
        updateMany: resumeDraftUpdateMany,
        deleteMany: resumeDraftDeleteMany,
      },
      $transaction: prismaTransaction,
    } as unknown as PrismaService;

    const aiQuotaMock = {
      settleSucceeded,
      settleFailed,
    } as unknown as AiQuotaService;

    const s3Mock = {
      getObjectBuffer,
      deleteObject,
    } as unknown as S3Service;

    const aiCfg: IAIConfig = {
      openRouterApiKey: 'test-default-key',
      openRouterOcrApiKey: 'test-ocr-key',
    };

    processor = new ExtractResumeProcessor(aiServiceMock, prismaMock, aiQuotaMock, s3Mock, aiCfg);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('happy paths', () => {
    it('processes PDF extraction with native plugin, harvested links, transactional settlement, and S3 cleanup', async () => {
      const pdfBuffer = Buffer.from('%PDF-1.4\nfake-pdf-content');
      const raw = makeRawExtraction();
      const usage = makeUsage();

      getObjectBuffer.mockResolvedValueOnce(pdfBuffer);
      mockExtractPdfMetadata.mockResolvedValueOnce({
        pageCount: 2,
        harvestedLinks: ['https://github.com/janedoe', 'mailto:jane@example.com'],
        textLayer: 'Jane Doe Backend engineer distributed systems Acme Corp TypeScript',
      });
      generateJson.mockResolvedValueOnce({ data: raw, usage });

      const job = makeExtractJob({
        mimeType: 'application/pdf',
        originalFilename: 'jane-resume.pdf',
      });

      await processor.process(job);

      expect(resumeDraftUpdateMany).toHaveBeenCalledWith({
        where: { id: 'draft_123', extractionAiRunId: 55 },
        data: {
          extractionStatus: ResumeExtractionStatus.PROCESSING,
          extractionError: null,
        },
      });
      expect(getObjectBuffer).toHaveBeenCalledWith('extract-tmp/7/draft_123');
      expect(mockExtractPdfMetadata).toHaveBeenCalledWith(pdfBuffer);

      expect(generateJson).toHaveBeenCalledWith({
        apiKey: 'test-ocr-key',
        model: RESUME_EXTRACTION_MODEL,
        reasoning: { effort: 'none' },
        temperature: null,
        timeoutMs: RESUME_EXTRACTION_TIMEOUT_MS,
        maxTokens: RESUME_EXTRACTION_MAX_TOKENS,
        system: RESUME_EXTRACTION_SYSTEM_PROMPT,
        user: [
          {
            type: 'file',
            file: {
              filename: 'jane-resume.pdf',
              file_data: `data:application/pdf;base64,${pdfBuffer.toString('base64')}`,
            },
          },
          {
            type: 'text',
            text:
              RESUME_EXTRACTION_USER_INSTRUCTIONS +
              '\n\n[HARVESTED_LINKS]\nhttps://github.com/janedoe\nmailto:jane@example.com',
          },
        ],
        schemaName: RESUME_EXTRACTION_SCHEMA_NAME,
        jsonSchema: RESUME_EXTRACTION_JSON_SCHEMA,
        zodSchema: RawLlmResumeExtractionSchema,
        plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }],
      });
      expect(RESUME_EXTRACTION_MODEL).toBe('openai/gpt-6-luna');
      expect(RESUME_EXTRACTION_TIMEOUT_MS).toBe(45_000);
      expect(RESUME_EXTRACTION_MAX_TOKENS).toBe(4_096);

      expect(txResumeDraftUpdateMany).toHaveBeenCalledTimes(1);
      const doneCall = txResumeDraftUpdateMany.mock.calls[0]?.[0];
      expect(doneCall?.where).toEqual({ id: 'draft_123', extractionAiRunId: 55 });
      expect(doneCall?.data).toMatchObject({
        extractionStatus: ResumeExtractionStatus.DONE,
        extractionError: null,
        name: 'Jane Doe - Backend Engineer',
        warnings: [],
      });
      expect(doneCall?.data.json.personalInfo).toMatchObject({
        name: 'Jane Doe',
        github: 'https://github.com/janedoe',
      });
      expect(doneCall?.data.json.experience).toEqual([
        expect.objectContaining({
          isCurrentRole: true,
          startDate: '2022-01-15',
          highlights: 'Built scalable job queues',
        }),
      ]);
      expect(doneCall?.data.unclassified).toEqual([
        expect.objectContaining({
          suggestedTitle: 'Certifications',
          category: 'certifications',
          rawText: 'AWS Certified Solutions Architect',
        }),
      ]);
      expect(settleSucceeded).toHaveBeenCalledWith(55, usage, txMarker);
      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
    });

    it('processes DOCX extraction without plugins and forwards sourceTextForRecall to normalizer', async () => {
      const docxBuffer = Buffer.from('PK\x03\x04fake-docx');
      const combinedText =
        'Jane Doe Backend Engineer\nUnextractedSectionAlpha UnextractedSectionBeta ' +
        'UnextractedSectionGamma UnextractedSectionDelta';
      const raw = makeRawExtraction();
      const usage = makeUsage();
      const normalizerSpy = jest.spyOn(resumeNormalizer, 'normalizeExtractedResume');

      getObjectBuffer.mockResolvedValueOnce(docxBuffer);
      mockExtractDocxContent.mockResolvedValueOnce({
        text: combinedText,
        harvestedLinks: ['https://janedoe.dev'],
      });
      generateJson.mockResolvedValueOnce({ data: raw, usage });

      const job = makeExtractJob({
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        originalFilename: 'jane-resume.docx',
      });

      await processor.process(job);

      expect(mockExtractDocxContent).toHaveBeenCalledWith(docxBuffer);
      expect(generateJson).toHaveBeenCalledTimes(1);

      const generateArgs = generateJson.mock.calls[0]?.[0];
      expect(generateArgs).toBeDefined();
      expect(generateArgs?.plugins).toBeUndefined();
      expect(generateArgs && 'plugins' in generateArgs).toBe(false);
      expect(generateArgs?.user).toEqual([
        {
          type: 'text',
          text: `${combinedText}\n\n[HARVESTED_LINKS]\nhttps://janedoe.dev`,
        },
      ]);

      expect(normalizerSpy).toHaveBeenCalledWith(raw, {
        sourceFilename: 'jane-resume.docx',
        sourceTextForRecall: combinedText,
      });

      const doneCall = txResumeDraftUpdateMany.mock.calls[0]?.[0];
      expect(doneCall?.data.warnings).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PARTIAL_OCR_LOW_CONFIDENCE' })]),
      );
      expect(settleSucceeded).toHaveBeenCalledWith(55, usage, txMarker);
      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
    });

    it.each([
      { mimeType: 'image/png' as const, filename: 'resume-scan.png' },
      { mimeType: 'image/jpeg' as const, filename: 'resume-photo.jpg' },
    ])(
      'processes $mimeType extraction with image_url part, no plugins, and sourceTextForRecall=null',
      async ({ mimeType, filename }) => {
        const imageBuffer = Buffer.from('fake-image-bytes');
        const raw = makeRawExtraction();
        const usage = makeUsage();
        const normalizerSpy = jest.spyOn(resumeNormalizer, 'normalizeExtractedResume');

        getObjectBuffer.mockResolvedValueOnce(imageBuffer);
        generateJson.mockResolvedValueOnce({ data: raw, usage });

        const job = makeExtractJob({
          mimeType,
          originalFilename: filename,
        });

        await processor.process(job);

        expect(mockExtractPdfMetadata).not.toHaveBeenCalled();
        expect(mockExtractDocxContent).not.toHaveBeenCalled();

        const generateArgs = generateJson.mock.calls[0]?.[0];
        expect(generateArgs).toBeDefined();
        expect(generateArgs?.plugins).toBeUndefined();
        expect(generateArgs && 'plugins' in generateArgs).toBe(false);
        expect(generateArgs?.user).toEqual([
          {
            type: 'image_url',
            image_url: {
              url: `data:${mimeType};base64,${imageBuffer.toString('base64')}`,
            },
          },
          {
            type: 'text',
            text: RESUME_EXTRACTION_USER_INSTRUCTIONS,
          },
        ]);

        expect(normalizerSpy).toHaveBeenCalledWith(raw, {
          sourceFilename: filename,
          sourceTextForRecall: null,
        });
        const doneCall = txResumeDraftUpdateMany.mock.calls[0]?.[0];
        expect(doneCall?.where).toEqual({ id: 'draft_123', extractionAiRunId: 55 });
        expect(doneCall?.data.extractionStatus).toBe(ResumeExtractionStatus.DONE);
        expect(doneCall?.data.warnings).toEqual([]);
        expect(settleSucceeded).toHaveBeenCalledWith(55, usage, txMarker);
        expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
      },
    );

    it('swallows S3 delete errors after a successful extraction transaction', async () => {
      getObjectBuffer.mockResolvedValueOnce(Buffer.from('png'));
      generateJson.mockResolvedValueOnce({
        data: makeRawExtraction(),
        usage: makeUsage(),
      });
      deleteObject.mockRejectedValueOnce(new Error('S3 delete timeout'));

      const job = makeExtractJob({
        mimeType: 'image/png',
        originalFilename: 'resume.png',
      });

      await expect(processor.process(job)).resolves.toBeUndefined();
      expect(settleSucceeded).toHaveBeenCalledTimes(1);
    });
  });

  describe('idempotency and precondition guards', () => {
    it('skips duplicate job when AiRun is already SUCCEEDED', async () => {
      aiRunFindUnique.mockResolvedValueOnce({
        id: 55,
        userId: 7,
        status: AiRunStatus.SUCCEEDED,
      });

      await processor.process(makeExtractJob());

      expect(resumeDraftFindUnique).not.toHaveBeenCalled();
      expect(resumeDraftUpdateMany).not.toHaveBeenCalled();
      expect(getObjectBuffer).not.toHaveBeenCalled();
      expect(generateJson).not.toHaveBeenCalled();
      expect(settleSucceeded).not.toHaveBeenCalled();
      expect(deleteObject).not.toHaveBeenCalled();
    });

    it('throws UnrecoverableError when aiRunId is missing, AiRun is missing/not RESERVED, or ResumeDraft is missing', async () => {
      await expect(
        processor.process(makeExtractJob({ aiRunId: undefined as unknown as number })),
      ).rejects.toThrow(UnrecoverableError);

      aiRunFindUnique.mockResolvedValueOnce(null);
      await expect(processor.process(makeExtractJob())).rejects.toThrow(UnrecoverableError);

      aiRunFindUnique.mockResolvedValueOnce({
        id: 55,
        userId: 7,
        status: AiRunStatus.FAILED,
      });
      await expect(processor.process(makeExtractJob())).rejects.toThrow(UnrecoverableError);

      resumeDraftFindUnique.mockResolvedValueOnce(null);
      await expect(processor.process(makeExtractJob())).rejects.toThrow(UnrecoverableError);
    });

    it('throws UnrecoverableError when draft ownership guard fails on PROCESSING or DONE update', async () => {
      resumeDraftUpdateMany.mockResolvedValueOnce({ count: 0 });
      await expect(processor.process(makeExtractJob())).rejects.toThrow(UnrecoverableError);
      expect(getObjectBuffer).not.toHaveBeenCalled();

      getObjectBuffer.mockResolvedValueOnce(Buffer.from('png'));
      generateJson.mockResolvedValueOnce({
        data: makeRawExtraction(),
        usage: makeUsage(),
      });
      txResumeDraftUpdateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        processor.process(makeExtractJob({ mimeType: 'image/png', originalFilename: 'r.png' })),
      ).rejects.toThrow(UnrecoverableError);
      expect(settleSucceeded).not.toHaveBeenCalled();
    });

    it('throws UnrecoverableError for unknown job names', async () => {
      await expect(processor.process(makeExtractJob({}, { name: 'unknown-job' }))).rejects.toThrow(
        UnrecoverableError,
      );
    });
  });

  describe('retryable vs final failures and onFailed lifecycle', () => {
    it('rethrows AiRetryableError directly and keeps S3 object on non-final attempt 1', async () => {
      const retryableErr = new AiRetryableError('Rate limited', 'provider', 'gen-retry-1');
      getObjectBuffer.mockResolvedValueOnce(Buffer.from('png'));
      generateJson.mockRejectedValueOnce(retryableErr);

      const job = makeExtractJob(
        { mimeType: 'image/png', originalFilename: 'resume.png' },
        { attemptsMade: 1, opts: { attempts: 2 } },
      );

      const thrown = await captureRejectedError(processor.process(job));
      expect(thrown).toBe(retryableErr);
      expect(thrown).not.toBeInstanceOf(UnrecoverableError);

      await processor.onFailed(job, retryableErr);

      expect(deleteObject).not.toHaveBeenCalled();
      expect(settleFailed).not.toHaveBeenCalled();
      expect(resumeDraftUpdateMany).toHaveBeenCalledTimes(1);
    });

    it('deletes S3 object, settles AiRun with generationId, and marks PROVIDER_UNAVAILABLE on final retryable provider failure', async () => {
      const finalRetryErr = new AiRetryableError('Upstream 503', 'provider', 'gen-1');
      const job = makeExtractJob({}, { attemptsMade: 2, opts: { attempts: 2 } });

      await processor.onFailed(job, finalRetryErr);

      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
      expect(settleFailed).toHaveBeenCalledWith(55, 'gen-1');
      expect(resumeDraftUpdateMany).toHaveBeenCalledWith({
        where: { id: 'draft_123', extractionAiRunId: 55 },
        data: {
          extractionStatus: ResumeExtractionStatus.FAILED,
          extractionError: ResumeExtractionError.PROVIDER_UNAVAILABLE,
        },
      });
    });

    it('maps final retryable output error to INTERNAL', async () => {
      const outputErr = new AiRetryableError('Malformed JSON', 'output', 'gen-out');
      const job = makeExtractJob({}, { attemptsMade: 2, opts: { attempts: 2 } });

      await processor.onFailed(job, outputErr);

      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
      expect(settleFailed).toHaveBeenCalledWith(55, 'gen-out');
      expect(resumeDraftUpdateMany).toHaveBeenCalledWith({
        where: { id: 'draft_123', extractionAiRunId: 55 },
        data: {
          extractionStatus: ResumeExtractionStatus.FAILED,
          extractionError: ResumeExtractionError.INTERNAL,
        },
      });
    });

    it('wraps InvalidResumeFileError in UnrecoverableError with cause and marks draft INVALID_FILE', async () => {
      const invalidFileError = new InvalidResumeFileError('PDF exceeds 5 pages');
      getObjectBuffer.mockResolvedValueOnce(Buffer.from('%PDF-1.4'));
      mockExtractPdfMetadata.mockRejectedValueOnce(invalidFileError);

      const job = makeExtractJob({}, { attemptsMade: 1, opts: { attempts: 2 } });
      const thrown = await captureRejectedError(processor.process(job));

      expect(thrown).toBeInstanceOf(UnrecoverableError);
      expect((thrown as UnrecoverableError).message).toBe('PDF exceeds 5 pages');
      expect((thrown as UnrecoverableError).cause).toBe(invalidFileError);

      await processor.onFailed(job, thrown as Error);

      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
      expect(settleFailed).toHaveBeenCalledWith(55, undefined);
      expect(resumeDraftUpdateMany).toHaveBeenLastCalledWith({
        where: { id: 'draft_123', extractionAiRunId: 55 },
        data: {
          extractionStatus: ResumeExtractionStatus.FAILED,
          extractionError: ResumeExtractionError.INVALID_FILE,
        },
      });
    });

    it.each([
      {
        reason: 'client' as const,
        generationId: 'gen-client',
        expectedError: ResumeExtractionError.INTERNAL,
      },
      {
        reason: 'content_filter' as const,
        generationId: 'gen-filter',
        expectedError: ResumeExtractionError.INTERNAL,
      },
      {
        reason: 'credits' as const,
        generationId: 'gen-credits',
        expectedError: ResumeExtractionError.PROVIDER_UNAVAILABLE,
      },
    ])(
      'wraps AiFatalError ($reason) in UnrecoverableError with cause and maps to $expectedError',
      async ({ reason, generationId, expectedError }) => {
        const fatalErr = new AiFatalError(`Fatal ${reason}`, reason, generationId);
        getObjectBuffer.mockResolvedValueOnce(Buffer.from('png'));
        generateJson.mockRejectedValueOnce(fatalErr);

        const job = makeExtractJob(
          { mimeType: 'image/png', originalFilename: 'resume.png' },
          { attemptsMade: 1, opts: { attempts: 2 } },
        );
        const thrown = await captureRejectedError(processor.process(job));

        expect(thrown).toBeInstanceOf(UnrecoverableError);
        expect((thrown as UnrecoverableError).message).toBe(`Fatal ${reason}`);
        expect((thrown as UnrecoverableError).cause).toBe(fatalErr);

        await processor.onFailed(job, thrown as Error);

        expect(deleteObject).toHaveBeenCalledWith('extract-tmp/7/draft_123');
        expect(settleFailed).toHaveBeenCalledWith(55, generationId);
        expect(resumeDraftUpdateMany).toHaveBeenLastCalledWith({
          where: { id: 'draft_123', extractionAiRunId: 55 },
          data: {
            extractionStatus: ResumeExtractionStatus.FAILED,
            extractionError: expectedError,
          },
        });
      },
    );

    it('continues best-effort settlement and FAILED update even when S3 delete rejects in onFailed', async () => {
      deleteObject.mockRejectedValueOnce(new Error('S3 error'));
      const job = makeExtractJob({}, { attemptsMade: 2, opts: { attempts: 2 } });

      await expect(
        processor.onFailed(job, new Error('Unexpected worker crash')),
      ).resolves.toBeUndefined();

      expect(settleFailed).toHaveBeenCalledWith(55, undefined);
      expect(resumeDraftUpdateMany).toHaveBeenCalledWith({
        where: { id: 'draft_123', extractionAiRunId: 55 },
        data: {
          extractionStatus: ResumeExtractionStatus.FAILED,
          extractionError: ResumeExtractionError.INTERNAL,
        },
      });
    });

    it('ignores undefined jobs and non-extraction jobs in onFailed', async () => {
      await processor.onFailed(undefined, new Error('boom'));
      await processor.onFailed(
        makeExtractJob({}, { name: CLEANUP_EXPIRED_DRAFTS_JOB_NAME }),
        new Error('cleanup boom'),
      );

      expect(deleteObject).not.toHaveBeenCalled();
      expect(settleFailed).not.toHaveBeenCalled();
      expect(resumeDraftUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('CLEANUP_EXPIRED_DRAFTS_JOB_NAME & CleanupExpiredDraftsScheduler', () => {
    it('deletes expired drafts when processing CLEANUP_EXPIRED_DRAFTS_JOB_NAME', async () => {
      const cleanupJob = {
        name: CLEANUP_EXPIRED_DRAFTS_JOB_NAME,
        data: {},
      } as unknown as Job<IExtractResumeJobData>;

      await processor.process(cleanupJob);

      expect(resumeDraftDeleteMany).toHaveBeenCalledWith({
        where: { expiresAt: { lte: expect.any(Date) as Date } },
      });
      expect(getObjectBuffer).not.toHaveBeenCalled();
      expect(generateJson).not.toHaveBeenCalled();
    });

    it('registers daily cleanup scheduler on module init', async () => {
      const upsertJobScheduler = jest.fn().mockResolvedValue({});
      const queueMock = {
        upsertJobScheduler,
      } as unknown as Queue;

      const scheduler = new CleanupExpiredDraftsScheduler(queueMock);
      await scheduler.onModuleInit();

      expect(upsertJobScheduler).toHaveBeenCalledWith(
        'cleanup-expired-drafts-daily',
        { pattern: '0 3 * * *' },
        { name: CLEANUP_EXPIRED_DRAFTS_JOB_NAME },
      );
    });
  });
});
