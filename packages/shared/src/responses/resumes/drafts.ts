import type { ResumeExtractionError, ResumeExtractionStatus } from 'db';

import type { IDraftResumeJson } from '../../dto/resumes/drafts';
import type { IExtractionWarning, IUnclassifiedBlock } from '../../types/resume-extraction';

export interface IResumeDraftListItem {
  id: string;
  name: string;
  extractionStatus: ResumeExtractionStatus;
  extractionError: ResumeExtractionError | null;
  sourceFilename: string | null;
  updatedAt: Date | string;
  expiresAt: Date | string;
}

export interface IResumeDraftResponse {
  id: string;
  name: string;
  json: IDraftResumeJson;
  unclassified: IUnclassifiedBlock[] | null;
  warnings: IExtractionWarning[] | null;
  extractionStatus: ResumeExtractionStatus;
  extractionError: ResumeExtractionError | null;
  sourceFilename: string | null;
  expiresAt: Date | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface IExtractResumeDraftResponse {
  draft: IResumeDraftResponse;
}

export interface IGuestExtractResumeResponse {
  jobId: string;
  status: ResumeExtractionStatus;
  name: string;
  json: IDraftResumeJson;
  unclassified: IUnclassifiedBlock[] | null;
  warnings: IExtractionWarning[] | null;
  extractionError: ResumeExtractionError | null;
  sourceFilename: string | null;
}

export type ICreateResumeDraftResponse = IExtractResumeDraftResponse;
