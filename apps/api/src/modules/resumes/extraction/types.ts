import type { SupportedResumeMime } from './file-validator';

/**
 * BullMQ job payload for asynchronous resume extraction.
 */
export interface IExtractResumeJobData {
  draftId: string;
  userId: number;
  aiRunId: number;
  s3Key: string;
  mimeType: SupportedResumeMime;
  originalFilename: string;
}
