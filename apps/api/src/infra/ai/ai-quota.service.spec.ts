import { QuotaExceededError } from '@common/errors/quota-exceeded.error';
import { HttpException, HttpStatus } from '@nestjs/common';
import { AiRunKind, AiRunStatus, Plan, type Prisma } from 'db';

import type { PrismaService } from '@/infra/database/prisma.service';

import { AiQuotaService, RESERVATION_TTL_MS } from './ai-quota.service';

interface IAiRunRecord {
  id: number;
  userId: number;
  kind: AiRunKind;
  status: AiRunStatus;
  createdAt: Date;
}

interface IUserRecord {
  plan: Plan;
  planExpiresAt: Date | null;
}

interface ICountWhere {
  userId: number;
  kind: AiRunKind;
  createdAt: { gte: Date };
  OR: { status: AiRunStatus; createdAt?: { gte: Date } }[];
}

function asStub<T>(value: unknown): T {
  return value as T;
}

const FIXED_NOW = new Date('2026-12-21T14:30:00.000Z');
const EXPECTED_RESET_ISO = '2026-12-22T00:00:00.000Z';

function createHarness(user: IUserRecord, initialRuns: IAiRunRecord[] = []) {
  const runs = initialRuns.map((run) => ({ ...run }));
  let nextId = runs.length + 1;

  const count = jest.fn(({ where }: { where: ICountWhere }) => {
    const matched = runs.filter((run) => {
      if (run.userId !== where.userId) {
        return false;
      }
      if (run.kind !== where.kind) {
        return false;
      }
      if (run.createdAt.getTime() < where.createdAt.gte.getTime()) {
        return false;
      }
      return where.OR.some((clause) => {
        if (run.status !== clause.status) {
          return false;
        }
        if (clause.createdAt) {
          return run.createdAt.getTime() >= clause.createdAt.gte.getTime();
        }
        return true;
      });
    });
    return Promise.resolve(matched.length);
  });

  const create = jest.fn(({ data }: { data: { userId: number; kind: AiRunKind } }) => {
    const created: IAiRunRecord = {
      id: nextId,
      userId: data.userId,
      kind: data.kind,
      status: AiRunStatus.RESERVED,
      createdAt: new Date(FIXED_NOW.getTime()),
    };
    nextId += 1;
    runs.push(created);
    return Promise.resolve(created);
  });

  const db = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findUniqueOrThrow: jest.fn().mockResolvedValue(user),
    },
    aiRun: {
      count,
      create,
    },
  };

  const service = new AiQuotaService(asStub<PrismaService>(db));
  const tx = asStub<Prisma.TransactionClient>(db);

  return { service, tx, runs, count, create };
}

function makeRuns(
  count: number,
  overrides: {
    userId?: number;
    kind: AiRunKind;
    status?: AiRunStatus;
    createdAt?: Date;
  },
): IAiRunRecord[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    userId: overrides.userId ?? 1,
    kind: overrides.kind,
    status: overrides.status ?? AiRunStatus.SUCCEEDED,
    createdAt: overrides.createdAt ?? new Date('2026-12-21T08:00:00.000Z'),
  }));
}

