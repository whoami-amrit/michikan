import { GUEST_RESUME_ANALYZER_JOB_NAME, PUBLIC_ACCESS_TAG } from '@common/constants';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import type { IAppConfig } from '@config/app.config';
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import { ResumeAnalysisError, ResumeAnalysisStatus } from 'db';
import { ZodValidationPipe } from 'nestjs-zod';
import type { IGuestAnalysisConfigResponse, IGuestAnalysisResponse, IResumeJson } from 'shared';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AiFatalError } from '@/infra/ai/ai.errors';
import type { AiService } from '@/infra/ai/ai.service';
import type { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { PrismaService } from '@/infra/database/prisma.service';

import { AnalyzerService } from './analysis/analyzer.processor';
import { GuestAnalysisService } from './analysis/guest-analysis.service';
import { GuestAnalysisStore } from './analysis/guest-analysis.store';
import type { IAnalyzerJobData, IGuestResumeAnalyzerJobData } from './analysis/types';
import { ResumeController } from './resumes.controller';
import { ResumeService } from './resumes.service';

const GUEST_ANALYSIS_UNGATED_WINDOW_MS = 48 * 60 * 60 * 1000;
const GUEST_ANALYSIS_RATE_LIMIT = 5;
const GUEST_ANALYSIS_RATE_WINDOW_SECONDS = 24 * 60 * 60;
const GUEST_ANALYSIS_JOB_TTL_SECONDS = 15 * 60;
const GUEST_ANALYSIS_UNGATED_UNTIL_KEY = 'guest-analysis:ungated-until';

function asStub<T>(value: unknown): T {
  return value as T;
}

function makeValidResumeJson(): IResumeJson {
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
        highlights: 'Built resume preview pipeline',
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
    set: jest.fn((key: string, value: string, ...args: (string | number)[]) => {
      if (args.includes('NX') && kv.has(key)) {
        return Promise.resolve(null);
      }

      kv.set(key, value);
      const exIndex = args.indexOf('EX');
      if (exIndex >= 0 && typeof args[exIndex + 1] === 'number') {
        ttls.set(key, args[exIndex + 1] as number);
      }
      return Promise.resolve('OK');
    }),
    del: jest.fn((key: string) => {
      const existed = kv.delete(key);
      ttls.delete(key);
      return Promise.resolve(existed ? 1 : 0);
    }),
  };
}

describe('GuestAnalysisStore', () => {
  it('initializes the 48-hour timer once via NX and preserves it across subsequent calls', async () => {
    const redis = createFakeRedisClient();
    const queue = asStub<Queue<IAnalyzerJobData>>({ client: Promise.resolve(redis) });
    const store = new GuestAnalysisStore(queue);

    const startMs = Date.parse('2026-12-15T14:00:00.000Z');
    const first = await store.getOrInitializeUngatedUntil(startMs);
    expect(first).toBe(new Date(startMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS).toISOString());
    expect(redis.set).toHaveBeenCalledWith(GUEST_ANALYSIS_UNGATED_UNTIL_KEY, first, 'NX');

    const laterMs = startMs + 6 * 60 * 60 * 1000;
    const second = await store.getOrInitializeUngatedUntil(laterMs);
    expect(second).toBe(first);
  });

  it('enforces per-IP rate limits with 24h TTL and refunds cleanly', async () => {
    const redis = createFakeRedisClient();
    const queue = asStub<Queue<IAnalyzerJobData>>({ client: Promise.resolve(redis) });
    const store = new GuestAnalysisStore(queue);

    for (let i = 0; i < GUEST_ANALYSIS_RATE_LIMIT; i += 1) {
      await expect(store.reserveRateLimit('203.0.113.10')).resolves.toBeUndefined();
    }

    expect(redis.expire).toHaveBeenCalledWith(
      expect.stringMatching(/^guest-analysis:rate:[a-f0-9]{64}$/),
      GUEST_ANALYSIS_RATE_WINDOW_SECONDS,
    );

    await expect(store.reserveRateLimit('203.0.113.10')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      message: 'Guest analysis limit reached. Create a free account for 10 daily AI analysis runs.',
    });

    await store.releaseRateLimit('203.0.113.10');
    await expect(store.reserveRateLimit('203.0.113.10')).resolves.toBeUndefined();
  });

  it('stores, updates, validates, and deletes ephemeral job records', async () => {
    const redis = createFakeRedisClient();
    const queue = asStub<Queue<IAnalyzerJobData>>({ client: Promise.resolve(redis) });
    const store = new GuestAnalysisStore(queue);

    expect(await store.getJob('short')).toBeNull();

    const record: IGuestAnalysisResponse = {
      jobId: 'valid_guest_analysis_token_1234',
      status: ResumeAnalysisStatus.QUEUED,
      report: null,
      analysisError: null,
    };

    await store.setJob(record);
    expect(redis.set).toHaveBeenCalledWith(
      'guest-analysis:job:valid_guest_analysis_token_1234',
      JSON.stringify(record),
      'EX',
      GUEST_ANALYSIS_JOB_TTL_SECONDS,
    );

    expect(await store.getJob(record.jobId)).toEqual(record);

    const updated = await store.updateJob(record.jobId, {
      status: ResumeAnalysisStatus.GENERATING,
    });
    expect(updated).toBe(true);
    expect((await store.getJob(record.jobId))?.status).toBe(ResumeAnalysisStatus.GENERATING);

    await store.deleteJob(record.jobId);
    expect(await store.getJob(record.jobId)).toBeNull();
  });
});

