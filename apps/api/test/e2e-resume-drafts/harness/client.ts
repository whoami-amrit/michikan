import * as crypto from 'node:crypto';

import request from 'supertest';

import { type E2EMode, type IE2EConfig, loadE2EConfig } from './config';
import {
  type IContractControls,
  type IContractServerHandle,
  startContractServer,
} from './contract-server';
import {
  type ICreateResumeDraftInput,
  type IExtractResumeDraftResponse,
  type IResumeDraftListItem,
  type IResumeDraftResponse,
  type IUpdateResumeDraftInput,
  ResumeDraftResponseSchema,
} from './contracts';

export interface IE2EHttpResponse<T> {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: T;
  rawBody: unknown;
}

export interface IE2EUserSession {
  userId: number;
  cookie: string;
  verified: boolean;
}

export interface IE2EExtractFileInput {
  buffer: Buffer;
  filename: string;
  contentType: string;
  fieldName?: string;
}

export interface IE2EHarness {
  readonly mode: E2EMode;
  readonly baseUrl: string;
  readonly apiPrefix: string;
  readonly config: IE2EConfig;
  createSession(opts?: { verified?: boolean; plan?: 'FREE' | 'PRO' }): Promise<IE2EUserSession>;
  listDrafts(session: IE2EUserSession): Promise<IE2EHttpResponse<IResumeDraftListItem[]>>;
  createDraft(
    session: IE2EUserSession,
    body: ICreateResumeDraftInput,
  ): Promise<IE2EHttpResponse<IExtractResumeDraftResponse>>;
  extractDraft(
    session: IE2EUserSession,
    file: IE2EExtractFileInput,
  ): Promise<IE2EHttpResponse<IExtractResumeDraftResponse>>;
  getDraft(
    session: IE2EUserSession,
    draftId: string,
  ): Promise<IE2EHttpResponse<IResumeDraftResponse>>;
  patchDraft(
    session: IE2EUserSession,
    draftId: string,
    body: IUpdateResumeDraftInput,
  ): Promise<IE2EHttpResponse<IResumeDraftResponse>>;
  publishDraft(session: IE2EUserSession, draftId: string): Promise<IE2EHttpResponse<unknown>>;
  deleteDraft(session: IE2EUserSession, draftId: string): Promise<IE2EHttpResponse<undefined>>;
  pollDraftUntilSettled(
    session: IE2EUserSession,
    draftId: string,
    opts?: { timeoutMs?: number; intervalMs?: number },
  ): Promise<IResumeDraftResponse>;
  listResumes(session: IE2EUserSession): Promise<IE2EHttpResponse<unknown[]>>;
  getResume(session: IE2EUserSession, resumeId: number): Promise<IE2EHttpResponse<unknown>>;
  getAiUsage(session: IE2EUserSession): Promise<IE2EHttpResponse<unknown>>;
  rawRequest(
    method: 'get' | 'post' | 'patch' | 'delete',
    routePath: string,
    opts?: { cookie?: string; body?: unknown; includeApiPrefix?: boolean },
  ): Promise<IE2EHttpResponse<unknown>>;
  contractControls?: IContractControls;
  close(): Promise<void>;
}

function toTypedResponse<T>(res: request.Response): IE2EHttpResponse<T> {
  const rawBody: unknown = res.status === 204 ? undefined : res.body;
  const headers: Record<string, string | string[] | undefined> = res.headers;
  return {
    status: res.status,
    headers,
    body: rawBody as T,
    rawBody,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function extractCookieToken(setCookieHeader: string | string[] | undefined): string | null {
  if (!setCookieHeader) {
    return null;
  }
  const items = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const item of items) {
    const match = /access_token=([^;]+)/.exec(item);
    if (match?.[1]) {
      return `access_token=${match[1]}`;
    }
  }
  return null;
}

function buildMultipartPayload(
  fieldName: string,
  file: IE2EExtractFileInput,
): { contentType: string; body: Buffer } {
  let boundary = `----MichikanE2EBoundary${crypto.randomBytes(12).toString('hex')}`;
  while (file.buffer.includes(Buffer.from(boundary, 'latin1'))) {
    boundary = `----MichikanE2EBoundary${crypto.randomBytes(12).toString('hex')}`;
  }
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    'utf8',
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([header, file.buffer, footer]),
  };
}

function isLoopbackBlockedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return /EPERM|EACCES/i.test(String(error));
  }
  const record = error as { code?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  const message = typeof record.message === 'string' ? record.message : '';
  return (
    code === 'EPERM' ||
    code === 'EACCES' ||
    /EPERM|EACCES/i.test(message) ||
    /EPERM|EACCES/i.test(JSON.stringify(record))
  );
}

