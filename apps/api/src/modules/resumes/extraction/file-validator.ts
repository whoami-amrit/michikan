export const MAX_RESUME_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 5;
export const MAX_DOCX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
export const MIN_PDF_TEXT_CHARS_PER_PAGE = 50;

export type SupportedResumeMime =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'image/png'
  | 'image/jpeg';

export class InvalidResumeFileError extends Error {
  constructor(message = 'Invalid resume file', options?: ErrorOptions) {
    super(message, options);
    this.name = 'InvalidResumeFileError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

interface IMagicSignature {
  readonly mime: SupportedResumeMime;
  readonly bytes: readonly number[];
}

const MAGIC_SIGNATURES: readonly IMagicSignature[] = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: [0x50, 0x4b, 0x03, 0x04],
  },
];

function matchesMagicBytes(buffer: Buffer, signature: readonly number[]): boolean {
  if (buffer.length < signature.length) {
    return false;
  }
  return signature.every((byte, index) => buffer[index] === byte);
}

export function detectFileMime(buffer: Buffer): SupportedResumeMime | null {
  if (!Buffer.isBuffer(buffer)) {
    return null;
  }
  for (const { mime, bytes } of MAGIC_SIGNATURES) {
    if (matchesMagicBytes(buffer, bytes)) {
      return mime;
    }
  }
  return null;
}
