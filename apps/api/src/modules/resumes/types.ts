import type { IResumeJson } from 'shared';

export interface IRenderPdfWorker {
  workerId: number;
}

export interface IRenderPreviewPdfWorker {
  json: IResumeJson;
}

export type RenderQueueJobData = IRenderPdfWorker | IRenderPreviewPdfWorker;

export interface IRenderPreviewPdfResult {
  pdfBase64: string;
}

export interface IAnalyseResumeWorker {
  resumeId: number;
}
