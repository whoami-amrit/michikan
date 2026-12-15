import { RegisterQueueOptions } from '@nestjs/bullmq';

export const ACCESS_TOKEN_USER_DATA_KEY = 'user';
export const ACCESS_TOKEN_COOKIE_KEY = 'access_token';
export const REFRESH_TOKEN_COOKIE_KEY = 'refresh_token';
export const PUBLIC_ACCESS_TAG = 'isPublic';
export const ALLOW_UNVERIFIED_TAG = 'allowUnverified';

export const RENDER_QUEUE_NAME = 'resumes';
export const RENDER_PDF_JOB_NAME = 'render-pdf';
export const RENDER_PREVIEW_PDF_JOB_NAME = 'render-preview-pdf' as const;

export const ANALYSER_QUEUE_NAME = 'analysis';
export const RESUME_ANALYZER_JOB_NAME = 'resume-analyzer' as const;
export const GUEST_RESUME_ANALYZER_JOB_NAME = 'guest-resume-analyzer' as const;

export const EMAIL_QUEUE_NAME = 'email';
export const OTP_EMAIL_JOB_NAME = 'otp-email';

export const RESUME_EXTRACT_QUEUE_NAME = 'resume-extract';
export const EXTRACT_RESUME_JOB_NAME = 'extract-resume' as const;
export const EXTRACT_GUEST_RESUME_JOB_NAME = 'extract-guest-resume' as const;
export const CLEANUP_EXPIRED_DRAFTS_JOB_NAME = 'cleanup-expired-drafts' as const;

export const COMMON_BULL_QUEUE_OPTIONS: Omit<RegisterQueueOptions, 'name'> = {
  defaultJobOptions: {
    removeOnComplete: { count: 100, age: 24 * 3600 },
    removeOnFail: { count: 100, age: 7 * 24 * 3600 }, // save for a week for debugging
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000, // 2 seconds between initial retry, increasing
    },
  },
};