export async function createE2EHarness(overrides: Partial<IE2EConfig> = {}): Promise<IE2EHarness> {
  const loaded = loadE2EConfig();
  const config: IE2EConfig = {
    ...loaded,
    ...overrides,
  };

  let contractHandle: IContractServerHandle | null = null;
  let useInProcessTransport = false;

  if (config.mode === 'contract') {
    contractHandle = await startContractServer(config.apiPrefix);
    if (!contractHandle.baseUrl) {
      useInProcessTransport = true;
    } else {
      try {
        await request(contractHandle.baseUrl).get(`${config.apiPrefix}/health`);
      } catch (error) {
        if (isLoopbackBlockedError(error)) {
          useInProcessTransport = true;
          await contractHandle.stopListening();
        } else {
          await contractHandle.close();
          throw error;
        }
      }
    }
  }

  const baseUrl = contractHandle ? contractHandle.baseUrl : config.apiBaseUrl;
  const apiPrefix = config.apiPrefix;

  const dispatchJson = async <T>(
    method: 'get' | 'post' | 'patch' | 'delete',
    fullPath: string,
    opts: { cookie?: string; body?: unknown } = {},
  ): Promise<IE2EHttpResponse<T>> => {
    if (useInProcessTransport && contractHandle) {
      const headers: Record<string, string> = {};
      if (opts.cookie) {
        headers.cookie = opts.cookie;
      }
      let bodyBuf: Buffer | undefined;
      if (opts.body !== undefined) {
        headers['content-type'] = 'application/json';
        bodyBuf = Buffer.from(JSON.stringify(opts.body), 'utf8');
      }
      const dispatched = contractHandle.dispatchInProcess({
        method,
        url: fullPath,
        headers,
        body: bodyBuf,
      });
      return {
        status: dispatched.status,
        headers: dispatched.headers,
        body: dispatched.rawBody as T,
        rawBody: dispatched.rawBody,
      };
    }

    const agent = request(baseUrl);
    let reqBuilder: request.Test;
    switch (method) {
      case 'get':
        reqBuilder = agent.get(fullPath);
        break;
      case 'post':
        reqBuilder = agent.post(fullPath);
        break;
      case 'patch':
        reqBuilder = agent.patch(fullPath);
        break;
      case 'delete':
        reqBuilder = agent.delete(fullPath);
        break;
    }
    if (opts.cookie) {
      reqBuilder = reqBuilder.set('Cookie', opts.cookie);
    }
    if (opts.body !== undefined) {
      reqBuilder = reqBuilder.send(opts.body as string | object);
    }
    const res = await reqBuilder;
    return toTypedResponse<T>(res);
  };

  const createSession = async (
    opts: { verified?: boolean; plan?: 'FREE' | 'PRO' } = {},
  ): Promise<IE2EUserSession> => {
    if (contractHandle) {
      return contractHandle.createSession(opts);
    }

    let cookie = config.authCookie ?? '';
    if (!cookie) {
      if (!config.authEmail || !config.authPassword) {
        throw new Error(
          'Live E2E mode requires E2E_AUTH_COOKIE or both E2E_AUTH_EMAIL and E2E_AUTH_PASSWORD',
        );
      }
      const loginRes = await request(baseUrl)
        .post(`${apiPrefix}/auth/login`)
        .send({ email: config.authEmail, password: config.authPassword });
      if (loginRes.status < 200 || loginRes.status >= 300) {
        throw new Error(`Live login failed with HTTP ${loginRes.status}`);
      }
      const headers: Record<string, string | string[] | undefined> = loginRes.headers;
      const extracted = extractCookieToken(headers['set-cookie']);
      if (!extracted) {
        throw new Error('Live login response did not include access_token cookie');
      }
      cookie = extracted;
    }

    const meRes = await request(baseUrl).get(`${apiPrefix}/users/me`).set('Cookie', cookie);
    if (meRes.status !== 200) {
      throw new Error(`Failed to fetch live session user profile (HTTP ${meRes.status})`);
    }
    const meRaw: unknown = meRes.body;
    const meRecord =
      typeof meRaw === 'object' && meRaw !== null ? (meRaw as Record<string, unknown>) : {};
    if (typeof meRecord.id !== 'number') {
      throw new Error('Live /users/me response did not include numeric user id');
    }
    const userId = meRecord.id;
    const verified = typeof meRecord.verified === 'boolean' ? meRecord.verified : true;

    return {
      userId,
      cookie,
      verified,
    };
  };

  const getDraft = (
    session: IE2EUserSession,
    draftId: string,
  ): Promise<IE2EHttpResponse<IResumeDraftResponse>> =>
    dispatchJson<IResumeDraftResponse>('get', `${apiPrefix}/resumes/drafts/${draftId}`, {
      cookie: session.cookie,
    });

  return {
    mode: config.mode,
    baseUrl,
    apiPrefix,
    config,
    createSession,
    listDrafts: (session) =>
      dispatchJson<IResumeDraftListItem[]>('get', `${apiPrefix}/resumes/drafts`, {
        cookie: session.cookie,
      }),
    createDraft: (session, body) =>
      dispatchJson<IExtractResumeDraftResponse>('post', `${apiPrefix}/resumes/drafts`, {
        cookie: session.cookie,
        body,
      }),
    extractDraft: async (session, file) => {
      const fieldName = file.fieldName ?? 'file';
      if (useInProcessTransport && contractHandle) {
        const headers: Record<string, string> = {
          cookie: session.cookie,
        };
        let bodyBuf: Buffer = Buffer.alloc(0);
        if (!(file.buffer.length === 0 && file.filename === '')) {
          const multipart = buildMultipartPayload(fieldName, file);
          headers['content-type'] = multipart.contentType;
          bodyBuf = multipart.body;
        }
        const dispatched = contractHandle.dispatchInProcess({
          method: 'POST',
          url: `${apiPrefix}/resumes/drafts/extract`,
          headers,
          body: bodyBuf,
        });
        return {
          status: dispatched.status,
          headers: dispatched.headers,
          body: dispatched.rawBody as IExtractResumeDraftResponse,
          rawBody: dispatched.rawBody,
        };
      }

      const req = request(baseUrl)
        .post(`${apiPrefix}/resumes/drafts/extract`)
        .set('Cookie', session.cookie);
      if (file.buffer.length === 0 && file.filename === '') {
        const res = await req;
        return toTypedResponse<IExtractResumeDraftResponse>(res);
      }
      const res = await req.attach(fieldName, file.buffer, {
        filename: file.filename,
        contentType: file.contentType,
      });
      return toTypedResponse<IExtractResumeDraftResponse>(res);
    },
    getDraft,
    patchDraft: (session, draftId, body) =>
      dispatchJson<IResumeDraftResponse>('patch', `${apiPrefix}/resumes/drafts/${draftId}`, {
        cookie: session.cookie,
        body,
      }),
    publishDraft: (session, draftId) =>
      dispatchJson<unknown>('post', `${apiPrefix}/resumes/drafts/${draftId}/publish`, {
        cookie: session.cookie,
        body: {},
      }),
    deleteDraft: (session, draftId) =>
      dispatchJson<undefined>('delete', `${apiPrefix}/resumes/drafts/${draftId}`, {
        cookie: session.cookie,
      }),
    pollDraftUntilSettled: async (session, draftId, opts = {}) => {
      const timeoutMs = opts.timeoutMs ?? config.pollTimeoutMs;
      const intervalMs = opts.intervalMs ?? config.pollIntervalMs;
      const deadline = Date.now() + timeoutMs;

      while (Date.now() <= deadline) {
        const res = await getDraft(session, draftId);
        if (res.status !== 200) {
          throw new Error(`Polling draft ${draftId} returned unexpected HTTP ${res.status}`);
        }
        const parsed = ResumeDraftResponseSchema.parse(res.rawBody);
        if (
          parsed.extractionStatus === 'DONE' ||
          parsed.extractionStatus === 'FAILED' ||
          parsed.extractionStatus === 'NONE'
        ) {
          return parsed;
        }
        await delay(intervalMs);
      }

      throw new Error(`Draft ${draftId} did not settle within ${timeoutMs}ms`);
    },
    listResumes: (session) =>
      dispatchJson<unknown[]>('get', `${apiPrefix}/resumes`, {
        cookie: session.cookie,
      }),
    getResume: (session, resumeId) =>
      dispatchJson<unknown>('get', `${apiPrefix}/resumes/${resumeId}`, {
        cookie: session.cookie,
      }),
    getAiUsage: (session) =>
      dispatchJson<unknown>('get', `${apiPrefix}/users/me/ai-usage`, {
        cookie: session.cookie,
      }),
    rawRequest: (method, routePath, opts = {}) => {
      const fullPath = opts.includeApiPrefix === false ? routePath : `${apiPrefix}${routePath}`;
      return dispatchJson<unknown>(method, fullPath, {
        cookie: opts.cookie,
        body: opts.body,
      });
    },
    contractControls: contractHandle?.controls,
    close: async () => {
      if (contractHandle) {
        await contractHandle.close();
      }
    },
  };
}
