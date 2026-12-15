import { ANALYSER_QUEUE_NAME, GUEST_RESUME_ANALYZER_JOB_NAME } from '@common/constants';
import appConfig, { type IAppConfig } from '@config/app.config';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ResumeAnalysisStatus } from 'db';
import type { IGuestAnalysisConfigResponse, IGuestAnalysisResponse, IResumeJson } from 'shared';

import { generateGuestAnalysisJobId, GuestAnalysisStore } from './guest-analysis.store';
import type { IAnalyzerJobData } from './types';

@Injectable()
export class GuestAnalysisService implements OnModuleInit {
  private readonly logger = new Logger(GuestAnalysisService.name);

  constructor(
    @InjectQueue(ANALYSER_QUEUE_NAME)
    private readonly analyserQueue: Queue<IAnalyzerJobData>,
    private readonly guestAnalysisStore: GuestAnalysisStore,
    @Inject(appConfig.KEY)
    private readonly config: IAppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.guestAiAnalysisUngatedUntil) {
      return;
    }

    try {
      await this.guestAnalysisStore.getOrInitializeUngatedUntil();
    } catch (error) {
      this.logger.warn(
        'Failed to initialize guest AI analysis timer on startup',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async getConfig(nowMs = Date.now()): Promise<IGuestAnalysisConfigResponse> {
    const override = this.config.guestAiAnalysisUngatedUntil;

    if (override === 'disabled') {
      return {
        enabled: false,
        ungatedUntil: null,
      };
    }

    const ungatedUntil = override
      ? new Date(Date.parse(override)).toISOString()
      : await this.guestAnalysisStore.getOrInitializeUngatedUntil(nowMs);

    return {
      enabled: nowMs < Date.parse(ungatedUntil),
      ungatedUntil,
    };
  }

  async startAnalysis(clientIp: string, json: IResumeJson): Promise<IGuestAnalysisResponse> {
    const config = await this.getConfig();
    if (!config.enabled) {
      throw new ForbiddenException(
        'Guest AI analysis window has ended. Log in to unlock AI analysis.',
      );
    }

    await this.guestAnalysisStore.reserveRateLimit(clientIp);

    const jobId = generateGuestAnalysisJobId();
    let stateCreated = false;

    const initialRecord: IGuestAnalysisResponse = {
      jobId,
      status: ResumeAnalysisStatus.QUEUED,
      report: null,
      analysisError: null,
    };

    try {
      await this.guestAnalysisStore.setJob(initialRecord);
      stateCreated = true;

      await this.analyserQueue.add(
        GUEST_RESUME_ANALYZER_JOB_NAME,
        {
          type: GUEST_RESUME_ANALYZER_JOB_NAME,
          jobId,
          json,
          clientIp,
        },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 2000 },
        },
      );

      return initialRecord;
    } catch (error) {
      await this.compensateFailedAnalysis(clientIp, jobId, stateCreated);
      throw error;
    }
  }

  async getAnalysis(jobId: string): Promise<IGuestAnalysisResponse> {
    const job = await this.guestAnalysisStore.getJob(jobId);
    if (!job) {
      throw new NotFoundException('Analysis job not found or expired');
    }

    return job;
  }

  private async compensateFailedAnalysis(
    clientIp: string,
    jobId: string,
    stateCreated: boolean,
  ): Promise<void> {
    await this.runBestEffortCompensation('release guest analysis rate limit', () =>
      this.guestAnalysisStore.releaseRateLimit(clientIp),
    );
    if (stateCreated) {
      await this.runBestEffortCompensation('delete orphaned guest analysis state', () =>
        this.guestAnalysisStore.deleteJob(jobId),
      );
    }
  }

  private async runBestEffortCompensation(
    action: string,
    task: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await task();
    } catch (error) {
      this.logger.warn(
        `Failed to ${action} during guest analysis rollback`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