describe('GuestAnalysisService', () => {
  let service: GuestAnalysisService;
  let queueAdd: jest.Mock;
  let store: GuestAnalysisStore;
  let redis: ReturnType<typeof createFakeRedisClient>;
  let appCfg: IAppConfig;

  const createService = (overrides: Partial<IAppConfig> = {}) => {
    appCfg = {
      jwtSecret: 'test-secret-that-is-at-least-32-chars',
      renderOutputPath: '/tmp/test',
      logLevel: 'info',
      env: 'test',
      hostname: 'localhost:5252',
      port: '5252',
      ...overrides,
    };

    const queue = asStub<Queue<IAnalyzerJobData>>({
      add: queueAdd,
      client: Promise.resolve(redis),
    });

    store = new GuestAnalysisStore(queue);
    service = new GuestAnalysisService(queue, store, appCfg);
    return service;
  };

  beforeEach(() => {
    redis = createFakeRedisClient();
    queueAdd = jest.fn().mockResolvedValue({ id: 'bull-guest-analysis-1' });
    createService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('starts ungated for 48 hours and automatically re-enables gating once 48 hours elapse', async () => {
    const startMs = Date.parse('2026-12-15T14:00:00.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(startMs);

    await service.onModuleInit();

    const duringWindow = await service.getConfig(startMs + 47 * 60 * 60 * 1000);
    expect(duringWindow).toEqual({
      enabled: true,
      ungatedUntil: new Date(startMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS).toISOString(),
    });

    const atExpiry = await service.getConfig(startMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS);
    expect(atExpiry).toEqual({
      enabled: false,
      ungatedUntil: new Date(startMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS).toISOString(),
    });
  });

  it('supports explicit disabled override and ISO timestamp override via config', async () => {
    createService({ guestAiAnalysisUngatedUntil: 'disabled' });
    expect(await service.getConfig()).toEqual({ enabled: false, ungatedUntil: null });

    const fixedUntil = '2026-12-20T00:00:00.000Z';
    createService({ guestAiAnalysisUngatedUntil: fixedUntil });
    expect(await service.getConfig(Date.parse('2026-12-19T23:59:59.000Z'))).toEqual({
      enabled: true,
      ungatedUntil: fixedUntil,
    });
    expect(await service.getConfig(Date.parse('2026-12-20T00:00:00.000Z'))).toEqual({
      enabled: false,
      ungatedUntil: fixedUntil,
    });
  });

  it('rejects startAnalysis with ForbiddenException after 48 hours without consuming rate limit', async () => {
    const startMs = Date.parse('2026-12-15T14:00:00.000Z');
    await store.getOrInitializeUngatedUntil(startMs);

    jest.spyOn(Date, 'now').mockReturnValue(startMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS + 1000);

    await expect(service.startAnalysis('198.51.100.7', makeValidResumeJson())).rejects.toThrow(
      ForbiddenException,
    );

    expect(redis.incr).not.toHaveBeenCalled();
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('saves QUEUED state and enqueues guest analysis job within the 48-hour window', async () => {
    const json = makeValidResumeJson();
    const result = await service.startAnalysis('198.51.100.8', json);

    expect(result.status).toBe(ResumeAnalysisStatus.QUEUED);
    expect(result.report).toBeNull();
    expect(result.analysisError).toBeNull();
    expect(queueAdd).toHaveBeenCalledWith(
      GUEST_RESUME_ANALYZER_JOB_NAME,
      {
        type: GUEST_RESUME_ANALYZER_JOB_NAME,
        jobId: result.jobId,
        json,
        clientIp: '198.51.100.8',
      },
      {
        attempts: 2,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );

    const fetched = await service.getAnalysis(result.jobId);
    expect(fetched).toEqual(result);
  });

  it('compensates rate limit and Redis state when enqueue fails', async () => {
    queueAdd.mockRejectedValueOnce(new Error('Valkey unavailable'));

    await expect(service.startAnalysis('198.51.100.9', makeValidResumeJson())).rejects.toThrow(
      'Valkey unavailable',
    );

    expect(redis.decr).toHaveBeenCalledTimes(1);
    expect(redis.del).toHaveBeenCalledWith(expect.stringMatching(/^guest-analysis:job:/));
  });

  it('throws NotFoundException when guest analysis job does not exist', async () => {
    await expect(service.getAnalysis('nonexistent_guest_analysis_12345')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ResumeController guest analysis endpoints', () => {
  let app: INestApplication<App>;
  let getConfig: jest.Mock;
  let startAnalysis: jest.Mock;
  let getAnalysis: jest.Mock;

  beforeEach(async () => {
    getConfig = jest.fn();
    startAnalysis = jest.fn();
    getAnalysis = jest.fn();

    const moduleRef = await Test.createTestingModule({
      controllers: [ResumeController],
      providers: [
        { provide: ResumeService, useValue: {} },
        {
          provide: GuestAnalysisService,
          useValue: {
            getConfig,
            startAnalysis,
            getAnalysis,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ZodValidationPipe());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('marks guest analysis endpoints as @Public()', () => {
    const reflector = new Reflector();
    const configHandler = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'getGuestAnalysisConfig',
    )?.value as ((...args: never[]) => unknown) | undefined;
    const postHandler = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'startGuestAnalysis',
    )?.value as ((...args: never[]) => unknown) | undefined;
    const getHandler = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'getGuestAnalysis',
    )?.value as ((...args: never[]) => unknown) | undefined;

    expect(typeof configHandler).toBe('function');
    expect(typeof postHandler).toBe('function');
    expect(typeof getHandler).toBe('function');
    expect(reflector.get<boolean>(PUBLIC_ACCESS_TAG, configHandler!)).toBe(true);
    expect(reflector.get<boolean>(PUBLIC_ACCESS_TAG, postHandler!)).toBe(true);
    expect(reflector.get<boolean>(PUBLIC_ACCESS_TAG, getHandler!)).toBe(true);
  });

  it('GET /resumes/guest/analysis/config returns window config without colliding with :jobId', async () => {
    const cfg: IGuestAnalysisConfigResponse = {
      enabled: true,
      ungatedUntil: '2026-12-17T14:00:00.000Z',
    };
    getConfig.mockResolvedValueOnce(cfg);

    const res = await request(app.getHttpServer())
      .get('/resumes/guest/analysis/config')
      .expect(200);

    expect(res.body).toEqual(cfg);
    expect(getAnalysis).not.toHaveBeenCalled();
  });

  it('POST /resumes/guest/analysis validates payload, forwards CF-Connecting-IP, and returns 202', async () => {
    await request(app.getHttpServer())
      .post('/resumes/guest/analysis')
      .send({ json: { personalInfo: { name: 'Incomplete' } } })
      .expect(400);

    expect(startAnalysis).not.toHaveBeenCalled();

    const queued: IGuestAnalysisResponse = {
      jobId: 'guest_analysis_token_12345678',
      status: ResumeAnalysisStatus.QUEUED,
      report: null,
      analysisError: null,
    };
    startAnalysis.mockResolvedValueOnce(queued);

    const json = makeValidResumeJson();
    const res = await request(app.getHttpServer())
      .post('/resumes/guest/analysis')
      .set('cf-connecting-ip', '203.0.113.55')
      .send({ json })
      .expect(202);

    expect(startAnalysis).toHaveBeenCalledWith(
      '203.0.113.55',
      expect.objectContaining({ summary: 'Backend engineer' }),
    );
    expect(res.body).toEqual(queued);
  });

  it('POST /resumes/guest/analysis propagates 403 when window ended and 429 when rate limited', async () => {
    const json = makeValidResumeJson();

    startAnalysis.mockRejectedValueOnce(
      new ForbiddenException('Guest AI analysis window has ended.'),
    );
    const forbiddenRes = await request(app.getHttpServer())
      .post('/resumes/guest/analysis')
      .send({ json })
      .expect(403);
    expect(forbiddenRes.status).toBe(403);

    startAnalysis.mockRejectedValueOnce(
      new HttpException('Guest analysis limit reached.', HttpStatus.TOO_MANY_REQUESTS),
    );
    const rateLimitedRes = await request(app.getHttpServer())
      .post('/resumes/guest/analysis')
      .send({ json })
      .expect(429);
    expect(rateLimitedRes.status).toBe(429);
  });

  it('GET /resumes/guest/analysis/:jobId returns job state and 404 when missing', async () => {
    const done: IGuestAnalysisResponse = {
      jobId: 'guest_analysis_token_12345678',
      status: ResumeAnalysisStatus.DONE,
      report: {
        score: 92,
        resumeJsonUpdatedAt: '2026-12-15T14:00:00.000Z',
        analysedAt: '2026-12-15T14:00:05.000Z',
        idMap: {},
        findings: [],
      },
      analysisError: null,
    };
    getAnalysis.mockResolvedValueOnce(done);

    const res = await request(app.getHttpServer())
      .get('/resumes/guest/analysis/guest_analysis_token_12345678')
      .expect(200);

    expect(res.body).toEqual(done);

    getAnalysis.mockRejectedValueOnce(new NotFoundException('Analysis job not found or expired'));
    await request(app.getHttpServer())
      .get('/resumes/guest/analysis/missing_analysis_token_123456')
      .expect(404);
  });
});

describe('AnalyzerService guest analysis', () => {
  let processor: AnalyzerService;
  let generateJson: jest.Mock;
  let store: GuestAnalysisStore;
  let redis: ReturnType<typeof createFakeRedisClient>;

  beforeEach(() => {
    redis = createFakeRedisClient();
    generateJson = jest.fn();

    const queue = asStub<Queue<IAnalyzerJobData>>({ client: Promise.resolve(redis) });
    store = new GuestAnalysisStore(queue);

    processor = new AnalyzerService(
      asStub<AiService>({ generateJson }),
      {} as PrismaService,
      {} as AiQuotaService,
      store,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('analyses guest resume into Redis DONE state with combined AI and lint findings', async () => {
    const jobId = 'guest_analysis_worker_token_123';
    await store.setJob({
      jobId,
      status: ResumeAnalysisStatus.QUEUED,
      report: null,
      analysisError: null,
    });

    generateJson.mockResolvedValueOnce({
      data: {
        feedback: [
          {
            section_id: 'E1.1',
            issue: 'NO_RESULT',
            fix: 'Add the measurable outcome of building the preview pipeline.',
          },
        ],
      },
      usage: {
        generationId: 'gen-guest-1',
        promptTokens: 120,
        cachedTokens: 0,
        completionTokens: 40,
        cost: 0.0005,
      },
    });

    const job = asStub<Job<IGuestResumeAnalyzerJobData>>({
      name: GUEST_RESUME_ANALYZER_JOB_NAME,
      data: {
        type: GUEST_RESUME_ANALYZER_JOB_NAME,
        jobId,
        json: makeValidResumeJson(),
        clientIp: '198.51.100.20',
      },
      opts: { attempts: 2 },
      attemptsMade: 1,
    });

    await processor.process(job);

    const updated = await store.getJob(jobId);
    expect(updated?.status).toBe(ResumeAnalysisStatus.DONE);
    expect(updated?.analysisError).toBeNull();
    expect(updated?.report).not.toBeNull();
    expect(updated?.report?.findings.some((finding) => finding.issue === 'NO_RESULT')).toBe(true);
    expect(updated?.report?.score).toBeLessThan(100);
  });

  it('marks guest analysis job FAILED and refunds rate limit on final failure', async () => {
    const jobId = 'guest_analysis_failed_token_123';
    await store.reserveRateLimit('198.51.100.21');
    await store.setJob({
      jobId,
      status: ResumeAnalysisStatus.GENERATING,
      report: null,
      analysisError: null,
    });

    const job = asStub<Job<IGuestResumeAnalyzerJobData>>({
      name: GUEST_RESUME_ANALYZER_JOB_NAME,
      data: {
        type: GUEST_RESUME_ANALYZER_JOB_NAME,
        jobId,
        json: makeValidResumeJson(),
        clientIp: '198.51.100.21',
      },
      opts: { attempts: 2 },
      attemptsMade: 1,
    });

    const fatalError = new UnrecoverableError('Provider down');
    fatalError.cause = new AiFatalError('Credits exhausted', 'credits');

    await processor.onFailed(job, fatalError);

    const updated = await store.getJob(jobId);
    expect(updated?.status).toBe(ResumeAnalysisStatus.FAILED);
    expect(updated?.analysisError).toBe(ResumeAnalysisError.PROVIDER_UNAVAILABLE);
    expect(redis.decr).toHaveBeenCalledTimes(1);
  });
});
