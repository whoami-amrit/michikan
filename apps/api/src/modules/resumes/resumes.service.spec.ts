import {
  RENDER_PDF_JOB_NAME,
  RENDER_PREVIEW_PDF_JOB_NAME,
  RENDER_QUEUE_NAME,
} from '@common/constants';
import type { IAppConfig } from '@config/app.config';
import {
  ConflictException,
  GatewayTimeoutException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { Resume, WorkerStatus } from 'db';
import hash from 'object-hash';
import type { IResumeJson } from 'shared';

import type { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { PrismaService } from '@/infra/database/prisma.service';
import type { S3Service } from '@/infra/storage/s3.service';

import type { IAnalyzerJobData } from './analysis/types';
import { ResumeService } from './resumes.service';
import type { IRenderPreviewPdfResult, RenderQueueJobData } from './types';

const mockQueueEventsWaitUntilReady = jest.fn<Promise<void>, []>();
const mockQueueEventsClose = jest.fn<Promise<void>, []>();
const mockQueueEventsConstructor = jest.fn<
  { waitUntilReady: jest.Mock; close: jest.Mock },
  [string, { connection: { host: string; port: number } }]
>(() => ({
  waitUntilReady: mockQueueEventsWaitUntilReady,
  close: mockQueueEventsClose,
}));

jest.mock('bullmq', () => ({
  QueueEvents: jest.fn((name: string, opts: { connection: { host: string; port: number } }) =>
    mockQueueEventsConstructor(name, opts),
  ),
}));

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

function makeResumeRecord(overrides: Partial<Resume> = {}): Resume {
  const now = new Date('2026-12-08T12:00:00.000Z');
  return {
    id: 10,
    userId: 7,
    name: 'Backend Resume',
    description: null,
    json: makeValidResumeJson(),
    jsonUpdatedAt: now,
    createdAt: now,
    updatedAt: now,
    analysisReport: null,
    analysisStatus: 'IDLE',
    analysisError: null,
    analysisAiRunId: null,
    ...overrides,
  };
}

describe('ResumeService', () => {
  let service: ResumeService;
  let resumeFindUnique: jest.Mock;
  let workerFindUnique: jest.Mock;
  let workerFindFirst: jest.Mock;
  let workerCreate: jest.Mock;
  let getObjectBuffer: jest.Mock;
  let getObjectSignedUrl: jest.Mock;
  let renderQueueAdd: jest.Mock;
  let appConfigMock: IAppConfig;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);

    mockQueueEventsWaitUntilReady.mockResolvedValue(undefined);
    mockQueueEventsClose.mockResolvedValue(undefined);

    resumeFindUnique = jest.fn();
    workerFindUnique = jest.fn();
    workerFindFirst = jest.fn();
    workerCreate = jest.fn();
    getObjectBuffer = jest.fn();
    getObjectSignedUrl = jest.fn();
    renderQueueAdd = jest.fn();

    appConfigMock = {
      env: 'production',
      port: 3000,
      jwtSecret: 'secret',
      renderOutputPath: '/tmp/renders',
      frontendUrl: 'http://localhost:5173',
      googleClientId: '',
      googleClientSecret: '',
      googleCallbackUrl: '',
      githubClientId: '',
      githubClientSecret: '',
      githubCallbackUrl: '',
    } as unknown as IAppConfig;

    const prismaMock = {
      resume: { findUnique: resumeFindUnique },
      resumeRenderWorker: {
        findUnique: workerFindUnique,
        findFirst: workerFindFirst,
        create: workerCreate,
      },
    } as unknown as PrismaService;

    const s3Mock = {
      getObjectBuffer,
      getObjectSignedUrl,
    } as unknown as S3Service;

    const renderQueueMock = {
      add: renderQueueAdd,
    } as unknown as Queue<RenderQueueJobData, IRenderPreviewPdfResult | void>;

    service = new ResumeService(
      prismaMock,
      s3Mock,
      renderQueueMock,
      {} as Queue<IAnalyzerJobData>,
      appConfigMock,
      {} as AiQuotaService,
      { host: '127.0.0.1', port: 6379 },
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('renderPreviewPdf and renderGuestPdf', () => {
    it('enqueues preview job, awaits QueueEvents readiness, decodes base64 PDF, and removes job', async () => {
      const json = makeValidResumeJson();
      const expectedBuffer = Buffer.from('%PDF-1.4\npreview content\n%%EOF');
      const callOrder: string[] = [];

      mockQueueEventsWaitUntilReady.mockImplementationOnce(() => {
        callOrder.push('waitUntilReady');
        return Promise.resolve();
      });

      const waitUntilFinished = jest.fn().mockImplementationOnce(() => {
        callOrder.push('waitUntilFinished');
        return Promise.resolve({ pdfBase64: expectedBuffer.toString('base64') });
      });
      const remove = jest.fn().mockImplementationOnce(() => {
        callOrder.push('remove');
        return Promise.resolve();
      });

      renderQueueAdd.mockImplementationOnce(() => {
        callOrder.push('renderQueue.add');
        return Promise.resolve({ waitUntilFinished, remove });
      });

      const result = await service.renderPreviewPdf(json);

      expect(mockQueueEventsConstructor).toHaveBeenCalledTimes(1);
      expect(mockQueueEventsConstructor).toHaveBeenCalledWith(RENDER_QUEUE_NAME, {
        connection: { host: '127.0.0.1', port: 6379 },
      });
      expect(renderQueueAdd).toHaveBeenCalledWith(
        RENDER_PREVIEW_PDF_JOB_NAME,
        { json },
        {
          attempts: 1,
          removeOnComplete: { age: 60 },
          removeOnFail: { age: 60 },
        },
      );
      expect(waitUntilFinished).toHaveBeenCalledWith(
        expect.objectContaining({
          waitUntilReady: mockQueueEventsWaitUntilReady,
          close: mockQueueEventsClose,
        }),
        45_000,
      );
      expect(remove).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual([
        'waitUntilReady',
        'renderQueue.add',
        'waitUntilFinished',
        'remove',
      ]);
      expect(result).toEqual(expectedBuffer);
    });

    it('routes renderGuestPdf through the same ephemeral render queue flow', async () => {
      const json = makeValidResumeJson();
      const expectedBuffer = Buffer.from('%PDF-1.4\nguest content\n%%EOF');
      const waitUntilFinished = jest.fn().mockResolvedValueOnce({
        pdfBase64: expectedBuffer.toString('base64'),
      });
      const remove = jest.fn().mockResolvedValueOnce(undefined);
      renderQueueAdd.mockResolvedValueOnce({ waitUntilFinished, remove });

      const result = await service.renderGuestPdf(json);

      expect(renderQueueAdd).toHaveBeenCalledWith(
        RENDER_PREVIEW_PDF_JOB_NAME,
        { json },
        {
          attempts: 1,
          removeOnComplete: { age: 60 },
          removeOnFail: { age: 60 },
        },
      );
      expect(waitUntilFinished).toHaveBeenCalledWith(expect.anything(), 45_000);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(result).toEqual(expectedBuffer);
    });

    it('reuses a single QueueEvents instance across multiple preview calls', async () => {
      const json = makeValidResumeJson();
      const waitUntilFinished = jest
        .fn()
        .mockResolvedValue({ pdfBase64: Buffer.from('pdf').toString('base64') });
      const remove = jest.fn().mockResolvedValue(undefined);
      renderQueueAdd.mockResolvedValue({ waitUntilFinished, remove });

      await service.renderPreviewPdf(json);
      await service.renderGuestPdf(json);

      expect(mockQueueEventsConstructor).toHaveBeenCalledTimes(1);
      expect(mockQueueEventsWaitUntilReady).toHaveBeenCalledTimes(2);
    });

    it('throws GatewayTimeoutException when waitUntilFinished times out and removes job', async () => {
      const json = makeValidResumeJson();
      const waitUntilFinished = jest
        .fn()
        .mockRejectedValueOnce(new Error('Job wait 123 timed out after 45000ms'));
      const remove = jest.fn().mockResolvedValueOnce(undefined);
      renderQueueAdd.mockResolvedValueOnce({ waitUntilFinished, remove });

      await expect(service.renderPreviewPdf(json)).rejects.toThrow(
        new GatewayTimeoutException('Resume rendering timed out. Please try again.'),
      );
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it('throws InternalServerErrorException when worker fails and removes job', async () => {
      const json = makeValidResumeJson();
      const waitUntilFinished = jest.fn().mockRejectedValueOnce(new Error('pdflatex exited 1'));
      const remove = jest.fn().mockResolvedValueOnce(undefined);
      renderQueueAdd.mockResolvedValueOnce({ waitUntilFinished, remove });

      await expect(service.renderPreviewPdf(json)).rejects.toThrow(
        new InternalServerErrorException('Failed to render resume PDF'),
      );
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it('throws InternalServerErrorException when worker returns an invalid or empty result', async () => {
      const json = makeValidResumeJson();
      const waitUntilFinished = jest.fn().mockResolvedValueOnce({ pdfBase64: '' });
      const remove = jest.fn().mockRejectedValueOnce(new Error('remove failed'));
      renderQueueAdd.mockResolvedValueOnce({ waitUntilFinished, remove });

      await expect(service.renderPreviewPdf(json)).rejects.toThrow(
        new InternalServerErrorException('Failed to render resume PDF'),
      );
      expect(remove).toHaveBeenCalledTimes(1);
    });
  });

  describe('onModuleDestroy', () => {
    it('closes created QueueEvents on module destroy', async () => {
      const json = makeValidResumeJson();
      const waitUntilFinished = jest
        .fn()
        .mockResolvedValueOnce({ pdfBase64: Buffer.from('pdf').toString('base64') });
      const remove = jest.fn().mockResolvedValueOnce(undefined);
      renderQueueAdd.mockResolvedValueOnce({ waitUntilFinished, remove });

      await service.renderPreviewPdf(json);
      await service.onModuleDestroy();
      await service.onModuleDestroy();

      expect(mockQueueEventsClose).toHaveBeenCalledTimes(1);
    });

    it('does nothing when QueueEvents was never created', async () => {
      await service.onModuleDestroy();

      expect(mockQueueEventsClose).not.toHaveBeenCalled();
    });
  });

  describe('getRenderedPdfBuffer', () => {
    it('returns buffer and resumeName when job is COMPLETED with storageKey', async () => {
      const pdfBuffer = Buffer.from('%PDF-1.4\nstored pdf');
      workerFindUnique.mockResolvedValueOnce({
        id: 21,
        userId: 7,
        resumeId: 10,
        status: WorkerStatus.COMPLETED,
        sourceHash: 'abc',
        storageKey: 'resume-21.pdf',
        createdAt: new Date(),
        updatedAt: new Date(),
        resume: { name: 'Senior Backend Resume' },
      });
      getObjectBuffer.mockResolvedValueOnce(pdfBuffer);

      const result = await service.getRenderedPdfBuffer(21, 7);

      expect(workerFindUnique).toHaveBeenCalledWith({
        where: { id: 21, userId: 7 },
        include: { resume: { select: { name: true } } },
      });
      expect(getObjectBuffer).toHaveBeenCalledWith('resume-21.pdf');
      expect(result).toEqual({
        buffer: pdfBuffer,
        resumeName: 'Senior Backend Resume',
      });
    });

    it('throws NotFoundException when render job does not exist', async () => {
      workerFindUnique.mockResolvedValueOnce(null);

      await expect(service.getRenderedPdfBuffer(999, 7)).rejects.toThrow(
        new NotFoundException('Render job not found'),
      );
      expect(getObjectBuffer).not.toHaveBeenCalled();
    });

    it('throws ConflictException when render job is IN_PROGRESS', async () => {
      workerFindUnique.mockResolvedValueOnce({
        id: 22,
        userId: 7,
        resumeId: 10,
        status: WorkerStatus.IN_PROGRESS,
        sourceHash: 'abc',
        storageKey: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        resume: { name: 'Senior Backend Resume' },
      });

      await expect(service.getRenderedPdfBuffer(22, 7)).rejects.toThrow(
        new ConflictException('Rendered PDF is not ready yet'),
      );
      expect(getObjectBuffer).not.toHaveBeenCalled();
    });

    it('throws ConflictException when render job is FAILED', async () => {
      workerFindUnique.mockResolvedValueOnce({
        id: 23,
        userId: 7,
        resumeId: 10,
        status: WorkerStatus.FAILED,
        sourceHash: 'abc',
        storageKey: 'resume-23.pdf',
        createdAt: new Date(),
        updatedAt: new Date(),
        resume: { name: 'Senior Backend Resume' },
      });

      await expect(service.getRenderedPdfBuffer(23, 7)).rejects.toThrow(
        new ConflictException('Rendered PDF is not ready yet'),
      );
      expect(getObjectBuffer).not.toHaveBeenCalled();
    });

    it('throws ConflictException when render job is COMPLETED without storageKey', async () => {
      workerFindUnique.mockResolvedValueOnce({
        id: 24,
        userId: 7,
        resumeId: 10,
        status: WorkerStatus.COMPLETED,
        sourceHash: 'abc',
        storageKey: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        resume: { name: 'Senior Backend Resume' },
      });

      await expect(service.getRenderedPdfBuffer(24, 7)).rejects.toThrow(
        new ConflictException('Rendered PDF is not ready yet'),
      );
      expect(getObjectBuffer).not.toHaveBeenCalled();
    });
  });

  describe('renderPdf and checkPreviousSuccessRenderJob', () => {
    it('queries the latest completed render job ordered by createdAt desc and re-serves signed attachment url', async () => {
      const resume = makeResumeRecord();
      const sourceHash = hash(resume.json);
      resumeFindUnique.mockResolvedValueOnce(resume);
      workerFindFirst.mockResolvedValueOnce({
        id: 51,
        resumeId: resume.id,
        userId: 7,
        status: WorkerStatus.COMPLETED,
        sourceHash,
        storageKey: 'resume-51.pdf',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      getObjectSignedUrl.mockResolvedValueOnce('https://s3.example.com/resume-51.pdf');

      const result = await service.renderPdf(resume.id, 7);

      expect(workerFindFirst).toHaveBeenCalledWith({
        where: {
          resumeId: resume.id,
          userId: 7,
          status: 'COMPLETED',
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(getObjectSignedUrl).toHaveBeenCalledWith(
        'resume-51.pdf',
        'attachment',
        undefined,
        'application/pdf',
      );
      expect(workerCreate).not.toHaveBeenCalled();
      expect(renderQueueAdd).not.toHaveBeenCalled();
      expect(result).toEqual({
        workerId: 51,
        status: WorkerStatus.COMPLETED,
        downloadUrl: 'https://s3.example.com/resume-51.pdf',
      });
    });

    it('enqueues a new render worker job when the latest completed job has a stale sourceHash', async () => {
      const resume = makeResumeRecord();
      resumeFindUnique.mockResolvedValueOnce(resume);
      workerFindFirst.mockResolvedValueOnce({
        id: 50,
        resumeId: resume.id,
        userId: 7,
        status: WorkerStatus.COMPLETED,
        sourceHash: 'stale-hash',
        storageKey: 'resume-50.pdf',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      workerCreate.mockResolvedValueOnce({
        id: 52,
        status: WorkerStatus.IN_PROGRESS,
      });
      renderQueueAdd.mockResolvedValueOnce({});

      const result = await service.renderPdf(resume.id, 7);

      expect(workerFindFirst).toHaveBeenCalledWith({
        where: {
          resumeId: resume.id,
          userId: 7,
          status: 'COMPLETED',
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(renderQueueAdd).toHaveBeenCalledWith(RENDER_PDF_JOB_NAME, { workerId: 52 });
      expect(result).toEqual({
        workerId: 52,
        status: WorkerStatus.IN_PROGRESS,
      });
    });

    it('passes attachment disposition and application/pdf content type in getRenderStatus', async () => {
      const now = new Date('2026-12-08T12:00:00.000Z');
      workerFindUnique.mockResolvedValueOnce({
        id: 60,
        userId: 7,
        resumeId: 10,
        status: WorkerStatus.COMPLETED,
        sourceHash: 'abc',
        storageKey: 'resume-60.pdf',
        createdAt: now,
        updatedAt: now,
      });
      getObjectSignedUrl.mockResolvedValueOnce('https://s3.example.com/resume-60.pdf');

      const result = await service.getRenderStatus(60, 7);

      expect(getObjectSignedUrl).toHaveBeenCalledWith(
        'resume-60.pdf',
        'attachment',
        undefined,
        'application/pdf',
      );
      expect(result.downloadUrl).toBe('https://s3.example.com/resume-60.pdf');
    });
  });
});
