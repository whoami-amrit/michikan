import { BadRequestException } from '@nestjs/common';

import { validateDocxBuffer } from './docx-extractor';
import {
  detectFileMime,
  InvalidResumeFileError,
  MAX_RESUME_FILE_BYTES,
  type SupportedResumeMime,
} from './file-validator';
import { getPdfPageCount } from './pdf-helper';

const MAX_DRAFT_NAME_LENGTH = 50;

export function sanitizeFilenameToDraftName(filename?: string | null): string {
  if (!filename) {
    return 'Untitled';
  }

  const basename = filename.split(/[\\/]/).pop() ?? '';
  const withoutExtension = basename.trim().replace(/\.[^/.]+$/, '');
  const collapsed = withoutExtension.replace(/\s+/g, ' ').trim();

  if (!collapsed) {
    return 'Untitled';
  }

  return collapsed.slice(0, MAX_DRAFT_NAME_LENGTH).trim() || 'Untitled';
}

export interface IValidatedResumeUpload {
  buffer: Buffer;
  mimeType: SupportedResumeMime;
  originalFilename: string;
  sourceFilename: string | null;
  draftName: string;
}

export async function validateAndDetectResumeFile(
  file: Express.Multer.File | undefined,
): Promise<IValidatedResumeUpload> {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException('File is required');
  }

  if (
    typeof file.size !== 'number' ||
    !Number.isFinite(file.size) ||
    file.size <= 0 ||
    file.buffer.length === 0
  ) {
    throw new BadRequestException('Empty file is not allowed');
  }

  if (file.size > MAX_RESUME_FILE_BYTES || file.buffer.length > MAX_RESUME_FILE_BYTES) {
    throw new BadRequestException(
      `File exceeds maximum allowed size of ${MAX_RESUME_FILE_BYTES} bytes`,
    );
  }

  const mimeType = detectFileMime(file.buffer);
  if (!mimeType) {
    throw new BadRequestException('Unsupported or invalid resume file format');
  }

  try {
    if (mimeType === 'application/pdf') {
      await getPdfPageCount(file.buffer);
    } else if (
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      await validateDocxBuffer(file.buffer);
    }
  } catch (error) {
    if (error instanceof InvalidResumeFileError) {
      throw new BadRequestException(error.message);
    }
    throw error;
  }

  return {
    buffer: file.buffer,
    mimeType,
    originalFilename: file.originalname || 'resume',
    sourceFilename: file.originalname || null,
    draftName: sanitizeFilenameToDraftName(file.originalname),
  };
}
