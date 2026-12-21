import { PUBLIC_ACCESS_TAG } from '@common/constants';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import {
  ConflictException,
  GatewayTimeoutException,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Plan, WorkerStatus } from 'db';
import type { NextFunction, Request, Response } from 'express';
import { ZodValidationPipe } from 'nestjs-zod';
import type { IResumeJson } from 'shared';
import request from 'supertest';
import type { App } from 'supertest/types';

import { ResumeController } from './resumes.controller';
import { ResumeService } from './resumes.service';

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

describe('ResumeController PDF preview & worker endpoints', () => {
  let app: INestApplication<App>;
  let renderEphemeralPdf: jest.Mock;
  let getRenderedPdfBuffer: jest.Mock;
  let getRenderStatus: jest.Mock;
  let getById: jest.Mock;

  beforeEach(async () => {
    renderEphemeralPdf = jest.fn();
    getRenderedPdfBuffer = jest.fn();
    getRenderStatus = jest.fn();
    getById = jest.fn();

    const moduleRef = await Test.createTestingModule({
      controllers: [ResumeController],
      providers: [
        {
          provide: ResumeService,
          useValue: {
            renderEphemeralPdf,
            getRenderedPdfBuffer,
            getRenderStatus,
            get: getById,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      req.user = { sub: 17, plan: Plan.FREE, verified: true, type: 'access' };
      next();
    });
    app.useGlobalPipes(new ZodValidationPipe());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('POST /resumes/preview returns 200 inline PDF stream and skips :id routes', async () => {
    const json = makeValidResumeJson();
    const pdfBytes = Buffer.from('%PDF-1.4\npreview');
    renderEphemeralPdf.mockResolvedValueOnce(pdfBytes);

    const res = await request(app.getHttpServer())
      .post('/resumes/preview')
      .send({ json })
      .expect(200);

    expect(renderEphemeralPdf).toHaveBeenCalledTimes(1);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toBe('inline; filename="resume.pdf"');
    expect(Buffer.from(res.body as Buffer)).toEqual(pdfBytes);
  });

  it('POST /resumes/preview validates body with ResumeJsonSchema and returns 400 on invalid payload', async () => {
    await request(app.getHttpServer())
      .post('/resumes/preview')
      .send({ json: { personalInfo: { name: 'Incomplete' } } })
      .expect(400);

    expect(renderEphemeralPdf).not.toHaveBeenCalled();
  });

  it('POST /resumes/preview propagates 504 GatewayTimeoutException from service', async () => {
    const json = makeValidResumeJson();
    renderEphemeralPdf.mockRejectedValueOnce(
      new GatewayTimeoutException('Resume rendering timed out. Please try again.'),
    );

    const res = await request(app.getHttpServer())
      .post('/resumes/preview')
      .send({ json })
      .expect(504);
    expect(res.status).toBe(504);
  });

  it('POST /resumes/guest/render is marked @Public() and returns 200 inline PDF', async () => {
    const reflector = new Reflector();
    const guestDescriptor = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'renderGuestResume',
    );
    const previewDescriptor = Object.getOwnPropertyDescriptor(
      ResumeController.prototype,
      'renderPreviewResume',
    );
    const guestHandler = guestDescriptor?.value as ((...args: never[]) => unknown) | undefined;
    const previewHandler = previewDescriptor?.value as ((...args: never[]) => unknown) | undefined;
    expect(typeof guestHandler).toBe('function');
    expect(typeof previewHandler).toBe('function');

    const isGuestPublic = reflector.get<boolean>(PUBLIC_ACCESS_TAG, guestHandler!);
    const isPreviewPublic = reflector.get<boolean>(PUBLIC_ACCESS_TAG, previewHandler!);
    expect(isGuestPublic).toBe(true);
    expect(isPreviewPublic).toBeUndefined();

    const json = makeValidResumeJson();
    const pdfBytes = Buffer.from('%PDF-1.4\nguest');
    renderEphemeralPdf.mockResolvedValueOnce(pdfBytes);

    const res = await request(app.getHttpServer())
      .post('/resumes/guest/render')
      .send({ json })
      .expect(200);

    expect(renderEphemeralPdf).toHaveBeenCalledTimes(1);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toBe('inline; filename="resume.pdf"');
    expect(Buffer.from(res.body as Buffer)).toEqual(pdfBytes);
  });

  it('GET /resumes/worker/:id/pdf returns inline PDF with Cache-Control and sanitized filename', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\nworker');
    getRenderedPdfBuffer.mockResolvedValueOnce({
      buffer: pdfBytes,
      resumeName: 'Senior Backend (2026) - Draft.pdf',
    });

    const res = await request(app.getHttpServer()).get('/resumes/worker/42/pdf').expect(200);

    expect(getRenderedPdfBuffer).toHaveBeenCalledWith(42, 17);
    expect(getRenderStatus).not.toHaveBeenCalled();
    expect(getById).not.toHaveBeenCalled();
    expect(res.headers['cache-control']).toBe('private, max-age=300');
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      'inline; filename="senior-backend-2026-draft.pdf"',
    );
    expect(Buffer.from(res.body as Buffer)).toEqual(pdfBytes);
  });

  it('GET /resumes/worker/:id/pdf falls back to resume.pdf when resumeName sanitizes to empty', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\nworker');
    getRenderedPdfBuffer.mockResolvedValueOnce({
      buffer: pdfBytes,
      resumeName: '!!! --- .pdf',
    });

    const res = await request(app.getHttpServer()).get('/resumes/worker/43/pdf').expect(200);

    expect(res.headers['content-disposition']).toBe('inline; filename="resume.pdf"');
  });

  it('GET /resumes/worker/:id/pdf returns 404 and 409 when service throws NotFound or Conflict', async () => {
    getRenderedPdfBuffer.mockRejectedValueOnce(new NotFoundException('Render job not found'));
    const notFoundRes = await request(app.getHttpServer())
      .get('/resumes/worker/44/pdf')
      .expect(404);
    expect(notFoundRes.status).toBe(404);

    getRenderedPdfBuffer.mockRejectedValueOnce(
      new ConflictException('Rendered PDF is not ready yet'),
    );
    const conflictRes = await request(app.getHttpServer())
      .get('/resumes/worker/44/pdf')
      .expect(409);
    expect(conflictRes.status).toBe(409);
  });

  it('GET /resumes/worker/:id routes to getRenderStatus rather than :id', async () => {
    getRenderStatus.mockResolvedValueOnce({
      id: 42,
      status: WorkerStatus.COMPLETED,
    });

    const res = await request(app.getHttpServer()).get('/resumes/worker/42').expect(200);

    expect(getRenderStatus).toHaveBeenCalledWith(42, 17);
    expect(getById).not.toHaveBeenCalled();
    expect(res.body).toEqual({
      id: 42,
      status: WorkerStatus.COMPLETED,
    });
  });
});
