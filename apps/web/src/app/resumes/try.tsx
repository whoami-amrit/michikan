import {
  AiSearchLinesIcon,
  AlertCircleIcon,
  BotOffIcon,
  Download01Icon,
  Edit03Icon,
  FileUploadIcon,
  RefreshIcon,
  SaveIcon,
  SparklesIcon,
  TriangleAlertIcon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import {
  ResumeAnalysisError,
  ResumeAnalysisStatus,
  ResumeExtractionError,
  ResumeExtractionStatus,
} from 'db';
import ky, { isHTTPError } from 'ky';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type {
  ICreateResumeDto,
  ICreateResumeDtoInput,
  IExtractionWarning,
  IGuestAnalysisConfigResponse,
  IGuestAnalysisResponse,
  IGuestExtractResumeResponse,
  IProblemDetails,
  IResumeJson,
  IUnclassifiedBlock,
} from 'shared';

import MichikanIcon from '@/assets/michikan-icon.svg?react';
import { ResumePreviewSheet } from '@/components/resume-preview-sheet';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useResumePreview } from '@/hooks/use-resume-preview';
import { useMainContext } from '@/lib/contexts/main/hook';
import { getSampleGuestResume, saveGuestResume } from '@/lib/guest-resume';
import {
  ACCEPTED_RESUME_INPUT,
  type IResumeFormHandle,
  mergeDraftWithBlankDefaults,
  normalizeDraftName,
  normalizeFormJsonToDraftJson,
  validateResumeUploadFile,
} from '@/lib/resume-form';
import type { IResumeJumpTarget } from '@/lib/resume-lint';
import {
  getCachedResumePdfBlob,
  makeResumePdfCacheKey,
  renderEphemeralPreviewPdf,
  setCachedResumePdfBlob,
  triggerPdfBlobDownload,
} from '@/lib/resume-pdf';
import { API_PREFIX, cn, getErrorToastContent } from '@/lib/utils';

import { AnalysisReport } from './analysis-report';
import { ExtractionWarningsBanner } from './extraction-warnings-banner';
import { ResumeForm } from './form';
import { GuestAnalysisReport } from './guest-analysis-report';
import { GuestImportSheet } from './guest-import-sheet';
import { UnmappedContentSheet } from './unmapped-content-sheet';

const GUEST_EXTRACTION_POLL_INTERVAL_MS = 1500;
const GUEST_ANALYSIS_POLL_INTERVAL_MS = 2000;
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

const getExtractionErrorMessage = (errorCode: ResumeExtractionError | null): string => {
  switch (errorCode) {
    case ResumeExtractionError.QUOTA_EXCEEDED:
      return 'You have reached the guest import limit. Create a free account for 10 free AI runs or continue editing manually.';
    case ResumeExtractionError.INVALID_FILE:
      return 'We could not process this file. Please upload a valid PDF (up to 5 pages), DOCX, PNG, or JPEG file under 10 MB.';
    case ResumeExtractionError.PROVIDER_UNAVAILABLE:
      return 'Our extraction service is temporarily unavailable. Try uploading again or continue editing manually.';
    case ResumeExtractionError.INTERNAL:
    default:
      return 'Something went wrong while extracting your resume. Try uploading a different file or continue editing manually.';
  }
};

function EditableResumeTitle({
  title,
  onTitleChange,
}: {
  title: string;
  onTitleChange: (nextTitle: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const startEditing = () => {
    setDraft(title);
    setIsEditing(true);
  };

  const commitEdit = () => {
    const next = normalizeDraftName(draft);
    onTitleChange(next);
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <Input
        ref={inputRef}
        value={draft}
        maxLength={50}
        aria-label="Resume title"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitEdit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(title);
            setIsEditing(false);
          }
        }}
        className="h-8 w-44 px-2.5 text-sm sm:w-56"
      />
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={startEditing}
      className="h-8 max-w-48 gap-2 px-2 font-medium sm:max-w-72"
    >
      <span className="truncate">{title}</span>
      <Icon
        icon={Edit03Icon}
        data-icon="inline-end"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
    </Button>
  );
}

function ResetButton({ onReset }: { onReset: () => void }) {
  return (
    <Button type="button" variant="secondary" onClick={onReset}>
      Reset
    </Button>
  );
}

