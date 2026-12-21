import { ResumeExtractionError, ResumeExtractionStatus } from 'db';
import ky, { isHTTPError } from 'ky';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  IExtractionWarning,
  IGuestExtractResumeResponse,
  IProblemDetails,
  IUnclassifiedBlock,
} from 'shared';

import { toast } from '@/components/ui/toast';
import { validateResumeUploadFile } from '@/lib/resume-form';
import { API_PREFIX, getErrorToastContent } from '@/lib/utils';

const GUEST_EXTRACTION_POLL_INTERVAL_MS = 1500;
const MAX_GUEST_EXTRACTION_POLL_ATTEMPTS = 120;

interface IUseGuestExtractionOptions {
  onExtracted: (response: IGuestExtractResumeResponse) => void;
  onExtractionStarted: () => void;
}

export function useGuestExtraction({
  onExtracted,
  onExtractionStarted,
}: IUseGuestExtractionOptions) {
  const [extractionJob, setExtractionJob] = useState<IGuestExtractResumeResponse | null>(null);
  const [structuringJobId, setStructuringJobId] = useState<string | null>(null);
  const [isReuploading, setIsReuploading] = useState(false);
  const [warnings, setWarnings] = useState<IExtractionWarning[]>([]);
  const [unclassified, setUnclassified] = useState<IUnclassifiedBlock[]>([]);
  const [isUnmappedSheetOpen, setIsUnmappedSheetOpen] = useState(false);
  const [autoValidateImported, setAutoValidateImported] = useState(false);

  const reuploadInputRef = useRef<HTMLInputElement>(null);
  const onExtractedRef = useRef(onExtracted);

  useEffect(() => {
    onExtractedRef.current = onExtracted;
  }, [onExtracted]);

  const extractionJobId = extractionJob?.jobId;
  const extractionJobStatus = extractionJob?.status;

  useEffect(() => {
    if (extractionJobStatus !== ResumeExtractionStatus.PROCESSING || !extractionJobId) {
      return;
    }

    const timer = setTimeout(() => {
      setStructuringJobId(extractionJobId);
    }, 4000);

    return () => {
      clearTimeout(timer);
    };
  }, [extractionJobId, extractionJobStatus]);

  useEffect(() => {
    if (
      !extractionJobId ||
      (extractionJobStatus !== ResumeExtractionStatus.QUEUED &&
        extractionJobStatus !== ResumeExtractionStatus.PROCESSING)
    ) {
      return;
    }

    const jobId = extractionJobId;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let attempts = 0;

    const poll = async () => {
      if (attempts >= MAX_GUEST_EXTRACTION_POLL_ATTEMPTS) {
        setExtractionJob((prev) =>
          prev?.jobId === jobId
            ? {
                ...prev,
                status: ResumeExtractionStatus.FAILED,
                extractionError: ResumeExtractionError.INTERNAL,
              }
            : prev,
        );
        toast.add({
          type: 'error',
          title: 'Import timed out',
          description: 'Please try uploading your resume again.',
        });
        return;
      }

      attempts += 1;
      try {
        const next = await ky
          .get(`${API_PREFIX}/resumes/guest/extract/${jobId}`, {
            signal: controller.signal,
          })
          .json<IGuestExtractResumeResponse>();

        if (cancelled) {
          return;
        }

        if (next.status === ResumeExtractionStatus.DONE) {
          setWarnings(next.warnings ?? []);
          setUnclassified(next.unclassified ?? []);
          setAutoValidateImported(true);
          setExtractionJob(null);
          setStructuringJobId(null);
          onExtractedRef.current(next);
          toast.add({
            type: 'success',
            title: 'Resume imported',
            description: 'Review your extracted fields and run Analysis when ready.',
          });
          return;
        }

        if (next.status === ResumeExtractionStatus.FAILED) {
          setExtractionJob(next);
          return;
        }

        setExtractionJob(next);
        timer = setTimeout(() => {
          void poll();
        }, GUEST_EXTRACTION_POLL_INTERVAL_MS);
      } catch (error) {
        if (cancelled || controller.signal.aborted) {
          return;
        }

        setExtractionJob((prev) =>
          prev?.jobId === jobId
            ? {
                ...prev,
                status: ResumeExtractionStatus.FAILED,
                extractionError: ResumeExtractionError.INTERNAL,
              }
            : prev,
        );
        toast.add({
          type: 'error',
          ...getErrorToastContent(error),
        });
      }
    };

    timer = setTimeout(() => {
      void poll();
    }, GUEST_EXTRACTION_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      controller.abort();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [extractionJobId, extractionJobStatus]);

  const handleExtractionStarted = useCallback(
    (job: IGuestExtractResumeResponse) => {
      setStructuringJobId(null);
      setExtractionJob(job);
      onExtractionStarted();
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    [onExtractionStarted],
  );

  const handleReuploadFile = useCallback(
    async (file: File | undefined) => {
      if (!file || isReuploading) {
        return;
      }

      const validation = validateResumeUploadFile(file);
      if (!validation.valid) {
        toast.add({
          type: 'error',
          title: validation.title,
          description: validation.description,
        });
        return;
      }

      setIsReuploading(true);
      try {
        const formData = new FormData();
        formData.append('file', file);

        const response = await ky
          .post(`${API_PREFIX}/resumes/guest/extract`, { body: formData })
          .json<IGuestExtractResumeResponse>();

        handleExtractionStarted(response);
      } catch (uploadError) {
        if (isHTTPError(uploadError) && uploadError.response.status === 429) {
          const problem = uploadError.data as IProblemDetails | undefined;
          toast.add({
            type: 'error',
            title: 'Guest import limit reached',
            description: problem?.title ?? 'Create a free account for 12 daily resume uploads.',
          });
          return;
        }

        toast.add({
          type: 'error',
          ...getErrorToastContent(uploadError),
        });
      } finally {
        setIsReuploading(false);
        if (reuploadInputRef.current) {
          reuploadInputRef.current.value = '';
        }
      }
    },
    [handleExtractionStarted, isReuploading],
  );

  const resetExtraction = useCallback(() => {
    setWarnings([]);
    setUnclassified([]);
    setIsUnmappedSheetOpen(false);
    setAutoValidateImported(false);
    setExtractionJob(null);
    setStructuringJobId(null);
  }, []);

  const clearExtractionJob = useCallback(() => {
    setExtractionJob(null);
  }, []);

  const dismissWarnings = useCallback(() => {
    setWarnings([]);
  }, []);

  const dismissUnclassifiedBlock = useCallback((blockId: string) => {
    setUnclassified((prev) => prev.filter((block) => block.id !== blockId));
  }, []);

  const isExtracting =
    extractionJob?.status === ResumeExtractionStatus.QUEUED ||
    extractionJob?.status === ResumeExtractionStatus.PROCESSING;
  const isExtractionFailed = extractionJob?.status === ResumeExtractionStatus.FAILED;

  return {
    extractionJob,
    structuringJobId,
    isReuploading,
    isExtracting,
    isExtractionFailed,
    warnings,
    unclassified,
    isUnmappedSheetOpen,
    setIsUnmappedSheetOpen,
    autoValidateImported,
    reuploadInputRef,
    handleExtractionStarted,
    handleReuploadFile,
    resetExtraction,
    clearExtractionJob,
    dismissWarnings,
    dismissUnclassifiedBlock,
  };
}
