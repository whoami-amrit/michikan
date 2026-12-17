import {
  Add01Icon,
  AlertCircleIcon,
  Cancel01Icon,
  Download01Icon,
  LinkSquare02Icon,
  MinusSignIcon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { triggerPdfBlobDownload } from '@/lib/resume-pdf';

const ResumePdfViewer = lazy(() => import('./resume-pdf-viewer'));

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const DEFAULT_ZOOM_INDEX = 2;

export interface IResumePreviewSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resumeName?: string;
  isLoading: boolean;
  error: string | null;
  pdfBlob: Blob | null;
  isUnsavedPreview?: boolean;
  onRetry: () => void;
}

export function ResumePreviewSheet({
  open,
  onOpenChange,
  resumeName,
  isLoading,
  error,
  pdfBlob,
  isUnsavedPreview,
  onRetry,
}: IResumePreviewSheetProps) {
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);
  const [prevOpen, setPrevOpen] = useState(open);
  const [pageCountState, setPageCountState] = useState<{ blob: Blob; count: number } | null>(null);
  const [renderErrorState, setRenderErrorState] = useState<{ blob: Blob; message: string } | null>(
    null,
  );
  const objectUrlRef = useRef<string | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setZoomIndex(DEFAULT_ZOOM_INDEX);
      setRenderErrorState(null);
    }
  }

  useEffect(() => {
    if (!pdfBlob) {
      objectUrlRef.current = null;
      return;
    }

    const nextUrl = URL.createObjectURL(pdfBlob);
    objectUrlRef.current = nextUrl;

    return () => {
      URL.revokeObjectURL(nextUrl);
      if (objectUrlRef.current === nextUrl) {
        objectUrlRef.current = null;
      }
    };
  }, [pdfBlob]);

  const handleLoadNumPages = useCallback(
    (pages: number) => {
      if (!pdfBlob) {
        return;
      }

      setPageCountState({ blob: pdfBlob, count: pages });
    },
    [pdfBlob],
  );

  const handleRenderError = useCallback(
    (message: string) => {
      if (!pdfBlob) {
        return;
      }

      setRenderErrorState({ blob: pdfBlob, message });
    },
    [pdfBlob],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setZoomIndex(DEFAULT_ZOOM_INDEX);
      setRenderErrorState(null);
    }
    onOpenChange(nextOpen);
  };

  const handleOpenInNewTab = () => {
    const objectUrl = objectUrlRef.current;
    if (!objectUrl) {
      return;
    }

    window.open(objectUrl, '_blank', 'noopener,noreferrer');
  };

  const zoom = ZOOM_STEPS[zoomIndex];
  const numPages = pdfBlob && pageCountState?.blob === pdfBlob ? pageCountState.count : null;
  const renderError =
    pdfBlob && renderErrorState?.blob === pdfBlob ? renderErrorState.message : null;
  const activeError = error ?? renderError;
  const hasReadyPdf = Boolean(pdfBlob) && !isLoading && !activeError;

  const loadingView = (
    <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
      <div
        role="status"
        className="flex aspect-[8.5/11] w-full max-w-md flex-col items-center justify-center gap-3 rounded-sm border border-border bg-card/60 p-6 text-center shadow-md"
      >
        <Spinner className="size-6" />
        <p className="text-sm text-muted-foreground">Rendering your resume...</p>
      </div>
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="flex flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl data-[side=right]:lg:max-w-3xl"
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5 sm:flex-nowrap sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <SheetTitle className="truncate text-sm font-medium">
              {resumeName?.trim() ? resumeName : 'Resume Preview'}
            </SheetTitle>
            <SheetDescription className="sr-only">
              Rendered PDF preview of your resume
            </SheetDescription>
            {isUnsavedPreview && (
              <Badge
                variant="secondary"
                className="bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
              >
                Unsaved changes
              </Badge>
            )}
            {numPages !== null && !isLoading && !activeError && (
              <Badge variant="secondary" className="tabular-nums">
                {numPages === 1 ? '1 page' : `${numPages} pages`}
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex h-8 items-center rounded-4xl border border-border bg-muted/40 px-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Zoom out"
                      disabled={!hasReadyPdf || zoomIndex <= 0}
                      onClick={() => setZoomIndex((prev) => Math.max(0, prev - 1))}
                    />
                  }
                >
                  <Icon icon={MinusSignIcon} aria-hidden />
                </TooltipTrigger>
                <TooltipContent>Zoom out</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label="Reset zoom to fit"
                      disabled={!hasReadyPdf}
                      onClick={() => setZoomIndex(DEFAULT_ZOOM_INDEX)}
                      className="min-w-12 px-2 tabular-nums"
                    />
                  }
                >
                  {zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`}
                </TooltipTrigger>
                <TooltipContent>Fit to width</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Zoom in"
                      disabled={!hasReadyPdf || zoomIndex >= ZOOM_STEPS.length - 1}
                      onClick={() =>
                        setZoomIndex((prev) => Math.min(ZOOM_STEPS.length - 1, prev + 1))
                      }
                    />
                  }
                >
                  <Icon icon={Add01Icon} aria-hidden />
                </TooltipTrigger>
                <TooltipContent>Zoom in</TooltipContent>
              </Tooltip>
            </div>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Open in new tab"
                    disabled={!hasReadyPdf}
                    onClick={handleOpenInNewTab}
                  />
                }
              >
                <Icon icon={LinkSquare02Icon} aria-hidden />
              </TooltipTrigger>
              <TooltipContent>Open in new tab</TooltipContent>
            </Tooltip>

            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Download PDF"
              disabled={!hasReadyPdf || !pdfBlob}
              onClick={() => {
                if (pdfBlob) {
                  triggerPdfBlobDownload(pdfBlob, resumeName);
                }
              }}
            >
              <Icon icon={Download01Icon} aria-hidden />
            </Button>

            <SheetClose
              render={
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Close preview" />
              }
            >
              <Icon icon={Cancel01Icon} aria-hidden />
            </SheetClose>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-background/60">
          {isLoading ? (
            loadingView
          ) : activeError ? (
            <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
              <Empty className="max-w-md border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Icon icon={AlertCircleIcon} aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Preview failed</EmptyTitle>
                  <EmptyDescription>{activeError}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button type="button" onClick={onRetry}>
                    <Icon icon={RefreshIcon} aria-hidden />
                    Try again
                  </Button>
                </EmptyContent>
              </Empty>
            </div>
          ) : pdfBlob ? (
            <Suspense fallback={loadingView}>
              <ResumePdfViewer
                blob={pdfBlob}
                zoom={zoom}
                onLoadNumPages={handleLoadNumPages}
                onRenderError={handleRenderError}
              />
            </Suspense>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
