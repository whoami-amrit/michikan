import type { SupportedResumeMime } from './file-validator';

/**
 * BullMQ job payload for asynchronous authenticated resume extraction.
 */
export interface IExtractResumeJobData {
  draftId: string;
  userId: number;
  aiRunId: number;
  s3Key: string;
  mimeType: SupportedResumeMime;
  originalFilename: string;
}

/**
 * BullMQ job payload for asynchronous guest resume extraction.
 */
export interface IExtractGuestResumeJobData {
  jobId: string;
  s3Key: string;
  mimeType: SupportedResumeMime;
  originalFilename: string;
  clientIp: string;
}

export type ExtractQueueJobData = IExtractResumeJobData | IExtractGuestResumeJobData;
