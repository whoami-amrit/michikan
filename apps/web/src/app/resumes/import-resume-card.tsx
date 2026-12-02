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
import { HttpStatus } from '@/lib/constants';
import { ACCEPTED_RESUME_INPUT, validateResumeUploadFile } from '@/lib/resume-form';
import { api, cn, getErrorToastContent } from '@/lib/utils';

export function ImportResumeCard() {
  const navigate = useNavigate();
  const { mutate: globalMutate } = useSWRConfig();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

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
      if (
        isHTTPError(error) &&
        (error.response.status === HttpStatus.PAYMENT_REQUIRED || error.response.status === 429)
      ) {
        const problem = error.data as IProblemDetails | undefined;
        const content = getErrorToastContent(error);
        toast.add({
          type: 'error',
          title: problem?.title ?? 'AI quota reached',
          description: problem?.detail
            ? content.description
            : 'You have reached your AI extraction limit. You can still enter your details manually.',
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
    setIsDragging(false);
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
        'transition-colors',
        isDragging && 'ring-2 ring-primary bg-primary/5',
        isUploading && 'opacity-80',
      )}
    >
      <CardHeader>
        <div className="mb-2 flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          {isUploading ? (
            <Spinner className="size-5" />
          ) : (
            <Icon icon={FileUploadIcon} className="size-5" />
          )}
        </div>
        <CardTitle>Import from your resume</CardTitle>
        <CardDescription>Upload a PDF, DOCX, or image to auto-fill your details</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto flex flex-col gap-3">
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
          role="button"
          tabIndex={isUploading ? -1 : 0}
          aria-disabled={isUploading}
          onClick={() => {
            if (!isUploading) {
              inputRef.current?.click();
            }
          }}
          onKeyDown={(event) => {
            if (!isUploading && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={cn(
            'flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground transition-colors',
            !isUploading && 'cursor-pointer hover:border-primary/60 hover:bg-muted/40',
            isDragging && 'border-primary bg-primary/5',
          )}
        >
          <span className="font-medium text-foreground">
            {isUploading ? 'Uploading resume...' : 'Drop your file here or click to browse'}
          </span>
          <span>PDF, DOCX, PNG, or JPEG up to 10 MB</span>
        </div>
        <Button
          type="button"
          disabled={isUploading}
          onClick={() => inputRef.current?.click()}
          className="w-full"
        >
          {isUploading ? <Spinner /> : <Icon icon={FileUploadIcon} />}
          {isUploading ? 'Uploading...' : 'Choose File'}
        </Button>
      </CardContent>
    </Card>
  );
}