describe('AiQuotaService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('allows FREE user 10 analysis runs per UTC day and rejects the 11th with QuotaExceededError', async () => {
    const existing = makeRuns(9, { kind: AiRunKind.RESUME_ANALYSIS });
    const { service, tx } = createHarness({ plan: Plan.FREE, planExpiresAt: null }, existing);

    const reserved = await service.reserve(1, AiRunKind.RESUME_ANALYSIS, tx);
    expect(reserved.kind).toBe(AiRunKind.RESUME_ANALYSIS);

    const usage = await service.getUsage(1);
    expect(usage).toStrictEqual({
      plan: Plan.FREE,
      used: 10,
      limit: 10,
      window: 'day',
      resetsAt: EXPECTED_RESET_ISO,
    });

    await expect(service.reserve(1, AiRunKind.RESUME_ANALYSIS, tx)).rejects.toThrow(
      QuotaExceededError,
    );
  });

  it('allows PRO user 100 analysis runs per UTC day and rejects the 101st with QuotaExceededError', async () => {
    const existing = makeRuns(99, { kind: AiRunKind.RESUME_ANALYSIS });
    const { service, tx } = createHarness(
      { plan: Plan.PRO, planExpiresAt: new Date('2027-01-01T00:00:00.000Z') },
      existing,
    );

    const reserved = await service.reserve(1, AiRunKind.RESUME_ANALYSIS, tx);
    expect(reserved.kind).toBe(AiRunKind.RESUME_ANALYSIS);

    const usage = await service.getUsage(1);
    expect(usage).toStrictEqual({
      plan: Plan.PRO,
      used: 100,
      limit: 100,
      window: 'day',
      resetsAt: EXPECTED_RESET_ISO,
    });

    await expect(service.reserve(1, AiRunKind.RESUME_ANALYSIS, tx)).rejects.toThrow(
      QuotaExceededError,
    );
  });

  it('enforces a 12 per UTC day extraction limit independently for FREE and PRO users', async () => {
    const freeExisting = makeRuns(11, { kind: AiRunKind.RESUME_EXTRACTION });
    const freeHarness = createHarness({ plan: Plan.FREE, planExpiresAt: null }, freeExisting);

    const freeReserved = await freeHarness.service.reserve(
      1,
      AiRunKind.RESUME_EXTRACTION,
      freeHarness.tx,
    );
    expect(freeReserved.kind).toBe(AiRunKind.RESUME_EXTRACTION);

    await expect(
      freeHarness.service.reserve(1, AiRunKind.RESUME_EXTRACTION, freeHarness.tx),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      message: 'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
    });

    const proExisting = makeRuns(12, { kind: AiRunKind.RESUME_EXTRACTION });
    const proHarness = createHarness(
      { plan: Plan.PRO, planExpiresAt: new Date('2027-01-01T00:00:00.000Z') },
      proExisting,
    );

    const caught = await proHarness.service
      .reserve(1, AiRunKind.RESUME_EXTRACTION, proHarness.tx)
      .catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((caught as HttpException).message).toBe(
      'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
    );
  });

  it('counts analysis runs and extraction runs independently', async () => {
    const extractions = makeRuns(12, { kind: AiRunKind.RESUME_EXTRACTION });
    const { service, tx } = createHarness({ plan: Plan.FREE, planExpiresAt: null }, extractions);

    expect(await service.getUsage(1)).toStrictEqual({
      plan: Plan.FREE,
      used: 0,
      limit: 10,
      window: 'day',
      resetsAt: EXPECTED_RESET_ISO,
    });

    const analysisRun = await service.reserve(1, AiRunKind.RESUME_ANALYSIS, tx);
    expect(analysisRun.kind).toBe(AiRunKind.RESUME_ANALYSIS);

    const analysesHarness = createHarness(
      { plan: Plan.FREE, planExpiresAt: null },
      makeRuns(10, { kind: AiRunKind.RESUME_ANALYSIS }),
    );
    const extractionRun = await analysesHarness.service.reserve(
      1,
      AiRunKind.RESUME_EXTRACTION,
      analysesHarness.tx,
    );
    expect(extractionRun.kind).toBe(AiRunKind.RESUME_EXTRACTION);
  });

  it('excludes stale RESERVED runs older than RESERVATION_TTL_MS and runs from prior UTC days', async () => {
    const staleReservedAt = new Date(FIXED_NOW.getTime() - RESERVATION_TTL_MS - 1000);
    const freshReservedAt = new Date(FIXED_NOW.getTime() - RESERVATION_TTL_MS + 1000);
    const yesterday = new Date('2026-12-20T23:59:59.999Z');

    const runs: IAiRunRecord[] = [
      {
        id: 1,
        userId: 1,
        kind: AiRunKind.RESUME_ANALYSIS,
        status: AiRunStatus.RESERVED,
        createdAt: staleReservedAt,
      },
      {
        id: 2,
        userId: 1,
        kind: AiRunKind.RESUME_ANALYSIS,
        status: AiRunStatus.RESERVED,
        createdAt: freshReservedAt,
      },
      {
        id: 3,
        userId: 1,
        kind: AiRunKind.RESUME_ANALYSIS,
        status: AiRunStatus.SUCCEEDED,
        createdAt: yesterday,
      },
      {
        id: 4,
        userId: 1,
        kind: AiRunKind.RESUME_EXTRACTION,
        status: AiRunStatus.RESERVED,
        createdAt: staleReservedAt,
      },
      {
        id: 5,
        userId: 1,
        kind: AiRunKind.RESUME_EXTRACTION,
        status: AiRunStatus.SUCCEEDED,
        createdAt: yesterday,
      },
    ];

    const { service, count } = createHarness({ plan: Plan.FREE, planExpiresAt: null }, runs);

    expect(await service.getUsage(1)).toStrictEqual({
      plan: Plan.FREE,
      used: 1,
      limit: 10,
      window: 'day',
      resetsAt: EXPECTED_RESET_ISO,
    });
    expect(count).toHaveBeenCalledWith({
      where: {
        userId: 1,
        kind: AiRunKind.RESUME_ANALYSIS,
        createdAt: { gte: new Date('2026-12-21T00:00:00.000Z') },
        OR: [
          { status: AiRunStatus.SUCCEEDED },
          {
            status: AiRunStatus.RESERVED,
            createdAt: { gte: new Date(FIXED_NOW.getTime() - RESERVATION_TTL_MS) },
          },
        ],
      },
    });
  });
});
