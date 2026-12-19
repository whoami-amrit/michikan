import { createHash, randomBytes } from 'node:crypto';

import { RESUME_EXTRACT_QUEUE_NAME } from '@common/constants';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { IGuestExtractResumeResponse } from 'shared';

import type { ExtractQueueJobData } from './types';

/** @internal */
export const GUEST_EXTRACT_RATE_LIMIT = 3;
/** @internal */
export const GUEST_EXTRACT_RATE_WINDOW_SECONDS = 24 * 60 * 60;
/** @internal */
export const GUEST_EXTRACT_JOB_TTL_SECONDS = 15 * 60;

const GUEST_JOB_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

const buildRateKey = (clientIp: string): string => {
  const normalizedIp = clientIp.trim().toLowerCase() || 'unknown';
  const ipHash = createHash('sha256').update(normalizedIp).digest('hex');
  return `guest-extract:rate:${ipHash}`;
};

const buildJobKey = (jobId: string): string => `guest-extract:job:${jobId}`;

export const generateGuestExtractionJobId = (): string => randomBytes(24).toString('base64url');

const isValidGuestExtractionJobId = (jobId: string): boolean => GUEST_JOB_ID_REGEX.test(jobId);

interface IGuestExtractionRedisClient {
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(key: string): Promise<number>;
}

/**
 * Manages ephemeral Valkey/Redis state and per-IP rate limiting for guest resume
 * extractions, shared between the API process and extraction worker.
 */
@Injectable()
export class GuestExtractionStore {
  constructor(
    @InjectQueue(RESUME_EXTRACT_QUEUE_NAME)
    private readonly extractQueue: Queue<ExtractQueueJobData>,
  ) {}

  private async getClient(): Promise<IGuestExtractionRedisClient> {
    return (await this.extractQueue.client) as unknown as IGuestExtractionRedisClient;
  }

  async reserveRateLimit(clientIp: string): Promise<void> {
    const client = await this.getClient();
    const rateKey = buildRateKey(clientIp);
    const count = await client.incr(rateKey);

    if (count === 1) {
      await client.expire(rateKey, GUEST_EXTRACT_RATE_WINDOW_SECONDS);
    } else {
      const ttl = await client.ttl(rateKey);
      if (ttl < 0) {
        await client.expire(rateKey, GUEST_EXTRACT_RATE_WINDOW_SECONDS);
      }
    }

    if (count > GUEST_EXTRACT_RATE_LIMIT) {
      await client.decr(rateKey);
      throw new HttpException(
        'Guest import limit reached. Create a free account for 10 free AI runs.',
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

  async setJob(record: IGuestExtractResumeResponse): Promise<void> {
    const client = await this.getClient();
    await client.set(
      buildJobKey(record.jobId),
      JSON.stringify(record),
      'EX',
      GUEST_EXTRACT_JOB_TTL_SECONDS,
    );
  }

  async getJob(jobId: string): Promise<IGuestExtractResumeResponse | null> {
    if (!isValidGuestExtractionJobId(jobId)) {
      return null;
    }

    const client = await this.getClient();
    const raw = await client.get(buildJobKey(jobId));
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw) as IGuestExtractResumeResponse;
    } catch {
      return null;
    }
  }

  async updateJob(
    jobId: string,
    patch: Partial<Omit<IGuestExtractResumeResponse, 'jobId'>>,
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
    if (!isValidGuestExtractionJobId(jobId)) {
      return;
    }

    const client = await this.getClient();
    await client.del(buildJobKey(jobId));
  }
}
