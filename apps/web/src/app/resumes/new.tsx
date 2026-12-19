import { Edit03Icon } from '@hugeicons/core-free-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type {
  ICreateResumeDraftResponse,
  ICreateResumeDtoInput,
  IResumeDraftResponse,
} from 'shared';
import { useSWRConfig } from 'swr';

import AppHeader from '@/components/app-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { toast } from '@/components/ui/toast';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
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
  const [mode, setMode] = useState<'chooser' | 'manual'>('chooser');
  const [name, setName] = useState(DEFAULT_RESUME_NAME);

  const latestValuesRef = useRef<ICreateResumeDtoInput>(getBlankResumeFormValues());
  const latestNameRef = useRef(DEFAULT_RESUME_NAME);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftStateRef = useRef<'idle' | 'creating' | 'created'>('idle');
  const isSubmittedRef = useRef(false);
  const isMountedRef = useRef(true);
  const formHandleRef = useRef<IResumeFormHandle | null>(null);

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
  }, [globalMutate, navigate]);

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
    isSubmittedRef.current = true;
  }, []);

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
    <div className="flex flex-col w-full items-center">
      <AppHeader crumbs={crumbs} />

      {mode === 'chooser' ? (
        <div className="flex flex-col items-center justify-center grow w-full max-w-2xl px-6 lg:px-0 py-8">
          <div className="w-full mb-6 text-center">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">
              Create a new resume
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Import an existing file to pre-fill your details or start from scratch.
            </p>
          </div>

          <div className="grid w-full gap-6 md:grid-cols-2">
            <ImportResumeCard />

            <Card className="flex flex-col">
              <CardHeader>
                <div className="mb-2 flex size-10 items-center justify-center rounded-2xl bg-secondary text-foreground">
                  <Icon icon={Edit03Icon} className="size-5" />
                </div>
                <CardTitle>Enter details manually</CardTitle>
                <CardDescription>Start with a blank resume form</CardDescription>
              </CardHeader>
              <CardContent className="mt-auto flex flex-col gap-3">
                <div className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Build section by section</span>
                  <span>Auto-saves as a draft once you begin editing</span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setMode('manual')}
                  className="w-full"
                >
                  <Icon icon={Edit03Icon} />
                  Start Blank
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-8 grow max-w-2xl w-full px-6 lg:px-0">
          <ResumeForm
            type="new"
            name={name}
            onNameChange={handleNameChange}
            onValuesChange={handleValuesChange}
            onBeforeSubmit={handleBeforeSubmit}
            formHandleRef={formHandleRef}
          />
        </div>
      )}
    </div>
  );
}
