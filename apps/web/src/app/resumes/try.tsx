import {
  AiSearchLinesIcon,
  AlertCircleIcon,
  Download01Icon,
  Edit03Icon,
  FileUploadIcon,
  SaveIcon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { ResumeExtractionStatus } from 'db';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type {
  ICreateResumeDto,
  ICreateResumeDtoInput,
  IGuestExtractResumeResponse,
  IUnclassifiedBlock,
} from 'shared';

import MichikanIcon from '@/assets/michikan-icon.svg?react';
import { ResumePreviewSheet } from '@/components/resume-preview-sheet';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
  getExtractionErrorMessage,
  type IResumeFormHandle,
  mergeDraftWithBlankDefaults,
  normalizeDraftName,
  normalizeFormJsonToDraftJson,
} from '@/lib/resume-form';
import type { IResumeJumpTarget } from '@/lib/resume-lint';
import {
  getCachedResumePdfBlob,
  makeResumePdfCacheKey,
  renderEphemeralPreviewPdf,
  setCachedResumePdfBlob,
  triggerPdfBlobDownload,
} from '@/lib/resume-pdf';
import { cn, getErrorToastContent } from '@/lib/utils';

import { ExtractionWarningsBanner } from './extraction-warnings-banner';
import { ResumeForm } from './form';
import { GuestImportSheet } from './guest-import-sheet';
import { TryAnalysisPanel } from './try/try-analysis-panel';
import { useGuestAnalysis } from './try/use-guest-analysis';
import { useGuestExtraction } from './try/use-guest-extraction';
import { UnmappedContentSheet } from './unmapped-content-sheet';

