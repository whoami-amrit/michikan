import * as fs from 'node:fs';
import * as path from 'node:path';

export type E2EMode = 'contract' | 'live';

export interface IE2EConfig {
  mode: E2EMode;
  apiBaseUrl: string;
  apiPrefix: string;
  authEmail?: string;
  authPassword?: string;
  authCookie?: string;
  sampleResumesDir: string;
  pollIntervalMs: number;
  pollTimeoutMs: number;
  repoRoot: string;
}

export const DEFAULT_API_PREFIX = '/api/v1';
export const DEFAULT_SAMPLE_RESUMES_DIR =
  '/Users/amrit-pitchsense/Documents/drive-download-20261201T141356Z-1-001';

function resolveRepoRoot(): string {
  let current = path.resolve(__dirname);
  for (let depth = 0; depth < 8; depth += 1) {
    if (fs.existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return path.resolve(__dirname, '../../../../..');
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function trimOrUndefined(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function loadE2EConfig(env: NodeJS.ProcessEnv = process.env): IE2EConfig {
  const apiUrl = env.E2E_API_URL?.trim().replace(/\/+$/, '') ?? '';
  let mode: E2EMode = 'contract';
  if (env.E2E_MODE === 'live') {
    mode = 'live';
  } else if (env.E2E_MODE === 'contract') {
    mode = 'contract';
  } else if (apiUrl.length > 0) {
    mode = 'live';
  }

  const defaultPollInterval = mode === 'live' ? 1500 : 40;
  const defaultPollTimeout = mode === 'live' ? 60000 : 15000;

  return {
    mode,
    apiBaseUrl: apiUrl.length > 0 ? apiUrl : 'http://127.0.0.1:0',
    apiPrefix: trimOrUndefined(env.E2E_API_PREFIX) ?? DEFAULT_API_PREFIX,
    authEmail: trimOrUndefined(env.E2E_AUTH_EMAIL),
    authPassword: trimOrUndefined(env.E2E_AUTH_PASSWORD),
    authCookie: trimOrUndefined(env.E2E_AUTH_COOKIE),
    sampleResumesDir: trimOrUndefined(env.E2E_SAMPLE_RESUMES_DIR) ?? DEFAULT_SAMPLE_RESUMES_DIR,
    pollIntervalMs: parsePositiveInt(env.E2E_POLL_INTERVAL_MS, defaultPollInterval),
    pollTimeoutMs: parsePositiveInt(env.E2E_POLL_TIMEOUT_MS, defaultPollTimeout),
    repoRoot: resolveRepoRoot(),
  };
}
