import { EXTRACT_GUEST_RESUME_JOB_NAME, PUBLIC_ACCESS_TAG } from '@common/constants';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import type { IAIConfig } from '@config/ai.config';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import { ResumeExtractionError, ResumeExtractionStatus } from 'db';
import type { IGuestExtractResumeResponse } from 'shared';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AiFatalError } from '@/infra/ai/ai.errors';
import type { AiService } from '@/infra/ai/ai.service';
import type { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { PrismaService } from '@/infra/database/prisma.service';
import type { S3Service } from '@/infra/storage/s3.service';

import { ExtractResumeProcessor } from './extraction/extract-resume.processor';
import { GuestExtractionService } from './extraction/guest-extraction.service';
import { GuestExtractionStore } from './extraction/guest-extraction.store';
import { type IPdfDocumentProxy, setPdfJsLoaderForTesting } from './extraction/pdf-helper';
import type { ExtractQueueJobData, IExtractGuestResumeJobData } from './extraction/types';
import { ResumeController } from './resumes.controller';
import { ResumeService } from './resumes.service';

const GUEST_EXTRACT_RATE_LIMIT = 3;
const GUEST_EXTRACT_RATE_WINDOW_SECONDS = 24 * 60 * 60;
const GUEST_EXTRACT_JOB_TTL_SECONDS = 15 * 60;

function asStub<T>(value: unknown): T {
  return value as T;
}

const SAMPLE_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

function makeMulterFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  const buffer = overrides.buffer ?? SAMPLE_PDF_BUFFER;
  return {
    fieldname: 'file',
    originalname: 'alex-resume.pdf',
    encoding: '7bit',
    mimetype: 'application/pdf',
    size: buffer.length,
    buffer,
    stream: asStub<Express.Multer.File['stream']>(undefined),
    destination: '',
    filename: '',
    path: '',
    ...overrides,
  };
}

function configureMockPdfPages(numPages: number): void {
  const doc: IPdfDocumentProxy = {
    numPages,
    getPage: jest.fn().mockResolvedValue({
      getAnnotations: jest.fn().mockResolvedValue([]),
      getTextContent: jest.fn().mockResolvedValue({ items: [] }),
      cleanup: jest.fn(),
    }),
    destroy: jest.fn().mockResolvedValue(undefined),
  };

  setPdfJsLoaderForTesting(() =>
    Promise.resolve({
      getDocument: () => ({
        promise: Promise.resolve(doc),
        destroy: jest.fn().mockResolvedValue(undefined),
      }),
    }),
  );
}

function createFakeRedisClient() {
  const kv = new Map<string, string>();
  const ttls = new Map<string, number>();

  return {
    kv,
    ttls,
    incr: jest.fn((key: string) => {
      const next = Number(kv.get(key) ?? '0') + 1;
      kv.set(key, String(next));
      return Promise.resolve(next);
    }),
    decr: jest.fn((key: string) => {
      const next = Number(kv.get(key) ?? '0') - 1;
      kv.set(key, String(next));
      return Promise.resolve(next);
    }),
    expire: jest.fn((key: string, seconds: number) => {
      ttls.set(key, seconds);
      return Promise.resolve(1);
    }),
    ttl: jest.fn((key: string) => Promise.resolve(ttls.get(key) ?? -1)),
    get: jest.fn((key: string) => Promise.resolve(kv.get(key) ?? null)),
    set: jest.fn((key: string, value: string, _mode: string, seconds: number) => {
      kv.set(key, value);
      ttls.set(key, seconds);
      return Promise.resolve('OK');
    }),
    del: jest.fn((key: string) => {
      const existed = kv.delete(key);
      ttls.delete(key);
      return Promise.resolve(existed ? 1 : 0);
    }),
  };
}

