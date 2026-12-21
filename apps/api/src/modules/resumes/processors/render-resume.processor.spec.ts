import { RENDER_PDF_JOB_NAME, RENDER_PREVIEW_PDF_JOB_NAME } from '@common/constants';
import type { IAppConfig } from '@config/app.config';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import type { IResumeJson } from 'shared';

import type { PrismaService } from '@/infra/database/prisma.service';
import type { S3Service } from '@/infra/storage/s3.service';

import type { RenderQueueJobData } from '../types';
import * as compileLatex from './compile-latex';
import { RenderResumeProcessor } from './render-resume.processor';

function asStub<T>(value: unknown): T {
  return value as T;
}

const mockCompileResumePdfToFile = jest.fn<
  Promise<{ texFilePath: string; pdfFilePath: string }>,
  [string, IResumeJson]
>();
const mockCompileResumePdfBuffer = jest.fn<Promise<Buffer>, [string, IResumeJson]>();
const mockMkdirSync = jest.fn<string | undefined, [string, { recursive?: boolean }?]>();
const mockFsOpen = jest.fn<Promise<{ createReadStream: () => unknown }>, [string]>();
const mockFsRm = jest.fn<Promise<void>, [string, { recursive?: boolean; force?: boolean }?]>();

jest.mock('fs', () => ({
  mkdirSync: (targetPath: string, options?: { recursive?: boolean }) =>
    mockMkdirSync(targetPath, options),
}));

jest.mock('fs/promises', () => ({
  open: (targetPath: string) => mockFsOpen(targetPath),
  rm: (targetPath: string, options?: { recursive?: boolean; force?: boolean }) =>
    mockFsRm(targetPath, options),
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

describe('RenderResumeProcessor', () => {
  let processor: RenderResumeProcessor;
  let workerFindUnique: jest.Mock;
  let workerUpdate: jest.Mock;
  let uploadFile: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);

    jest
      .spyOn(compileLatex, 'compileResumePdfToFile')
      .mockImplementation((workDir, json) => mockCompileResumePdfToFile(workDir, json));
    jest
      .spyOn(compileLatex, 'compileResumePdfBuffer')
      .mockImplementation((renderOutputPath, json) =>
        mockCompileResumePdfBuffer(renderOutputPath, json),
      );

    workerFindUnique = jest.fn();
    workerUpdate = jest.fn().mockResolvedValue(undefined);
    uploadFile = jest.fn().mockResolvedValue({ bucket: 'test-bucket', key: 'resume.pdf' });

    const prismaMock = asStub<PrismaService>({
      resumeRenderWorker: {
        findUnique: workerFindUnique,
        update: workerUpdate,
      },
    });

    const s3Mock = asStub<S3Service>({
      uploadFile,
    });

    const appConfigMock = asStub<IAppConfig>({
      env: 'production',
      renderOutputPath: '/tmp/render-output',
    });

    processor = new RenderResumeProcessor(prismaMock, s3Mock, appConfigMock);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('compiles preview PDF buffer and returns base64 result for RENDER_PREVIEW_PDF_JOB_NAME', async () => {
    const json = makeValidResumeJson();
    const pdfBuffer = Buffer.from('%PDF-1.4\npreview bytes');
    mockCompileResumePdfBuffer.mockResolvedValueOnce(pdfBuffer);

    const job = asStub<Job<RenderQueueJobData>>({
      name: RENDER_PREVIEW_PDF_JOB_NAME,
      data: { json },
    });

    const result = await processor.process(job);

    expect(mockCompileResumePdfBuffer).toHaveBeenCalledWith('/tmp/render-output', json);
    expect(workerUpdate).not.toHaveBeenCalled();
    expect(uploadFile).not.toHaveBeenCalled();
    expect(result).toEqual({ pdfBase64: pdfBuffer.toString('base64') });
  });

  it('passes application/pdf contentType to s3Service.uploadFile for RENDER_PDF_JOB_NAME', async () => {
    const json = makeValidResumeJson();
    const readStream = { pipe: jest.fn() };
    mockFsOpen.mockResolvedValueOnce({
      createReadStream: () => readStream,
    });
    mockFsRm.mockResolvedValueOnce(undefined);
    mockCompileResumePdfToFile.mockResolvedValueOnce({
      texFilePath: '/tmp/render-output/12/resume.tex',
      pdfFilePath: '/tmp/render-output/12/resume.pdf',
    });
    workerFindUnique.mockResolvedValueOnce({
      id: 12,
      resume: { json },
    });

    const job = asStub<Job<RenderQueueJobData>>({
      name: RENDER_PDF_JOB_NAME,
      data: { workerId: 12 },
    });

    const result = await processor.process(job);

    expect(result).toBeUndefined();
    expect(uploadFile).toHaveBeenCalledWith(
      expect.stringMatching(/^resume-.*\.pdf$/),
      readStream,
      'application/pdf',
    );
    expect(workerUpdate).toHaveBeenNthCalledWith(1, {
      where: { id: 12 },
      data: { status: 'IN_PROGRESS' },
    });
    const completedCall = workerUpdate.mock.calls[1] as [
      { where: { id: number }; data: { status: string; storageKey: string } },
    ];
    expect(completedCall[0].where).toEqual({ id: 12 });
    expect(completedCall[0].data.status).toBe('COMPLETED');
    expect(completedCall[0].data.storageKey).toMatch(/^resume-.*\.pdf$/);
    const uploadedKey = (uploadFile.mock.calls[0] as [string, unknown, string])[0];
    expect(completedCall[0].data.storageKey).toBe(uploadedKey);
  });

  it('marks worker FAILED on unknown job name when workerId is present', async () => {
    const job = asStub<Job<RenderQueueJobData>>({
      name: 'unknown-job',
      data: { workerId: 45 },
    });

    await expect(processor.process(job)).rejects.toThrow(
      new UnrecoverableError('Unknown job name'),
    );
    expect(workerUpdate).toHaveBeenCalledWith({
      where: { id: 45 },
      data: { status: 'FAILED' },
    });
  });

  it('throws UnrecoverableError without updating worker status when unknown job has no workerId', async () => {
    const job = asStub<Job<RenderQueueJobData>>({
      name: 'unknown-job',
      data: { json: makeValidResumeJson() },
    });

    await expect(processor.process(job)).rejects.toThrow(
      new UnrecoverableError('Unknown job name'),
    );
    expect(workerUpdate).not.toHaveBeenCalled();
  });
});
