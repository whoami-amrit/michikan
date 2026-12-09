import {
  AiSearchLinesIcon,
  Download01Icon,
  Edit03Icon,
  SaveIcon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ICreateResumeDto, ICreateResumeDtoInput } from 'shared';

import MichikanIcon from '@/assets/michikan-icon.svg?react';
import { ResumePreviewSheet } from '@/components/resume-preview-sheet';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useResumePreview } from '@/hooks/use-resume-preview';
import { useMainContext } from '@/lib/contexts/main/hook';
import { getSampleGuestResume, saveGuestResume } from '@/lib/guest-resume';
import {
  DEFAULT_RESUME_NAME,
  getBlankResumeFormValues,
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

import { ResumeForm } from './form';
import { GuestAnalysisReport } from './guest-analysis-report';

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
  const [name, setName] = useState(DEFAULT_RESUME_NAME);
  const [initialValues, setInitialValues] = useState<ICreateResumeDtoInput>(() =>
    getBlankResumeFormValues(),
  );
  const [latestValues, setLatestValues] = useState<ICreateResumeDtoInput>(() =>
    getBlankResumeFormValues(),
  );
  const [hydrationKey, setHydrationKey] = useState(0);
  const [jumpTo, setJumpTo] = useState<IResumeJumpTarget>();
  const [isDownloading, setIsDownloading] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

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
  const latestValuesRef = useRef<ICreateResumeDtoInput>(getBlankResumeFormValues());
  const latestNameRef = useRef(DEFAULT_RESUME_NAME);
  const tabScrollYRef = useRef<Record<string, number>>({});
  const shouldRestoreScrollRef = useRef(false);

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

  const handleLoadSample = useCallback(() => {
    const sample = getSampleGuestResume();
    latestNameRef.current = sample.name;
    latestValuesRef.current = sample;
    setName(sample.name);
    setInitialValues(sample);
    setLatestValues(sample);
    setHydrationKey((prev) => prev + 1);
    setJumpTo(undefined);
    toast.add({
      type: 'success',
      title: 'Sample resume loaded',
    });
  }, []);

  const handleReset = useCallback(() => {
    const blank = getBlankResumeFormValues();
    latestNameRef.current = DEFAULT_RESUME_NAME;
    latestValuesRef.current = blank;
    setName(DEFAULT_RESUME_NAME);
    setInitialValues(blank);
    setLatestValues(blank);
    setHydrationKey((prev) => prev + 1);
    setJumpTo(undefined);
    if (stage === 'review') {
      setStage('editor');
      setActiveTab('analysis');
    }
  }, [stage]);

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

  const handleAnalyse = useCallback((validData: ICreateResumeDto) => {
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
  }, []);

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

  return (
    <div className="flex min-h-svh w-full flex-col">
      <header className="sticky top-0 z-20 flex h-14 w-full items-center justify-between gap-3 border-b border-border/60 bg-background/80 px-4 backdrop-blur-2xl sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <MichikanIcon className={cn('size-6 shrink-0', isEmbedded && 'hidden md:block')} />
          <EditableResumeTitle title={name} onTitleChange={handleNameChange} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {stage === 'editor' && (
            <Button type="button" variant="secondary" size="sm" onClick={handleLoadSample}>
              Load sample
            </Button>
          )}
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

      {stage === 'editor' ? (
        <div className="mx-auto flex w-full max-w-2xl grow flex-col px-6 pt-4 lg:px-0">
          <ResumeForm
            type="guest"
            initialValues={initialValues}
            hydrationKey={hydrationKey}
            name={name}
            onNameChange={handleNameChange}
            onValuesChange={handleValuesChange}
            formHandleRef={formHandleRef}
            stickyOffsetClass="top-14 before:-top-14"
            submitLabel="Analyse"
            onSubmitValid={handleAnalyse}
            footerLeft={<ResetButton onReset={handleReset} />}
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
              <GuestAnalysisReport
                resumeJson={latestValues.json}
                onOpenField={({ tab, anchorId, line }) => {
                  setJumpTo({ tab, anchorId, line });
                  switchTab('edit', false);
                }}
                onRequestLogin={handleRequestLogin}
              />
            </TabsContent>

            <TabsContent value="edit" keepMounted className="flex flex-col">
              <ResumeForm
                type="guest"
                initialValues={initialValues}
                hydrationKey={hydrationKey}
                name={name}
                onNameChange={handleNameChange}
                onValuesChange={handleValuesChange}
                formHandleRef={formHandleRef}
                jumpTo={jumpTo}
                stickyOffsetClass="top-[6.5rem] before:-top-[6.5rem]"
                submitLabel="Analyse"
                onSubmitValid={handleAnalyse}
                footerLeft={<ResetButton onReset={handleReset} />}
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
