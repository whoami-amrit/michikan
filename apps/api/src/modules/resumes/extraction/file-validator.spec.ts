import {
  detectFileMime,
  InvalidResumeFileError,
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_PDF_PAGES,
  MAX_RESUME_FILE_BYTES,
  MIN_PDF_TEXT_CHARS_PER_PAGE,
} from './file-validator';

describe('file-validator', () => {
  it('exports expected extraction guardrail constants', () => {
    expect(MAX_RESUME_FILE_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_PDF_PAGES).toBe(5);
    expect(MAX_DOCX_UNCOMPRESSED_BYTES).toBe(25 * 1024 * 1024);
    expect(MIN_PDF_TEXT_CHARS_PER_PAGE).toBe(50);
  });

  describe('InvalidResumeFileError', () => {
    it('sets error name, prototype chain, message, and optional cause', () => {
      const cause = new Error('underlying parser failure');
      const error = new InvalidResumeFileError('Unsupported PDF', { cause });

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(InvalidResumeFileError);
      expect(error.name).toBe('InvalidResumeFileError');
      expect(error.message).toBe('Unsupported PDF');
      expect(error.cause).toBe(cause);

      const defaultError = new InvalidResumeFileError();
      expect(defaultError).toBeInstanceOf(InvalidResumeFileError);
      expect(defaultError.message).toBe('Invalid resume file');
    });
  });

  describe('detectFileMime', () => {
    it('detects PDF from exact %PDF- magic bytes', () => {
      expect(detectFileMime(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
      expect(detectFileMime(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe('application/pdf');
    });

    it('detects PNG from exact 8-byte PNG signature', () => {
      const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const exactHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

      expect(detectFileMime(pngBuffer)).toBe('image/png');
      expect(detectFileMime(exactHeader)).toBe('image/png');
    });

    it('detects JPEG from exact FF D8 FF signature', () => {
      expect(detectFileMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('image/jpeg');
      expect(detectFileMime(Buffer.from([0xff, 0xd8, 0xff, 0xe1]))).toBe('image/jpeg');
      expect(detectFileMime(Buffer.from([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    });

    it('detects DOCX/ZIP candidate from exact PK 03 04 signature', () => {
      expect(detectFileMime(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toBe(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      expect(detectFileMime(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
    });

    it('returns null for empty and truncated magic-byte buffers', () => {
      expect(detectFileMime(Buffer.alloc(0))).toBeNull();
      expect(detectFileMime(Buffer.from('%PDF'))).toBeNull();
      expect(detectFileMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]))).toBeNull();
      expect(detectFileMime(Buffer.from([0xff, 0xd8]))).toBeNull();
      expect(detectFileMime(Buffer.from([0x50, 0x4b, 0x03]))).toBeNull();
    });

    it('returns null for unsupported signatures or leading garbage bytes', () => {
      expect(detectFileMime(Buffer.from('GIF89a'))).toBeNull();
      expect(detectFileMime(Buffer.from('<html><body>resume</body></html>'))).toBeNull();
      expect(detectFileMime(Buffer.from([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
      expect(detectFileMime(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBeNull();
      expect(detectFileMime(Buffer.from(' %PDF-1.4'))).toBeNull();
      expect(
        detectFileMime(Buffer.from([0xef, 0xbb, 0xbf, 0x25, 0x50, 0x44, 0x46, 0x2d])),
      ).toBeNull();
    });

    it('relies solely on runtime magic bytes rather than spoofed content expectations', () => {
      const pngBytesRenamedAsPdf = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x25, 0x50, 0x44, 0x46, 0x2d,
      ]);
      const plainTextSpoofingExtension = Buffer.from('Name: Alice\nEmail: alice@example.com');

      expect(detectFileMime(pngBytesRenamedAsPdf)).toBe('image/png');
      expect(detectFileMime(plainTextSpoofingExtension)).toBeNull();
    });
  });
});