function DownloadPdfButton({
  isDownloading,
  onDownload,
}: {
  isDownloading: boolean;
  onDownload: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label="Download PDF"
      disabled={isDownloading}
      onClick={onDownload}
    >
      {isDownloading ? <Spinner className="size-4" /> : <Icon icon={Download01Icon} />}
    </Button>
  );
}

export function TryResumePage() {
  const navigate = useNavigate();
  const { setState } = useMainContext();

  const [stage, setStage] = useState<'editor' | 'review'>('editor');
  const [activeTab, setActiveTab] = useState<'analysis' | 'edit'>('analysis');
  const [name, setName] = useState(() => getSampleGuestResume().name);
  const [initialValues, setInitialValues] = useState<ICreateResumeDtoInput>(() =>
    getSampleGuestResume(),
  );
  const [latestValues, setLatestValues] = useState<ICreateResumeDtoInput>(() =>
    getSampleGuestResume(),
  );
  const [hydrationKey, setHydrationKey] = useState(0);
  const [jumpTo, setJumpTo] = useState<IResumeJumpTarget>();
  const [isDownloading, setIsDownloading] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isImportSheetOpen, setIsImportSheetOpen] = useState(false);
  const [extractionJob, setExtractionJob] = useState<IGuestExtractResumeResponse | null>(null);
  const [structuringJobId, setStructuringJobId] = useState<string | null>(null);
  const [isReuploading, setIsReuploading] = useState(false);
  const [warnings, setWarnings] = useState<IExtractionWarning[]>([]);
  const [unclassified, setUnclassified] = useState<IUnclassifiedBlock[]>([]);
  const [isUnmappedSheetOpen, setIsUnmappedSheetOpen] = useState(false);
  const [autoValidateImported, setAutoValidateImported] = useState(false);
  const [guestAnalysisConfig, setGuestAnalysisConfig] =
    useState<IGuestAnalysisConfigResponse | null>(null);
  const [analysisJob, setAnalysisJob] = useState<IGuestAnalysisResponse | null>(null);
  const [analysedJsonKey, setAnalysedJsonKey] = useState<string | null>(null);
  const [isStartingAnalysis, setIsStartingAnalysis] = useState(false);
  const [analysisRateLimitMessage, setAnalysisRateLimitMessage] = useState<string | null>(null);

  const {
    isOpen: isPreviewOpen,
    isLoading: isPreviewLoading,
    error: previewError,
    pdfBlob: previewPdfBlob,
    resumeName: previewResumeName,
    isUnsavedPreview,
    openPreview,
    retry: retryPreview,
    onOpenChange: handlePreviewOpenChange,
  } = useResumePreview();

  const formHandleRef = useRef<IResumeFormHandle | null>(null);
  const reuploadInputRef = useRef<HTMLInputElement>(null);
  const latestValuesRef = useRef<ICreateResumeDtoInput>(latestValues);
  const latestNameRef = useRef(name);
  const tabScrollYRef = useRef<Record<string, number>>({});
  const shouldRestoreScrollRef = useRef(false);
  const guestAnalysisConfigRef = useRef<IGuestAnalysisConfigResponse | null>(null);
  const guestAnalysisConfigPromiseRef = useRef<Promise<IGuestAnalysisConfigResponse> | null>(null);
  const analysisRequestSeqRef = useRef(0);
  const analysisJobRef = useRef<IGuestAnalysisResponse | null>(null);
  const analysedJsonKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramTheme = params.get('theme');
    if (paramTheme === 'dark' || paramTheme === 'light') {
      setState((prev) => (prev.theme === paramTheme ? prev : { ...prev, theme: paramTheme }));
    }

    const handleMessage = (event: MessageEvent<unknown>) => {
      if (
        typeof event.data !== 'object' ||
        event.data === null ||
        !('type' in event.data) ||
        event.data.type !== 'michikan-theme' ||
        !('theme' in event.data)
      ) {
        return;
      }

      const nextTheme = event.data.theme;
      if (nextTheme === 'dark' || nextTheme === 'light') {
        setState((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [setState]);

  useEffect(() => {
    if (!shouldRestoreScrollRef.current) {
      return;
    }

    shouldRestoreScrollRef.current = false;
    window.scrollTo({ top: tabScrollYRef.current[activeTab] ?? 0, behavior: 'instant' });
  }, [activeTab]);

  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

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

    const poll = async () => {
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
          const normalized = mergeDraftWithBlankDefaults(next.name, next.json);
          latestNameRef.current = normalized.name;
          latestValuesRef.current = normalized;
          setName(normalized.name);
          setInitialValues(normalized);
          setLatestValues(normalized);
          setHydrationKey((prev) => prev + 1);
          setWarnings(next.warnings ?? []);
          setUnclassified(next.unclassified ?? []);
          setAutoValidateImported(true);
          setJumpTo(undefined);
          setStage('editor');
          setActiveTab('analysis');
          setExtractionJob(null);
          setStructuringJobId(null);
          analysisRequestSeqRef.current += 1;
          analysisJobRef.current = null;
          analysedJsonKeyRef.current = null;
          setAnalysisJob(null);
          setAnalysedJsonKey(null);
          setIsStartingAnalysis(false);
          setAnalysisRateLimitMessage(null);
          window.scrollTo({ top: 0, behavior: 'instant' });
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
        analysisRequestSeqRef.current += 1;
        analysisJobRef.current = null;
        analysedJsonKeyRef.current = null;
        setAnalysisJob(null);
        setAnalysedJsonKey(null);
        setIsStartingAnalysis(false);
        setAnalysisRateLimitMessage(null);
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
  }, [ungatedUntil]);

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

    const poll = async () => {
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

  const switchTab = useCallback(
    (nextTab: 'analysis' | 'edit', restoreScroll = true) => {
      tabScrollYRef.current[activeTab] = window.scrollY;
      shouldRestoreScrollRef.current = restoreScroll;
      setActiveTab(nextTab);
    },
    [activeTab],
  );

  const handleNameChange = useCallback((nextName: string) => {
    const normalized = normalizeDraftName(nextName);
    latestNameRef.current = normalized;
    setName(normalized);
    latestValuesRef.current = {
      ...latestValuesRef.current,
      name: normalized,
    };
  }, []);

  const handleValuesChange = useCallback((values: ICreateResumeDtoInput) => {
    latestValuesRef.current = values;
  }, []);

  const handleReset = useCallback(() => {
    const sample = getSampleGuestResume();
    latestNameRef.current = sample.name;
    latestValuesRef.current = sample;
    setName(sample.name);
    setInitialValues(sample);
    setLatestValues(sample);
    setHydrationKey((prev) => prev + 1);
    setJumpTo(undefined);
    setWarnings([]);
    setUnclassified([]);
    setIsUnmappedSheetOpen(false);
    setAutoValidateImported(false);
    setExtractionJob(null);
    setStructuringJobId(null);
    analysisRequestSeqRef.current += 1;
    analysisJobRef.current = null;
    analysedJsonKeyRef.current = null;
    setAnalysisJob(null);
    setAnalysedJsonKey(null);
    setIsStartingAnalysis(false);
    setAnalysisRateLimitMessage(null);
    if (stage === 'review') {
      setStage('editor');
      setActiveTab('analysis');
    }
  }, [stage]);

  const handleExtractionStarted = useCallback((job: IGuestExtractResumeResponse) => {
    setStructuringJobId(null);
    setExtractionJob(job);
    analysisRequestSeqRef.current += 1;
    analysisJobRef.current = null;
    analysedJsonKeyRef.current = null;
    setAnalysisJob(null);
    setAnalysedJsonKey(null);
    setIsStartingAnalysis(false);
    setAnalysisRateLimitMessage(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const handleReuploadFile = async (file: File | undefined) => {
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
          description: problem?.title ?? 'Create a free account to get 10 free AI runs.',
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
  };

  const handleAppendToSummary = useCallback((block: IUnclassifiedBlock) => {
    const handle = formHandleRef.current;
    if (!handle) {
      return;
    }

    const result = handle.appendSummary(block.rawText);
    if (!result.appended) {
      toast.add({
        type: 'warning',
        title: 'Summary limit reached',
        description: 'Summary is already at the 1,000-character limit. Use Copy instead.',
      });
      return;
    }

    if (result.truncated) {
      toast.add({
        type: 'warning',
        title: 'Appended to summary',
        description: 'Summary reached the 1,000-character limit and was truncated.',
      });
      return;
    }

    toast.add({
      type: 'success',
      title: 'Appended to summary',
    });
  }, []);

  const handleDismissBlock = useCallback((blockId: string) => {
    setUnclassified((prev) => prev.filter((block) => block.id !== blockId));
  }, []);

  const handleRequestLogin = useCallback(() => {
    const current = formHandleRef.current?.getValues() ?? latestValuesRef.current;
    saveGuestResume({
      ...current,
      name: normalizeDraftName(latestNameRef.current || current.name),
    });

    if (window.self !== window.top) {
      const loginUrl = `${window.location.origin}/login`;
      try {
        const opened = window.open(loginUrl, '_top');
        if (!opened) {
          window.open(loginUrl, '_blank', 'noopener,noreferrer');
        }
      } catch {
        window.open(loginUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    void navigate('/login');
  }, [navigate]);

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

      const jsonKey = JSON.stringify(normalizedJson);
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

      try {
        const response = await ky
          .post(`${API_PREFIX}/resumes/guest/analysis`, {
            json: { json: validJson },
          })
          .json<IGuestAnalysisResponse>();

        if (analysisRequestSeqRef.current !== requestSeq) {
          return;
        }

        analysisJobRef.current = response;
        setAnalysisJob(response);
      } catch (error) {
        if (analysisRequestSeqRef.current !== requestSeq) {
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
            'Guest analysis limit reached. Create a free account for 10 free AI runs.';
          analysisJobRef.current = null;
          analysedJsonKeyRef.current = null;
          setAnalysisJob(null);
          setAnalysedJsonKey(null);
          setAnalysisRateLimitMessage(message);
          toast.add({
            type: 'error',
            title: 'Guest analysis limit reached',
            description: 'Create a free account for 10 free AI runs.',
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
        if (analysisRequestSeqRef.current === requestSeq) {
          setIsStartingAnalysis(false);
        }
      }
    },
    [],
  );

  const handleAnalyse = useCallback(
    (validData: ICreateResumeDto) => {
      const normalized = mergeDraftWithBlankDefaults(validData.name, validData.json);
      latestNameRef.current = normalized.name;
      latestValuesRef.current = normalized;
      setName(normalized.name);
      setInitialValues(normalized);
      setLatestValues(normalized);
      setHydrationKey((prev) => prev + 1);
      setJumpTo(undefined);
      setActiveTab('analysis');
      setStage('review');
      window.scrollTo({ top: 0, behavior: 'instant' });
      void startGuestAiAnalysis(validData.json, normalized.json);
    },
    [startGuestAiAnalysis],
  );

  const handleReanalyse = useCallback(async () => {
    const valid = await formHandleRef.current?.validateAndGetValues();
    if (!valid) {
      if (stage === 'review' && activeTab === 'analysis') {
        switchTab('edit', false);
      }
      toast.add({
        type: 'error',
        title: 'Complete required fields',
        description: 'Fill in the highlighted fields before running AI analysis.',
      });
      return;
    }

    const normalized = mergeDraftWithBlankDefaults(valid.name, valid.json);
    latestNameRef.current = normalized.name;
    latestValuesRef.current = normalized;
    setName(normalized.name);
    setLatestValues(normalized);
    void startGuestAiAnalysis(valid.json, normalized.json, { force: true });
  }, [activeTab, stage, startGuestAiAnalysis, switchTab]);

  const handlePreview = useCallback(async () => {
    const valid = await formHandleRef.current?.validateAndGetValues();
    if (!valid) {
      if (stage === 'review' && activeTab === 'analysis') {
        switchTab('edit', false);
      }
      toast.add({
        type: 'error',
        title: 'Complete required fields',
        description: 'Fill in the highlighted fields before previewing your resume.',
      });
      return;
    }

    void openPreview({
      kind: 'ephemeral',
      mode: 'guest',
      scope: 'guest',
      resumeName: valid.name,
      json: valid.json,
    });
  }, [activeTab, openPreview, stage, switchTab]);

  const handleDownloadPdf = useCallback(async () => {
    if (isDownloading) {
      return;
    }

    const valid = await formHandleRef.current?.validateAndGetValues();
    if (!valid) {
      if (stage === 'review' && activeTab === 'analysis') {
        switchTab('edit', false);
      }
      toast.add({
        type: 'error',
        title: 'Complete required fields',
        description: 'Fill in the highlighted fields before downloading your PDF.',
      });
      return;
    }

    const cacheKey = makeResumePdfCacheKey('guest', valid.json);
    const cached = getCachedResumePdfBlob(cacheKey);
    if (cached) {
      triggerPdfBlobDownload(cached, valid.name);
      toast.add({
        type: 'success',
        title: 'PDF downloaded',
      });
      return;
    }

    setIsDownloading(true);
    try {
      const blob = await renderEphemeralPreviewPdf(valid.json, 'guest');
      setCachedResumePdfBlob(cacheKey, blob);
      triggerPdfBlobDownload(blob, valid.name);
      toast.add({
        type: 'success',
        title: 'PDF downloaded',
      });
    } catch (error) {
      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    } finally {
      setIsDownloading(false);
    }
  }, [activeTab, isDownloading, stage, switchTab]);

  const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
  const isExtracting =
    extractionJob?.status === ResumeExtractionStatus.QUEUED ||
    extractionJob?.status === ResumeExtractionStatus.PROCESSING;
  const isExtractionFailed = extractionJob?.status === ResumeExtractionStatus.FAILED;
  const isAiAnalysisUngated = isConfigCurrentlyUngated(guestAnalysisConfig);
  const isAiAnalysisInProgress =
    isStartingAnalysis ||
    analysisJob?.status === ResumeAnalysisStatus.QUEUED ||
    analysisJob?.status === ResumeAnalysisStatus.GENERATING;
  const currentNormalizedJsonKey = JSON.stringify(latestValues.json);
  const isAnalysisStale =
    analysisJob?.status === ResumeAnalysisStatus.DONE &&
    Boolean(analysisJob.report) &&
    analysedJsonKey !== null &&
    analysedJsonKey !== currentNormalizedJsonKey;
  const handleOpenFindingField = ({ tab, anchorId, line }: IResumeJumpTarget) => {
    setJumpTo({ tab, anchorId, line });
    switchTab('edit', false);
  };

  const editorFooterLeft = (
    <div className="flex flex-wrap items-center gap-2">
      <ResetButton onReset={handleReset} />
      {unclassified.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setIsUnmappedSheetOpen(true)}
        >
          Unmapped ({unclassified.length})
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex min-h-svh w-full flex-col">
      <header className="sticky top-0 z-20 flex h-14 w-full items-center justify-between gap-3 border-b border-border/60 bg-background/80 px-4 backdrop-blur-2xl sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <MichikanIcon className={cn('size-6 shrink-0', isEmbedded && 'hidden md:block')} />
          <EditableResumeTitle title={name} onTitleChange={handleNameChange} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isExtracting}
            onClick={() => setIsImportSheetOpen(true)}
          >
            <Icon icon={FileUploadIcon} aria-hidden />
            <span>Import</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Save"
            onClick={handleRequestLogin}
            className="w-8 px-0"
          >
            <Icon icon={SaveIcon} />
          </Button>
        </div>
      </header>

      {isExtracting ? (
        <div className="mx-auto flex w-full max-w-2xl grow flex-col items-center justify-center px-6 py-12 lg:px-0">
          <Card className="w-full max-w-md text-center">
            <CardHeader className="items-center">
              <div className="mb-2 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Spinner className="size-6" />
              </div>
              <CardTitle>
                {extractionJob.status === ResumeExtractionStatus.QUEUED
                  ? 'Uploading & validating...'
                  : structuringJobId === extractionJob.jobId
                    ? 'Structuring sections...'
                    : 'Reading resume layout...'}
              </CardTitle>
              <CardDescription>
                {extractionJob.sourceFilename
                  ? `Extracting details from ${extractionJob.sourceFilename}`
                  : 'Extracting details from your resume'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">
                This usually takes a few seconds. You can safely keep this tab open.
              </p>
            </CardContent>
          </Card>
        </div>
      ) : isExtractionFailed ? (
        <div className="mx-auto flex w-full max-w-2xl grow flex-col items-center justify-center px-6 py-12 lg:px-0">
          <input
            ref={reuploadInputRef}
            type="file"
            accept={ACCEPTED_RESUME_INPUT}
            className="hidden"
            disabled={isReuploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              void handleReuploadFile(file);
            }}
          />
          <Card className="w-full max-w-lg text-center">
            <CardHeader className="items-center">
              <div className="mb-2 flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                <Icon icon={AlertCircleIcon} className="size-6" />
              </div>
              <CardTitle>Resume extraction failed</CardTitle>
              <CardDescription>
                {getExtractionErrorMessage(extractionJob.extractionError)}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-center gap-3">
              <Button
                type="button"
                disabled={isReuploading}
                onClick={() => reuploadInputRef.current?.click()}
              >
                {isReuploading ? <Spinner /> : <Icon icon={FileUploadIcon} />}
                Upload a different file
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={isReuploading}
                onClick={() => setExtractionJob(null)}
              >
                Back to editor
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : stage === 'editor' ? (
        <div className="mx-auto flex w-full max-w-2xl grow flex-col gap-6 px-6 pt-4 lg:px-0">
          <ExtractionWarningsBanner warnings={warnings} onDismiss={() => setWarnings([])} />
          <ResumeForm
            type="guest"
            initialValues={initialValues}
            hydrationKey={hydrationKey}
            name={name}
            onNameChange={handleNameChange}
            onValuesChange={handleValuesChange}
            formHandleRef={formHandleRef}
            initialTab="experience"
            autoTriggerValidation={autoValidateImported}
            stickyOffsetClass="top-14 before:-top-14"
            submitLabel="Analyse"
            onSubmitValid={handleAnalyse}
            footerLeft={editorFooterLeft}
            footerRightExtra={
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-label="Preview"
                  size="icon"
                  onClick={() => {
                    void handlePreview();
                  }}
                >
                  <Icon icon={ViewIcon} />
                </Button>
                <DownloadPdfButton
                  isDownloading={isDownloading}
                  onDownload={() => void handleDownloadPdf()}
                />
              </div>
            }
          />
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-2xl grow flex-col px-6 pt-3 lg:px-0">
          <Tabs
            className="grow gap-6"
            value={activeTab}
            onValueChange={(value) => {
              const nextTab = String(value) as 'analysis' | 'edit';
              setJumpTo(undefined);
              if (nextTab === 'analysis') {
                const current = formHandleRef.current?.getValues();
                if (current) {
                  const normalized = mergeDraftWithBlankDefaults(
                    latestNameRef.current || current.name,
                    normalizeFormJsonToDraftJson(current.json),
                  );
                  latestValuesRef.current = normalized;
                  setLatestValues(normalized);
                } else {
                  setLatestValues(latestValuesRef.current);
                }
              }
              switchTab(nextTab);
            }}
          >
            <div
              className={cn(
                "sticky top-14 z-10 flex h-12 items-center justify-between gap-3 before:content-[''] before:absolute before:-left-3 before:inset-y-0 before:w-[calc(100%+24px)] before:bg-background before:border-b before:z-[-1] before:transition-[border-color,box-shadow] before:duration-200",
                isScrolled && activeTab === 'analysis'
                  ? 'before:border-border before:shadow-sm before:shadow-black/5 dark:before:shadow-black/25'
                  : 'before:border-transparent before:shadow-none',
              )}
            >
              <TabsList>
                <TabsTrigger value="analysis">
                  <Icon icon={AiSearchLinesIcon} aria-hidden />
                  <span>Analysis</span>
                </TabsTrigger>
                <TabsTrigger value="edit">
                  <Icon icon={Edit03Icon} aria-hidden />
                  <span>Edit</span>
                </TabsTrigger>
              </TabsList>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-label="Preview"
                  onClick={() => {
                    void handlePreview();
                  }}
                >
                  <Icon icon={ViewIcon} aria-hidden />
                  <span className="hidden sm:inline">Preview</span>
                </Button>
                <DownloadPdfButton
                  isDownloading={isDownloading}
                  onDownload={() => void handleDownloadPdf()}
                />
              </div>
            </div>

            <TabsContent value="analysis" keepMounted className="flex flex-col gap-6 pb-8">
              {isAiAnalysisInProgress ? (
                <Empty className="border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Spinner />
                    </EmptyMedia>
                    <EmptyTitle>Analysing your resume</EmptyTitle>
                    <EmptyDescription>
                      Checking your bullets for impact, clarity, and skill alignment. Results appear
                      automatically.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : isAiAnalysisUngated ? (
                analysisRateLimitMessage ? (
                  <>
                    <Alert role="status" variant="warning">
                      <Icon icon={TriangleAlertIcon} aria-hidden />
                      <AlertTitle>Guest AI analysis limit reached</AlertTitle>
                      <AlertDescription>{analysisRateLimitMessage}</AlertDescription>
                      <AlertAction>
                        <Button type="button" size="sm" onClick={handleRequestLogin}>
                          Create free account
                        </Button>
                      </AlertAction>
                    </Alert>
                    <GuestAnalysisReport
                      resumeJson={latestValues.json}
                      onOpenField={handleOpenFindingField}
                      onRequestLogin={handleRequestLogin}
                    />
                  </>
                ) : analysisJob?.status === ResumeAnalysisStatus.DONE && analysisJob.report ? (
                  <div className="flex flex-col gap-6">
                    {isAnalysisStale && (
                      <Alert role="status" variant="warning">
                        <Icon icon={TriangleAlertIcon} aria-hidden />
                        <AlertTitle>Resume changed since this analysis</AlertTitle>
                        <AlertDescription>
                          Re-analyse to refresh the score and findings.
                        </AlertDescription>
                        <AlertAction>
                          <Button
                            type="button"
                            size="sm"
                            disabled={isAiAnalysisInProgress}
                            onClick={() => void handleReanalyse()}
                          >
                            <Icon icon={SparklesIcon} aria-hidden />
                            Re-analyse
                          </Button>
                        </AlertAction>
                      </Alert>
                    )}
                    <AnalysisReport
                      report={analysisJob.report}
                      resumeJson={latestValues.json}
                      showReanalyse={!isAnalysisStale}
                      isReanalysing={isAiAnalysisInProgress}
                      onReanalyse={() => void handleReanalyse()}
                      onOpenField={handleOpenFindingField}
                    />
                  </div>
                ) : analysisJob?.status === ResumeAnalysisStatus.FAILED ? (
                  <Empty className="border">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Icon icon={BotOffIcon} aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>Analysis failed</EmptyTitle>
                      <EmptyDescription>
                        {analysisJob.analysisError === ResumeAnalysisError.PROVIDER_UNAVAILABLE
                          ? 'The analysis service is unavailable right now. Try again in a moment.'
                          : 'Something went wrong while analysing your resume.'}
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        type="button"
                        disabled={isAiAnalysisInProgress}
                        onClick={() => void handleReanalyse()}
                      >
                        <Icon icon={RefreshIcon} aria-hidden />
                        Try again
                      </Button>
                    </EmptyContent>
                  </Empty>
                ) : (
                  <Empty className="border">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Icon icon={AiSearchLinesIcon} aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>Ready to analyse</EmptyTitle>
                      <EmptyDescription>
                        Score this resume out of 100 and get line-level wording fixes tied directly
                        to each bullet.
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        type="button"
                        disabled={isAiAnalysisInProgress}
                        onClick={() => void handleReanalyse()}
                      >
                        <Icon icon={AiSearchLinesIcon} aria-hidden />
                        Analyse
                      </Button>
                    </EmptyContent>
                  </Empty>
                )
              ) : (
                <GuestAnalysisReport
                  resumeJson={latestValues.json}
                  onOpenField={handleOpenFindingField}
                  onRequestLogin={handleRequestLogin}
                />
              )}
            </TabsContent>

            <TabsContent value="edit" keepMounted className="flex flex-col gap-6">
              <ExtractionWarningsBanner warnings={warnings} onDismiss={() => setWarnings([])} />
              <ResumeForm
                type="guest"
                initialValues={initialValues}
                hydrationKey={hydrationKey}
                name={name}
                onNameChange={handleNameChange}
                onValuesChange={handleValuesChange}
                formHandleRef={formHandleRef}
                jumpTo={jumpTo}
                autoTriggerValidation={autoValidateImported}
                stickyOffsetClass="top-[6.5rem] before:-top-[6.5rem]"
                submitLabel="Analyse"
                onSubmitValid={handleAnalyse}
                footerLeft={editorFooterLeft}
              />
            </TabsContent>
          </Tabs>
        </div>
      )}

      <GuestImportSheet
        open={isImportSheetOpen}
        onOpenChange={setIsImportSheetOpen}
        onExtractionStarted={handleExtractionStarted}
        onRequestLogin={handleRequestLogin}
      />

      <UnmappedContentSheet
        open={isUnmappedSheetOpen}
        onOpenChange={setIsUnmappedSheetOpen}
        blocks={unclassified}
        onAppendToSummary={handleAppendToSummary}
        onDismissBlock={handleDismissBlock}
      />

      <ResumePreviewSheet
        open={isPreviewOpen}
        onOpenChange={handlePreviewOpenChange}
        resumeName={previewResumeName}
        isLoading={isPreviewLoading}
        error={previewError}
        pdfBlob={previewPdfBlob}
        isUnsavedPreview={isUnsavedPreview}
        onRetry={retryPreview}
      />
    </div>
  );
}
