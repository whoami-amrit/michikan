import { ArrowLeft01Icon, Edit03Icon, ViewIcon } from '@hugeicons/core-free-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type {
  ICreateResumeDraftResponse,
  ICreateResumeDtoInput,
  IResumeDraftResponse,
} from 'shared';
import { useSWRConfig } from 'swr';

import AppHeader from '@/components/app-header';
import { ResumePreviewSheet } from '@/components/resume-preview-sheet';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { toast } from '@/components/ui/toast';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { useResumePreview } from '@/hooks/use-resume-preview';
import { clearGuestResume, loadGuestResume } from '@/lib/guest-resume';
import {
  DEFAULT_RESUME_NAME,
  getBlankResumeFormValues,
  type IResumeFormHandle,
  normalizeDraftName,
  normalizeFormJsonToDraftJson,
} from '@/lib/resume-form';
import { api, getErrorToastContent } from '@/lib/utils';

import { ResumeForm } from './form';
import { ImportResumeCard } from './import-resume-card';

interface IFocusTarget {
  id?: string;
  name?: string;
  selectionStart?: number | null;
  selectionEnd?: number | null;
}

const captureFocusTarget = (): IFocusTarget | undefined => {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return undefined;
  }

  const id = active.id || undefined;
  const fieldName = active.getAttribute('name') ?? undefined;
  if (!id && !fieldName) {
    return undefined;
  }

  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    return {
      id,
      name: fieldName,
      selectionStart: active.selectionStart,
      selectionEnd: active.selectionEnd,
    };
  }

  return { id, name: fieldName };
};

export function NewResumePage() {
  const navigate = useNavigate();
  const { mutate: globalMutate } = useSWRConfig();
  const [initialGuestResume] = useState<ICreateResumeDtoInput | null>(() => loadGuestResume());
  const [mode, setMode] = useState<'chooser' | 'manual'>(initialGuestResume ? 'manual' : 'chooser');
  const [name, setName] = useState(initialGuestResume?.name ?? DEFAULT_RESUME_NAME);

  const latestValuesRef = useRef<ICreateResumeDtoInput>(
    initialGuestResume ?? getBlankResumeFormValues(),
  );
  const latestNameRef = useRef(initialGuestResume?.name ?? DEFAULT_RESUME_NAME);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftStateRef = useRef<'idle' | 'creating' | 'created'>('idle');
  const isSubmittedRef = useRef(false);
  const isMountedRef = useRef(true);
  const formHandleRef = useRef<IResumeFormHandle | null>(null);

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

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const createDraft = useCallback(async () => {
    if (draftStateRef.current !== 'idle' || isSubmittedRef.current) {
      return;
    }

    draftStateRef.current = 'creating';

    try {
      const normalizedName = normalizeDraftName(latestNameRef.current);
      const normalizedJson = normalizeFormJsonToDraftJson(latestValuesRef.current.json);

      const response = await api
        .post('/resumes/drafts', {
          json: {
            name: normalizedName,
            json: normalizedJson,
          },
        })
        .json<ICreateResumeDraftResponse>();

      const isAborted = () => !isMountedRef.current || isSubmittedRef.current;
      if (isAborted()) {
        return;
      }

      draftStateRef.current = 'created';
      if (initialGuestResume) {
        clearGuestResume();
      }
      void globalMutate('/resumes/drafts');

      const finalName = normalizeDraftName(latestNameRef.current);
      const finalValues: ICreateResumeDtoInput = {
        ...latestValuesRef.current,
        name: finalName,
      };
      const initialDraft: IResumeDraftResponse = {
        ...response.draft,
        name: finalName,
        json: normalizeFormJsonToDraftJson(latestValuesRef.current.json),
      };

      void navigate(`/resumes/drafts/${response.draft.id}`, {
        replace: true,
        state: {
          initialDraft,
          preserveForm: true,
          latestValues: finalValues,
          latestName: finalName,
          activeTab: formHandleRef.current?.getActiveTab(),
          focusTarget: captureFocusTarget(),
        },
      });
    } catch (error) {
      draftStateRef.current = 'idle';
      if (isMountedRef.current) {
        toast.add({
          type: 'error',
          ...getErrorToastContent(error),
        });
      }
    }
  }, [globalMutate, initialGuestResume, navigate]);

  const scheduleLazyDraftCreate = useCallback(() => {
    if (draftStateRef.current !== 'idle' || isSubmittedRef.current) {
      return;
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void createDraft();
    }, 800);
  }, [createDraft]);

  const handleNameChange = useCallback(
    (nextName: string) => {
      setName(nextName);
      latestNameRef.current = nextName;
      latestValuesRef.current = {
        ...latestValuesRef.current,
        name: nextName,
      };
      scheduleLazyDraftCreate();
    },
    [scheduleLazyDraftCreate],
  );

  const handleValuesChange = useCallback(
    (values: ICreateResumeDtoInput) => {
      latestValuesRef.current = values;
      scheduleLazyDraftCreate();
    },
    [scheduleLazyDraftCreate],
  );

  const handleBeforeSubmit = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (initialGuestResume) {
      clearGuestResume();
    }
    isSubmittedRef.current = true;
  }, [initialGuestResume]);

  const handlePreview = useCallback(async () => {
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
      scope: 'new-resume',
      resumeName: name,
      json: valid.json,
    });
  }, [name, openPreview]);

  const crumbs = useBreadcrumbs(
    mode === 'chooser'
      ? [{ label: 'Resumes' }, { label: 'New Resume' }]
      : [
          {
            label: 'Resumes',
          },
          {
            label: name,
            onLabelChange: handleNameChange,
          },
        ],
  );

  return (
    <div className="flex w-full grow flex-col items-center">
      <AppHeader crumbs={crumbs} />

      {mode === 'chooser' ? (
        <main className="flex w-full max-w-2xl grow flex-col justify-center gap-6 px-6 py-8 lg:px-0">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance">
              Create a new resume
            </h1>
            <p className="text-sm text-muted-foreground">
              Import an existing file to pre-fill your details, or start from a blank form.
            </p>
          </div>

          <ImportResumeCard />

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Separator className="flex-1" />
            <span>or</span>
            <Separator className="flex-1" />
          </div>

          <Card size="sm">
            <CardContent className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3.5">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                  <Icon icon={Edit03Icon} className="size-5" aria-hidden />
                </div>
                <div className="flex flex-col gap-0.5">
                  <h2 className="font-heading text-base font-medium text-foreground">
                    Start from scratch
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Fill in each section manually with live local checks. Auto-saves as a draft once
                    you start typing.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setMode('manual')}
                className="w-full shrink-0 sm:w-auto"
              >
                <Icon icon={Edit03Icon} aria-hidden />
                Start blank
              </Button>
            </CardContent>
          </Card>
        </main>
      ) : (
        <div className="flex w-full max-w-2xl grow flex-col gap-8 px-6 lg:px-0">
          <ResumeForm
            type="new"
            initialValues={initialGuestResume ?? undefined}
            name={name}
            onNameChange={handleNameChange}
            onValuesChange={handleValuesChange}
            onBeforeSubmit={handleBeforeSubmit}
            formHandleRef={formHandleRef}
            footerLeft={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (debounceTimerRef.current) {
                    clearTimeout(debounceTimerRef.current);
                    debounceTimerRef.current = null;
                  }
                  setMode('chooser');
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                <Icon icon={ArrowLeft01Icon} aria-hidden />
                Import file instead
              </Button>
            }
            footerRightExtra={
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
            }
          />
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