describe('GuestExtractionStore', () => {
  it('enforces per-IP rate limits with 24h TTL and refunds cleanly', async () => {
    const redis = createFakeRedisClient();
    const queue = asStub<Queue<ExtractQueueJobData>>({ client: Promise.resolve(redis) });
    const store = new GuestExtractionStore(queue);

    for (let i = 0; i < GUEST_EXTRACT_RATE_LIMIT; i += 1) {
      await expect(store.reserveRateLimit('203.0.113.10')).resolves.toBeUndefined();
    }

    expect(redis.expire).toHaveBeenCalledWith(
      expect.stringMatching(/^guest-extract:rate:[a-f0-9]{64}$/),
      GUEST_EXTRACT_RATE_WINDOW_SECONDS,
    );

    await expect(store.reserveRateLimit('203.0.113.10')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      message: 'Guest import limit reached. Create a free account for 12 daily resume uploads.',
    });

    await store.releaseRateLimit('203.0.113.10');
    await expect(store.reserveRateLimit('203.0.113.10')).resolves.toBeUndefined();
  });

  it('stores, updates, validates, and deletes ephemeral job records', async () => {
    const redis = createFakeRedisClient();
    const queue = asStub<Queue<ExtractQueueJobData>>({ client: Promise.resolve(redis) });
    const store = new GuestExtractionStore(queue);

    expect(await store.getJob('short')).toBeNull();

    const record: IGuestExtractResumeResponse = {
      jobId: 'valid_guest_job_token_123456',
      status: ResumeExtractionStatus.QUEUED,
      name: 'alex-resume',
      json: {},
      unclassified: null,
      warnings: null,
      extractionError: null,
      sourceFilename: 'alex-resume.pdf',
    };

    await store.setJob(record);
    expect(redis.set).toHaveBeenCalledWith(
      'guest-extract:job:valid_guest_job_token_123456',
      JSON.stringify(record),
      'EX',
      GUEST_EXTRACT_JOB_TTL_SECONDS,
    );

    expect(await store.getJob(record.jobId)).toEqual(record);

    const updated = await store.updateJob(record.jobId, {
      status: ResumeExtractionStatus.PROCESSING,
    });
    expect(updated).toBe(true);
    expect((await store.getJob(record.jobId))?.status).toBe(ResumeExtractionStatus.PROCESSING);

    await store.deleteJob(record.jobId);
    expect(await store.getJob(record.jobId)).toBeNull();
  });
});

