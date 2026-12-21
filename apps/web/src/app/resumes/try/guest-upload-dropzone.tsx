import { FileUploadIcon } from '@hugeicons/core-free-icons';
import ky, { isHTTPError } from 'ky';
import { type DragEvent, useRef, useState } from 'react';
import type { IGuestExtractResumeResponse, IProblemDetails } from 'shared';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ACCEPTED_RESUME_INPUT, validateResumeUploadFile } from '@/lib/resume-form';
import { API_PREFIX, cn, getErrorToastContent } from '@/lib/utils';

interface IGuestUploadDropzoneProps {
  onExtractionStarted: (job: IGuestExtractResumeResponse) => void;
  onRateLimit?: (message: string) => void;
  onBeforeStart?: () => void;
  className?: string;
}

export function GuestUploadDropzone({
  onExtractionStarted,
  onRateLimit,
  onBeforeStart,
  className,
}: IGuestUploadDropzoneProps) {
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

      const response = await ky
        .post(`${API_PREFIX}/resumes/guest/extract`, { body: formData })
        .json<IGuestExtractResumeResponse>();

      onBeforeStart?.();
      onExtractionStarted(response);
    } catch (error) {
      if (isHTTPError(error) && error.response.status === 429) {
        const problem = error.data as IProblemDetails | undefined;
        const message =
          problem?.title ??
          'Guest import limit reached. Create a free account for 12 daily resume uploads.';
        onRateLimit?.(message);
        toast.add({
          type: 'error',
          title: 'Guest import limit reached',
          description: 'Create a free account for 12 daily resume uploads.',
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
    <>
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
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center transition-colors duration-200',
          !isUploading && 'cursor-pointer hover:border-primary/60 hover:bg-muted/40',
          isDragging && 'border-primary bg-primary/5',
          isUploading && 'opacity-80',
          className,
        )}
      >
        <div className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          {isUploading ? (
            <Spinner className="size-5" />
          ) : (
            <Icon icon={FileUploadIcon} className="size-5" aria-hidden />
          )}
        </div>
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
    </>
  );
}