const isAllowedThemeOrigin = (origin: string): boolean => {
  if (origin === window.location.origin) {
    return true;
  }

  try {
    const { hostname } = new URL(origin);
    return (
      hostname === 'michikan.dev' ||
      hostname.endsWith('.michikan.dev') ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1'
    );
  } catch {
    return false;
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

  const commitEdit = () => {
    onTitleChange(normalizeDraftName(draft));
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
      onClick={() => {
        setDraft(title);
        setIsEditing(true);
      }}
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

  const formHandleRef = useRef<IResumeFormHandle | null>(null);
  const latestValuesRef = useRef<ICreateResumeDtoInput>(latestValues);
  const latestNameRef = useRef(name);
  const tabScrollYRef = useRef<Record<string, number>>({});
  const shouldRestoreScrollRef = useRef(false);

  const preview = useResumePreview();
  const { openPreview } = preview;
  const analysis = useGuestAnalysis(latestValues.json);
  const { resetAnalysis, startGuestAiAnalysis } = analysis;

  const handleExtracted = useCallback(
    (next: IGuestExtractResumeResponse) => {
      const normalized = mergeDraftWithBlankDefaults(next.name, next.json);
      latestNameRef.current = normalized.name;
      latestValuesRef.current = normalized;
      setName(normalized.name);
      setInitialValues(normalized);
      setLatestValues(normalized);
      setHydrationKey((prev) => prev + 1);
      setJumpTo(undefined);
      setStage('editor');
      setActiveTab('analysis');
      resetAnalysis();
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    [resetAnalysis],
  );

  const {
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
  } = useGuestExtraction({
    onExtracted: handleExtracted,
    onExtractionStarted: resetAnalysis,
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramTheme = params.get('theme');
    if (paramTheme === 'dark' || paramTheme === 'light') {
      setState((prev) => (prev.theme === paramTheme ? prev : { ...prev, theme: paramTheme }));
    }

    const handleMessage = (event: MessageEvent<unknown>) => {
      if (
        !isAllowedThemeOrigin(event.origin) ||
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
    resetExtraction();
    resetAnalysis();
    if (stage === 'review') {
      setStage('editor');
      setActiveTab('analysis');
    }
  }, [resetAnalysis, resetExtraction, stage]);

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

  const validateOrFocusForm = useCallback(
    async (errorDescription: string): Promise<ICreateResumeDto | null> => {
      const valid = await formHandleRef.current?.validateAndGetValues();
      if (!valid) {
        if (stage === 'review' && activeTab === 'analysis') {
          switchTab('edit', false);
        }
        toast.add({
          type: 'error',
          title: 'Complete required fields',
          description: errorDescription,
        });
        return null;
      }

      return valid;
    },
    [activeTab, stage, switchTab],
  );

  const handleReanalyse = useCallback(async () => {
    const valid = await validateOrFocusForm(
      'Fill in the highlighted fields before running AI analysis.',
    );
    if (!valid) {
      return;
    }

    const normalized = mergeDraftWithBlankDefaults(valid.name, valid.json);
    latestNameRef.current = normalized.name;
    latestValuesRef.current = normalized;
    setName(normalized.name);
    setLatestValues(normalized);
    void startGuestAiAnalysis(valid.json, normalized.json, { force: true });
  }, [startGuestAiAnalysis, validateOrFocusForm]);

  const handlePreview = useCallback(async () => {
    const valid = await validateOrFocusForm(
      'Fill in the highlighted fields before previewing your resume.',
    );
    if (!valid) {
      return;
    }

    void openPreview({
      kind: 'ephemeral',
      mode: 'guest',
      scope: 'guest',
      resumeName: valid.name,
      json: valid.json,
    });
  }, [openPreview, validateOrFocusForm]);

  const handleDownloadPdf = useCallback(async () => {
    if (isDownloading) {
      return;
    }

    const valid = await validateOrFocusForm(
      'Fill in the highlighted fields before downloading your PDF.',
    );
    if (!valid) {
      return;
    }

    const cacheKey = makeResumePdfCacheKey('guest', valid.json);
    const cached = getCachedResumePdfBlob(cacheKey);
    if (cached) {
      triggerPdfBlobDownload(cached, valid.name);
      toast.add({ type: 'success', title: 'PDF downloaded' });
      return;
    }

    setIsDownloading(true);
    try {
      const blob = await renderEphemeralPreviewPdf(valid.json, 'guest');
      setCachedResumePdfBlob(cacheKey, blob);
      triggerPdfBlobDownload(blob, valid.name);
      toast.add({ type: 'success', title: 'PDF downloaded' });
    } catch (error) {
      toast.add({ type: 'error', ...getErrorToastContent(error) });
    } finally {
      setIsDownloading(false);
    }
  }, [isDownloading, validateOrFocusForm]);

  const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
  const handleOpenFindingField = ({ tab, anchorId, line }: IResumeJumpTarget) => {
    setJumpTo({ tab, anchorId, line });
    switchTab('edit', false);
  };

  const editorFooterLeft = (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="secondary" onClick={handleReset}>
        Reset
      </Button>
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

      {isExtracting && extractionJob ? (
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
      ) : isExtractionFailed && extractionJob ? (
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
                {getExtractionErrorMessage(extractionJob.extractionError, 'guest')}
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
                onClick={clearExtractionJob}
              >
                Back to editor
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : stage === 'editor' ? (
        <div className="mx-auto flex w-full max-w-2xl grow flex-col gap-6 px-6 pt-4 lg:px-0">
          <ExtractionWarningsBanner warnings={warnings} onDismiss={dismissWarnings} />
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
                  onClick={() => void handlePreview()}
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
                  onClick={() => void handlePreview()}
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
              <TryAnalysisPanel
                resumeJson={latestValues.json}
                analysisJob={analysis.analysisJob}
                analysisRateLimitMessage={analysis.analysisRateLimitMessage}
                isAiAnalysisUngated={analysis.isAiAnalysisUngated}
                isAiAnalysisInProgress={analysis.isAiAnalysisInProgress}
                isAnalysisStale={analysis.isAnalysisStale}
                onReanalyse={() => void handleReanalyse()}
                onOpenField={handleOpenFindingField}
                onRequestLogin={handleRequestLogin}
              />
            </TabsContent>

            <TabsContent value="edit" keepMounted className="flex flex-col gap-6">
              <ExtractionWarningsBanner warnings={warnings} onDismiss={dismissWarnings} />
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
        onDismissBlock={dismissUnclassifiedBlock}
      />

      <ResumePreviewSheet
        open={preview.isOpen}
        onOpenChange={preview.onOpenChange}
        resumeName={preview.resumeName}
        isLoading={preview.isLoading}
        error={preview.error}
        pdfBlob={preview.pdfBlob}
        isUnsavedPreview={preview.isUnsavedPreview}
        onRetry={preview.retry}
      />
    </div>
  );
}
