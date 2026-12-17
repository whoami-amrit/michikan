import { isDeepStrictEqual } from 'node:util';

import {
  ANALYSER_QUEUE_NAME,
  RENDER_PDF_JOB_NAME,
  RENDER_PREVIEW_PDF_JOB_NAME,
  RENDER_QUEUE_NAME,
  RESUME_ANALYZER_JOB_NAME,
} from '@common/constants';
import { QuotaExceededError } from '@common/errors/quota-exceeded.error';
import appConfig, { type IAppConfig } from '@config/app.config';
import valkeyConfig, { type IValkeyConfig } from '@config/valkey.config';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { JobsOptions, Queue, QueueEvents } from 'bullmq';
import {
  AiRunKind,
  AiRunStatus,
  Prisma,
  Resume,
  ResumeAnalysisError,
  ResumeAnalysisStatus,
} from 'db';
import hash from 'object-hash';
import {
  ICreateRenderWorkerResponse,
  ICreateResumeDto,
  IGetResumeResponse,
  IGetResumesResponse,
  IListResumesQueryDto,
  IQueueAnalysisResponse,
  IRenderStatusResponse,
  IResumeJson,
  IResumeLastInteraction,
  IUpdateResumeDto,
  resumeAnalysisSnapshotSchema,
} from 'shared';

import { AiQuotaService, RESERVATION_TTL_MS } from '@/infra/ai/ai-quota.service';
import { PrismaService } from '@/infra/database/prisma.service';
import { S3Service } from '@/infra/storage/s3.service';

import { IAnalysisReservation, IAnalyzerJobData } from './analysis/types';
import { IRenderPreviewPdfResult, RenderQueueJobData } from './types';

const AUTO_ANALYSE_DEBOUNCE_MS = 60_000;
const EPHEMERAL_RENDER_TIMEOUT_MS = 45_000;
const EPHEMERAL_JOB_RETENTION_SECONDS = 60;
const DEFAULT_RESUMES_QUERY: IListResumesQueryDto = {
  sortBy: 'lastInteraction',
  order: 'desc',
};

