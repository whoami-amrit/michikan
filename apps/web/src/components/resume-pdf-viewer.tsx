import * as pdfjsLib from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const MIN_AVAILABLE_WIDTH = 240;
const MAX_DEVICE_PIXEL_RATIO = 2.5;

interface IResumePdfViewerProps {
  blob: Blob;
  zoom: number;
  onLoadNumPages: (numPages: number) => void;
  onRenderError?: (message: string) => void;
}

interface IPdfPageCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  availableWidth: number;
  zoom: number;
  onRenderError?: (message: string) => void;
}

const isRenderingCancelledError = (error: unknown): boolean => {
  if (error instanceof pdfjsLib.RenderingCancelledException) {
    return true;
  }

  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'RenderingCancelledException'
  );
};

function PdfPageCanvas({
  doc,
  pageNumber,
  availableWidth,
  zoom,
  onRenderError,
}: IPdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const onRenderErrorRef = useRef(onRenderError);

  useEffect(() => {
    onRenderErrorRef.current = onRenderError;
  }, [onRenderError]);

  useEffect(() => {
    if (availableWidth <= 0) {
      return;
    }

    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;

    const renderPage = async () => {
      try {
        const previousTask = activeRenderTaskRef.current;
        if (previousTask) {
          previousTask.cancel();
          await previousTask.promise.catch(() => undefined);
          if (activeRenderTaskRef.current === previousTask) {
            activeRenderTaskRef.current = null;
          }
        }

        if (isAborted()) {
          return;
        }

        const page = await doc.getPage(pageNumber);
        if (isAborted()) {
          return;
        }

        const canvas = canvasRef.current;
        if (!canvas) {
          return;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = availableWidth / baseViewport.width;
        const viewport = page.getViewport({ scale: fitScale * zoom });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        activeRenderTaskRef.current = renderTask;

        await renderTask.promise;
        if (activeRenderTaskRef.current === renderTask) {
          activeRenderTaskRef.current = null;
        }
      } catch (error) {
        if (isAborted() || isRenderingCancelledError(error)) {
          return;
        }

        const message =
          error instanceof Error && error.message ? error.message : 'Failed to render resume page.';
        onRenderErrorRef.current?.(message);
      }
    };

    void renderPage();

    return () => {
      controller.abort();
      activeRenderTaskRef.current?.cancel();
    };
  }, [availableWidth, doc, pageNumber, zoom]);

  return <canvas ref={canvasRef} className="block" />;
}

export default function ResumePdfViewer({
  blob,
  zoom,
  onLoadNumPages,
  onRenderError,
}: IResumePdfViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pagesRef = useRef<HTMLDivElement | null>(null);
  const onLoadNumPagesRef = useRef(onLoadNumPages);
  const onRenderErrorRef = useRef(onRenderError);

  const [availableWidth, setAvailableWidth] = useState(0);
  const [docState, setDocState] = useState<{
    blob: Blob;
    doc: pdfjsLib.PDFDocumentProxy;
  } | null>(null);

  useEffect(() => {
    onLoadNumPagesRef.current = onLoadNumPages;
    onRenderErrorRef.current = onRenderError;
  }, [onLoadNumPages, onRenderError]);

  useEffect(() => {
    const containerEl = containerRef.current;
    if (!containerEl) {
      return;
    }

    const updateWidth = (containerWidth: number) => {
      if (containerWidth <= 0) {
        return;
      }

      const pagesEl = pagesRef.current;
      const styles = pagesEl ? getComputedStyle(pagesEl) : null;
      const horizontalPadding = styles
        ? (Number.parseFloat(styles.paddingLeft) || 0) +
          (Number.parseFloat(styles.paddingRight) || 0)
        : 32;

      const nextWidth = Math.max(
        MIN_AVAILABLE_WIDTH,
        Math.floor(containerWidth - horizontalPadding),
      );
      setAvailableWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };

    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(0);
      if (!entry) {
        return;
      }

      updateWidth(entry.contentRect.width);
    });

    observer.observe(containerEl);

    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    const loadDocument = async () => {
      try {
        const buffer = await blob.arrayBuffer();
        if (isAborted()) {
          return;
        }

        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        const doc = await loadingTask.promise;
        if (isAborted()) {
          await loadingTask.destroy().catch(() => undefined);
          return;
        }

        loadedDoc = doc;
        setDocState({ blob, doc });
        onLoadNumPagesRef.current(doc.numPages);
      } catch (error) {
        if (isAborted()) {
          return;
        }

        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Could not load PDF document for preview.';
        onRenderErrorRef.current?.(message);
      }
    };

    void loadDocument();

    return () => {
      controller.abort();
      const taskToDestroy = loadedDoc?.loadingTask ?? loadingTask;
      if (taskToDestroy) {
        void taskToDestroy.destroy().catch(() => undefined);
      }
    };
  }, [blob]);

  const activeDoc = docState?.blob === blob ? docState.doc : null;
  const pageNumbers =
    activeDoc && availableWidth > 0
      ? Array.from({ length: activeDoc.numPages }, (_, index) => index + 1)
      : [];

  return (
    <div ref={containerRef} className="w-full">
      <div ref={pagesRef} className="mx-auto flex w-fit flex-col gap-4 p-4 sm:p-6">
        {activeDoc &&
          pageNumbers.map((pageNumber) => (
            <div
              key={pageNumber}
              className="shrink-0 overflow-hidden rounded-sm bg-white shadow-md ring-1 ring-white/10"
            >
              <PdfPageCanvas
                doc={activeDoc}
                pageNumber={pageNumber}
                availableWidth={availableWidth}
                zoom={zoom}
                onRenderError={onRenderError}
              />
            </div>
          ))}
      </div>
    </div>
  );
}
