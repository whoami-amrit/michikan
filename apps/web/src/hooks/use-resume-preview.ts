import { isHTTPError } from 'ky';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { IResumeJson } from 'shared';

import {
  deleteCachedResumePdfBlob,
  getCachedResumePdfBlob,
  makeResumePdfCacheKey,
  renderEphemeralPreviewPdf,
  renderSavedResumePdf,
  setCachedResumePdfBlob,
} from '@/lib/resume-pdf';
import { getErrorToastContent } from '@/lib/utils';

export type ResumePreviewRequest =
  | {
      kind: 'saved';
      resumeId: string;
      scope: string;
      resumeName?: string;
      json: IResumeJson;
    }
  | {
      kind: 'ephemeral';
      mode: 'authenticated' | 'guest';
      scope: string;
      resumeName?: string;
      json: IResumeJson;
      isUnsaved?: boolean;
    };

const isAbortError = (error: unknown): boolean =>
  (error instanceof DOMException && error.name === 'AbortError') ||
  (error instanceof Error && error.name === 'AbortError');

const extractPreviewErrorMessage = (error: unknown): string => {
  if (isHTTPError(error)) {
    const { title, description } = getErrorToastContent(error);
    if (description && description !== 'Please try again.') {
      return description;
    }

    if (title && title !== 'Request failed') {
      return title;
    }

    return 'Could not render resume preview. Please try again.';
  }

  if (error instanceof Error) {
    if (error.name === 'TimeoutError') {
      return 'Resume rendering timed out. Please try again.';
    }

    if (error.message) {
      return error.message;
    }
  }

  return 'Could not render resume preview. Please try again.';
};

export function useResumePreview() {
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [resumeName, setResumeName] = useState<string | undefined>(undefined);
  const [isUnsavedPreview, setIsUnsavedPreview] = useState(false);

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<ResumePreviewRequest | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const openPreview = useCallback(async (request: ResumePreviewRequest) => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;

    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;
    lastRequestRef.current = request;

    const cacheKey = makeResumePdfCacheKey(request.scope, request.json);

    setIsOpen(true);
    setResumeName(request.resumeName);
    setIsUnsavedPreview(request.kind === 'ephemeral' && Boolean(request.isUnsaved));
    setError(null);

    const cached = getCachedResumePdfBlob(cacheKey);
    if (cached) {
      setPdfBlob(cached);
      setIsLoading(false);
      return;
    }

    setPdfBlob(null);
    setIsLoading(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const renderPromise =
      request.kind === 'saved'
        ? renderSavedResumePdf(request.resumeId, controller.signal)
        : renderEphemeralPreviewPdf(request.json, request.mode, controller.signal);

    await renderPromise
      .then(
        (blob) => {
          if (controller.signal.aborted || requestSeqRef.current !== seq || !isMountedRef.current) {
            return;
          }

          setCachedResumePdfBlob(cacheKey, blob);
          setPdfBlob(blob);
          setIsLoading(false);
        },
        (err: unknown) => {
          if (
            controller.signal.aborted ||
            isAbortError(err) ||
            requestSeqRef.current !== seq ||
            !isMountedRef.current
          ) {
            return;
          }

          setError(extractPreviewErrorMessage(err));
          setIsLoading(false);
        },
      )
      .finally(() => {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      });
  }, []);

  const retry = useCallback(() => {
    const lastRequest = lastRequestRef.current;
    if (!lastRequest) {
      return;
    }

    const cacheKey = makeResumePdfCacheKey(lastRequest.scope, lastRequest.json);
    deleteCachedResumePdfBlob(cacheKey);
    void openPreview(lastRequest);
  }, [openPreview]);

  const closePreview = useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsOpen(false);
    setIsLoading(false);
  }, []);

  const onOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        closePreview();
        return;
      }

      setIsOpen(true);
    },
    [closePreview],
  );

  return {
    isOpen,
    isLoading,
    error,
    pdfBlob,
    resumeName,
    isUnsavedPreview,
    openPreview,
    retry,
    closePreview,
    onOpenChange,
  };
}
