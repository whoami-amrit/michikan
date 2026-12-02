import { InvalidResumeFileError, MIN_PDF_TEXT_CHARS_PER_PAGE } from './file-validator';
import {
  extractPdfMetadata,
  getPdfPageCount,
  type IPdfDocumentProxy,
  type IPdfGetDocumentParams,
  type IPdfLoadingTask,
  type IPdfPageProxy,
  setPdfJsLoaderForTesting,
} from './pdf-helper';

interface IMockPageConfig {
  annotations?: unknown[];
  textItems?: unknown[];
  cleanup?: jest.Mock;
  getAnnotationsError?: Error;
  getTextContentError?: Error;
}

function createMockPage(config: IMockPageConfig = {}): IPdfPageProxy {
  return {
    getAnnotations: config.getAnnotationsError
      ? jest.fn().mockRejectedValue(config.getAnnotationsError)
      : jest.fn().mockResolvedValue(config.annotations ?? []),
    getTextContent: config.getTextContentError
      ? jest.fn().mockRejectedValue(config.getTextContentError)
      : jest.fn().mockResolvedValue({ items: config.textItems ?? [] }),
    cleanup: config.cleanup ?? jest.fn(),
  };
}

function createMockPdfModule(options: {
  numPages?: number;
  pages?: IPdfPageProxy[];
  loadError?: Error;
  useDocDestroy?: boolean;
  docCleanupMock?: jest.Mock;
  docDestroyMock?: jest.Mock;
  taskDestroyMock?: jest.Mock;
  onGetDocument?: (params: IPdfGetDocumentParams) => void;
}) {
  const docCleanupMock = options.docCleanupMock ?? jest.fn().mockResolvedValue(undefined);
  const docDestroyMock = options.docDestroyMock ?? jest.fn().mockResolvedValue(undefined);
  const taskDestroyMock = options.taskDestroyMock ?? jest.fn().mockResolvedValue(undefined);
  const pages = options.pages ?? [];

  const getPageMock = jest.fn((pageNumber: number) => {
    const page = pages[pageNumber - 1];
    if (!page) {
      return Promise.reject(new Error(`Unexpected page ${String(pageNumber)}`));
    }
    return Promise.resolve(page);
  });

  const doc: IPdfDocumentProxy = {
    numPages: options.numPages ?? pages.length,
    getPage: getPageMock,
    ...(options.useDocDestroy ? { destroy: docDestroyMock } : { cleanup: docCleanupMock }),
  };

  const loadingTask: IPdfLoadingTask = {
    promise: options.loadError ? Promise.reject(options.loadError) : Promise.resolve(doc),
    destroy: taskDestroyMock,
  };

  const getDocument = jest.fn((params: IPdfGetDocumentParams) => {
    options.onGetDocument?.(params);
    return loadingTask;
  });

  return {
    module: { getDocument },
    getDocument,
    getPageMock,
    docCleanupMock,
    docDestroyMock,
    taskDestroyMock,
  };
}

const SAMPLE_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

