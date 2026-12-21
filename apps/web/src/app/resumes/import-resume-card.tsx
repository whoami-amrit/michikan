import { FileUploadIcon } from '@hugeicons/core-free-icons';
import { isHTTPError } from 'ky';
import { type DragEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { IExtractResumeDraftResponse, IProblemDetails } from 'shared';
import { useSWRConfig } from 'swr';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ACCEPTED_RESUME_INPUT, validateResumeUploadFile } from '@/lib/resume-form';
import { api, cn, getErrorToastContent } from '@/lib/utils';

export function ImportResumeCard() {
  const navigate = useNavigate();
  const { mutate: globalMutate } = useSWRConfig();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const openFilePicker = () => {
    if (!isUploading) {
      inputRef.current?.click();
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file || isUploading) {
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

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await api
        .post('/resumes/drafts/extract', { body: formData })
        .json<IExtractResumeDraftResponse>();

      void globalMutate('/resumes/drafts');
      void navigate(`/resumes/drafts/${response.draft.id}`, {
        state: { initialDraft: response.draft },
      });
    } catch (error) {
      if (isHTTPError(error) && error.response.status === 429) {
        const problem = error.data as IProblemDetails | undefined;
        const content = getErrorToastContent(error);
        toast.add({
          type: 'error',
          title: problem?.title ?? 'Daily upload limit reached',
          description: problem?.detail
            ? content.description
            : 'You can upload up to 12 resumes per UTC day. You can still start from scratch below.',
        });
        return;
      }

      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    } finally {
      setIsUploading(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!isUploading) {
      setIsDragging(true);
    }
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files[0];
    void handleFile(file);
  };

  return (
    <Card
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        'transition-colors duration-200',
        isDragging && 'ring-2 ring-primary bg-primary/5',
        isUploading && 'opacity-80',
      )}
    >
      <CardHeader>
        <div className="flex items-start gap-3.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            {isUploading ? (
              <Spinner className="size-5" />
            ) : (
              <Icon icon={FileUploadIcon} className="size-5" aria-hidden />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <CardTitle>Import an existing resume</CardTitle>
            <CardDescription>
              Upload a PDF, DOCX, or image to pre-fill your structured sections as an editable
              draft.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_RESUME_INPUT}
          className="hidden"
          disabled={isUploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            void handleFile(file);
          }}
        />
        <div
          onClick={openFilePicker}
          className={cn(
            'flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-8 text-center transition-colors duration-200',
            !isUploading && 'cursor-pointer hover:border-primary/60 hover:bg-muted/40',
            isDragging && 'border-primary bg-primary/5',
          )}
        >
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium text-foreground">
              {isUploading
                ? 'Uploading your resume...'
                : isDragging
                  ? 'Drop your file to import'
                  : 'Drop your resume here, or browse files'}
            </span>
            <span className="text-xs text-muted-foreground">
              PDF, DOCX, PNG, or JPEG · up to 10 MB
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={isUploading}
            onClick={(event) => {
              event.stopPropagation();
              openFilePicker();
            }}
          >
            {isUploading ? (
              <Spinner className="size-3.5" />
            ) : (
              <Icon icon={FileUploadIcon} aria-hidden />
            )}
            {isUploading ? 'Uploading...' : 'Choose file'}
          </Button>
        </div>

        <p className="px-1 text-right text-xs text-muted-foreground">
          Files are never used for AI training
        </p>
      </CardContent>
    </Card>
  );
}
