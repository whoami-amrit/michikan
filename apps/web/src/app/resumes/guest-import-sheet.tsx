import { ArrowUpRight01Icon } from '@hugeicons/core-free-icons';
import { useState } from 'react';
import type { IGuestExtractResumeResponse } from 'shared';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

import { GuestUploadDropzone } from './try/guest-upload-dropzone';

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
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex flex-col sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Import an existing resume</SheetTitle>
          <SheetDescription>
            Upload a PDF, DOCX, or image to pre-fill your structured sections right in the editor.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
          <GuestUploadDropzone
            onBeforeStart={() => {
              setRateLimitMessage(null);
              onOpenChange(false);
            }}
            onExtractionStarted={onExtractionStarted}
            onRateLimit={setRateLimitMessage}
          />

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