describe('pdf-helper', () => {
  afterEach(() => {
    setPdfJsLoaderForTesting(null);
    jest.restoreAllMocks();
  });

  describe('getPdfPageCount', () => {
    it('returns page count for valid 1..5 page PDFs and passes hardened options', async () => {
      const mock = createMockPdfModule({ numPages: 5 });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      const count = await getPdfPageCount(SAMPLE_PDF_BUFFER);

      expect(count).toBe(5);
      expect(mock.getDocument).toHaveBeenCalledTimes(1);
      const [params] = mock.getDocument.mock.calls[0];
      expect(params.isEvalSupported).toBe(false);
      expect(params.useSystemFonts).toBe(true);
      expect(params.disableFontFace).toBe(true);
      expect(params.verbosity).toBe(0);
      expect(params.data).toBeInstanceOf(Uint8Array);
      expect(mock.docCleanupMock).toHaveBeenCalledTimes(1);
      expect(mock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('calls doc.destroy when available instead of doc.cleanup', async () => {
      const mock = createMockPdfModule({ numPages: 2, useDocDestroy: true });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      const count = await getPdfPageCount(SAMPLE_PDF_BUFFER);

      expect(count).toBe(2);
      expect(mock.docDestroyMock).toHaveBeenCalledTimes(1);
      expect(mock.docCleanupMock).not.toHaveBeenCalled();
      expect(mock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('rejects empty buffers with InvalidResumeFileError', async () => {
      const mock = createMockPdfModule({ numPages: 1 });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      await expect(getPdfPageCount(Buffer.alloc(0))).rejects.toThrow(InvalidResumeFileError);
      expect(mock.getDocument).not.toHaveBeenCalled();
    });

    it('rejects 0-page PDFs with InvalidResumeFileError and still cleans up', async () => {
      const mock = createMockPdfModule({ numPages: 0 });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      await expect(getPdfPageCount(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(mock.docCleanupMock).toHaveBeenCalledTimes(1);
      expect(mock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('rejects > 5-page PDFs with InvalidResumeFileError and still cleans up', async () => {
      const mock = createMockPdfModule({ numPages: 6 });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      await expect(getPdfPageCount(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(mock.docCleanupMock).toHaveBeenCalledTimes(1);
      expect(mock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('rejects encrypted PDFs (PasswordException) and destroys loadingTask', async () => {
      const passwordError = Object.assign(new Error('No password given'), {
        name: 'PasswordException',
      });
      const mock = createMockPdfModule({ loadError: passwordError });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      await expect(getPdfPageCount(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(mock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('rejects corrupt PDFs and swallows cleanup failures', async () => {
      const corruptError = Object.assign(new Error('Invalid PDF structure.'), {
        name: 'InvalidPDFException',
      });
      const taskDestroyMock = jest.fn().mockRejectedValue(new Error('cleanup failure'));
      const mock = createMockPdfModule({ loadError: corruptError, taskDestroyMock });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      await expect(getPdfPageCount(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(taskDestroyMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('extractPdfMetadata', () => {
    it('rejects 0-page and > 5-page PDFs with InvalidResumeFileError without reading pages', async () => {
      const zeroMock = createMockPdfModule({ numPages: 0 });
      setPdfJsLoaderForTesting(() => Promise.resolve(zeroMock.module));
      await expect(extractPdfMetadata(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(zeroMock.getPageMock).not.toHaveBeenCalled();
      expect(zeroMock.taskDestroyMock).toHaveBeenCalledTimes(1);

      const sixMock = createMockPdfModule({ numPages: 6 });
      setPdfJsLoaderForTesting(() => Promise.resolve(sixMock.module));
      await expect(extractPdfMetadata(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(sixMock.getPageMock).not.toHaveBeenCalled();
      expect(sixMock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('rejects encrypted and corrupt PDFs and cleans up if page extraction fails', async () => {
      const passwordError = Object.assign(new Error('No password given'), {
        name: 'PasswordException',
      });
      const encryptedMock = createMockPdfModule({ loadError: passwordError });
      setPdfJsLoaderForTesting(() => Promise.resolve(encryptedMock.module));
      await expect(extractPdfMetadata(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(encryptedMock.taskDestroyMock).toHaveBeenCalledTimes(1);

      const pageCleanup = jest.fn();
      const failingPage = createMockPage({
        cleanup: pageCleanup,
        getAnnotationsError: new Error('Corrupt annotation stream'),
      });
      const pageErrorMock = createMockPdfModule({ numPages: 1, pages: [failingPage] });
      setPdfJsLoaderForTesting(() => Promise.resolve(pageErrorMock.module));

      await expect(extractPdfMetadata(SAMPLE_PDF_BUFFER)).rejects.toThrow(InvalidResumeFileError);
      expect(pageCleanup).toHaveBeenCalledTimes(1);
      expect(pageErrorMock.docCleanupMock).toHaveBeenCalledTimes(1);
      expect(pageErrorMock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('harvests, trims, filters schemes, and deduplicates /Annots links in order', async () => {
      const digitalText = 'Senior Backend Engineer building distributed systems in TypeScript.';
      const page1 = createMockPage({
        annotations: [
          { subtype: 'Link', url: '  https://github.com/alice  ' },
          { subtype: 'Link', url: 'javascript:alert(1)' },
          { subtype: 'Link', url: 'file:///etc/passwd' },
          { subtype: 'Link', url: 'data:text/html,<script>alert(1)</script>' },
          { subtype: 'Text', url: 'https://ignored-non-link.example.com' },
          { subtype: 'Link', url: 'HTTP://portfolio.example.com' },
        ],
        textItems: [{ str: digitalText }],
      });
      const page2 = createMockPage({
        annotations: [
          { subtype: 'Link', url: 'https://github.com/alice' },
          { subtype: 'Link', url: 'Mailto:alice@example.com' },
          { subtype: 'Link', url: '' },
          { subtype: 'Link' },
          null,
        ],
        textItems: [{ str: digitalText }],
      });
      const mock = createMockPdfModule({ numPages: 2, pages: [page1, page2] });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      const result = await extractPdfMetadata(SAMPLE_PDF_BUFFER);

      expect(result.pageCount).toBe(2);
      expect(result.harvestedLinks).toEqual([
        'https://github.com/alice',
        'HTTP://portfolio.example.com',
        'Mailto:alice@example.com',
      ]);
      expect(result.textLayer).toBe(`${digitalText}\n${digitalText}`);
      expect(mock.docCleanupMock).toHaveBeenCalledTimes(1);
      expect(mock.taskDestroyMock).toHaveBeenCalledTimes(1);
    });

    it('returns textLayer: null for scanned PDFs below MIN_PDF_TEXT_CHARS_PER_PAGE', async () => {
      const belowThreshold = 'a'.repeat(MIN_PDF_TEXT_CHARS_PER_PAGE - 1);
      const scannedPage = createMockPage({
        textItems: [{ str: belowThreshold }],
      });
      const scannedMock = createMockPdfModule({ numPages: 1, pages: [scannedPage] });
      setPdfJsLoaderForTesting(() => Promise.resolve(scannedMock.module));

      const singleResult = await extractPdfMetadata(SAMPLE_PDF_BUFFER);
      expect(singleResult.textLayer).toBeNull();

      const whitespacePage = createMockPage({
        textItems: [{ str: ' '.repeat(120) }],
      });
      const whitespaceMock = createMockPdfModule({ numPages: 1, pages: [whitespacePage] });
      setPdfJsLoaderForTesting(() => Promise.resolve(whitespaceMock.module));

      const whitespaceResult = await extractPdfMetadata(SAMPLE_PDF_BUFFER);
      expect(whitespaceResult.textLayer).toBeNull();
    });

    it('returns populated textLayer when average chars/page meets MIN_PDF_TEXT_CHARS_PER_PAGE', async () => {
      const exactThreshold = 'x'.repeat(MIN_PDF_TEXT_CHARS_PER_PAGE);
      const page1 = createMockPage({
        textItems: [
          { type: 'beginMarkedContent', id: 'p1' },
          { str: exactThreshold, hasEOL: true },
          { str: 'Experience', hasEOL: false },
          { str: ' ' },
          { str: 'Summary' },
        ],
      });
      const mock = createMockPdfModule({ numPages: 1, pages: [page1] });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      const result = await extractPdfMetadata(SAMPLE_PDF_BUFFER);

      expect(result.textLayer).toBe(`${exactThreshold}\nExperience Summary`);
    });
  });

  describe('buffer isolation', () => {
    it('passes a fresh Uint8Array copy so worker transfer cannot detach or mutate caller Buffer', async () => {
      const callerBuffer = Buffer.from(SAMPLE_PDF_BUFFER);
      const originalSnapshot = Buffer.from(SAMPLE_PDF_BUFFER);
      const captured: { buffer: ArrayBuffer | null } = { buffer: null };

      const mock = createMockPdfModule({
        numPages: 1,
        pages: [createMockPage({ textItems: [{ str: 'a'.repeat(60) }] })],
        onGetDocument: (params) => {
          expect(params.data.buffer).not.toBe(callerBuffer.buffer);
          if (!(params.data.buffer instanceof ArrayBuffer)) {
            throw new Error('Expected ArrayBuffer backing buffer');
          }
          captured.buffer = params.data.buffer;
          structuredClone(params.data, { transfer: [params.data.buffer] });
        },
      });
      setPdfJsLoaderForTesting(() => Promise.resolve(mock.module));

      const count = await getPdfPageCount(callerBuffer);

      expect(count).toBe(1);
      if (captured.buffer === null) {
        throw new Error('Expected captured ArrayBuffer');
      }
      expect(captured.buffer.detached).toBe(true);
      if (!(callerBuffer.buffer instanceof ArrayBuffer)) {
        throw new Error('Expected ArrayBuffer backing callerBuffer');
      }
      expect(callerBuffer.buffer.detached).toBe(false);
      expect(callerBuffer.equals(originalSnapshot)).toBe(true);
    });
  });
});
