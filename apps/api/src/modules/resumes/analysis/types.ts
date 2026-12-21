import { GUEST_RESUME_ANALYZER_JOB_NAME, RESUME_ANALYZER_JOB_NAME } from '@common/constants';
import type { AiRun } from 'db';
import type { IResumeJson } from 'shared';

export interface IAnalysisReservation {
  aiRun: AiRun;
  reused: boolean;
}

export interface IResumeAnalyzerJobData {
  type: typeof RESUME_ANALYZER_JOB_NAME;
  resumeId: number;
  aiRunId: number;
}

export interface IGuestResumeAnalyzerJobData {
  type: typeof GUEST_RESUME_ANALYZER_JOB_NAME;
  jobId: string;
  json: IResumeJson;
  clientIp: string;
}

export type IAnalyzerJobData = IResumeAnalyzerJobData | IGuestResumeAnalyzerJobData;
