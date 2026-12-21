import {
  AiSearchLinesIcon,
  AlertCircleIcon,
  BotOffIcon,
  CrownIcon,
  Download01Icon,
  Edit03Icon,
  FileEmpty02Icon,
  RefreshIcon,
  SearchRemoveIcon,
  SparklesIcon,
  TriangleAlertIcon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { Plan, ResumeAnalysisError, ResumeAnalysisStatus } from 'db';
import { isHTTPError } from 'ky';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  IAiUsageResponse,
  IGetResumeResponse,
  IQueueAnalysisResponse,
  IResumeJson,
  ResumeJsonSchema,
} from 'shared';
import useSWR from 'swr';

import AppHeader from '@/components/app-header';
import { ResumePreviewSheet } from '@/components/resume-preview-sheet';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { useResumePreview } from '@/hooks/use-resume-preview';
import { startProCheckout } from '@/lib/billing';
import { HttpStatus } from '@/lib/constants';
import { useUserContext } from '@/lib/contexts/user/hook';
import { type IResumeFormHandle } from '@/lib/resume-form';
import { type IResolvedFinding, type IResumeJumpTarget } from '@/lib/resume-lint';
import {
  getCachedResumePdfBlob,
  makeResumePdfCacheKey,
  renderSavedResumePdf,
  setCachedResumePdfBlob,
  triggerPdfBlobDownload,
} from '@/lib/resume-pdf';
import { api, cn, getErrorToastContent } from '@/lib/utils';

import { AnalysisReport } from './analysis-report';
import { ResumeForm } from './form';

const ANALYSIS_POLL_INTERVAL_MS = 3000;
const AI_USAGE_KEY = '/users/me/ai-usage';

const isAnalysisInProgress = (resume?: IGetResumeResponse) =>
  resume?.analysisStatus === ResumeAnalysisStatus.QUEUED ||
  resume?.analysisStatus === ResumeAnalysisStatus.GENERATING;

const getQuotaMessage = (resetsAt?: string, plan?: Plan) => {
  const upgradeSuffix = plan === Plan.PRO ? '' : ' Upgrade to Pro for 100 daily runs.';
  return resetsAt
    ? `Daily limit reached. Resets at ${new Date(resetsAt).toLocaleString()}.${upgradeSuffix}`
    : `Daily limit reached.${upgradeSuffix}`;
};

const getUsageLabel = (usage: IAiUsageResponse) => {
  const left = Math.max(usage.limit - usage.used, 0);

  return `${left} / ${usage.limit} left today`;
};

