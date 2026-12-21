import { EXTRACT_RESUME_JOB_NAME } from '@common/constants';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { AiRunKind, Plan, ResumeDraft, ResumeExtractionStatus } from 'db';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';
import request from 'supertest';
import type { App } from 'supertest/types';

import type { AiQuotaService } from '@/infra/ai/ai-quota.service';
import type { PrismaService } from '@/infra/database/prisma.service';
import type { S3Service } from '@/infra/storage/s3.service';

import {
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_RESUME_FILE_BYTES,
  type SupportedResumeMime,
} from './extraction/file-validator';
import { type IPdfDocumentProxy, setPdfJsLoaderForTesting } from './extraction/pdf-helper';
import type { IExtractResumeJobData } from './extraction/types';
import { ResumeDraftsController } from './resume-drafts.controller';
import { ResumeDraftsService } from './resume-drafts.service';
import { ResumeService } from './resumes.service';

const mockCreateId = jest.fn(() => 'extract_draft_123');

jest.mock('@paralleldrive/cuid2', () => ({
  createId: () => mockCreateId(),
}));

const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z');
const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EXPECTED_EXPIRES_AT = new Date(FIXED_NOW.getTime() + DRAFT_TTL_MS);

const SAMPLE_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const SAMPLE_PNG_BUFFER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const SAMPLE_JPEG_BUFFER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

function asStub<T>(value: unknown): T {
  return value as T;
}

function makeMulterFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  const buffer = overrides.buffer ?? SAMPLE_PDF_BUFFER;
  return {
    fieldname: 'file',
    originalname: 'resume.pdf',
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

function configureMockPdfPages(numPages: number, loadError?: Error): void {
  const doc: IPdfDocumentProxy = {
    numPages,
    getPage: jest.fn(),
    destroy: jest.fn().mockResolvedValue(undefined),
  };

  setPdfJsLoaderForTesting(() =>
    Promise.resolve({
      getDocument: () => ({
        promise: loadError ? Promise.reject(loadError) : Promise.resolve(doc),
        destroy: jest.fn().mockResolvedValue(undefined),
      }),
    }),
  );
}

async function buildDocxBuffer(
  options: { includeDocumentXml?: boolean; oversized?: boolean } = {},
) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
  );
  if (options.includeDocumentXml !== false) {
    zip.file(
      'word/document.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:body><w:p><w:r><w:t>Jordan Taylor</w:t></w:r></w:p></w:body></w:document>',
    );
  }
  if (options.oversized) {
    zip.file('word/bomb.txt', Buffer.alloc(MAX_DOCX_UNCOMPRESSED_BYTES + 1024, 'a'));
  }

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}

