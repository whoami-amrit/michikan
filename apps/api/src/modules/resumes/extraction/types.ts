import type { SupportedResumeMime } from './file-validator';

export interface IExtractResumeJobData {
  draftId: string;
  userId: number;
  aiRunId: number;
  s3Key: string;
  mimeType: SupportedResumeMime;
  originalFilename: string;
}

export interface IExtractGuestResumeJobData {
  jobId: string;
  s3Key: string;
  mimeType: SupportedResumeMime;
  originalFilename: string;
  clientIp: string;
}

export type ExtractQueueJobData = IExtractResumeJobData | IExtractGuestResumeJobData;
