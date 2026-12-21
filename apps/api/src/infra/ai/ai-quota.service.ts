import { QuotaExceededError } from '@common/errors/quota-exceeded.error';
import { getEffectivePlan } from '@common/utils/plan';
import { HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { type AiRun, AiRunKind, AiRunStatus, Plan, Prisma } from 'db';
import { IAiUsageResponse } from 'shared';

import { PrismaService } from '@/infra/database/prisma.service';

import type { IAiUsage } from './ai.service';

const FREE_DAILY_RUN_LIMIT = 10;
const PRO_DAILY_RUN_LIMIT = 100;
const DAILY_RESUME_UPLOAD_LIMIT = 12;
export const RESERVATION_TTL_MS = 15 * 60 * 1000;

type DbType = PrismaService | Prisma.TransactionClient;

const serialiseReservationsOfUser = (tx: Prisma.TransactionClient, userId: number) =>
  tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

const startOfUtcDay = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

const nextUtcMidnight = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

const analysisQuotaFor = (plan: Plan, now: Date) => ({
  limit: plan === Plan.PRO ? PRO_DAILY_RUN_LIMIT : FREE_DAILY_RUN_LIMIT,
  window: 'day' as const,
  windowStart: startOfUtcDay(now),
  resetsAt: nextUtcMidnight(now),
});

@Injectable()
export class AiQuotaService {
  private readonly logger = new Logger(AiQuotaService.name);

  constructor(private readonly prisma: PrismaService) {}

  withUserLock<T>(userId: number, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await serialiseReservationsOfUser(tx, userId);
      return work(tx);
    });
  }

  async reserve(userId: number, kind: AiRunKind, tx: Prisma.TransactionClient): Promise<AiRun> {
    await serialiseReservationsOfUser(tx, userId);

    const now = new Date();
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    const plan = getEffectivePlan(user, now);
    const used = await this.countUsed(tx, userId, kind, now);

    if (kind === AiRunKind.RESUME_EXTRACTION) {
      if (used >= DAILY_RESUME_UPLOAD_LIMIT) {
        throw new HttpException(
          'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } else {
      const { limit } = analysisQuotaFor(plan, now);
      if (used >= limit) {
        throw new QuotaExceededError();
      }
    }

    return tx.aiRun.create({ data: { userId, kind } });
  }

  async settleSucceeded(aiRunId: number, usage: IAiUsage, db: DbType = this.prisma): Promise<void> {
    const { count } = await db.aiRun.updateMany({
      where: { id: aiRunId, status: { in: [AiRunStatus.RESERVED, AiRunStatus.FAILED] } },
      data: {
        status: AiRunStatus.SUCCEEDED,
        generationId: usage.generationId || null,
        promptTokens: usage.promptTokens,
        cachedTokens: usage.cachedTokens,
        completionTokens: usage.completionTokens,
        cost: usage.cost,
        settledAt: new Date(),
      },
    });

    if (count === 0) {
      this.logger.warn(`AiRun ${aiRunId} was not settleable as SUCCEEDED`);
    }
  }

  async settleFailed(
    aiRunId: number,
    generationId?: string,
    db: DbType = this.prisma,
  ): Promise<void> {
    await db.aiRun.updateMany({
      where: { id: aiRunId, status: AiRunStatus.RESERVED },
      data: {
        status: AiRunStatus.FAILED,
        settledAt: new Date(),
        ...(generationId && { generationId }),
      },
    });
  }

  async getUsage(userId: number): Promise<IAiUsageResponse> {
    const now = new Date();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const plan = getEffectivePlan(user, now);
    const { limit, window, resetsAt } = analysisQuotaFor(plan, now);

    return {
      plan,
      used: await this.countUsed(this.prisma, userId, AiRunKind.RESUME_ANALYSIS, now),
      limit,
      window,
      resetsAt: resetsAt.toISOString(),
    };
  }

  private countUsed(db: DbType, userId: number, kind: AiRunKind, now: Date): Promise<number> {
    const windowStart = startOfUtcDay(now);
    const staleBefore = new Date(now.getTime() - RESERVATION_TTL_MS);

    return db.aiRun.count({
      where: {
        userId,
        kind,
        createdAt: { gte: windowStart },
        OR: [
          { status: AiRunStatus.SUCCEEDED },
          { status: AiRunStatus.RESERVED, createdAt: { gte: staleBefore } },
        ],
      },
    });
  }
}
