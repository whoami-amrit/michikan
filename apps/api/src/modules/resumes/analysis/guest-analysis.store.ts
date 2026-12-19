import { createHash, randomBytes } from 'node:crypto';

import { ANALYSER_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { IGuestAnalysisResponse } from 'shared';

import type { IAnalyzerJobData } from './types';

/** @internal */
export const GUEST_ANALYSIS_UNGATED_WINDOW_MS = 48 * 60 * 60 * 1000;
/** @internal */
export const GUEST_ANALYSIS_RATE_LIMIT = 5;
/** @internal */
export const GUEST_ANALYSIS_RATE_WINDOW_SECONDS = 24 * 60 * 60;
/** @internal */
export const GUEST_ANALYSIS_JOB_TTL_SECONDS = 15 * 60;
/** @internal */
export const GUEST_ANALYSIS_UNGATED_UNTIL_KEY = 'guest-analysis:ungated-until';

const GUEST_ANALYSIS_JOB_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

const buildRateKey = (clientIp: string): string => {
  const normalizedIp = clientIp.trim().toLowerCase() || 'unknown';
  const ipHash = createHash('sha256').update(normalizedIp).digest('hex');
  return `guest-analysis:rate:${ipHash}`;
};

const buildJobKey = (jobId: string): string => `guest-analysis:job:${jobId}`;

export const generateGuestAnalysisJobId = (): string => randomBytes(24).toString('base64url');

const isValidGuestAnalysisJobId = (jobId: string): boolean =>
  GUEST_ANALYSIS_JOB_ID_REGEX.test(jobId);

interface IGuestAnalysisRedisClient {
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: (string | number)[]): Promise<unknown>;
  del(key: string): Promise<number>;
}

@Injectable()
export class GuestAnalysisStore {
  constructor(
    @InjectQueue(ANALYSER_QUEUE_NAME)
    private readonly analyserQueue: Queue<IAnalyzerJobData>,
  ) {}

  private async getClient(): Promise<IGuestAnalysisRedisClient> {
    return (await this.analyserQueue.client) as unknown as IGuestAnalysisRedisClient;
  }

  async getOrInitializeUngatedUntil(nowMs = Date.now()): Promise<string> {
    const client = await this.getClient();
    const defaultUntil = new Date(nowMs + GUEST_ANALYSIS_UNGATED_WINDOW_MS).toISOString();

    await client.set(GUEST_ANALYSIS_UNGATED_UNTIL_KEY, defaultUntil, 'NX');
    const stored = await client.get(GUEST_ANALYSIS_UNGATED_UNTIL_KEY);

    if (stored && !Number.isNaN(Date.parse(stored))) {
      return stored;
    }

    await client.set(GUEST_ANALYSIS_UNGATED_UNTIL_KEY, defaultUntil);
    return defaultUntil;
  }

  async reserveRateLimit(clientIp: string): Promise<void> {
    const client = await this.getClient();
    const rateKey = buildRateKey(clientIp);
    const count = await client.incr(rateKey);

    if (count === 1) {
      await client.expire(rateKey, GUEST_ANALYSIS_RATE_WINDOW_SECONDS);
    } else {
      const ttl = await client.ttl(rateKey);
      if (ttl < 0) {
        await client.expire(rateKey, GUEST_ANALYSIS_RATE_WINDOW_SECONDS);
      }
    }

    if (count > GUEST_ANALYSIS_RATE_LIMIT) {
      await client.decr(rateKey);
      throw new HttpException(
        'Guest analysis limit reached. Create a free account for 10 free AI runs.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async releaseRateLimit(clientIp: string): Promise<void> {
    const client = await this.getClient();
    const rateKey = buildRateKey(clientIp);
    const next = await client.decr(rateKey);
    if (next < 0) {
      await client.del(rateKey);
    }
  }

  async setJob(record: IGuestAnalysisResponse): Promise<void> {
    const client = await this.getClient();
    await client.set(
      buildJobKey(record.jobId),
      JSON.stringify(record),
      'EX',
      GUEST_ANALYSIS_JOB_TTL_SECONDS,
    );
  }

  async getJob(jobId: string): Promise<IGuestAnalysisResponse | null> {
    if (!isValidGuestAnalysisJobId(jobId)) {
      return null;
    }

    const client = await this.getClient();
    const raw = await client.get(buildJobKey(jobId));
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw) as IGuestAnalysisResponse;
    } catch {
      return null;
    }
  }

  async updateJob(
    jobId: string,
    patch: Partial<Omit<IGuestAnalysisResponse, 'jobId'>>,
  ): Promise<boolean> {
    const existing = await this.getJob(jobId);
    if (!existing) {
      return false;
    }

    await this.setJob({
      ...existing,
      ...patch,
      jobId: existing.jobId,
    });
    return true;
  }

  async deleteJob(jobId: string): Promise<void> {
    if (!isValidGuestAnalysisJobId(jobId)) {
      return;
    }

    const client = await this.getClient();
    await client.del(buildJobKey(jobId));
  }
}
