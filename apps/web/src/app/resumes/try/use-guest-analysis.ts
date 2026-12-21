import { ResumeAnalysisError, ResumeAnalysisStatus } from 'db';
import ky, { isHTTPError } from 'ky';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ICreateResumeDtoInput,
  IGuestAnalysisConfigResponse,
  IGuestAnalysisResponse,
  IProblemDetails,
  IResumeJson,
} from 'shared';

import { toast } from '@/components/ui/toast';
import { stableStringify } from '@/lib/resume-pdf';
import { API_PREFIX, getErrorToastContent } from '@/lib/utils';

const GUEST_ANALYSIS_POLL_INTERVAL_MS = 2000;
const MAX_GUEST_ANALYSIS_POLL_ATTEMPTS = 120;
const MAX_TIMEOUT_MS = 2_147_483_647;

const isConfigCurrentlyUngated = (config: IGuestAnalysisConfigResponse | null): boolean => {
  if (!config?.enabled) {
    return false;
  }

  if (!config.ungatedUntil) {
    return true;
  }

  const untilMs = Date.parse(config.ungatedUntil);
  return !Number.isNaN(untilMs) && Date.now() < untilMs;
};

export function useGuestAnalysis(currentJson: ICreateResumeDtoInput['json']) {
  const [guestAnalysisConfig, setGuestAnalysisConfig] =
    useState<IGuestAnalysisConfigResponse | null>(null);
  const [analysisJob, setAnalysisJob] = useState<IGuestAnalysisResponse | null>(null);
  const [analysedJsonKey, setAnalysedJsonKey] = useState<string | null>(null);
  const [isStartingAnalysis, setIsStartingAnalysis] = useState(false);
  const [analysisRateLimitMessage, setAnalysisRateLimitMessage] = useState<string | null>(null);

  const guestAnalysisConfigRef = useRef<IGuestAnalysisConfigResponse | null>(null);
  const guestAnalysisConfigPromiseRef = useRef<Promise<IGuestAnalysisConfigResponse> | null>(null);
  const analysisRequestSeqRef = useRef(0);
  const analysisJobRef = useRef<IGuestAnalysisResponse | null>(null);
  const analysedJsonKeyRef = useRef<string | null>(null);
  const startAbortControllerRef = useRef<AbortController | null>(null);

  const resetAnalysis = useCallback(() => {
    startAbortControllerRef.current?.abort();
    startAbortControllerRef.current = null;
    analysisRequestSeqRef.current += 1;
    analysisJobRef.current = null;
    analysedJsonKeyRef.current = null;
    setAnalysisJob(null);
    setAnalysedJsonKey(null);
    setIsStartingAnalysis(false);
    setAnalysisRateLimitMessage(null);
  }, []);

  useEffect(() => {
    return () => {
      startAbortControllerRef.current?.abort();
      startAbortControllerRef.current = null;
      analysisRequestSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    let active = true;

    const loadConfig = async (): Promise<IGuestAnalysisConfigResponse> => {
      try {
        return await ky
          .get(`${API_PREFIX}/resumes/guest/analysis/config`)
          .json<IGuestAnalysisConfigResponse>();
      } catch {
        return { enabled: false, ungatedUntil: null };
      }
    };

    const promise = loadConfig();
    guestAnalysisConfigPromiseRef.current = promise;

    void promise.then((config) => {
      if (!active) {
        return;
      }

      guestAnalysisConfigRef.current = config;
      setGuestAnalysisConfig(config);
    });

    return () => {
      active = false;
    };
  }, []);

  const ungatedUntil = guestAnalysisConfig?.enabled ? guestAnalysisConfig.ungatedUntil : null;

  useEffect(() => {
    if (!ungatedUntil) {
      return;
    }

    const untilMs = Date.parse(ungatedUntil);
    if (Number.isNaN(untilMs)) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleCheck = () => {
      const remainingMs = untilMs - Date.now();
      if (remainingMs <= 0) {
        const expiredConfig: IGuestAnalysisConfigResponse = {
          enabled: false,
          ungatedUntil,
        };
        guestAnalysisConfigRef.current = expiredConfig;
        setGuestAnalysisConfig(expiredConfig);
        resetAnalysis();
        return;
      }

      timer = setTimeout(scheduleCheck, Math.min(remainingMs, MAX_TIMEOUT_MS));
    };

    scheduleCheck();

    return () => {
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [resetAnalysis, ungatedUntil]);

  const analysisJobId = analysisJob?.jobId;
  const analysisJobStatus = analysisJob?.status;

  useEffect(() => {
    if (
      !analysisJobId ||
      (analysisJobStatus !== ResumeAnalysisStatus.QUEUED &&
        analysisJobStatus !== ResumeAnalysisStatus.GENERATING)
    ) {
      return;
    }

    const jobId = analysisJobId;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let attempts = 0;

    const poll = async () => {
      if (attempts >= MAX_GUEST_ANALYSIS_POLL_ATTEMPTS) {
        setAnalysisJob((prev) => {
          const failed =
            prev?.jobId === jobId
              ? {
                  ...prev,
                  status: ResumeAnalysisStatus.FAILED,
                  analysisError: ResumeAnalysisError.INTERNAL,
                }
              : prev;
          analysisJobRef.current = failed;
          return failed;
        });
        toast.add({
          type: 'error',
          title: 'Analysis timed out',
          description: 'Please try analysing your resume again.',
        });
        return;
      }

      attempts += 1;
      try {
        const next = await ky
          .get(`${API_PREFIX}/resumes/guest/analysis/${jobId}`, {
            signal: controller.signal,
          })
          .json<IGuestAnalysisResponse>();

        if (cancelled) {
          return;
        }

        analysisJobRef.current = next;
        setAnalysisJob(next);

        if (
          next.status === ResumeAnalysisStatus.DONE ||
          next.status === ResumeAnalysisStatus.FAILED
        ) {
          return;
        }

        timer = setTimeout(() => {
          void poll();
        }, GUEST_ANALYSIS_POLL_INTERVAL_MS);
      } catch (error) {
        if (cancelled || controller.signal.aborted) {
          return;
        }

        setAnalysisJob((prev) => {
          const failed =
            prev?.jobId === jobId
              ? {
                  ...prev,
                  status: ResumeAnalysisStatus.FAILED,
                  analysisError: ResumeAnalysisError.INTERNAL,
                }
              : prev;
          analysisJobRef.current = failed;
          return failed;
        });
        toast.add({
          type: 'error',
          ...getErrorToastContent(error),
        });
      }
    };

    timer = setTimeout(() => {
      void poll();
    }, GUEST_ANALYSIS_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      controller.abort();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [analysisJobId, analysisJobStatus]);

  const startGuestAiAnalysis = useCallback(
    async (
      validJson: IResumeJson,
      normalizedJson: ICreateResumeDtoInput['json'],
      options?: { force?: boolean },
    ) => {
      const requestSeq = analysisRequestSeqRef.current + 1;
      analysisRequestSeqRef.current = requestSeq;

      let effectiveConfig = guestAnalysisConfigRef.current;
      if (!effectiveConfig && guestAnalysisConfigPromiseRef.current) {
        setIsStartingAnalysis(true);
        effectiveConfig = await guestAnalysisConfigPromiseRef.current;
        if (analysisRequestSeqRef.current !== requestSeq) {
          return;
        }
      }

      if (!isConfigCurrentlyUngated(effectiveConfig)) {
        if (effectiveConfig?.enabled) {
          const expiredConfig: IGuestAnalysisConfigResponse = {
            enabled: false,
            ungatedUntil: effectiveConfig.ungatedUntil,
          };
          guestAnalysisConfigRef.current = expiredConfig;
          setGuestAnalysisConfig(expiredConfig);
        }
        setIsStartingAnalysis(false);
        return;
      }

      const jsonKey = stableStringify(normalizedJson);
      if (
        !options?.force &&
        analysisJobRef.current?.status === ResumeAnalysisStatus.DONE &&
        analysisJobRef.current.report &&
        analysedJsonKeyRef.current === jsonKey
      ) {
        setIsStartingAnalysis(false);
        return;
      }

      setAnalysisRateLimitMessage(null);
      setIsStartingAnalysis(true);
      analysedJsonKeyRef.current = jsonKey;
      setAnalysedJsonKey(jsonKey);
      analysisJobRef.current = null;
      setAnalysisJob(null);

      startAbortControllerRef.current?.abort();
      const controller = new AbortController();
      startAbortControllerRef.current = controller;

      try {
        const response = await ky
          .post(`${API_PREFIX}/resumes/guest/analysis`, {
            json: { json: validJson },
            signal: controller.signal,
          })
          .json<IGuestAnalysisResponse>();

        if (controller.signal.aborted || analysisRequestSeqRef.current !== requestSeq) {
          return;
        }

        analysisJobRef.current = response;
        setAnalysisJob(response);
      } catch (error) {
        if (controller.signal.aborted || analysisRequestSeqRef.current !== requestSeq) {
          return;
        }

        if (isHTTPError(error) && error.response.status === 403) {
          const gatedConfig: IGuestAnalysisConfigResponse = {
            enabled: false,
            ungatedUntil: guestAnalysisConfigRef.current?.ungatedUntil ?? null,
          };
          guestAnalysisConfigRef.current = gatedConfig;
          setGuestAnalysisConfig(gatedConfig);
          analysisJobRef.current = null;
          analysedJsonKeyRef.current = null;
          setAnalysisJob(null);
          setAnalysedJsonKey(null);
          return;
        }

        if (isHTTPError(error) && error.response.status === 429) {
          const problem = error.data as IProblemDetails | undefined;
          const message =
            problem?.title ??
            'Guest analysis limit reached. Create a free account for 10 daily AI analysis runs.';
          analysisJobRef.current = null;
          analysedJsonKeyRef.current = null;
          setAnalysisJob(null);
          setAnalysedJsonKey(null);
          setAnalysisRateLimitMessage(message);
          toast.add({
            type: 'error',
            title: 'Guest analysis limit reached',
            description: 'Create a free account for 10 daily AI analysis runs.',
          });
          return;
        }

        const failedRecord: IGuestAnalysisResponse = {
          jobId: '',
          status: ResumeAnalysisStatus.FAILED,
          report: null,
          analysisError: ResumeAnalysisError.INTERNAL,
        };
        analysisJobRef.current = failedRecord;
        analysedJsonKeyRef.current = null;
        setAnalysisJob(failedRecord);
        setAnalysedJsonKey(null);
        toast.add({
          type: 'error',
          ...getErrorToastContent(error),
        });
      } finally {
        if (startAbortControllerRef.current === controller) {
          startAbortControllerRef.current = null;
        }
        if (!controller.signal.aborted && analysisRequestSeqRef.current === requestSeq) {
          setIsStartingAnalysis(false);
        }
      }
    },
    [],
  );

  const isAiAnalysisUngated = isConfigCurrentlyUngated(guestAnalysisConfig);
  const isAiAnalysisInProgress =
    isStartingAnalysis ||
    analysisJob?.status === ResumeAnalysisStatus.QUEUED ||
    analysisJob?.status === ResumeAnalysisStatus.GENERATING;
  const currentNormalizedJsonKey = stableStringify(currentJson);
  const isAnalysisStale =
    analysisJob?.status === ResumeAnalysisStatus.DONE &&
    Boolean(analysisJob.report) &&
    analysedJsonKey !== null &&
    analysedJsonKey !== currentNormalizedJsonKey;

  return {
    analysisJob,
    analysisRateLimitMessage,
    isAiAnalysisUngated,
    isAiAnalysisInProgress,
    isAnalysisStale,
    resetAnalysis,
    startGuestAiAnalysis,
  };
}
