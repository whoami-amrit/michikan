import { createHash, randomBytes } from 'node:crypto';

import { HttpException, HttpStatus, type Logger } from '@nestjs/common';

const GUEST_JOB_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

const buildRateKey = (namespace: string, clientIp: string): string => {
  const normalizedIp = clientIp.trim().toLowerCase() || 'unknown';
  const ipHash = createHash('sha256').update(normalizedIp).digest('hex');
  return `${namespace}:rate:${ipHash}`;
};

const buildJobKey = (namespace: string, jobId: string): string => `${namespace}:job:${jobId}`;

export const generateGuestJobId = (): string => randomBytes(24).toString('base64url');

const isValidGuestJobId = (jobId: string): boolean => GUEST_JOB_ID_REGEX.test(jobId);

interface IGuestRedisClient {
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: (string | number)[]): Promise<unknown>;
  del(key: string): Promise<number>;
}

const isGuestRedisClient = (value: unknown): value is IGuestRedisClient => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<Record<keyof IGuestRedisClient, unknown>>;
  return (
    typeof candidate.incr === 'function' &&
    typeof candidate.decr === 'function' &&
    typeof candidate.expire === 'function' &&
    typeof candidate.ttl === 'function' &&
    typeof candidate.get === 'function' &&
    typeof candidate.set === 'function' &&
    typeof candidate.del === 'function'
  );
};

interface IGuestJobStoreConfig {
  namespace: string;
  clientLabel: string;
  rateLimit: number;
  rateLimitMessage: string;
  rateWindowSeconds: number;
  jobTtlSeconds: number;
}

export class GuestJobStore<TJob extends { jobId: string }> {
  constructor(
    private readonly queue: { readonly client: Promise<unknown> },
    private readonly config: IGuestJobStoreConfig,
  ) {}

  async getClient(): Promise<IGuestRedisClient> {
    const client: unknown = await this.queue.client;
    if (!isGuestRedisClient(client)) {
      throw new Error(`${this.config.clientLabel} Redis client does not support required commands`);
    }

    return client;
  }

  async reserveRateLimit(clientIp: string): Promise<void> {
    const client = await this.getClient();
    const rateKey = buildRateKey(this.config.namespace, clientIp);
    const count = await client.incr(rateKey);

    if (count === 1) {
      await client.expire(rateKey, this.config.rateWindowSeconds);
    } else {
      const ttl = await client.ttl(rateKey);
      if (ttl < 0) {
        await client.expire(rateKey, this.config.rateWindowSeconds);
      }
    }

    if (count > this.config.rateLimit) {
      await client.decr(rateKey);
      throw new HttpException(this.config.rateLimitMessage, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async releaseRateLimit(clientIp: string): Promise<void> {
    const client = await this.getClient();
    const rateKey = buildRateKey(this.config.namespace, clientIp);
    const next = await client.decr(rateKey);
    if (next < 0) {
      await client.del(rateKey);
    }
  }

  async setJob(record: TJob): Promise<void> {
    const client = await this.getClient();
    await client.set(
      buildJobKey(this.config.namespace, record.jobId),
      JSON.stringify(record),
      'EX',
      this.config.jobTtlSeconds,
    );
  }

  async getJob(jobId: string): Promise<TJob | null> {
    if (!isValidGuestJobId(jobId)) {
      return null;
    }

    const client = await this.getClient();
    const raw = await client.get(buildJobKey(this.config.namespace, jobId));
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw) as TJob;
    } catch {
      return null;
    }
  }

  async updateJob(jobId: string, patch: Partial<Omit<TJob, 'jobId'>>): Promise<boolean> {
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
    if (!isValidGuestJobId(jobId)) {
      return;
    }

    const client = await this.getClient();
    await client.del(buildJobKey(this.config.namespace, jobId));
  }
}

export async function runBestEffortCompensation(
  logger: Logger,
  context: string,
  action: string,
  task: () => Promise<unknown>,
): Promise<void> {
  try {
    await task();
  } catch (error) {
    logger.warn(
      `Failed to ${action} during ${context} rollback`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}
