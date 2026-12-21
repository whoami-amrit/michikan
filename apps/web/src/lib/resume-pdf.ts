import { WorkerStatus } from 'db';
import ky from 'ky';
import type { ICreateRenderWorkerResponse, IRenderStatusResponse, IResumeJson } from 'shared';

import { api, API_PREFIX } from '@/lib/utils';

const MAX_CACHE_ENTRIES = 3;
const EPHEMERAL_RENDER_TIMEOUT_MS = 50_000;
const RENDER_POLL_INTERVAL_MS = 500;
const MAX_RENDER_POLL_ATTEMPTS = 120;

const resumePdfCache = new Map<string, Blob>();

function getResumePdfFilename(resumeName?: string): string {
  const slug = resumeName
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug ? `${slug}.pdf` : `resume-${new Date().toISOString().slice(0, 10)}.pdf`;
}

export function triggerPdfBlobDownload(blob: Blob, resumeName?: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', getResumePdfFilename(resumeName));
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value === 'undefined') {
    return 'null';
  }

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }

  if (typeof value !== 'object') {
    return 'null';
  }

  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }

  if (Array.isArray(value)) {
    const serializedItems = value.map((item) =>
      typeof item === 'undefined' ? 'null' : stableStringify(item),
    );
    return `[${serializedItems.join(',')}]`;
  }

  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .filter((key) => typeof record[key] !== 'undefined')
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);

  return `{${entries.join(',')}}`;
}

function getResumeJsonFingerprint(json: IResumeJson): string {
  return stableStringify(json);
}

export function makeResumePdfCacheKey(scope: string, json: IResumeJson): string {
  return `${scope}:${getResumeJsonFingerprint(json)}`;
}

export function getCachedResumePdfBlob(cacheKey: string): Blob | undefined {
  const cached = resumePdfCache.get(cacheKey);
  if (!cached) {
    return undefined;
  }

  resumePdfCache.delete(cacheKey);
  resumePdfCache.set(cacheKey, cached);
  return cached;
}

export function setCachedResumePdfBlob(cacheKey: string, blob: Blob): void {
  if (resumePdfCache.has(cacheKey)) {
    resumePdfCache.delete(cacheKey);
  }

  while (resumePdfCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = resumePdfCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    resumePdfCache.delete(oldestKey);
  }

  resumePdfCache.set(cacheKey, blob);
}

export function deleteCachedResumePdfBlob(cacheKey: string): void {
  resumePdfCache.delete(cacheKey);
}

export async function renderEphemeralPreviewPdf(
  json: IResumeJson,
  mode: 'authenticated' | 'guest',
  signal?: AbortSignal,
): Promise<Blob> {
  if (mode === 'authenticated') {
    return api
      .post('/resumes/preview', {
        json: { json },
        timeout: EPHEMERAL_RENDER_TIMEOUT_MS,
        signal,
      })
      .blob();
  }

  return ky
    .post(`${API_PREFIX}/resumes/guest/render`, {
      json: { json },
      timeout: EPHEMERAL_RENDER_TIMEOUT_MS,
      signal,
    })
    .blob();
}

const createAbortError = (signal?: AbortSignal): Error => {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }

  return new DOMException('Aborted', 'AbortError');
};

const sleepWithAbort = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });

export async function renderSavedResumePdf(resumeId: string, signal?: AbortSignal): Promise<Blob> {
  const workerInfo = await api
    .post(`/resumes/${resumeId}/render`, { signal })
    .json<ICreateRenderWorkerResponse>();

  let status = workerInfo.status;
  const { workerId } = workerInfo;
  let attempts = 0;

  while (status === WorkerStatus.IN_PROGRESS) {
    if (attempts >= MAX_RENDER_POLL_ATTEMPTS) {
      throw new Error('Resume rendering timed out. Please try again.');
    }

    attempts += 1;
    await sleepWithAbort(RENDER_POLL_INTERVAL_MS, signal);

    const pollResponse = await api
      .get(`/resumes/worker/${workerId}`, { signal })
      .json<IRenderStatusResponse>();

    status = pollResponse.status;
  }

  if (status === WorkerStatus.FAILED) {
    throw new Error('Resume rendering failed. Please try again.');
  }

  return api.get(`/resumes/worker/${workerId}/pdf`, { signal }).blob();
}