describe('GuestExtractionService', () => {
  let service: GuestExtractionService;
  let uploadBuffer: jest.Mock;
  let deleteObject: jest.Mock;
  let queueAdd: jest.Mock;
  let store: GuestExtractionStore;
  let redis: ReturnType<typeof createFakeRedisClient>;

  beforeEach(() => {
    configureMockPdfPages(1);
    redis = createFakeRedisClient();
    uploadBuffer = jest.fn().mockResolvedValue(undefined);
    deleteObject = jest.fn().mockResolvedValue(undefined);
    queueAdd = jest.fn().mockResolvedValue({ id: 'bull-guest-1' });

    const queue = asStub<Queue<ExtractQueueJobData>>({
      add: queueAdd,
      client: Promise.resolve(redis),
    });

    store = new GuestExtractionStore(queue);
    service = new GuestExtractionService(
      asStub<S3Service>({ uploadBuffer, deleteObject }),
      queue,
      store,
    );
  });

  afterEach(() => {
    setPdfJsLoaderForTesting(null);
    jest.restoreAllMocks();
  });

  it('validates file fail-fast without consuming guest rate limit', async () => {
    await expect(
      service.startExtraction('198.51.100.7', makeMulterFile({ buffer: Buffer.from('not a pdf') })),
    ).rejects.toThrow(BadRequestException);

    expect(redis.incr).not.toHaveBeenCalled();
    expect(uploadBuffer).not.toHaveBeenCalled();
  });

  it('stages file in S3, saves QUEUED state, and enqueues guest extraction job', async () => {
    const result = await service.startExtraction('198.51.100.8', makeMulterFile());

    expect(result.status).toBe(ResumeExtractionStatus.QUEUED);
    expect(result.name).toBe('alex-resume');
    expect(result.sourceFilename).toBe('alex-resume.pdf');
    expect(uploadBuffer).toHaveBeenCalledWith(
      `guest-extract-tmp/${result.jobId}`,
      SAMPLE_PDF_BUFFER,
      'application/pdf',
    );
    expect(queueAdd).toHaveBeenCalledWith(
      EXTRACT_GUEST_RESUME_JOB_NAME,
      {
        jobId: result.jobId,
        s3Key: `guest-extract-tmp/${result.jobId}`,
        mimeType: 'application/pdf',
        originalFilename: 'alex-resume.pdf',
        clientIp: '198.51.100.8',
      },
      {
        attempts: 2,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );

    const fetched = await service.getExtraction(result.jobId);
    expect(fetched).toEqual(result);
  });

  it('compensates rate limit, S3, and Redis state when enqueue fails', async () => {
    queueAdd.mockRejectedValueOnce(new Error('Valkey unavailable'));

    await expect(service.startExtraction('198.51.100.9', makeMulterFile())).rejects.toThrow(
      'Valkey unavailable',
    );

    expect(redis.decr).toHaveBeenCalledTimes(1);
    expect(deleteObject).toHaveBeenCalledWith(expect.stringMatching(/^guest-extract-tmp\//));
    expect(redis.del).toHaveBeenCalledWith(expect.stringMatching(/^guest-extract:job:/));
  });

  it('throws NotFoundException when guest extraction job does not exist', async () => {
    await expect(service.getExtraction('nonexistent_guest_job_id_123456')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ResumeController guest extraction endpoints', () => {
  let app: INestApplication<App>;
  let startExtraction: jest.Mock;
  let getExtraction: jest.Mock;

  beforeEach(async () => {
    startExtraction = jest.fn();
    getExtraction = jest.fn();

    const moduleRef = await Test.createTestingModule({
      controllers: [ResumeController],
      providers: [
        { provide: ResumeService, useValue: {} },
        {
          provide: GuestExtractionService,
          useValue: {
            startExtraction,
            getExtraction,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('marks POST /resumes/guest/extract and GET /resumes/guest/extract/:jobId as @Public()', () => {
    const reflector = new Reflector();
    const postHandler = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'extractGuestResume',
    )?.value as ((...args: never[]) => unknown) | undefined;
    const getHandler = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'getGuestExtraction',
    )?.value as ((...args: never[]) => unknown) | undefined;

    expect(typeof postHandler).toBe('function');
    expect(typeof getHandler).toBe('function');
    expect(reflector.get<boolean>(PUBLIC_ACCESS_TAG, postHandler!)).toBe(true);
    expect(reflector.get<boolean>(PUBLIC_ACCESS_TAG, getHandler!)).toBe(true);
  });

  it('POST /resumes/guest/extract forwards CF-Connecting-IP and file and returns 202', async () => {
    const queued: IGuestExtractResumeResponse = {
      jobId: 'guest_job_token_1234567890',
      status: ResumeExtractionStatus.QUEUED,
      name: 'resume',
      json: {},
      unclassified: null,
      warnings: null,
      extractionError: null,
      sourceFilename: 'resume.pdf',
    };
    startExtraction.mockResolvedValueOnce(queued);

    const res = await request(app.getHttpServer())
      .post('/resumes/guest/extract')
      .set('cf-connecting-ip', '203.0.113.55')
      .attach('file', SAMPLE_PDF_BUFFER, 'resume.pdf')
      .expect(202);

    expect(startExtraction).toHaveBeenCalledWith(
      '203.0.113.55',
      expect.objectContaining({ originalname: 'resume.pdf' }),
    );
    expect(res.body).toEqual(queued);
  });

  it('POST /resumes/guest/extract returns 429 when guest rate limit is exceeded', async () => {
    startExtraction.mockRejectedValueOnce(
      new HttpException('Guest import limit reached.', HttpStatus.TOO_MANY_REQUESTS),
    );

    const res = await request(app.getHttpServer())
      .post('/resumes/guest/extract')
      .attach('file', SAMPLE_PDF_BUFFER, 'resume.pdf')
      .expect(429);
    expect(res.status).toBe(429);
  });

  it('GET /resumes/guest/extract/:jobId returns job state and 404 when missing', async () => {
    const done: IGuestExtractResumeResponse = {
      jobId: 'guest_job_token_1234567890',
      status: ResumeExtractionStatus.DONE,
      name: 'Jane Doe',
      json: { personalInfo: { name: 'Jane Doe' } },
      unclassified: [],
      warnings: [],
      extractionError: null,
      sourceFilename: 'resume.pdf',
    };
    getExtraction.mockResolvedValueOnce(done);

    const res = await request(app.getHttpServer())
      .get('/resumes/guest/extract/guest_job_token_1234567890')
      .expect(200);

    expect(res.body).toEqual(done);

    getExtraction.mockRejectedValueOnce(
      new NotFoundException('Extraction job not found or expired'),
    );
    await request(app.getHttpServer())
      .get('/resumes/guest/extract/missing_job_token_1234567890')
      .expect(404);
  });
});

describe('ExtractResumeProcessor guest extraction', () => {
  let processor: ExtractResumeProcessor;
  let generateJson: jest.Mock;
  let getObjectBuffer: jest.Mock;
  let deleteObject: jest.Mock;
  let store: GuestExtractionStore;
  let redis: ReturnType<typeof createFakeRedisClient>;

  beforeEach(() => {
    configureMockPdfPages(1);
    redis = createFakeRedisClient();
    generateJson = jest.fn();
    getObjectBuffer = jest.fn().mockResolvedValue(SAMPLE_PDF_BUFFER);
    deleteObject = jest.fn().mockResolvedValue(undefined);

    const queue = asStub<Queue<ExtractQueueJobData>>({ client: Promise.resolve(redis) });
    store = new GuestExtractionStore(queue);

    const aiCfg: IAIConfig = {
      openRouterApiKey: 'test-key',
      openRouterOcrApiKey: 'test-ocr-key',
    };

    processor = new ExtractResumeProcessor(
      asStub<AiService>({ generateJson }),
      {} as PrismaService,
      {} as AiQuotaService,
      asStub<S3Service>({ getObjectBuffer, deleteObject }),
      aiCfg,
      store,
    );
  });

  afterEach(() => {
    setPdfJsLoaderForTesting(null);
    jest.restoreAllMocks();
  });

  it('extracts guest resume into Redis DONE state and deletes temp S3 object', async () => {
    const jobId = 'guest_worker_job_token_12345';
    await store.setJob({
      jobId,
      status: ResumeExtractionStatus.QUEUED,
      name: 'alex-resume',
      json: {},
      unclassified: null,
      warnings: null,
      extractionError: null,
      sourceFilename: 'alex-resume.pdf',
    });

    generateJson.mockResolvedValueOnce({
      data: {
        suggestedDocumentName: 'Alex Rivera - Staff Engineer',
        personalInfo: {
          name: 'Alex Rivera',
          email: 'alex@example.com',
          github: '',
          portfolio: '',
          phone: '',
        },
        summary: 'Staff engineer.',
        skills: [{ category: 'Languages', skills: 'TypeScript, Go' }],
        experience: [],
        projects: [],
        education: [],
        unclassifiedSections: [],
      },
      usage: {
        generationId: 'gen-1',
        promptTokens: 100,
        cachedTokens: 0,
        completionTokens: 50,
        cost: 0.001,
      },
    });

    const job = asStub<Job<IExtractGuestResumeJobData>>({
      name: EXTRACT_GUEST_RESUME_JOB_NAME,
      data: {
        jobId,
        s3Key: `guest-extract-tmp/${jobId}`,
        mimeType: 'application/pdf',
        originalFilename: 'alex-resume.pdf',
        clientIp: '198.51.100.20',
      },
      opts: { attempts: 2 },
      attemptsMade: 1,
    });

    await processor.process(job);

    const updated = await store.getJob(jobId);
    expect(updated?.status).toBe(ResumeExtractionStatus.DONE);
    expect(updated?.name).toBe('Alex Rivera - Staff Engineer');
    expect(updated?.json.personalInfo?.name).toBe('Alex Rivera');
    expect(deleteObject).toHaveBeenCalledWith(`guest-extract-tmp/${jobId}`);
  });

  it('marks guest job FAILED, deletes S3 object, and refunds rate limit on final failure', async () => {
    const jobId = 'guest_worker_failed_token_123';
    await store.reserveRateLimit('198.51.100.21');
    await store.setJob({
      jobId,
      status: ResumeExtractionStatus.PROCESSING,
      name: 'alex-resume',
      json: {},
      unclassified: null,
      warnings: null,
      extractionError: null,
      sourceFilename: 'alex-resume.pdf',
    });

    const job = asStub<Job<IExtractGuestResumeJobData>>({
      name: EXTRACT_GUEST_RESUME_JOB_NAME,
      data: {
        jobId,
        s3Key: `guest-extract-tmp/${jobId}`,
        mimeType: 'application/pdf',
        originalFilename: 'alex-resume.pdf',
        clientIp: '198.51.100.21',
      },
      opts: { attempts: 2 },
      attemptsMade: 1,
    });

    const fatalError = new UnrecoverableError('Provider down');
    fatalError.cause = new AiFatalError('Credits exhausted', 'credits');

    await processor.onFailed(job, fatalError);

    const updated = await store.getJob(jobId);
    expect(updated?.status).toBe(ResumeExtractionStatus.FAILED);
    expect(updated?.extractionError).toBe(ResumeExtractionError.PROVIDER_UNAVAILABLE);
    expect(deleteObject).toHaveBeenCalledWith(`guest-extract-tmp/${jobId}`);
    expect(redis.decr).toHaveBeenCalledTimes(1);
  });
});
