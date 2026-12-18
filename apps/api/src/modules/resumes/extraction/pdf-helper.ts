import {
  InvalidResumeFileError,
  MAX_PDF_PAGES,
  MIN_PDF_TEXT_CHARS_PER_PAGE,
} from './file-validator';

/** @internal */
export interface IPdfGetDocumentParams {
  data: Uint8Array;
  isEvalSupported?: boolean;
  useSystemFonts?: boolean;
  disableFontFace?: boolean;
  verbosity?: number;
}

interface IPdfTextContent {
  items: readonly unknown[];
}

/** @internal */
export interface IPdfPageProxy {
  getAnnotations(): Promise<readonly unknown[]>;
  getTextContent(): Promise<IPdfTextContent>;
  cleanup?: () => unknown;
}

/** @internal */
export interface IPdfDocumentProxy {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<IPdfPageProxy>;
  destroy?: () => Promise<unknown>;
  cleanup?: () => Promise<unknown>;
}

/** @internal */
export interface IPdfLoadingTask {
  readonly promise: Promise<IPdfDocumentProxy>;
  destroy?: () => Promise<unknown>;
}

interface IPdfJsModule {
  getDocument(params: IPdfGetDocumentParams): IPdfLoadingTask;
}

/** @internal */
export type PdfJsLoader = () => Promise<IPdfJsModule>;

export interface IPdfMetadata {
  pageCount: number;
  harvestedLinks: string[];
  textLayer: string | null;
}

const ALLOWED_LINK_SCHEME_REGEX = /^(https?:|mailto:)/i;

let pdfJsLoaderOverride: PdfJsLoader | null = null;

/** @internal */
export function setPdfJsLoaderForTesting(loader: PdfJsLoader | null): void {
  pdfJsLoaderOverride = loader;
}

async function loadPdfJs(): Promise<IPdfJsModule> {
  if (pdfJsLoaderOverride) {
    return pdfJsLoaderOverride();
  }
  return import('pdfjs-dist/legacy/build/pdf.mjs');
}

function isPasswordError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = 'name' in error ? error.name : undefined;
  const message = 'message' in error ? error.message : undefined;
  return (
    name === 'PasswordException' ||
    (typeof message === 'string' && /password|encrypted/i.test(message))
  );
}

function toInvalidPdfError(error: unknown): InvalidResumeFileError {
  if (isPasswordError(error)) {
    return new InvalidResumeFileError('Password-protected or encrypted PDFs are not supported', {
      cause: error,
    });
  }
  const detail = error instanceof Error ? error.message : 'Unable to parse PDF';
  return new InvalidResumeFileError(`Invalid or corrupt PDF: ${detail}`, { cause: error });
}

async function safelyDispose(dispose: () => unknown): Promise<void> {
  try {
    await dispose();
  } catch {
    return;
  }
}

async function withPdfDocument<T>(
  buffer: Buffer,
  handler: (doc: IPdfDocumentProxy) => Promise<T>,
): Promise<T> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new InvalidResumeFileError('PDF buffer is empty');
  }

  const pdfjs = await loadPdfJs();
  let loadingTask: IPdfLoadingTask | null = null;
  let doc: IPdfDocumentProxy | null = null;

  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    doc = await loadingTask.promise;

    if (!Number.isInteger(doc.numPages) || doc.numPages < 1 || doc.numPages > MAX_PDF_PAGES) {
      throw new InvalidResumeFileError(
        `PDF must contain between 1 and ${MAX_PDF_PAGES} pages (received ${String(doc.numPages)})`,
      );
    }

    return await handler(doc);
  } catch (error) {
    if (error instanceof InvalidResumeFileError) {
      throw error;
    }
    throw toInvalidPdfError(error);
  } finally {
    if (doc) {
      const targetDoc = doc;
      if (typeof targetDoc.destroy === 'function') {
        await safelyDispose(() => targetDoc.destroy?.());
      } else if (typeof targetDoc.cleanup === 'function') {
        await safelyDispose(() => targetDoc.cleanup?.());
      }
    }
    if (loadingTask && typeof loadingTask.destroy === 'function') {
      const targetTask = loadingTask;
      await safelyDispose(() => targetTask.destroy?.());
    }
  }
}

function collectPageLinks(
  annotations: readonly unknown[],
  seenLinks: Set<string>,
  harvestedLinks: string[],
): void {
  for (const annotation of annotations) {
    if (
      typeof annotation !== 'object' ||
      annotation === null ||
      !('subtype' in annotation) ||
      annotation.subtype !== 'Link' ||
      !('url' in annotation) ||
      typeof annotation.url !== 'string'
    ) {
      continue;
    }

    const trimmedUrl = annotation.url.trim();
    if (!ALLOWED_LINK_SCHEME_REGEX.test(trimmedUrl) || seenLinks.has(trimmedUrl)) {
      continue;
    }

    seenLinks.add(trimmedUrl);
    harvestedLinks.push(trimmedUrl);
  }
}

function collectPageText(items: readonly unknown[]): string {
  const parts: string[] = [];

  for (const item of items) {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('str' in item) ||
      typeof item.str !== 'string'
    ) {
      continue;
    }

    if (item.str.length > 0) {
      parts.push(item.str);
    }

    if ('hasEOL' in item && item.hasEOL === true) {
      parts.push('\n');
    }
  }

  return parts
    .join(' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function getPdfPageCount(buffer: Buffer): Promise<number> {
  return withPdfDocument(buffer, (doc) => Promise.resolve(doc.numPages));
}

export async function extractPdfMetadata(buffer: Buffer): Promise<IPdfMetadata> {
  return withPdfDocument(buffer, async (doc) => {
    const harvestedLinks: string[] = [];
    const seenLinks = new Set<string>();
    const pageTexts: string[] = [];

    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      try {
        const annotations = await page.getAnnotations();
        if (Array.isArray(annotations)) {
          collectPageLinks(annotations, seenLinks, harvestedLinks);
        }

        const textContent = await page.getTextContent();
        const pageText = collectPageText(
          Array.isArray(textContent?.items) ? textContent.items : [],
        );
        if (pageText.length > 0) {
          pageTexts.push(pageText);
        }
      } finally {
        if (typeof page.cleanup === 'function') {
          await safelyDispose(() => page.cleanup?.());
        }
      }
    }

    const combinedText = pageTexts.join('\n').trim();
    const textLayer =
      combinedText.length / doc.numPages >= MIN_PDF_TEXT_CHARS_PER_PAGE ? combinedText : null;

    return {
      pageCount: doc.numPages,
      harvestedLinks,
      textLayer,
    };
  });
}
