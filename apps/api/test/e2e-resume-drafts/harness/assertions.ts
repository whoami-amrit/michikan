import { type IE2EHttpResponse } from './client';
import {
  AiUsageResponseSchema,
  CreateResumeSchema,
  ExtractResumeDraftResponseSchema,
  type IAiUsageResponse,
  type IExtractResumeDraftResponse,
  type IProblemDetails,
  type IPublishedResumeResponse,
  type IResumeDraftListItem,
  type IResumeDraftResponse,
  ProblemDetailsSchema,
  PublishedResumeResponseSchema,
  ResumeDraftListItemSchema,
  ResumeDraftResponseSchema,
} from './contracts';

export function expectProblemDetails(
  res: IE2EHttpResponse<unknown>,
  expectedStatus: number | readonly number[],
  titlePattern?: RegExp,
): IProblemDetails {
  const allowed = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
  expect(allowed).toContain(res.status);
  const parsed = ProblemDetailsSchema.parse(res.rawBody);
  expect(parsed.status).toBe(res.status);
  if (titlePattern) {
    expect(parsed.title).toMatch(titlePattern);
  }
  return parsed;
}

export function expectDraftResponse(
  res: IE2EHttpResponse<unknown>,
  expectedStatus = 200,
): IResumeDraftResponse {
  expect(res.status).toBe(expectedStatus);
  return ResumeDraftResponseSchema.parse(res.rawBody);
}

export function expectExtractResponse(
  res: IE2EHttpResponse<unknown>,
  expectedStatus = 202,
): IExtractResumeDraftResponse {
  expect(res.status).toBe(expectedStatus);
  return ExtractResumeDraftResponseSchema.parse(res.rawBody);
}

export function expectDraftListResponse(
  res: IE2EHttpResponse<unknown>,
  expectedStatus = 200,
): IResumeDraftListItem[] {
  expect(res.status).toBe(expectedStatus);
  expect(Array.isArray(res.rawBody)).toBe(true);
  return (res.rawBody as unknown[]).map((item) => ResumeDraftListItemSchema.parse(item));
}

export function expectPublishedResume(
  res: IE2EHttpResponse<unknown>,
  expectedStatus = 201,
): IPublishedResumeResponse {
  expect(res.status).toBe(expectedStatus);
  return PublishedResumeResponseSchema.parse(res.rawBody);
}

export function expectPassesCreateResumeSchema(name: string, json: unknown): void {
  const result = CreateResumeSchema.safeParse({ name, json });
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`CreateResumeSchema validation failed: ${details}`);
  }
}

export function expectAiUsageResponse(
  res: IE2EHttpResponse<unknown>,
  expectedStatus = 200,
): IAiUsageResponse {
  expect(res.status).toBe(expectedStatus);
  return AiUsageResponseSchema.parse(res.rawBody);
}
