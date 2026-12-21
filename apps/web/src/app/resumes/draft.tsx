import {
  AlertCircleIcon,
  Delete02Icon,
  FileUploadIcon,
  RefreshIcon,
  SearchRemoveIcon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { ResumeExtractionError, ResumeExtractionStatus } from 'db';
import { isHTTPError } from 'ky';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type {
  ICreateResumeDto,
  ICreateResumeDtoInput,
  IDraftResumeJson,
  IExtractResumeDraftResponse,
  IGetResumeResponse,
  IProblemDetails,
  IResumeDraftResponse,
  IUnclassifiedBlock,
} from 'shared';
import useSWR, { type KeyedMutator, useSWRConfig } from 'swr';

import AppHeader from '@/components/app-header';
import { ResumePreviewSheet } from '@/components/resume-preview-sheet';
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
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { useResumePreview } from '@/hooks/use-resume-preview';
import { HttpStatus } from '@/lib/constants';
import {
  ACCEPTED_RESUME_INPUT,
  type IResumeFormHandle,
  mergeDraftWithBlankDefaults,
  normalizeDraftName,
  normalizeFormJsonToDraftJson,
  validateResumeUploadFile,
} from '@/lib/resume-form';
import { api, getErrorToastContent } from '@/lib/utils';

import { ExtractionWarningsBanner } from './extraction-warnings-banner';
import { ResumeForm } from './form';
import { UnmappedContentSheet } from './unmapped-content-sheet';

interface IFocusTarget {
  id?: string;
  name?: string;
  selectionStart?: number | null;
  selectionEnd?: number | null;
}

interface IDraftLocationState {
  initialDraft?: IResumeDraftResponse;
  preserveForm?: boolean;
  latestValues?: ICreateResumeDtoInput;
  latestName?: string;
  activeTab?: string;
  focusTarget?: IFocusTarget;
}

type SaveStatus = 'saved' | 'saving' | 'error';

const getExtractionErrorMessage = (errorCode: ResumeExtractionError | null): string => {
  switch (errorCode) {
    case ResumeExtractionError.QUOTA_EXCEEDED:
      return 'You have reached your AI extraction limit. You can still continue manually or delete this draft.';
    case ResumeExtractionError.INVALID_FILE:
      return 'We could not process this file. Please upload a valid PDF (up to 5 pages), DOCX, PNG, or JPEG file under 10 MB.';
    case ResumeExtractionError.PROVIDER_UNAVAILABLE:
      return 'Our extraction service is temporarily unavailable. Try uploading again or continue manually.';
    case ResumeExtractionError.INTERNAL:
    default:
      return 'Something went wrong while extracting your resume. Try uploading a different file or continue manually.';
  }
};

function DraftEditor({
  draft,
  draftName,
  preserveState,
  onHeaderRenameRef,
  onDraftNameChange,
  mutateDraft,
  onOpenUnmappedSheet,
  formHandleRef,
}: {
  draft: IResumeDraftResponse;
  draftName: string;
  preserveState?: IDraftLocationState;
  onHeaderRenameRef: RefObject<(nextName: string) => void>;
  onDraftNameChange: (nextName: string) => void;
  mutateDraft: KeyedMutator<IResumeDraftResponse>;
  onOpenUnmappedSheet: () => void;
  formHandleRef: RefObject<IResumeFormHandle | null>;
}) {
  const navigate = useNavigate();
  const { mutate: globalMutate } = useSWRConfig();

  const [initialValues] = useState<ICreateResumeDtoInput>(() =>
    preserveState?.preserveForm && preserveState.latestValues
      ? preserveState.latestValues
      : mergeDraftWithBlankDefaults(draft.name, draft.json),
  );
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [isDismissingWarnings, setIsDismissingWarnings] = useState(false);
  const [deletePopoverOpen, setDeletePopoverOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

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

  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editSeqRef = useRef(0);
  const isPublishingRef = useRef(false);
  const isDeletingRef = useRef(false);
  const isMountedRef = useRef(true);
  const latestPayloadRef = useRef<{ name: string; json: IDraftResumeJson }>({
    name: draftName,
    json: normalizeFormJsonToDraftJson(initialValues.json),
  });
  const lastSavedSnapshotRef = useRef<string>(
    JSON.stringify({
      name: normalizeDraftName(draft.name),
      json: normalizeFormJsonToDraftJson(draft.json),
    }),
  );

  const flushAutosave = useCallback(
    async (seq: number) => {
      if (isPublishingRef.current || isDeletingRef.current || !isMountedRef.current) {
        return;
      }

      const payload = latestPayloadRef.current;
      const snapshot = JSON.stringify(payload);
      if (snapshot === lastSavedSnapshotRef.current) {
        if (editSeqRef.current === seq) {
          setSaveStatus('saved');
        }
        return;
      }

      const isAborted = () =>
        isPublishingRef.current || isDeletingRef.current || !isMountedRef.current;

      try {
        const updated = await api
          .patch(`/resumes/drafts/${draft.id}`, {
            json: payload,
          })
          .json<IResumeDraftResponse>();

        if (isAborted()) {
          return;
        }

        lastSavedSnapshotRef.current = snapshot;
        void mutateDraft(
          (current) =>
            current
              ? {
                  ...current,
                  name: updated.name,
                  json: updated.json,
                  expiresAt: updated.expiresAt,
                  updatedAt: updated.updatedAt,
                }
              : updated,
          { revalidate: false },
        );
        void globalMutate('/resumes/drafts');

        if (editSeqRef.current === seq) {
          setSaveStatus('saved');
        }
      } catch (error) {
        if (!isAborted() && editSeqRef.current === seq) {
          setSaveStatus('error');
          toast.add({
            type: 'error',
            ...getErrorToastContent(error),
          });
        }
      }
    },
    [draft.id, globalMutate, mutateDraft],
  );

  const scheduleAutosave = useCallback(
    (nextName: string, nextJson: IDraftResumeJson) => {
      if (isPublishingRef.current || isDeletingRef.current) {
        return;
      }

      const payload = {
        name: normalizeDraftName(nextName),
        json: nextJson,
      };
      latestPayloadRef.current = payload;

      const snapshot = JSON.stringify(payload);
      if (snapshot === lastSavedSnapshotRef.current) {
        return;
      }

      editSeqRef.current += 1;
      const seq = editSeqRef.current;
      setSaveStatus('saving');

      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }

      autosaveTimerRef.current = setTimeout(() => {
        autosaveTimerRef.current = null;
        void flushAutosave(seq);
      }, 1200);
    },
    [flushAutosave],
  );

  useEffect(() => {
    onHeaderRenameRef.current = (nextName: string) => {
      scheduleAutosave(nextName, latestPayloadRef.current.json);
    };

    return () => {
      onHeaderRenameRef.current = () => undefined;
    };
  }, [onHeaderRenameRef, scheduleAutosave]);

  useEffect(() => {
    isMountedRef.current = true;

    if (preserveState?.preserveForm) {
      const initialSnapshot = JSON.stringify(latestPayloadRef.current);
      if (initialSnapshot !== lastSavedSnapshotRef.current) {
        editSeqRef.current += 1;
        const seq = editSeqRef.current;
        autosaveTimerRef.current = setTimeout(() => {
          autosaveTimerRef.current = null;
          void flushAutosave(seq);
        }, 400);
      }

      const focusTarget = preserveState.focusTarget;
      if (focusTarget) {
        requestAnimationFrame(() => {
          const targetEl = focusTarget.id
            ? document.getElementById(focusTarget.id)
            : focusTarget.name
              ? document.querySelector(`[name="${CSS.escape(focusTarget.name)}"]`)
              : null;

          if (targetEl instanceof HTMLElement) {
            targetEl.focus({ preventScroll: true });
            if (
              (targetEl instanceof HTMLInputElement || targetEl instanceof HTMLTextAreaElement) &&
              focusTarget.selectionStart !== null &&
              focusTarget.selectionStart !== undefined &&
              focusTarget.selectionEnd !== null &&
              focusTarget.selectionEnd !== undefined
            ) {
              targetEl.setSelectionRange(focusTarget.selectionStart, focusTarget.selectionEnd);
            }
          }
        });
      }
    }

    return () => {
      isMountedRef.current = false;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [flushAutosave, preserveState]);

  const handleValuesChange = useCallback(
    (values: ICreateResumeDtoInput) => {
      const normalizedJson = normalizeFormJsonToDraftJson(values.json);
      scheduleAutosave(latestPayloadRef.current.name, normalizedJson);
    },
    [scheduleAutosave],
  );

  const handleDismissWarnings = async () => {
    const remaining = (draft.warnings ?? []).filter(
      (warning) => warning.code === 'MISSING_REQUIRED_FIELD',
    );
    setIsDismissingWarnings(true);

    void mutateDraft((current) => (current ? { ...current, warnings: remaining } : current), {
      revalidate: false,
    });

    try {
      await api
        .patch(`/resumes/drafts/${draft.id}`, {
          json: { warnings: remaining },
        })
        .json<IResumeDraftResponse>();
    } catch (error) {
      void mutateDraft();
      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    } finally {
      setIsDismissingWarnings(false);
    }
  };

  const handlePublish = async (validData: ICreateResumeDto) => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    isPublishingRef.current = true;
    try {
      const resume = await api
        .post(`/resumes/drafts/${draft.id}/publish`, {
          json: validData,
        })
        .json<IGetResumeResponse>();

      void globalMutate('/resumes/drafts');
      void globalMutate((key) => Array.isArray(key) && key[0] === 'resumes');
      toast.add({
        type: 'success',
        title: 'Resume saved',
      });
      await navigate(`/resumes/${resume.id}`, { replace: true });
    } catch (error) {
      isPublishingRef.current = false;
      throw error;
    }
  };

  const handleDeleteDraft = async () => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    isDeletingRef.current = true;
    setIsDeleting(true);

    try {
      await api.delete(`/resumes/drafts/${draft.id}`);
      void globalMutate('/resumes/drafts');
      toast.add({
        type: 'success',
        title: 'Draft deleted',
      });
      await navigate('/resumes', { replace: true });
    } catch (error) {
      isDeletingRef.current = false;
      setIsDeleting(false);
      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    }
  };

  const handlePreview = async () => {
    const valid = await formHandleRef.current?.validateAndGetValues();
    if (!valid) {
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
      scope: `draft:${draft.id}`,
      resumeName: draftName,
      json: valid.json,
    });
  };

  const unclassifiedBlocks = draft.unclassified ?? [];

  const footerLeft = (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {saveStatus === 'saving' ? (
          <>
            <Spinner className="size-3.5" />
            <span>Saving draft...</span>
          </>
        ) : saveStatus === 'error' ? (
          <>
            <Icon icon={AlertCircleIcon} className="size-3.5 text-destructive" />
            <span className="text-destructive">Failed to save draft</span>
          </>
        ) : (
          <span>Saved as draft · expires in 30 days</span>
        )}
      </div>
      {unclassifiedBlocks.length > 0 && (
        <Button type="button" variant="outline" size="sm" onClick={onOpenUnmappedSheet}>
          Unmapped ({unclassifiedBlocks.length})
        </Button>
      )}
    </div>
  );

  const footerRightExtra = (
    <>
      <Popover open={deletePopoverOpen} onOpenChange={setDeletePopoverOpen}>
        <PopoverTrigger
          render={
            <Button type="button" variant="destructive" disabled={isDeleting}>
              Delete Draft
            </Button>
          }
        />
        <PopoverContent side="top" align="end" className="w-72">
          <PopoverHeader>
            <PopoverTitle className="text-sm">Delete this draft?</PopoverTitle>
            <PopoverDescription className="text-xs">
              This draft and any unsaved extracted sections will be permanently removed.
            </PopoverDescription>
          </PopoverHeader>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDeleting}
              onClick={() => setDeletePopoverOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isDeleting}
              onClick={() => {
                void handleDeleteDraft();
              }}
            >
              {isDeleting && <Spinner className="size-3.5" />}
              Delete
            </Button>
          </div>
        </PopoverContent>
      </Popover>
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
    </>
  );

  return (
    <div className="flex flex-col gap-6 grow max-w-2xl w-full px-6 lg:px-0">
      <ExtractionWarningsBanner
        warnings={draft.warnings ?? []}
        onDismiss={handleDismissWarnings}
        isDismissing={isDismissingWarnings}
      />
      <ResumeForm
        type="draft"
        initialValues={initialValues}
        hydrationKey={`${draft.id}:${draft.extractionStatus}`}
        name={draftName}
        onNameChange={(next) => {
          const normalized = normalizeDraftName(next);
          onDraftNameChange(normalized);
          scheduleAutosave(normalized, latestPayloadRef.current.json);
        }}
        onValuesChange={handleValuesChange}
        onPublish={handlePublish}
        autoTriggerValidation={draft.extractionStatus === ResumeExtractionStatus.DONE}
        footerLeft={footerLeft}
        footerRightExtra={footerRightExtra}
        submitLabel="Save Resume"
        initialTab={preserveState?.preserveForm ? preserveState.activeTab : undefined}
        formHandleRef={formHandleRef}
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

function ResumeDraftContent({ id }: { id: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { mutate: globalMutate } = useSWRConfig();
  const locationState = location.state as IDraftLocationState | null;

  const [editedHeaderName, setEditedHeaderName] = useState<string | null>(() =>
    locationState?.preserveForm && locationState.latestName
      ? normalizeDraftName(locationState.latestName)
      : null,
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dismissingBlockId, setDismissingBlockId] = useState<string | null>(null);
  const [isReuploading, setIsReuploading] = useState(false);
  const [isTransitioningManual, setIsTransitioningManual] = useState(false);
  const [isDeletingFailed, setIsDeletingFailed] = useState(false);
  const [structuringDraftId, setStructuringDraftId] = useState<string | null>(null);

  const reuploadInputRef = useRef<HTMLInputElement>(null);
  const prevStatusRef = useRef<ResumeExtractionStatus | undefined>(
    locationState?.initialDraft?.extractionStatus,
  );
  const hasAutoOpenedSheetRef = useRef(false);
  const editorFormHandleRef = useRef<IResumeFormHandle | null>(null);
  const onHeaderRenameRef = useRef<(nextName: string) => void>(() => undefined);

  const {
    data: draft,
    error,
    isLoading,
    isValidating,
    mutate,
  } = useSWR<IResumeDraftResponse, Error>(
    `/resumes/drafts/${id}`,
    (url: string) => api.get(url).json<IResumeDraftResponse>(),
    {
      fallbackData: locationState?.initialDraft,
      shouldRetryOnError: false,
      revalidateOnFocus: false,
      refreshInterval: (latest) =>
        latest &&
        (latest.extractionStatus === ResumeExtractionStatus.QUEUED ||
          latest.extractionStatus === ResumeExtractionStatus.PROCESSING)
          ? 1500
          : 0,
      onSuccess: (latest) => {
        const wasExtracting =
          prevStatusRef.current === ResumeExtractionStatus.QUEUED ||
          prevStatusRef.current === ResumeExtractionStatus.PROCESSING;
        prevStatusRef.current = latest.extractionStatus;

        if (
          wasExtracting &&
          latest.extractionStatus === ResumeExtractionStatus.DONE &&
          !hasAutoOpenedSheetRef.current &&
          (latest.unclassified?.length ?? 0) > 0
        ) {
          hasAutoOpenedSheetRef.current = true;
          setSheetOpen(true);
        }
      },
    },
  );

  useEffect(() => {
    if (draft?.extractionStatus !== ResumeExtractionStatus.PROCESSING) {
      return;
    }

    const timer = setTimeout(() => {
      setStructuringDraftId(draft.id);
    }, 4000);

    return () => {
      clearTimeout(timer);
    };
  }, [draft?.extractionStatus, draft?.id]);

  const isEditorView =
    draft !== undefined &&
    (draft.extractionStatus === ResumeExtractionStatus.DONE ||
      draft.extractionStatus === ResumeExtractionStatus.NONE);

  const resolvedDraftName = normalizeDraftName(editedHeaderName ?? draft?.name);

  const handleBreadcrumbLabelChange = useCallback((nextName: string) => {
    const normalized = normalizeDraftName(nextName);
    setEditedHeaderName(normalized);
    onHeaderRenameRef.current(normalized);
  }, []);

  const crumbs = useBreadcrumbs([
    {
      label: 'Resumes',
    },
    {
      label: resolvedDraftName,
      pathname: `/resumes/drafts/${id}`,
      isLoading: isLoading && !draft,
      onLabelChange: isEditorView ? handleBreadcrumbLabelChange : undefined,
    },
  ]);

  const handleReuploadFile = async (file: File | undefined) => {
    if (!file || !draft || isReuploading) {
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

      const response = await api
        .post('/resumes/drafts/extract', { body: formData })
        .json<IExtractResumeDraftResponse>();

      void api.delete(`/resumes/drafts/${draft.id}`).catch(() => undefined);
      void globalMutate('/resumes/drafts');
      void navigate(`/resumes/drafts/${response.draft.id}`, {
        replace: true,
        state: { initialDraft: response.draft },
      });
    } catch (uploadError) {
      if (
        isHTTPError(uploadError) &&
        (uploadError.response.status === HttpStatus.PAYMENT_REQUIRED ||
          uploadError.response.status === 429)
      ) {
        const problem = uploadError.data as IProblemDetails | undefined;
        const content = getErrorToastContent(uploadError);
        toast.add({
          type: 'error',
          title: problem?.title ?? 'AI quota reached',
          description: problem?.detail
            ? content.description
            : 'You have reached your AI extraction limit. You can continue manually instead.',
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

  const handleContinueManually = async () => {
    if (!draft || isTransitioningManual) {
      return;
    }

    setIsTransitioningManual(true);
    try {
      const updated = await api
        .patch(`/resumes/drafts/${draft.id}`, {
          json: { extractionStatus: ResumeExtractionStatus.NONE },
        })
        .json<IResumeDraftResponse>();

      await mutate(updated, { revalidate: false });
      void globalMutate('/resumes/drafts');
    } catch (transitionError) {
      toast.add({
        type: 'error',
        ...getErrorToastContent(transitionError),
      });
    } finally {
      setIsTransitioningManual(false);
    }
  };

  const handleDeleteFailed = async () => {
    if (!draft || isDeletingFailed) {
      return;
    }

    setIsDeletingFailed(true);
    try {
      await api.delete(`/resumes/drafts/${draft.id}`);
      void globalMutate('/resumes/drafts');
      toast.add({
        type: 'success',
        title: 'Draft deleted',
      });
      await navigate('/resumes', { replace: true });
    } catch (deleteError) {
      setIsDeletingFailed(false);
      toast.add({
        type: 'error',
        ...getErrorToastContent(deleteError),
      });
    }
  };

  const handleAppendToSummary = (block: IUnclassifiedBlock) => {
    const handle = editorFormHandleRef.current;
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
  };

  const handleDismissBlock = async (blockId: string) => {
    if (!draft) {
      return;
    }

    const remaining = (draft.unclassified ?? []).filter((block) => block.id !== blockId);
    setDismissingBlockId(blockId);

    void mutate((current) => (current ? { ...current, unclassified: remaining } : current), {
      revalidate: false,
    });

    try {
      await api
        .patch(`/resumes/drafts/${draft.id}`, {
          json: { unclassified: remaining },
        })
        .json<IResumeDraftResponse>();
    } catch (dismissError) {
      void mutate();
      toast.add({
        type: 'error',
        ...getErrorToastContent(dismissError),
      });
    } finally {
      setDismissingBlockId(null);
    }
  };

  const isNotFound = isHTTPError(error) && error.response.status === HttpStatus.NOT_FOUND;

  return (
    <div className="flex flex-col w-full items-center grow">
      <AppHeader crumbs={crumbs} />

      {error && (isNotFound || !draft) && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Icon icon={isNotFound ? SearchRemoveIcon : AlertCircleIcon} />
            </EmptyMedia>
            <EmptyTitle>
              {isNotFound ? 'Draft not found or expired' : 'Failed to load draft'}
            </EmptyTitle>
            <EmptyDescription>
              {isNotFound
                ? 'This resume draft may have expired or been deleted.'
                : 'Something went wrong while loading this draft.'}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center gap-2">
            {!isNotFound && (
              <Button
                disabled={isValidating}
                onClick={() => {
                  void mutate();
                }}
              >
                {isValidating ? <Spinner /> : <Icon icon={RefreshIcon} />}
                Try again
              </Button>
            )}
            <Button variant="outline" onClick={() => void navigate('/resumes')}>
              Back to Resumes
            </Button>
          </EmptyContent>
        </Empty>
      )}

      {!error && isLoading && !draft && (
        <div className="flex flex-col gap-8 max-w-2xl grow w-full lg:px-0 px-6">
          {Array.from({ length: 5 }).map((_, index) => (
            <div className="flex flex-col gap-2 w-full" key={index}>
              <Skeleton className="w-1/2 h-4" />
              <Skeleton className="w-full h-6" />
            </div>
          ))}
        </div>
      )}

      {!error &&
        draft &&
        (draft.extractionStatus === ResumeExtractionStatus.QUEUED ||
          draft.extractionStatus === ResumeExtractionStatus.PROCESSING) && (
          <div className="flex flex-col items-center justify-center grow w-full max-w-2xl px-6 lg:px-0 py-12">
            <Card className="w-full max-w-md text-center">
              <CardHeader className="items-center">
                <div className="mb-2 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Spinner className="size-6" />
                </div>
                <CardTitle>
                  {draft.extractionStatus === ResumeExtractionStatus.QUEUED
                    ? 'Uploading & validating...'
                    : structuringDraftId === draft.id
                      ? 'Structuring sections...'
                      : 'Reading resume layout...'}
                </CardTitle>
                <CardDescription>
                  {draft.sourceFilename
                    ? `Extracting details from ${draft.sourceFilename}`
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
        )}

      {!error && draft?.extractionStatus === ResumeExtractionStatus.FAILED && (
        <div className="flex flex-col items-center justify-center grow w-full max-w-2xl px-6 lg:px-0 py-12">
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
              <CardDescription>{getExtractionErrorMessage(draft.extractionError)}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-center gap-3">
              <Button
                type="button"
                disabled={isReuploading || isTransitioningManual || isDeletingFailed}
                onClick={() => reuploadInputRef.current?.click()}
              >
                {isReuploading ? <Spinner /> : <Icon icon={FileUploadIcon} />}
                Upload a different file
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={isReuploading || isTransitioningManual || isDeletingFailed}
                onClick={() => {
                  void handleContinueManually();
                }}
              >
                {isTransitioningManual && <Spinner />}
                Continue manually
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={isReuploading || isTransitioningManual || isDeletingFailed}
                onClick={() => {
                  void handleDeleteFailed();
                }}
              >
                {isDeletingFailed ? <Spinner /> : <Icon icon={Delete02Icon} />}
                Delete draft
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {!error && isEditorView && (
        <>
          <DraftEditor
            key={`${draft.id}:${draft.extractionStatus}`}
            draft={draft}
            draftName={resolvedDraftName}
            preserveState={locationState ?? undefined}
            onHeaderRenameRef={onHeaderRenameRef}
            onDraftNameChange={setEditedHeaderName}
            mutateDraft={mutate}
            onOpenUnmappedSheet={() => setSheetOpen(true)}
            formHandleRef={editorFormHandleRef}
          />
          <UnmappedContentSheet
            open={sheetOpen}
            onOpenChange={setSheetOpen}
            blocks={draft.unclassified ?? []}
            onAppendToSummary={handleAppendToSummary}
            onDismissBlock={handleDismissBlock}
            dismissingId={dismissingBlockId}
          />
        </>
      )}
    </div>
  );
}

export function ResumeDraftPage() {
  const { id } = useParams<{ id: string }>();

  if (!id) {
    return null;
  }

  return <ResumeDraftContent key={id} id={id} />;
}