function DownloadButton({
  id,
  resumeName,
  resumeJson,
  isDirty,
}: {
  id: string;
  resumeName?: string;
  resumeJson?: IResumeJson;
  isDirty?: () => boolean;
}) {
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownload = async () => {
    if (isDownloading) {
      return;
    }

    const cacheKey = resumeJson ? makeResumePdfCacheKey(`resume:${id}`, resumeJson) : null;
    if (cacheKey && !isDirty?.()) {
      const cached = getCachedResumePdfBlob(cacheKey);
      if (cached) {
        triggerPdfBlobDownload(cached, resumeName);
        toast.add({
          type: 'success',
          title: 'Resume ready',
          description: 'Your PDF is ready and downloading now.',
        });
        return;
      }
    }

    setIsDownloading(true);
    try {
      const blob = await renderSavedResumePdf(id);
      if (cacheKey) {
        setCachedResumePdfBlob(cacheKey, blob);
      }
      triggerPdfBlobDownload(blob, resumeName);
      toast.add({
        type: 'success',
        title: 'Resume ready',
        description: 'Your PDF is ready and downloading now.',
      });
    } catch (error) {
      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      aria-label={isDownloading ? 'Rendering PDF' : 'Download PDF'}
      disabled={isDownloading}
      onClick={() => {
        void handleDownload();
      }}
    >
      {isDownloading ? <Spinner className="size-4" /> : <Icon icon={Download01Icon} aria-hidden />}
      <span className="hidden sm:inline">{isDownloading ? 'Rendering...' : 'Download PDF'}</span>
    </Button>
  );
}

function QuotaExceededMessage() {
  const { data: usage } = useSWR<IAiUsageResponse>(AI_USAGE_KEY, {
    fetcher: () => api.get(AI_USAGE_KEY).json<IAiUsageResponse>(),
  });

  if (!usage) {
    return <span>You have reached your analysis limit.</span>;
  }

  return <span>{getQuotaMessage(usage.resetsAt, usage.plan)}</span>;
}

function useResumeAnalysis({
  id,
  resume,
  onQueued,
}: {
  id: string;
  resume?: IGetResumeResponse;
  onQueued: () => void;
}) {
  const { data: usage, mutate: mutateUsage } = useSWR<IAiUsageResponse>(AI_USAGE_KEY, {
    fetcher: () => api.get(AI_USAGE_KEY).json<IAiUsageResponse>(),
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const wasInProgress = useRef(isAnalysisInProgress(resume));
  const inProgress = isAnalysisInProgress(resume);

  useEffect(() => {
    if (wasInProgress.current && !inProgress) {
      void mutateUsage();
    }

    wasInProgress.current = inProgress;
  }, [inProgress, mutateUsage]);

  const analyse = async () => {
    setIsSubmitting(true);

    try {
      await api.post(`/resumes/${id}/analysis`).json<IQueueAnalysisResponse>();
      onQueued();
    } catch (error) {
      if (isHTTPError(error) && error.response.status === HttpStatus.PAYMENT_REQUIRED) {
        const latestUsage = await mutateUsage();
        toast.add({
          type: 'error',
          title: 'Limit reached',
          description: getQuotaMessage(latestUsage?.resetsAt, latestUsage?.plan),
        });
        return;
      }

      toast.add({ type: 'error', ...getErrorToastContent(error) });
    } finally {
      setIsSubmitting(false);
      void mutateUsage();
    }
  };

  return { usage, isSubmitting, inProgress, analyse };
}

function StaleBanner({
  autoAnalyse,
  isSubmitting,
  inProgress,
  onReanalyse,
}: {
  autoAnalyse: boolean;
  isSubmitting: boolean;
  inProgress: boolean;
  onReanalyse: () => void;
}) {
  return (
    <Alert role="status" variant="warning">
      <Icon icon={TriangleAlertIcon} aria-hidden />
      <AlertTitle>Resume changed since this analysis</AlertTitle>
      <AlertDescription>
        {autoAnalyse ? (
          <span className="flex items-center gap-1.5">
            <Icon icon={RefreshIcon} className="size-3 animate-spin" aria-hidden />
            Updating automatically after your edits
          </span>
        ) : (
          <span>Re-analyse to refresh the score and findings.</span>
        )}
      </AlertDescription>
      {!autoAnalyse && (
        <AlertAction>
          <Button
            type="button"
            size="sm"
            disabled={isSubmitting || inProgress}
            onClick={onReanalyse}
          >
            {isSubmitting || inProgress ? (
              <Spinner className="size-4" />
            ) : (
              <Icon icon={SparklesIcon} aria-hidden />
            )}
            Re-analyse
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}

function EmptyAnalysisState({
  isSubmitting,
  inProgress,
  freeUsageLabel,
  onAnalyse,
}: {
  isSubmitting: boolean;
  inProgress: boolean;
  freeUsageLabel?: string;
  onAnalyse: () => void;
}) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon icon={FileEmpty02Icon} aria-hidden />
        </EmptyMedia>
        <EmptyTitle>No analysis yet</EmptyTitle>
        <EmptyDescription>
          Score this resume out of 100 and get line-level wording fixes tied directly to each
          bullet.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="gap-2">
        <Button type="button" disabled={isSubmitting || inProgress} onClick={onAnalyse}>
          {isSubmitting || inProgress ? (
            <Spinner className="size-4" />
          ) : (
            <Icon icon={AiSearchLinesIcon} aria-hidden />
          )}
          Analyse
        </Button>
        {freeUsageLabel && (
          <span className="text-xs text-muted-foreground tabular-nums">{freeUsageLabel}</span>
        )}
      </EmptyContent>
    </Empty>
  );
}

function SummarySection({
  resume,
  autoAnalyse,
  freeUsageLabel,
  hasRemainingQuota,
  canUpgrade,
  isSubmitting,
  inProgress,
  onAnalyse,
  onOpenField,
}: {
  resume?: IGetResumeResponse;
  autoAnalyse: boolean;
  freeUsageLabel?: string;
  hasRemainingQuota: boolean;
  canUpgrade: boolean;
  isSubmitting: boolean;
  inProgress: boolean;
  onAnalyse: () => void;
  onOpenField: (target: IResolvedFinding) => void;
}) {
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);

  const handleUpgrade = async () => {
    setIsStartingCheckout(true);

    try {
      await startProCheckout();
    } catch (error) {
      toast.add({ type: 'error', ...getErrorToastContent(error) });
    } finally {
      setIsStartingCheckout(false);
    }
  };

  if (!resume) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <Spinner className="size-5" />
      </div>
    );
  }

  switch (resume.analysisStatus) {
    case ResumeAnalysisStatus.QUEUED:
    case ResumeAnalysisStatus.GENERATING:
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Spinner />
            </EmptyMedia>
            <EmptyTitle>Analysing your resume</EmptyTitle>
            <EmptyDescription>
              Your resume is in the queue. This page updates automatically when findings are ready.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      );

    case ResumeAnalysisStatus.FAILED: {
      const isQuotaExceeded = resume.analysisError === ResumeAnalysisError.QUOTA_EXCEEDED;
      const canRetry = !isQuotaExceeded || hasRemainingQuota;

      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Icon icon={BotOffIcon} aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{isQuotaExceeded ? 'Limit reached' : 'Analysis failed'}</EmptyTitle>
            <EmptyDescription>
              {isQuotaExceeded ? (
                <QuotaExceededMessage />
              ) : resume.analysisError === ResumeAnalysisError.PROVIDER_UNAVAILABLE ? (
                'The analysis service is unavailable right now. Try again in a moment.'
              ) : (
                'Something went wrong while analysing your resume.'
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="gap-2">
            {canRetry ? (
              <Button type="button" disabled={isSubmitting || inProgress} onClick={onAnalyse}>
                {isSubmitting || inProgress ? (
                  <Spinner className="size-4" />
                ) : (
                  <Icon icon={RefreshIcon} aria-hidden />
                )}
                Try again
              </Button>
            ) : canUpgrade ? (
              <Button
                type="button"
                disabled={isStartingCheckout}
                onClick={() => void handleUpgrade()}
              >
                {isStartingCheckout ? (
                  <Spinner className="size-4" />
                ) : (
                  <Icon icon={CrownIcon} aria-hidden />
                )}
                Upgrade to Pro
              </Button>
            ) : null}
            {freeUsageLabel && (
              <span className="text-xs text-muted-foreground tabular-nums">{freeUsageLabel}</span>
            )}
          </EmptyContent>
        </Empty>
      );
    }

    case ResumeAnalysisStatus.DONE:
      if (!resume.analysisReport) {
        return (
          <EmptyAnalysisState
            isSubmitting={isSubmitting}
            inProgress={inProgress}
            freeUsageLabel={freeUsageLabel}
            onAnalyse={onAnalyse}
          />
        );
      }

      return (
        <div className="flex flex-col gap-6">
          {resume.isAnalysisStale && (
            <StaleBanner
              autoAnalyse={autoAnalyse}
              isSubmitting={isSubmitting}
              inProgress={inProgress}
              onReanalyse={onAnalyse}
            />
          )}
          <AnalysisReport
            report={resume.analysisReport}
            resumeJson={resume.json}
            usageLabel={freeUsageLabel}
            showReanalyse={!resume.isAnalysisStale}
            isReanalysing={isSubmitting || inProgress}
            onReanalyse={onAnalyse}
            onOpenField={onOpenField}
          />
        </div>
      );

    default:
      return (
        <EmptyAnalysisState
          isSubmitting={isSubmitting}
          inProgress={inProgress}
          freeUsageLabel={freeUsageLabel}
          onAnalyse={onAnalyse}
        />
      );
  }
}

function ResumeDetailSkeleton() {
  return (
    <div className="flex w-full max-w-2xl grow flex-col gap-6 px-6 pb-8 lg:px-0">
      <div className="flex h-12 items-center justify-between gap-4">
        <Skeleton className="h-9 w-48 rounded-full" />
        <Skeleton className="h-9 w-36 rounded-full" />
      </div>
      <div className="flex items-center justify-between rounded-2xl border p-5">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-28" />
          <Skeleton className="h-4 w-48" />
        </div>
        <Skeleton className="h-8 w-28 rounded-full" />
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-8 w-16 rounded-full" />
        <Skeleton className="h-8 w-20 rounded-full" />
        <Skeleton className="h-8 w-24 rounded-full" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-40" />
        <div className="divide-y rounded-2xl border">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="flex flex-col gap-2 p-4">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ResumeDetailPage() {
  const { id } = useParams<{ id: string }>();

  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<string>('analysis');
  const [jumpTo, setJumpTo] = useState<IResumeJumpTarget>();
  const [isScrolled, setIsScrolled] = useState(false);
  const formHandleRef = useRef<IResumeFormHandle | null>(null);
  const tabScrollYRef = useRef<Record<string, number>>({});
  const shouldRestoreScrollRef = useRef(false);
  const autoAnalyse = useUserContext()?.autoAnalyseResume ?? false;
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

  const switchTab = (nextTab: string, restoreScroll = true) => {
    tabScrollYRef.current[activeTab] = window.scrollY;
    shouldRestoreScrollRef.current = restoreScroll;
    setActiveTab(nextTab);
  };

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

  const {
    data: detail,
    isLoading,
    isValidating,
    error,
    mutate,
  } = useSWR<IGetResumeResponse, Error>(`/resumes/${id}`, {
    fetcher: () => api.get(`/resumes/${id}`).json<IGetResumeResponse>(),
    shouldRetryOnError: false,
    refreshInterval: (latest) =>
      isAnalysisInProgress(latest) || (autoAnalyse && latest?.isAnalysisStale)
        ? ANALYSIS_POLL_INTERVAL_MS
        : 0,
  });

  const { usage, isSubmitting, inProgress, analyse } = useResumeAnalysis({
    id: id!,
    resume: detail,
    onQueued: () => {
      if (!detail) {
        return;
      }

      void mutate(
        {
          ...detail,
          analysisStatus: ResumeAnalysisStatus.QUEUED,
          analysisError: null,
        },
        { revalidate: true },
      );
    },
  });

  const freeUsageLabel = usage?.plan === Plan.FREE ? getUsageLabel(usage) : undefined;
  const hasRemainingQuota = usage ? usage.used < usage.limit : false;
  const isNotFound = isHTTPError(error) && error.response.status === HttpStatus.NOT_FOUND;
  const parsedDetailJson = useMemo(
    () => (detail ? ResumeJsonSchema.parse(detail.json) : undefined),
    [detail],
  );

  const handlePreview = async () => {
    const isDirty = formHandleRef.current?.isDirty() ?? false;
    if (isDirty) {
      const valid = await formHandleRef.current?.validateAndGetValues();
      if (!valid) {
        if (activeTab === 'analysis') {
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
        mode: 'authenticated',
        scope: `resume:${id!}`,
        resumeName: valid.name,
        json: valid.json,
        isUnsaved: true,
      });
      return;
    }

    if (!detail || !parsedDetailJson) {
      return;
    }

    void openPreview({
      kind: 'saved',
      resumeId: id!,
      scope: `resume:${id!}`,
      resumeName: detail.name,
      json: parsedDetailJson,
    });
  };

  const crumbs = useBreadcrumbs([
    {
      label: 'Resumes',
    },
    {
      label: detail?.name ?? '',
      isLoading,
    },
  ]);

  return (
    <div className="flex w-full grow flex-col items-center">
      <AppHeader crumbs={crumbs} />

      {error && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Icon icon={isNotFound ? SearchRemoveIcon : AlertCircleIcon} aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{isNotFound ? 'Resume not found' : 'Failed to load resume'}</EmptyTitle>
            <EmptyDescription>
              {isNotFound
                ? 'This resume may have been deleted or the link is no longer valid.'
                : 'Something went wrong while loading this resume.'}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center gap-2">
            {!isNotFound && (
              <Button
                type="button"
                disabled={isValidating}
                onClick={() => {
                  void mutate();
                }}
              >
                {isValidating ? <Spinner /> : <Icon icon={RefreshIcon} aria-hidden />}
                Try again
              </Button>
            )}
            <Button type="button" onClick={() => void navigate('/resumes')} variant="outline">
              Back to Resumes
            </Button>
          </EmptyContent>
        </Empty>
      )}

      {!error && isLoading && <ResumeDetailSkeleton />}

      {!error && !isLoading && detail && parsedDetailJson && (
        <div className="flex w-full max-w-2xl grow flex-col px-6 lg:px-0">
          <Tabs
            className="grow gap-6"
            value={activeTab}
            onValueChange={(value) => {
              setJumpTo(undefined);
              switchTab(String(value));
            }}
          >
            <div
              className={cn(
                "sticky top-[5.25rem] z-10 flex h-12 items-center justify-between gap-3 md:top-20 before:content-[''] before:absolute before:-left-3 before:inset-y-0 before:w-[calc(100%+24px)] before:bg-background before:border-b before:z-[-1] before:transition-[border-color,box-shadow] before:duration-200",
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
                <DownloadButton
                  id={id!}
                  resumeName={detail.name}
                  resumeJson={parsedDetailJson}
                  isDirty={() => formHandleRef.current?.isDirty() ?? false}
                />
              </div>
            </div>

            <TabsContent value="analysis" keepMounted className="flex flex-col gap-6 pb-8">
              <SummarySection
                resume={detail}
                autoAnalyse={autoAnalyse}
                freeUsageLabel={freeUsageLabel}
                hasRemainingQuota={hasRemainingQuota}
                canUpgrade={usage?.plan !== Plan.PRO}
                isSubmitting={isSubmitting}
                inProgress={inProgress}
                onAnalyse={() => void analyse()}
                onOpenField={({ tab, anchorId, line }) => {
                  setJumpTo({ tab, anchorId, line });
                  switchTab('edit', false);
                }}
              />
            </TabsContent>
            <TabsContent value="edit" keepMounted className="flex flex-col">
              <ResumeForm
                type="edit"
                data={{ name: detail.name, json: parsedDetailJson }}
                id={id!}
                jumpTo={jumpTo}
                formHandleRef={formHandleRef}
                mutate={() => {
                  void mutate();
                }}
              />
            </TabsContent>
          </Tabs>
        </div>
      )}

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