@Injectable()
export class ResumeService implements OnModuleDestroy {
  private readonly logger = new Logger(ResumeService.name);
  private renderQueueEvents: QueueEvents | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    @InjectQueue(RENDER_QUEUE_NAME)
    private readonly renderQueue: Queue<RenderQueueJobData, IRenderPreviewPdfResult | void>,
    @InjectQueue(ANALYSER_QUEUE_NAME) private readonly analyserQueue: Queue<IAnalyzerJobData>,
    @Inject(appConfig.KEY) private readonly config: IAppConfig,
    private readonly aiQuotaService: AiQuotaService,
    @Inject(valkeyConfig.KEY) private readonly valkey: IValkeyConfig,
  ) {}

  private getRenderQueueEvents(): QueueEvents {
    this.renderQueueEvents ??= new QueueEvents(RENDER_QUEUE_NAME, {
      connection: {
        host: this.valkey.host,
        port: this.valkey.port,
      },
    });

    return this.renderQueueEvents;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.renderQueueEvents) {
      const events = this.renderQueueEvents;
      this.renderQueueEvents = null;
      await events.close();
    }
  }

  async create(userId: number, createResumeDto: ICreateResumeDto): Promise<Resume> {
    // todo: limit to 1 for free user?
    const resume = await this.prisma.resume.create({
      data: {
        json: createResumeDto.json,
        name: createResumeDto.name,
        userId,
      },
    });

    await this.autoAnalyse(userId, resume);

    return this.prisma.resume.findUniqueOrThrow({ where: { id: resume.id } });
  }

  async update(
    resumeId: number,
    userId: number,
    updateResumeDto: IUpdateResumeDto,
  ): Promise<Resume> {
    const originalResume = await this.prisma.resume.findUnique({
      where: { id: resumeId, userId },
    });

    if (!originalResume) {
      throw new NotFoundException('Resume not found');
    }

    const incomingJson: unknown = JSON.parse(JSON.stringify(updateResumeDto.json));
    const jsonChanged = !isDeepStrictEqual(originalResume.json, incomingJson);

    const updatedResume = await this.prisma.resume.update({
      where: { id: resumeId, userId },
      data: {
        ...updateResumeDto,
        ...(jsonChanged && { jsonUpdatedAt: new Date() }),
      },
    });

    if (!jsonChanged) {
      return updatedResume;
    }

    await this.autoAnalyse(userId, updatedResume);

    return this.prisma.resume.findUniqueOrThrow({ where: { id: resumeId } });
  }

  async triggerAutoAnalyse(userId: number, resume: Resume): Promise<void> {
    await this.autoAnalyse(userId, resume);
  }

  private async autoAnalyse(userId: number, resume: Resume): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { autoAnalyseResume: true },
    });

    if (!user?.autoAnalyseResume) {
      return;
    }

    const snapshot = resumeAnalysisSnapshotSchema.safeParse(resume.analysisReport);

    if (
      snapshot.success &&
      snapshot.data.resumeJsonUpdatedAt === resume.jsonUpdatedAt.toISOString()
    ) {
      return;
    }

    await this.reserveAndQueueAnalysis(userId, resume.id, {
      delay: AUTO_ANALYSE_DEBOUNCE_MS,
      deduplication: {
        id: String(resume.id),
        ttl: AUTO_ANALYSE_DEBOUNCE_MS,
        extend: true,
        replace: true,
      },
      removeOnComplete: true,
    });
  }

  private async reserveAndQueueAnalysis(
    userId: number,
    resumeId: number,
    jobOptions?: JobsOptions,
  ): Promise<void> {
    let reservation: IAnalysisReservation;

    try {
      reservation = await this.reserveAnalysisRun(userId, resumeId);
    } catch (error) {
      if (error instanceof QuotaExceededError) {
        await this.prisma.resume.update({
          where: { id: resumeId },
          data: {
            analysisStatus: ResumeAnalysisStatus.FAILED,
            analysisError: ResumeAnalysisError.QUOTA_EXCEEDED,
          },
        });
        return;
      }

      throw error;
    }

    await this.enqueueAnalysis(resumeId, reservation, jobOptions);
  }

  private reserveAnalysisRun(userId: number, resumeId: number): Promise<IAnalysisReservation> {
    return this.aiQuotaService.withUserLock(userId, async (tx) => {
      const resume = await tx.resume.findUnique({
        where: { id: resumeId, userId },
        select: { analysisAiRunId: true },
      });

      if (!resume) {
        throw new NotFoundException('Resume not found');
      }

      const currentRun =
        resume.analysisAiRunId === null
          ? null
          : await tx.aiRun.findUnique({ where: { id: resume.analysisAiRunId } });

      const isReusable =
        currentRun?.status === AiRunStatus.RESERVED &&
        Date.now() - currentRun.createdAt.getTime() < RESERVATION_TTL_MS;

      if (currentRun && isReusable) {
        await tx.resume.update({
          where: { id: resumeId },
          data: { analysisStatus: ResumeAnalysisStatus.QUEUED, analysisError: null },
        });

        return { aiRun: currentRun, reused: true };
      }

      if (currentRun?.status === AiRunStatus.RESERVED) {
        await this.aiQuotaService.settleFailed(currentRun.id, undefined, tx);
      }

      const aiRun = await this.aiQuotaService.reserve(userId, AiRunKind.RESUME_ANALYSIS, tx);

      await tx.resume.update({
        where: { id: resumeId },
        data: {
          analysisStatus: ResumeAnalysisStatus.QUEUED,
          analysisError: null,
          analysisAiRunId: aiRun.id,
        },
      });

      return { aiRun, reused: false };
    });
  }

  async requestAnalysis(userId: number, resumeId: number): Promise<IQueueAnalysisResponse> {
    const reservation = await this.reserveAnalysisRun(userId, resumeId);

    if (!reservation.reused) {
      await this.enqueueAnalysis(resumeId, reservation);
    }

    return { status: 'QUEUED', aiRunId: reservation.aiRun.id };
  }

  private async enqueueAnalysis(
    resumeId: number,
    reservation: IAnalysisReservation,
    jobOptions?: JobsOptions,
  ): Promise<void> {
    try {
      await this.analyserQueue.add(
        ANALYSER_QUEUE_NAME,
        { type: RESUME_ANALYZER_JOB_NAME, resumeId, aiRunId: reservation.aiRun.id },
        jobOptions,
      );
    } catch (error) {
      if (!reservation.reused) {
        await this.aiQuotaService.settleFailed(reservation.aiRun.id);
      }

      await this.prisma.resume.update({
        where: { id: resumeId },
        data: {
          analysisStatus: ResumeAnalysisStatus.FAILED,
          analysisError: ResumeAnalysisError.INTERNAL,
        },
      });

      throw error;
    }
  }

  delete(resumeId: number, userId: number): Promise<Resume> {
    return this.prisma.resume.delete({
      where: { id: resumeId, userId },
    });
  }

  async get(userId: number, resumeId: number): Promise<IGetResumeResponse | null> {
    const resume = await this.prisma.resume.findUnique({
      where: { id: resumeId, userId },
    });

    if (!resume) {
      return null;
    }

    const snapshot = resumeAnalysisSnapshotSchema.safeParse(resume.analysisReport);
    const analysisReport = snapshot.success ? snapshot.data : null;
    const isAnalysisStale =
      resume.analysisStatus === ResumeAnalysisStatus.DONE &&
      analysisReport !== null &&
      analysisReport.resumeJsonUpdatedAt !== resume.jsonUpdatedAt.toISOString();

    return { ...resume, analysisReport, isAnalysisStale };
  }

  async getAll(
    userId: number,
    query: IListResumesQueryDto = DEFAULT_RESUMES_QUERY,
  ): Promise<IGetResumesResponse[]> {
    const resumes = await this.prisma.resume.findMany({
      where: { userId },
      orderBy: this.buildOrderBy(query),
      include: {
        jobs: {
          select: {
            id: true,
            role: true,
            company: true,
            submittedResumeLinkedAt: true,
          },
        },
      },
      omit: {
        json: true,
      },
    });

    const results: IGetResumesResponse[] = resumes.map((resume) => ({
      ...resume,
      jobs: resume.jobs.map((job) => ({ id: job.id })),
      lastInteraction: this.computeLastInteraction(resume),
    }));

    if (query.sortBy === 'lastInteraction') {
      results.sort((a, b) => {
        const diff = a.lastInteraction.at.getTime() - b.lastInteraction.at.getTime();
        if (diff !== 0) {
          return query.order === 'asc' ? diff : -diff;
        }
        return b.id - a.id;
      });
    }

    return results;
  }

  private computeLastInteraction(resume: {
    createdAt: Date;
    jsonUpdatedAt: Date;
    jobs: {
      id: number;
      role: string;
      company: string;
      submittedResumeLinkedAt: Date | null;
    }[];
  }): IResumeLastInteraction {
    let latestJob:
      | {
          id: number;
          role: string;
          company: string;
          submittedResumeLinkedAt: Date;
        }
      | undefined;

    for (const job of resume.jobs) {
      if (!job.submittedResumeLinkedAt) {
        continue;
      }

      if (
        !latestJob ||
        job.submittedResumeLinkedAt.getTime() > latestJob.submittedResumeLinkedAt.getTime() ||
        (job.submittedResumeLinkedAt.getTime() === latestJob.submittedResumeLinkedAt.getTime() &&
          job.id > latestJob.id)
      ) {
        latestJob = {
          id: job.id,
          role: job.role,
          company: job.company,
          submittedResumeLinkedAt: job.submittedResumeLinkedAt,
        };
      }
    }

    if (
      latestJob &&
      latestJob.submittedResumeLinkedAt.getTime() >= resume.jsonUpdatedAt.getTime()
    ) {
      return {
        type: 'JOB_LINKED',
        at: latestJob.submittedResumeLinkedAt,
        job: {
          id: latestJob.id,
          role: latestJob.role,
          company: latestJob.company,
        },
      };
    }

    return {
      type:
        resume.jsonUpdatedAt.getTime() === resume.createdAt.getTime()
          ? 'RESUME_CREATED'
          : 'RESUME_UPDATED',
      at: resume.jsonUpdatedAt,
    };
  }

  private buildOrderBy(
    query: IListResumesQueryDto,
  ): Prisma.ResumeOrderByWithRelationInput[] | undefined {
    const { sortBy, order } = query;

    switch (sortBy) {
      case 'name':
        return [{ name: order }, { id: 'desc' }];
      case 'jobs':
        return [{ jobs: { _count: order } }, { id: 'desc' }];
      case 'lastInteraction':
        return undefined;
    }
  }

  private async renderEphemeralPdf(json: IResumeJson): Promise<Buffer> {
    const queueEvents = this.getRenderQueueEvents();
    await queueEvents.waitUntilReady();

    const job = await this.renderQueue.add(
      RENDER_PREVIEW_PDF_JOB_NAME,
      { json },
      {
        attempts: 1,
        removeOnComplete: { age: EPHEMERAL_JOB_RETENTION_SECONDS },
        removeOnFail: { age: EPHEMERAL_JOB_RETENTION_SECONDS },
      },
    );

    try {
      const result = await job.waitUntilFinished(queueEvents, EPHEMERAL_RENDER_TIMEOUT_MS);
      if (
        !result ||
        typeof result !== 'object' ||
        !('pdfBase64' in result) ||
        typeof result.pdfBase64 !== 'string' ||
        result.pdfBase64.length === 0
      ) {
        throw new InternalServerErrorException('Failed to render resume PDF');
      }

      return Buffer.from(result.pdfBase64, 'base64');
    } catch (error) {
      if (
        error instanceof GatewayTimeoutException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }

      if (error instanceof Error && /timed out/i.test(error.message)) {
        throw new GatewayTimeoutException('Resume rendering timed out. Please try again.');
      }

      this.logger.error(
        'Failed to render ephemeral resume PDF',
        error instanceof Error ? error.stack : String(error),
      );
      throw new InternalServerErrorException('Failed to render resume PDF');
    } finally {
      await job.remove().catch(() => undefined);
    }
  }

  renderGuestPdf(json: IResumeJson): Promise<Buffer> {
    return this.renderEphemeralPdf(json);
  }

  renderPreviewPdf(json: IResumeJson): Promise<Buffer> {
    return this.renderEphemeralPdf(json);
  }

  async renderPdf(resumeId: number, userId: number): Promise<ICreateRenderWorkerResponse> {
    // todo: limit to 5 per week
    const resume = await this.prisma.resume.findUnique({
      where: { id: resumeId, userId },
    });

    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    const previousSuccessJob = await this.checkPreviousSuccessRenderJob(resume, userId);

    if (previousSuccessJob) {
      this.logger.debug(
        `Found a previous success download! Re-serving this render: ${resumeId} of ${userId}`,
      );

      return {
        workerId: previousSuccessJob.id,
        status: previousSuccessJob.status,
        downloadUrl: await this.s3Service.getObjectSignedUrl(
          previousSuccessJob.storageKey!,
          'attachment',
          undefined,
          'application/pdf',
        ),
      };
    }

    const resumeRenderJob = await this.prisma.resumeRenderWorker.create({
      data: {
        sourceHash: hash(resume.json),
        resumeId,
        userId,
      },
    });

    await this.renderQueue.add(RENDER_PDF_JOB_NAME, {
      workerId: resumeRenderJob.id,
    });

    return {
      workerId: resumeRenderJob.id,
      status: resumeRenderJob.status,
    };
  }

  private async checkPreviousSuccessRenderJob(resume: Resume, userId: number) {
    if (this.config.env === 'development') {
      this.logger.debug('Skipping check for previous successful render job in development mode');
      return null;
    }

    const latestSourceHash = hash(resume.json);

    const previousJob = await this.prisma.resumeRenderWorker.findFirst({
      where: {
        resumeId: resume.id,
        userId,
        status: 'COMPLETED',
      },
      orderBy: { createdAt: 'desc' },
    });

    return previousJob?.sourceHash === latestSourceHash && previousJob.storageKey
      ? previousJob
      : null;
  }

  async getRenderStatus(workerId: number, userId: number): Promise<IRenderStatusResponse> {
    const renderJob = await this.prisma.resumeRenderWorker.findUnique({
      where: { id: workerId, userId },
    });

    if (!renderJob) {
      throw new NotFoundException('Render job not found');
    }

    return {
      ...renderJob,
      ...(renderJob.status === 'COMPLETED' && renderJob.storageKey
        ? {
            downloadUrl: await this.s3Service.getObjectSignedUrl(
              renderJob.storageKey,
              'attachment',
              undefined,
              'application/pdf',
            ),
          }
        : {}),
    };
  }

  async getRenderedPdfBuffer(
    workerId: number,
    userId: number,
  ): Promise<{ buffer: Buffer; resumeName: string }> {
    const renderJob = await this.prisma.resumeRenderWorker.findUnique({
      where: { id: workerId, userId },
      include: { resume: { select: { name: true } } },
    });

    if (!renderJob) {
      throw new NotFoundException('Render job not found');
    }

    if (renderJob.status !== 'COMPLETED' || !renderJob.storageKey) {
      throw new ConflictException('Rendered PDF is not ready yet');
    }

    const buffer = await this.s3Service.getObjectBuffer(renderJob.storageKey);
    return { buffer, resumeName: renderJob.resume.name };
  }
}
