import {
  RENDER_PDF_JOB_NAME,
  RENDER_PREVIEW_PDF_JOB_NAME,
  RENDER_QUEUE_NAME,
} from '@common/constants';
import appConfig, { type IAppConfig } from '@config/app.config';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { Prisma } from 'db';
import { mkdirSync } from 'fs';
import * as fs from 'fs/promises';
import path from 'path';
import { ResumeJsonSchema } from 'shared';

import { PrismaService } from '@/infra/database/prisma.service';
import { S3Service } from '@/infra/storage/s3.service';

import {
  IRenderPdfWorker,
  IRenderPreviewPdfResult,
  IRenderPreviewPdfWorker,
  RenderQueueJobData,
} from '../types';
import { compileResumePdfBuffer, compileResumePdfToFile } from './compile-latex';

@Injectable()
@Processor(RENDER_QUEUE_NAME)
export class RenderResumeProcessor extends WorkerHost {
  private readonly logger = new Logger(RenderResumeProcessor.name);
  private readonly renderOutputPath;

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    @Inject(appConfig.KEY) private readonly config: IAppConfig,
  ) {
    super();

    this.renderOutputPath = this.config.renderOutputPath;

    try {
      mkdirSync(this.renderOutputPath, { recursive: true });
    } catch (error) {
      this.logger.error(
        'Failed to initialize resume render template',
        error instanceof Error ? error.stack : { error },
      );
      throw new UnrecoverableError('Failed to initialize resume render template');
    }
  }

  async process({ name, data }: Job<RenderQueueJobData>): Promise<IRenderPreviewPdfResult | void> {
    switch (name) {
      case RENDER_PDF_JOB_NAME:
        await this.renderPdf(data as IRenderPdfWorker);
        return;
      case RENDER_PREVIEW_PDF_JOB_NAME:
        return this.renderPreviewPdf(data as IRenderPreviewPdfWorker);
      default:
        this.logger.warn('Received job with unknown name: ' + name);

        if ('workerId' in data) {
          await this.updateJobStatus(data.workerId, { status: 'FAILED' });
        }

        throw new UnrecoverableError('Unknown job name');
    }
  }

  private async renderPreviewPdf({
    json,
  }: IRenderPreviewPdfWorker): Promise<IRenderPreviewPdfResult> {
    const parsedJson = ResumeJsonSchema.parse(json);
    const pdfBuffer = await compileResumePdfBuffer(this.renderOutputPath, parsedJson);

    return { pdfBase64: pdfBuffer.toString('base64') };
  }

  private async renderPdf({ workerId }: IRenderPdfWorker) {
    try {
      await this.updateJobStatus(workerId, { status: 'IN_PROGRESS' });

      const job = await this.prisma.resumeRenderWorker.findUnique({
        where: { id: workerId },
        include: {
          resume: true,
        },
      });

      const parsedJson = ResumeJsonSchema.parse(job!.resume.json);
      const workDir = path.join(this.renderOutputPath, String(workerId));
      const { pdfFilePath } = await compileResumePdfToFile(workDir, parsedJson);

      const storageKey = await this.uploadPdfAndGetStorageKey(workerId, pdfFilePath);

      await this.updateJobStatus(workerId, { status: 'COMPLETED', storageKey });

      await this.cleanupLocalJobDir(workDir);
    } catch (error) {
      this.logger.error(error, error instanceof Error ? error.stack : { error });

      await this.updateJobStatus(workerId, {
        status: 'FAILED',
      });

      throw error;
    }
  }

  private async uploadPdfAndGetStorageKey(workerId: number, pdfFilePath: string): Promise<string> {
    const fileBuffer = await fs.open(pdfFilePath);
    const readStream = fileBuffer.createReadStream();
    const date = new Date();
    // note: I don't expect to get more than 1000 requests per second
    // therefore (% 1000); very little chances of collision
    const s3Key = `resume-${date.getMonth()}_${date.getDate()}_${date.getFullYear()}-${date.getHours()}-${date.getMinutes()}-${date.getSeconds()}-${workerId % 1000}.pdf`;

    await this.s3Service.uploadFile(s3Key, readStream, 'application/pdf');

    this.logger.debug(`Successfully uploaded rendered PDF to S3 with key: ${s3Key}`);

    return s3Key;
  }

  private async cleanupLocalJobDir(workDir: string): Promise<void> {
    if (this.config.env === 'development') {
      this.logger.debug(`Skipping cleanup of local job directory in development mode: ${workDir}`);
      return;
    }

    try {
      await fs.rm(workDir, { recursive: true });
    } catch (err) {
      this.logger.warn(`Warning: Failed to delete local job directory: ${err as string}`);
    }
  }

  private async updateJobStatus(
    workerId: number,
    data: Prisma.ResumeRenderWorkerUpdateInput,
  ): Promise<void> {
    await this.prisma.resumeRenderWorker.update({
      where: { id: workerId },
      data,
    });
  }
}
