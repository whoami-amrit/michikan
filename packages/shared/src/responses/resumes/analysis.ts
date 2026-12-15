import type { ResumeAnalysisError, ResumeAnalysisStatus } from 'db';

import type { IResumeAnalysisSnapshot } from '../../analysis';

export interface IQueueAnalysisResponse {
  status: 'QUEUED';
  aiRunId: number;
}

export interface IGuestAnalysisConfigResponse {
  enabled: boolean;
  ungatedUntil: string | null;
}

export interface IGuestAnalysisResponse {
  jobId: string;
  status: ResumeAnalysisStatus;
  report: IResumeAnalysisSnapshot | null;
  analysisError: ResumeAnalysisError | null;
}