function makeQueuedDraftRecord(overrides: Partial<ResumeDraft> = {}): ResumeDraft {
  return {
    id: 'extract_draft_123',
    userId: 1,
    name: 'resume',
    json: {},
    unclassified: null,
    warnings: null,
    extractionStatus: ResumeExtractionStatus.QUEUED,
    extractionError: null,
    extractionAiRunId: 77,
    sourceFilename: 'resume.pdf',
    expiresAt: EXPECTED_EXPIRES_AT,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

describe('ResumeDraftsService.startExtraction', () => {
  let service: ResumeDraftsService;

  let draftCreate: jest.Mock;
  let draftDeleteMany: jest.Mock;
  let withUserLock: jest.Mock;
  let reserve: jest.Mock;
  let settleFailed: jest.Mock;
  let uploadBuffer: jest.Mock;
  let deleteObject: jest.Mock;
  let queueAdd: jest.Mock;
  let txMarker: object;

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW.getTime());
    mockCreateId.mockReturnValue('extract_draft_123');

    draftCreate = jest.fn();
    draftDeleteMany = jest.fn().mockResolvedValue({ count: 1 });
    txMarker = { tx: true };
    reserve = jest.fn().mockResolvedValue({ id: 77, userId: 1, kind: AiRunKind.RESUME_EXTRACTION });
    withUserLock = jest.fn((_userId: number, work: (tx: unknown) => Promise<unknown>) =>
      work(txMarker),
    );
    settleFailed = jest.fn().mockResolvedValue(undefined);
    uploadBuffer = jest.fn().mockResolvedValue({ bucket: 'test-bucket', key: 'k' });
    deleteObject = jest.fn().mockResolvedValue(undefined);
    queueAdd = jest.fn().mockResolvedValue({ id: 'job-1' });

    const prismaMock = asStub<PrismaService>({
      resumeDraft: {
        create: draftCreate,
        deleteMany: draftDeleteMany,
      },
    });

    const aiQuotaMock = asStub<AiQuotaService>({
      withUserLock,
      reserve,
      settleFailed,
    });

    const s3Mock = asStub<S3Service>({
      uploadBuffer,
      deleteObject,
    });

    const queueMock = asStub<Queue<IExtractResumeJobData>>({
      add: queueAdd,
    });

    service = new ResumeDraftsService(
      prismaMock,
      {} as ResumeService,
      aiQuotaMock,
      s3Mock,
      queueMock,
    );
  });

  afterEach(() => {
    setPdfJsLoaderForTesting(null);
    jest.restoreAllMocks();
  });

  describe('fail-fast validation ordering', () => {
    function expectNoSideEffects(): void {
      expect(withUserLock).not.toHaveBeenCalled();
      expect(reserve).not.toHaveBeenCalled();
      expect(uploadBuffer).not.toHaveBeenCalled();
      expect(draftCreate).not.toHaveBeenCalled();
      expect(queueAdd).not.toHaveBeenCalled();
    }

    it('rejects missing file or missing buffer without reserving quota or uploading', async () => {
      await expect(service.startExtraction(1, undefined)).rejects.toThrow(BadRequestException);
      await expect(
        service.startExtraction(1, makeMulterFile({ buffer: asStub<Buffer>(undefined) })),
      ).rejects.toThrow(BadRequestException);

      expectNoSideEffects();
    });

    it('rejects empty buffer or zero size without reserving quota or uploading', async () => {
      await expect(
        service.startExtraction(1, makeMulterFile({ buffer: Buffer.alloc(0), size: 0 })),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.startExtraction(1, makeMulterFile({ buffer: SAMPLE_PDF_BUFFER, size: 0 })),
      ).rejects.toThrow(BadRequestException);

      expectNoSideEffects();
    });

    it('rejects files exceeding MAX_RESUME_FILE_BYTES by reported size or buffer length', async () => {
      await expect(
        service.startExtraction(
          1,
          makeMulterFile({ buffer: SAMPLE_PDF_BUFFER, size: MAX_RESUME_FILE_BYTES + 1 }),
        ),
      ).rejects.toThrow(BadRequestException);

      const oversizedBuffer = Buffer.concat([
        Buffer.from('%PDF-1.4\n'),
        Buffer.alloc(MAX_RESUME_FILE_BYTES),
      ]);
      await expect(
        service.startExtraction(
          1,
          makeMulterFile({ buffer: oversizedBuffer, size: oversizedBuffer.length }),
        ),
      ).rejects.toThrow(BadRequestException);

      expectNoSideEffects();
    });

    it('rejects invalid or spoofed magic bytes even when mimetype and filename claim PDF', async () => {
      const spoofedFile = makeMulterFile({
        originalname: 'spoofed-resume.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('Plain text pretending to be a PDF'),
      });

      await expect(service.startExtraction(1, spoofedFile)).rejects.toThrow(
        new BadRequestException('Unsupported or invalid resume file format'),
      );

      expectNoSideEffects();
    });

    it('rejects PDFs with more than 5 pages or encrypted PDFs without reserving quota or uploading', async () => {
      configureMockPdfPages(6);
      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(
        BadRequestException,
      );

      configureMockPdfPages(
        1,
        Object.assign(new Error('Password required'), { name: 'PasswordException' }),
      );
      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(
        BadRequestException,
      );

      expectNoSideEffects();
    });

    it('rejects ZIP-bomb DOCX and DOCX missing word/document.xml without reserving quota or uploading', async () => {
      const zipBomb = await buildDocxBuffer({ oversized: true });
      await expect(
        service.startExtraction(
          1,
          makeMulterFile({
            originalname: 'bomb.docx',
            mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            buffer: zipBomb,
          }),
        ),
      ).rejects.toThrow(BadRequestException);

      const missingDocXml = await buildDocxBuffer({ includeDocumentXml: false });
      await expect(
        service.startExtraction(
          1,
          makeMulterFile({
            originalname: 'missing.docx',
            mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            buffer: missingDocXml,
          }),
        ),
      ).rejects.toThrow(BadRequestException);

      expectNoSideEffects();
    });
  });

  describe('quota enforcement', () => {
    it('propagates 429 daily resume upload limit before S3 upload, draft creation, or queue enqueue', async () => {
      configureMockPdfPages(2);
      const rateLimitError = new HttpException(
        'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
      reserve.mockRejectedValueOnce(rateLimitError);

      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(rateLimitError);

      expect(withUserLock).toHaveBeenCalledWith(1, expect.any(Function));
      expect(reserve).toHaveBeenCalledWith(1, AiRunKind.RESUME_EXTRACTION, txMarker);
      expect(uploadBuffer).not.toHaveBeenCalled();
      expect(draftCreate).not.toHaveBeenCalled();
      expect(queueAdd).not.toHaveBeenCalled();
      expect(settleFailed).not.toHaveBeenCalled();
    });
  });

  describe('happy paths across supported MIME types', () => {
    it.each<{
      label: string;
      mimeType: SupportedResumeMime;
      originalname: string;
      expectedName: string;
      getBuffer: () => Promise<Buffer>;
    }>([
      {
        label: 'PDF',
        mimeType: 'application/pdf',
        originalname: '  Jordan   Taylor - Resume (2026).pdf  ',
        expectedName: 'Jordan Taylor - Resume (2026)',
        getBuffer: () => {
          configureMockPdfPages(2);
          return Promise.resolve(SAMPLE_PDF_BUFFER);
        },
      },
      {
        label: 'DOCX',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        originalname: 'C:\\fakepath\\Alice   Smith.docx',
        expectedName: 'Alice Smith',
        getBuffer: () => buildDocxBuffer(),
      },
      {
        label: 'PNG',
        mimeType: 'image/png',
        originalname: 'VeryLongResumeFileNameExceedingFiftyCharactersInTotalLength.png',
        expectedName: 'VeryLongResumeFileNameExceedingFiftyCharactersInTo',
        getBuffer: () => Promise.resolve(SAMPLE_PNG_BUFFER),
      },
      {
        label: 'JPEG',
        mimeType: 'image/jpeg',
        originalname: '.jpg',
        expectedName: 'Untitled',
        getBuffer: () => Promise.resolve(SAMPLE_JPEG_BUFFER),
      },
    ])(
      'accepts valid $label, stages in S3, creates QUEUED draft, and enqueues BullMQ job',
      async ({ mimeType, originalname, expectedName, getBuffer }) => {
        const buffer = await getBuffer();
        const callOrder: string[] = [];

        reserve.mockImplementationOnce(() => {
          callOrder.push('reserve');
          return Promise.resolve({ id: 77, userId: 1, kind: AiRunKind.RESUME_EXTRACTION });
        });
        uploadBuffer.mockImplementationOnce(() => {
          callOrder.push('s3.uploadBuffer');
          return Promise.resolve({ bucket: 'test-bucket', key: 'extract-tmp/1/extract_draft_123' });
        });
        draftCreate.mockImplementationOnce(() => {
          callOrder.push('prisma.resumeDraft.create');
          return Promise.resolve(
            makeQueuedDraftRecord({
              name: expectedName,
              sourceFilename: originalname,
            }),
          );
        });
        queueAdd.mockImplementationOnce(() => {
          callOrder.push('extractQueue.add');
          return Promise.resolve({ id: 'job-77' });
        });

        const result = await service.startExtraction(
          1,
          makeMulterFile({
            originalname,
            mimetype: 'application/octet-stream',
            buffer,
          }),
        );

        expect(callOrder).toEqual([
          'reserve',
          's3.uploadBuffer',
          'prisma.resumeDraft.create',
          'extractQueue.add',
        ]);
        expect(uploadBuffer).toHaveBeenCalledWith(
          'extract-tmp/1/extract_draft_123',
          buffer,
          mimeType,
        );
        expect(draftCreate).toHaveBeenCalledWith({
          data: {
            id: 'extract_draft_123',
            userId: 1,
            name: expectedName,
            json: {},
            extractionStatus: ResumeExtractionStatus.QUEUED,
            extractionError: null,
            extractionAiRunId: 77,
            sourceFilename: originalname,
            expiresAt: EXPECTED_EXPIRES_AT,
          },
        });
        expect(queueAdd).toHaveBeenCalledWith(
          EXTRACT_RESUME_JOB_NAME,
          {
            draftId: 'extract_draft_123',
            userId: 1,
            aiRunId: 77,
            s3Key: 'extract-tmp/1/extract_draft_123',
            mimeType,
            originalFilename: originalname,
          },
          {
            attempts: 2,
            backoff: { type: 'exponential', delay: 2000 },
          },
        );
        expect(result).toEqual({
          draft: {
            id: 'extract_draft_123',
            name: expectedName,
            json: {},
            unclassified: null,
            warnings: null,
            extractionStatus: ResumeExtractionStatus.QUEUED,
            extractionError: null,
            sourceFilename: originalname,
            expiresAt: EXPECTED_EXPIRES_AT,
            createdAt: FIXED_NOW,
            updatedAt: FIXED_NOW,
          },
        });
      },
    );

    it('falls back to Untitled draft name, null sourceFilename, and resume originalFilename when originalname is empty', async () => {
      configureMockPdfPages(1);
      draftCreate.mockResolvedValueOnce(
        makeQueuedDraftRecord({ name: 'Untitled', sourceFilename: null }),
      );

      await service.startExtraction(1, makeMulterFile({ originalname: '' }));

      expect(draftCreate).toHaveBeenCalledWith({
        data: {
          id: 'extract_draft_123',
          userId: 1,
          name: 'Untitled',
          json: {},
          extractionStatus: ResumeExtractionStatus.QUEUED,
          extractionError: null,
          extractionAiRunId: 77,
          sourceFilename: null,
          expiresAt: EXPECTED_EXPIRES_AT,
        },
      });
      expect(queueAdd).toHaveBeenCalledWith(
        EXTRACT_RESUME_JOB_NAME,
        expect.objectContaining({ originalFilename: 'resume' }),
        expect.any(Object),
      );
    });
  });

  describe('failure compensation', () => {
    it('settles AiRun as FAILED without deleting S3 or draft when s3Service.uploadBuffer fails', async () => {
      configureMockPdfPages(1);
      const s3Error = new Error('S3 unavailable');
      uploadBuffer.mockRejectedValueOnce(s3Error);

      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(s3Error);

      expect(settleFailed).toHaveBeenCalledWith(77);
      expect(deleteObject).not.toHaveBeenCalled();
      expect(draftDeleteMany).not.toHaveBeenCalled();
      expect(queueAdd).not.toHaveBeenCalled();
    });

    it('settles AiRun as FAILED and deletes S3 object without deleting draft when prisma.resumeDraft.create fails', async () => {
      configureMockPdfPages(1);
      const dbError = new Error('DB constraint failure');
      draftCreate.mockRejectedValueOnce(dbError);

      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(dbError);

      expect(settleFailed).toHaveBeenCalledWith(77);
      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/1/extract_draft_123');
      expect(draftDeleteMany).not.toHaveBeenCalled();
      expect(queueAdd).not.toHaveBeenCalled();
    });

    it('settles AiRun as FAILED, deletes S3 object, and deletes orphaned draft when extractQueue.add fails', async () => {
      configureMockPdfPages(1);
      const queueError = new Error('Redis queue down');
      draftCreate.mockResolvedValueOnce(makeQueuedDraftRecord());
      queueAdd.mockRejectedValueOnce(queueError);

      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(queueError);

      expect(settleFailed).toHaveBeenCalledWith(77);
      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/1/extract_draft_123');
      expect(draftDeleteMany).toHaveBeenCalledWith({
        where: { id: 'extract_draft_123', userId: 1 },
      });
    });

    it('runs remaining compensation steps and rethrows original error even when compensation tasks fail', async () => {
      configureMockPdfPages(1);
      const queueError = new Error('Redis queue down');
      draftCreate.mockResolvedValueOnce(makeQueuedDraftRecord());
      queueAdd.mockRejectedValueOnce(queueError);
      settleFailed.mockRejectedValueOnce(new Error('settleFailed failed'));
      deleteObject.mockRejectedValueOnce(new Error('deleteObject failed'));
      draftDeleteMany.mockRejectedValueOnce(new Error('deleteMany failed'));

      await expect(service.startExtraction(1, makeMulterFile())).rejects.toThrow(queueError);

      expect(settleFailed).toHaveBeenCalledWith(77);
      expect(deleteObject).toHaveBeenCalledWith('extract-tmp/1/extract_draft_123');
      expect(draftDeleteMany).toHaveBeenCalledWith({
        where: { id: 'extract_draft_123', userId: 1 },
      });
    });
  });
});

