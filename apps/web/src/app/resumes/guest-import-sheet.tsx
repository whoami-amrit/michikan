import { ArrowUpRight01Icon, FileUploadIcon } from '@hugeicons/core-free-icons';
import ky, { isHTTPError } from 'ky';
import { type DragEvent, useRef, useState } from 'react';
import type { IGuestExtractResumeResponse, IProblemDetails } from 'shared';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ACCEPTED_RESUME_INPUT, validateResumeUploadFile } from '@/lib/resume-form';
import { API_PREFIX, cn, getErrorToastContent } from '@/lib/utils';

interface IGuestImportSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onExtractionStarted: (job: IGuestExtractResumeResponse) => void;
  onRequestLogin: () => void;
}

export function GuestImportSheet({
  open,
  onOpenChange,
  onExtractionStarted,
  onRequestLogin,
}: IGuestImportSheetProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null);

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

    setRateLimitMessage(null);
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await ky
        .post(`${API_PREFIX}/resumes/guest/extract`, { body: formData })
        .json<IGuestExtractResumeResponse>();

      onOpenChange(false);
      onExtractionStarted(response);
    } catch (error) {
      if (isHTTPError(error) && error.response.status === 429) {
        const problem = error.data as IProblemDetails | undefined;
        const message =
          problem?.title ??
          'Guest import limit reached. Create a free account for 10 free AI runs.';
        setRateLimitMessage(message);
        toast.add({
          type: 'error',
          title: 'Guest import limit reached',
          description: 'Create a free account to get 10 free AI runs.',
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
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex flex-col sm:max-w-md"
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <SheetHeader>
          <SheetTitle>Import an existing resume</SheetTitle>
          <SheetDescription>
            Upload a PDF, DOCX, or image to pre-fill your structured sections right in the editor.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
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
              'flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center transition-colors duration-200',
              !isUploading && 'cursor-pointer hover:border-primary/60 hover:bg-muted/40',
              isDragging && 'border-primary bg-primary/5',
              isUploading && 'opacity-80',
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

          {rateLimitMessage && (
            <div className="flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-50/70 p-4 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p>{rateLimitMessage}</p>
              <Button
                type="button"
                size="sm"
                variant="default"
                className="w-fit"
                onClick={() => {
                  onOpenChange(false);
                  onRequestLogin();
                }}
              >
                Create free account
                <Icon icon={ArrowUpRight01Icon} aria-hidden />
              </Button>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            Uploaded files are deleted immediately after import and are never used for AI training.
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