describe('ResumeDraftsController POST /resumes/drafts/extract', () => {
  let app: INestApplication<App>;
  let startExtraction: jest.Mock;
  let getDraft: jest.Mock;

  beforeEach(async () => {
    startExtraction = jest.fn();
    getDraft = jest.fn();

    const moduleRef = await Test.createTestingModule({
      controllers: [ResumeDraftsController],
      providers: [
        {
          provide: ResumeDraftsService,
          useValue: {
            startExtraction,
            getDraft,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      req.user = { sub: 11, plan: Plan.FREE, verified: true, type: 'access' };
      next();
    });
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('returns 202 Accepted and delegates uploaded multipart file to startExtraction', async () => {
    const queuedDraft = makeQueuedDraftRecord({ userId: 11 });
    startExtraction.mockResolvedValueOnce({ draft: queuedDraft });

    const res = await request(app.getHttpServer())
      .post('/resumes/drafts/extract')
      .attach('file', SAMPLE_PDF_BUFFER, { filename: 'resume.pdf', contentType: 'application/pdf' })
      .expect(202);

    expect(startExtraction).toHaveBeenCalledWith(
      11,
      expect.objectContaining({
        originalname: 'resume.pdf',
        buffer: SAMPLE_PDF_BUFFER,
        size: SAMPLE_PDF_BUFFER.length,
      }),
    );
    expect(getDraft).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({
      draft: {
        id: 'extract_draft_123',
        extractionStatus: ResumeExtractionStatus.QUEUED,
      },
    });
  });

  it('returns 429 with daily resume upload limit problem details when upload limit is reached', async () => {
    startExtraction.mockRejectedValueOnce(
      new HttpException(
        'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
        HttpStatus.TOO_MANY_REQUESTS,
      ),
    );

    const res = await request(app.getHttpServer())
      .post('/resumes/drafts/extract')
      .attach('file', SAMPLE_PDF_BUFFER, { filename: 'resume.pdf', contentType: 'application/pdf' })
      .expect(429);

    expect(res.body).toMatchObject({
      status: 429,
      title: 'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
      instance: '/resumes/drafts/extract',
    });
  });

  it('returns 413 when FileInterceptor rejects uploads exceeding MAX_RESUME_FILE_BYTES', async () => {
    const oversizedBuffer = Buffer.alloc(MAX_RESUME_FILE_BYTES + 1, 0x25);

    const res = await request(app.getHttpServer())
      .post('/resumes/drafts/extract')
      .attach('file', oversizedBuffer, { filename: 'huge.pdf', contentType: 'application/pdf' })
      .expect(413);

    expect(startExtraction).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({
      status: 413,
    });
  });

  it('passes undefined file to startExtraction when no file is attached and returns 400 problem details', async () => {
    startExtraction.mockRejectedValueOnce(new BadRequestException('File is required'));

    const res = await request(app.getHttpServer()).post('/resumes/drafts/extract').expect(400);

    expect(startExtraction).toHaveBeenCalledWith(11, undefined);
    expect(res.body).toMatchObject({
      status: 400,
      title: 'File is required',
    });
  });
});
