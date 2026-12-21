import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as zlib from 'node:zlib';

import { DEFAULT_API_PREFIX } from './config';
import {
  CreateResumeDraftSchema,
  CreateResumeSchema,
  DAILY_RESUME_UPLOAD_LIMIT,
  DRAFT_TTL_MS,
  FREE_RUN_LIMIT,
  type IDraftResumeJson,
  type IExtractionWarning,
  type IProblemDetails,
  type IRawLlmResumeExtraction,
  type IResumeDraftListItem,
  type IResumeDraftResponse,
  type IUnclassifiedBlock,
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_PDF_PAGES,
  MAX_RESUME_FILE_BYTES,
  MIN_PDF_TEXT_CHARS_PER_PAGE,
  PRO_DAILY_RUN_LIMIT,
  type ResumeExtractionError,
  type ResumeExtractionStatus,
  type SupportedResumeMime,
  UpdateResumeDraftSchema,
} from './contracts';
import { buildRawLlmFixture } from './fixtures';

export interface IContractSessionRecord {
  userId: number;
  token: string;
  verified: boolean;
  plan: 'FREE' | 'PRO';
}

export interface IContractAiRunRecord {
  id: number;
  userId: number;
  kind: 'RESUME_ANALYSIS' | 'RESUME_EXTRACTION';
  status: 'RESERVED' | 'SUCCEEDED' | 'FAILED';
  createdAt: Date;
  settledAt: Date | null;
}

export interface IContractResumeRecord {
  id: number;
  userId: number;
  name: string;
  json: Record<string, unknown>;
  autoAnalyseTriggered: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IContractDraftRecord {
  id: string;
  userId: number;
  name: string;
  json: IDraftResumeJson;
  unclassified: IUnclassifiedBlock[] | null;
  warnings: IExtractionWarning[] | null;
  extractionStatus: ResumeExtractionStatus;
  extractionError: ResumeExtractionError | null;
  extractionAiRunId: number | null;
  sourceFilename: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IContractInternalState {
  s3Keys: string[];
  aiRuns: IContractAiRunRecord[];
  drafts: IContractDraftRecord[];
  resumes: IContractResumeRecord[];
  autoAnalyseResumeIds: number[];
  clockOffsetMs: number;
}

export interface IContractControls {
  setQuotaUsed(userId: number, used: number): void;
  setPlan(userId: number, plan: 'FREE' | 'PRO'): void;
  injectWorkerError(
    error: ResumeExtractionError | null,
    options?: { attemptsBeforeSuccess?: number },
  ): void;
  setRawLlmOverride(raw: Partial<IRawLlmResumeExtraction> | null): void;
  advanceClockMs(ms: number): void;
  runExpiredDraftCleanup(): number;
  getInternalState(): IContractInternalState;
}

export interface IInProcessDispatchInput {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Buffer;
}

export interface IInProcessDispatchResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  rawBody: unknown;
}

export interface IContractServerHandle {
  baseUrl: string;
  apiPrefix: string;
  createSession(opts?: { verified?: boolean; plan?: 'FREE' | 'PRO' }): {
    userId: number;
    cookie: string;
    verified: boolean;
  };
  dispatchInProcess(input: IInProcessDispatchInput): IInProcessDispatchResult;
  stopListening(): Promise<void>;
  controls: IContractControls;
  close(): Promise<void>;
}

interface IMultipartPart {
  fieldName: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
}

interface IPdfInspectionResult {
  pages: number;
  textLayer: string | null;
  links: string[];
}

interface IDocxInspectionResult {
  text: string;
  links: string[];
}

const PHONE_REGEX =
  /^(?:([+]\d{1,4})[-.\s]?)?(?:[(](\d{1,3})[)][-.\s]?)?(\d{1,4})[-.\s]?(\d{1,4})[-.\s]?(\d{1,9})$/;

const CURRENT_ROLE_REGEX = /^(present|current|now|ongoing|till date|to date)$/i;

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const SEASON_MAP: Record<string, string> = {
  spring: '05',
  summer: '08',
  fall: '12',
  autumn: '12',
  winter: '01',
};

function createId(): string {
  const bytes = crypto.randomBytes(24);
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let result = letters[bytes[0] % letters.length];
  for (let i = 1; i < 24; i += 1) {
    result += alphabet[bytes[i] % alphabet.length];
  }
  return result;
}

interface IBuiltResponse {
  status: number;
  headers: Record<string, string>;
  rawBody: unknown;
  bodyBuffer: Buffer;
}

function buildJsonResponse(status: number, payload: unknown): IBuiltResponse {
  if (status === 204) {
    return {
      status: 204,
      headers: {},
      rawBody: undefined,
      bodyBuffer: Buffer.alloc(0),
    };
  }
  const serialized = JSON.stringify(payload);
  const bodyBuffer = Buffer.from(serialized, 'utf8');
  return {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(bodyBuffer.length),
    },
    rawBody: JSON.parse(serialized) as unknown,
    bodyBuffer,
  };
}

function buildProblemResponse(
  status: number,
  title: string,
  instance: string,
  now: Date,
  detail?: string | string[],
): IBuiltResponse {
  const payload: IProblemDetails = {
    status,
    title,
    ...(detail !== undefined ? { detail } : {}),
    instance,
    timestamp: now.toISOString(),
  };
  return buildJsonResponse(status, payload);
}

function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error: Error) => {
      reject(error);
    });
  });
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headerValue) {
    return result;
  }
  const pairs = headerValue.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) {
      continue;
    }
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

function parseMultipartFormData(contentType: string, body: Buffer): IMultipartPart[] {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) {
    return [];
  }

  const marker = Buffer.from(`--${boundary}`, 'latin1');
  const nextBoundaryDelimiter = Buffer.from(`\r\n--${boundary}`, 'latin1');
  const parts: IMultipartPart[] = [];
  let searchStart = body.indexOf(marker);

  while (searchStart !== -1) {
    const afterMarker = searchStart + marker.length;
    if (body.subarray(afterMarker, afterMarker + 2).equals(Buffer.from('--', 'latin1'))) {
      break;
    }
    const headerStart = body.indexOf(Buffer.from('\r\n', 'latin1'), afterMarker);
    if (headerStart === -1) {
      break;
    }
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n', 'latin1'), headerStart + 2);
    if (headerEnd === -1) {
      break;
    }

    const rawHeaders = body.subarray(headerStart + 2, headerEnd).toString('utf8');
    const contentStart = headerEnd + 4;
    const nextDelimiter = body.indexOf(nextBoundaryDelimiter, contentStart);
    if (nextDelimiter === -1) {
      break;
    }

    const contentEnd = nextDelimiter;

    const nameMatch = /name="([^"]+)"/i.exec(rawHeaders);
    const filenameMatch = /filename="([^"]*)"/i.exec(rawHeaders);
    const typeMatch = /content-type:\s*([^\r\n;]+)/i.exec(rawHeaders);

    if (nameMatch?.[1]) {
      parts.push({
        fieldName: nameMatch[1],
        filename: filenameMatch?.[1] ?? '',
        contentType: typeMatch?.[1]?.trim() ?? 'application/octet-stream',
        buffer: body.subarray(contentStart, contentEnd),
      });
    }

    searchStart = nextDelimiter + 2;
  }

  return parts;
}

function sniffMagicMime(buf: Buffer): SupportedResumeMime | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

function unescapePdfLiteral(raw: string): string {
  return raw.replace(/\\([0-7]{1,3}|[()\\nrt])/g, (_match, seq: string) => {
    switch (seq) {
      case '(':
        return '(';
      case ')':
        return ')';
      case '\\':
        return '\\';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      default: {
        const code = Number.parseInt(seq, 8);
        return code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : ' ';
      }
    }
  });
}

function decodePdfHexAscii(rawHex: string): string {
  const hex = rawHex.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const byte = Number.parseInt(hex.slice(i, i + 2), 16);
    if (byte >= 0x20 && byte <= 0x7e) {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

function extractTextFromTjArray(arrayBody: string): string {
  let out = '';
  const tokenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
  let tokenMatch: RegExpExecArray | null = tokenRegex.exec(arrayBody);
  while (tokenMatch !== null) {
    const literal = tokenMatch.at(1);
    const hex = tokenMatch.at(2);
    const num = tokenMatch.at(3);
    if (literal !== undefined) {
      out += unescapePdfLiteral(literal);
    } else if (hex !== undefined) {
      out += decodePdfHexAscii(hex);
    } else if (num !== undefined && Number.parseFloat(num) <= -150) {
      out += ' ';
    }
    tokenMatch = tokenRegex.exec(arrayBody);
  }
  return out;
}

function inspectPdfBuffer(buf: Buffer): IPdfInspectionResult {
  const latin = buf.toString('latin1');
  if (!latin.includes('%%EOF')) {
    throw new Error('Corrupt or incomplete PDF structure');
  }
  if (/\/Encrypt\b/.test(latin)) {
    throw new Error('Encrypted PDFs are not supported');
  }

  const decodedStreams: string[] = [];
  const inflatedStreams: string[] = [];
  const streamRegex = /stream(?:\r\n|\n)([\s\S]*?)(?:\r?\n)?endstream/g;
  let streamMatch: RegExpExecArray | null = streamRegex.exec(latin);

  while (streamMatch !== null) {
    const streamRaw = streamMatch[1];
    const dictLookback = latin.slice(Math.max(0, streamMatch.index - 2048), streamMatch.index);
    const hasFlate = /\/FlateDecode\b/.test(dictLookback);
    let decoded = '';
    let inflated = false;

    if (hasFlate) {
      try {
        decoded = zlib
          .inflateSync(Buffer.from(streamRaw, 'latin1'), { maxOutputLength: 4 * 1024 * 1024 })
          .toString('latin1');
        inflated = true;
      } catch {
        decoded = '';
      }
    } else if (!/\/DCTDecode\b|\/JPXDecode\b|\/CCITTFaxDecode\b/.test(dictLookback)) {
      decoded = streamRaw;
    }

    if (decoded.length > 0) {
      decodedStreams.push(decoded);
      if (inflated) {
        inflatedStreams.push(decoded);
      }
    }

    streamMatch = streamRegex.exec(latin);
  }

  const allObjectText =
    inflatedStreams.length > 0 ? `${latin}\n${inflatedStreams.join('\n')}` : latin;

  if (
    !allObjectText.includes('/Pages') ||
    (!latin.includes('xref') && !/\/Type\s*\/XRef\b/.test(allObjectText))
  ) {
    throw new Error('Corrupt or incomplete PDF structure');
  }
  if (/\/Encrypt\b/.test(allObjectText)) {
    throw new Error('Encrypted PDFs are not supported');
  }

  const pagesDictRegex = /<<[^<>]*\/Type\s*\/Pages\b[^<>]*>>/g;
  const countValues: number[] = [];
  let pagesDictMatch: RegExpExecArray | null = pagesDictRegex.exec(allObjectText);
  while (pagesDictMatch !== null) {
    const countMatch = /\/Count\s+(\d+)/.exec(pagesDictMatch[0]);
    if (countMatch?.[1]) {
      countValues.push(Number.parseInt(countMatch[1], 10));
    }
    pagesDictMatch = pagesDictRegex.exec(allObjectText);
  }

  let pages = countValues.length > 0 ? Math.max(...countValues) : 0;
  if (countValues.length === 0) {
    const pageMatches = allObjectText.match(/\/Type\s*\/Page\b(?!s)/g);
    pages = pageMatches?.length ?? 0;
  }

  if (pages < 1 || pages > MAX_PDF_PAGES) {
    throw new Error(`PDF page count ${pages} is outside allowed 1..${MAX_PDF_PAGES}`);
  }

  const uriSet = new Set<string>();
  const uriLiteralRegex = /\/URI\s*\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
  let uriMatch: RegExpExecArray | null = uriLiteralRegex.exec(allObjectText);
  while (uriMatch !== null) {
    const candidate = unescapePdfLiteral(uriMatch[1]).trim();
    if (/^(https?:|mailto:)/i.test(candidate)) {
      uriSet.add(candidate);
    }
    uriMatch = uriLiteralRegex.exec(allObjectText);
  }

  const uriHexRegex = /\/URI\s*<([0-9a-fA-F\s]+)>/g;
  let uriHexMatch: RegExpExecArray | null = uriHexRegex.exec(allObjectText);
  while (uriHexMatch !== null) {
    const candidate = decodePdfHexAscii(uriHexMatch[1]).trim();
    if (/^(https?:|mailto:)/i.test(candidate)) {
      uriSet.add(candidate);
    }
    uriHexMatch = uriHexRegex.exec(allObjectText);
  }

  const collectedTexts: string[] = [];
  for (const decoded of decodedStreams) {
    const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let tjMatch: RegExpExecArray | null = tjRegex.exec(decoded);
    while (tjMatch !== null) {
      collectedTexts.push(unescapePdfLiteral(tjMatch[1]));
      tjMatch = tjRegex.exec(decoded);
    }

    const tjHexRegex = /<([0-9a-fA-F\s]+)>\s*Tj/g;
    let tjHexMatch: RegExpExecArray | null = tjHexRegex.exec(decoded);
    while (tjHexMatch !== null) {
      const hexText = decodePdfHexAscii(tjHexMatch[1]);
      if (hexText.length > 0) {
        collectedTexts.push(hexText);
      }
      tjHexMatch = tjHexRegex.exec(decoded);
    }

    const tjArrayRegex = /\[((?:[^[\]()\\]|\\.|\([^()\\]*(?:\\.[^()\\]*)*\))*)\]\s*TJ/g;
    let tjArrayMatch: RegExpExecArray | null = tjArrayRegex.exec(decoded);
    while (tjArrayMatch !== null) {
      const extracted = extractTextFromTjArray(tjArrayMatch[1]);
      if (extracted.trim().length > 0) {
        collectedTexts.push(extracted);
      }
      tjArrayMatch = tjArrayRegex.exec(decoded);
    }
  }

  const combinedText = collectedTexts.join(' ').replace(/\s+/g, ' ').trim();
  const charsPerPage = combinedText.length / pages;
  const textLayer = charsPerPage >= MIN_PDF_TEXT_CHARS_PER_PAGE ? combinedText : null;

  return {
    pages,
    textLayer,
    links: Array.from(uriSet),
  };
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function inspectDocxBuffer(buf: Buffer): IDocxInspectionResult {
  const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const eocdOffset = buf.lastIndexOf(eocdSig);
  if (eocdOffset === -1 || eocdOffset + 22 > buf.length) {
    throw new Error('Corrupt ZIP: missing End of Central Directory');
  }

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const centralSize = buf.readUInt32LE(eocdOffset + 12);
  const centralOffset = buf.readUInt32LE(eocdOffset + 16);

  if (centralOffset + centralSize > eocdOffset) {
    throw new Error('Corrupt ZIP: central directory exceeds buffer bounds');
  }

  let cursor = centralOffset;
  let declaredTotalBytes = 0;
  let actualInflatedBytes = 0;
  let hasDocumentXml = false;

  const textParts: string[] = [];
  const linkSet = new Set<string>();

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupt ZIP: invalid central directory entry');
    }

    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const entryName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    declaredTotalBytes += uncompressedSize;
    if (declaredTotalBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new Error('DOCX uncompressed size exceeds 25 MB limit');
    }

    if (entryName === 'word/document.xml') {
      hasDocumentXml = true;
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Corrupt ZIP: invalid local file header');
    }

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > buf.length) {
      throw new Error('Corrupt ZIP: entry data truncated');
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let inflated: Buffer;
    if (compressionMethod === 0) {
      inflated = compressedSlice;
    } else if (compressionMethod === 8) {
      const remainingBudget = MAX_DOCX_UNCOMPRESSED_BYTES - actualInflatedBytes;
      inflated = zlib.inflateRawSync(compressedSlice, {
        maxOutputLength: Math.max(1, remainingBudget + 1),
      });
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod}`);
    }

    actualInflatedBytes += inflated.length;
    if (actualInflatedBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new Error('DOCX inflated content exceeds 25 MB limit');
    }

    const xml = inflated.toString('utf8');
    if (
      entryName === 'word/document.xml' ||
      /^word\/header\d*\.xml$/.test(entryName) ||
      /^word\/footer\d*\.xml$/.test(entryName)
    ) {
      const wtRegex = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
      let wtMatch: RegExpExecArray | null = wtRegex.exec(xml);
      while (wtMatch !== null) {
        textParts.push(decodeXmlEntities(wtMatch[1]));
        wtMatch = wtRegex.exec(xml);
      }
    }

    if (/^word\/_rels\/.*\.rels$/.test(entryName)) {
      const relRegex = /<Relationship\b[^>]*Target="([^"]+)"[^>]*>/g;
      let relMatch: RegExpExecArray | null = relRegex.exec(xml);
      while (relMatch !== null) {
        const target = decodeXmlEntities(relMatch[1]).trim();
        if (/^(https?:|mailto:)/i.test(target)) {
          linkSet.add(target);
        }
        relMatch = relRegex.exec(xml);
      }
    }
  }

  if (!hasDocumentXml) {
    throw new Error('Invalid DOCX: missing word/document.xml');
  }

  return {
    text: textParts.join(' ').replace(/\s+/g, ' ').trim(),
    links: Array.from(linkSet),
  };
}

function clampField(
  value: string,
  maxLen: number,
  fieldPath: string,
  warnings: IExtractionWarning[],
  unclassified?: IUnclassifiedBlock[],
): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }
  warnings.push({
    code: 'TRUNCATED_FIELD',
    fieldPath,
    message: `Field exceeded ${maxLen} characters and was truncated`,
    originalValue: trimmed,
  });

  const slice = trimmed.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  const cutIdx = lastSpace > Math.floor(maxLen * 0.5) ? lastSpace : maxLen;
  const kept = trimmed.slice(0, cutIdx).trim();
  const remainder = trimmed.slice(cutIdx).trim();

  if (unclassified && remainder.length > 0) {
    unclassified.push({
      id: createId(),
      suggestedTitle: `Overflow from ${fieldPath}`,
      category: 'overflow',
      rawText: remainder,
      reason: `Exceeded ${maxLen}-character limit`,
    });
  }

  return kept;
}

function normalizeMonthPickerDate(
  rawDate: string,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawDate.trim();
  if (trimmed.length === 0) {
    warnings.push({
      code: 'MISSING_REQUIRED_FIELD',
      fieldPath,
      message: 'Missing date value',
    });
    return '';
  }

  const isoFull = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(trimmed);
  if (isoFull?.[1] && isoFull[2]) {
    const monthNum = Number.parseInt(isoFull[2], 10);
    if (monthNum >= 1 && monthNum <= 12) {
      return `${isoFull[1]}-${isoFull[2]}-15`;
    }
  }

  const monthYear = /^([A-Za-z]+)\s+(\d{4})$/.exec(trimmed);
  if (monthYear?.[1] && monthYear[2]) {
    const key = monthYear[1].toLowerCase();
    const mappedMonth = MONTH_MAP[key];
    if (mappedMonth) {
      return `${monthYear[2]}-${mappedMonth}-15`;
    }
    const mappedSeason = SEASON_MAP[key];
    if (mappedSeason) {
      warnings.push({
        code: 'DATE_INFERRED',
        fieldPath,
        message: `Inferred month from season "${trimmed}"`,
        originalValue: trimmed,
      });
      return `${monthYear[2]}-${mappedSeason}-15`;
    }
  }

  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly?.[1]) {
    warnings.push({
      code: 'DATE_INFERRED',
      fieldPath,
      message: `Inferred mid-year date from year "${trimmed}"`,
      originalValue: trimmed,
    });
    return `${yearOnly[1]}-06-15`;
  }

  warnings.push({
    code: 'MISSING_REQUIRED_FIELD',
    fieldPath,
    message: `Could not parse date "${trimmed}"`,
    originalValue: trimmed,
  });
  return '';
}

function normalizeOptionalUrl(
  rawUrl: string,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  let candidate = rawUrl.trim();
  if (candidate.length === 0) {
    return '';
  }
  if (/^(github\.com|gitlab\.com|linkedin\.com|www\.)/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || candidate.length > 500) {
      warnings.push({
        code: 'INVALID_URL_OMITTED',
        fieldPath,
        message: `Omitted invalid URL "${rawUrl}"`,
        originalValue: rawUrl,
      });
      return '';
    }
    return candidate;
  } catch {
    warnings.push({
      code: 'INVALID_URL_OMITTED',
      fieldPath,
      message: `Omitted invalid URL "${rawUrl}"`,
      originalValue: rawUrl,
    });
    return '';
  }
}

function normalizeOptionalPhone(
  rawPhone: string,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawPhone.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const stripped = trimmed.replace(/\s*(?:ext\.?|extension|x)\s*\d+\s*$/i, '').trim();
  if (stripped.length > 20 || !PHONE_REGEX.test(stripped)) {
    warnings.push({
      code: 'INVALID_PHONE_OMITTED',
      fieldPath,
      message: `Omitted invalid phone "${rawPhone}"`,
      originalValue: rawPhone,
    });
    return '';
  }
  return stripped;
}

function joinBulletsWithLimit(
  bullets: string[],
  maxLen: number,
  fieldPath: string,
  warnings: IExtractionWarning[],
  unclassified: IUnclassifiedBlock[],
): string {
  const cleaned = bullets
    .map((b) => b.replace(/^[\s•–—\-*]+/, '').trim())
    .filter((b) => b.length > 0);
  if (cleaned.length === 0) {
    return '';
  }

  const kept: string[] = [];
  const overflow: string[] = [];
  let currentLength = 0;

  for (const bullet of cleaned) {
    const separator = kept.length > 0 ? 1 : 0;
    if (currentLength + separator + bullet.length <= maxLen && overflow.length === 0) {
      kept.push(bullet);
      currentLength += separator + bullet.length;
    } else {
      overflow.push(bullet);
    }
  }

  if (kept.length === 0 && overflow.length > 0) {
    const first = overflow.shift() ?? '';
    kept.push(first.slice(0, maxLen));
    const rem = first.slice(maxLen).trim();
    if (rem.length > 0) {
      overflow.unshift(rem);
    }
  }

  if (overflow.length > 0) {
    warnings.push({
      code: 'TRUNCATED_FIELD',
      fieldPath,
      message: `Highlights exceeded ${maxLen} characters; overflow routed to unmapped content`,
    });
    unclassified.push({
      id: createId(),
      suggestedTitle: `Overflow from ${fieldPath}`,
      category: 'overflow',
      rawText: overflow.join('\n'),
      reason: `Exceeded ${maxLen}-character limit`,
    });
  }

  return kept.join('\n');
}

function clampCommaTokens(
  rawValue: string,
  maxLen: number,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawValue.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }
  warnings.push({
    code: 'TRUNCATED_FIELD',
    fieldPath,
    message: `Technologies exceeded ${maxLen} characters and were clamped`,
    originalValue: trimmed,
  });
  const slice = trimmed.slice(0, maxLen);
  const lastComma = slice.lastIndexOf(',');
  if (lastComma > 10) {
    return slice.slice(0, lastComma).trim();
  }
  return slice.trim();
}

function sanitizeDocumentName(suggestedName: string, sourceFilename: string | null): string {
  const candidate = suggestedName.trim();
  if (candidate.length > 0) {
    return candidate.slice(0, 50);
  }
  if (sourceFilename) {
    const base = sourceFilename.replace(/\.[^/.]+$/, '').trim();
    if (base.length > 0) {
      return base.slice(0, 50);
    }
  }
  return 'Untitled';
}

function normalizeExtractedResume(
  raw: IRawLlmResumeExtraction,
  opts: { sourceFilename: string | null; sourceTextForRecall: string | null },
): {
  name: string;
  json: IDraftResumeJson;
  warnings: IExtractionWarning[];
  unclassified: IUnclassifiedBlock[];
} {
  const warnings: IExtractionWarning[] = [];
  const unclassified: IUnclassifiedBlock[] = raw.unclassifiedSections.map((section) => ({
    id: createId(),
    suggestedTitle: section.title.trim() || 'Additional Section',
    category: section.category,
    rawText: section.rawText.trim(),
    reason: 'Section does not map directly to standard resume fields',
  }));

  const name = sanitizeDocumentName(raw.suggestedDocumentName, opts.sourceFilename);
  const personalInfo = {
    name: clampField(raw.personalInfo.name, 255, 'personalInfo.name', warnings),
    email: clampField(raw.personalInfo.email, 100, 'personalInfo.email', warnings),
    github: normalizeOptionalUrl(raw.personalInfo.github, 'personalInfo.github', warnings),
    portfolio: normalizeOptionalUrl(raw.personalInfo.portfolio, 'personalInfo.portfolio', warnings),
    phone: normalizeOptionalPhone(raw.personalInfo.phone, 'personalInfo.phone', warnings),
  };

  if (!personalInfo.email) {
    warnings.push({
      code: 'MISSING_REQUIRED_FIELD',
      fieldPath: 'personalInfo.email',
      message: 'Email address was not found',
    });
  }

  const summary = clampField(raw.summary, 1000, 'summary', warnings, unclassified);

  const skillItems = raw.skills.slice(0, 10).map((entry, idx) => ({
    category: clampField(entry.category, 50, `skills.${idx}.category`, warnings),
    skills: clampField(entry.skills, 500, `skills.${idx}.skills`, warnings),
  }));
  if (raw.skills.length > 10) {
    warnings.push({
      code: 'ARRAY_LIMIT_EXCEEDED',
      fieldPath: 'skills',
      message: `Kept top 10 skill categories out of ${raw.skills.length}`,
    });
    for (const extra of raw.skills.slice(10)) {
      unclassified.push({
        id: createId(),
        suggestedTitle: `Overflow Skill: ${extra.category}`,
        category: 'overflow',
        rawText: `${extra.category}: ${extra.skills}`,
        reason: 'Exceeded maximum of 10 skill categories',
      });
    }
  }

  const experienceItems = raw.experience.slice(0, 20).map((entry, idx) => {
    const startDate = normalizeMonthPickerDate(
      entry.startDateRaw,
      `experience.${idx}.startDate`,
      warnings,
    );
    const isCurrent = CURRENT_ROLE_REGEX.test(entry.endDateRaw.trim());
    const endDate = isCurrent
      ? undefined
      : normalizeMonthPickerDate(entry.endDateRaw, `experience.${idx}.endDate`, warnings);

    return {
      title: clampField(entry.title, 100, `experience.${idx}.title`, warnings),
      company: clampField(entry.company, 100, `experience.${idx}.company`, warnings),
      location: clampField(entry.location, 100, `experience.${idx}.location`, warnings),
      startDate,
      ...(endDate !== undefined ? { endDate } : {}),
      isCurrentRole: isCurrent,
      highlights: joinBulletsWithLimit(
        entry.highlights,
        2000,
        `experience.${idx}.highlights`,
        warnings,
        unclassified,
      ),
    };
  });
  if (raw.experience.length > 20) {
    warnings.push({
      code: 'ARRAY_LIMIT_EXCEEDED',
      fieldPath: 'experience',
      message: `Kept top 20 experience entries out of ${raw.experience.length}`,
    });
    for (const extra of raw.experience.slice(20)) {
      unclassified.push({
        id: createId(),
        suggestedTitle: `Overflow Experience: ${extra.title} at ${extra.company}`,
        category: 'overflow',
        rawText: `${extra.title} @ ${extra.company} (${extra.startDateRaw} - ${extra.endDateRaw})\n${extra.highlights.join('\n')}`,
        reason: 'Exceeded maximum of 20 experience entries',
      });
    }
  }

  const projectItems = raw.projects.slice(0, 20).map((entry, idx) => ({
    title: clampField(entry.title, 100, `projects.${idx}.title`, warnings),
    url: normalizeOptionalUrl(entry.url, `projects.${idx}.url`, warnings),
    technologies: clampCommaTokens(
      entry.technologies,
      50,
      `projects.${idx}.technologies`,
      warnings,
    ),
    highlights: joinBulletsWithLimit(
      entry.highlights,
      2000,
      `projects.${idx}.highlights`,
      warnings,
      unclassified,
    ),
  }));
  if (raw.projects.length > 20) {
    warnings.push({
      code: 'ARRAY_LIMIT_EXCEEDED',
      fieldPath: 'projects',
      message: `Kept top 20 projects out of ${raw.projects.length}`,
    });
    for (const extra of raw.projects.slice(20)) {
      unclassified.push({
        id: createId(),
        suggestedTitle: `Overflow Project: ${extra.title}`,
        category: 'overflow',
        rawText: `${extra.title} (${extra.technologies})\n${extra.highlights.join('\n')}`,
        reason: 'Exceeded maximum of 20 projects',
      });
    }
  }

  const educationItems = raw.education.slice(0, 10).map((entry, idx) => ({
    institution: clampField(entry.institution, 100, `education.${idx}.institution`, warnings),
    degree: clampField(entry.degree, 50, `education.${idx}.degree`, warnings),
    field: clampField(entry.field, 50, `education.${idx}.field`, warnings),
    graduationDate: normalizeMonthPickerDate(
      entry.graduationDateRaw,
      `education.${idx}.graduationDate`,
      warnings,
    ),
    specialRemark: clampField(entry.specialRemark, 100, `education.${idx}.specialRemark`, warnings),
  }));
  if (raw.education.length > 10) {
    warnings.push({
      code: 'ARRAY_LIMIT_EXCEEDED',
      fieldPath: 'education',
      message: `Kept top 10 education entries out of ${raw.education.length}`,
    });
    for (const extra of raw.education.slice(10)) {
      unclassified.push({
        id: createId(),
        suggestedTitle: `Overflow Education: ${extra.institution}`,
        category: 'overflow',
        rawText: `${extra.degree} ${extra.field} at ${extra.institution} (${extra.graduationDateRaw})`,
        reason: 'Exceeded maximum of 10 education entries',
      });
    }
  }

  const json: IDraftResumeJson = {
    personalInfo,
    summary,
    skills: skillItems,
    experience: experienceItems,
    projects: projectItems,
    education: educationItems,
  };

  if (opts.sourceTextForRecall) {
    const sourceTokens = new Set(
      opts.sourceTextForRecall
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 4),
    );
    if (sourceTokens.size > 0) {
      const targetCorpus = JSON.stringify({ json, unclassified }).toLowerCase();
      let missing = 0;
      for (const token of sourceTokens) {
        if (!targetCorpus.includes(token)) {
          missing += 1;
        }
      }
      if (missing / sourceTokens.size > 0.2) {
        warnings.push({
          code: 'PARTIAL_OCR_LOW_CONFIDENCE',
          fieldPath: 'json',
          message: 'Some words from the source document may not have been captured',
        });
      }
    }
  }

  return { name, json, warnings, unclassified };
}

function buildSynthesizedRawFromDocument(
  sourceText: string | null,
  links: string[],
  sourceFilename: string | null,
): IRawLlmResumeExtraction {
  const base = buildRawLlmFixture({
    suggestedDocumentName: sourceFilename
      ? sourceFilename.replace(/\.[^/.]+$/, '')
      : 'Extracted Resume',
  });

  const mailto = links.find((link) => link.toLowerCase().startsWith('mailto:'));
  const github = links.find((link) => /github\.com/i.test(link));
  const nonGithubLinks = links.filter(
    (link) => /^https?:\/\//i.test(link) && !/github\.com/i.test(link),
  );
  const primaryPortfolio = nonGithubLinks.find((link) => !/linkedin\.com/i.test(link));
  const linkedinFallback = nonGithubLinks.find((link) => /linkedin\.com/i.test(link));
  const portfolio = primaryPortfolio ?? linkedinFallback;

  if (mailto) {
    base.personalInfo.email = mailto.replace(/^mailto:/i, '');
  }
  if (github) {
    base.personalInfo.github = github;
  } else if (links.length > 0) {
    base.personalInfo.github = '';
  }
  if (portfolio) {
    base.personalInfo.portfolio = portfolio;
  } else if (links.length > 0) {
    base.personalInfo.portfolio = '';
  }

  if (sourceText && sourceText.length > 0) {
    base.summary = sourceText.slice(0, 600);
    if (sourceText.length > 600 && base.experience[0]) {
      base.experience[0].highlights.push(sourceText.slice(600, 2400));
    }
    if (sourceText.length > 2400 && base.projects[0]) {
      base.projects[0].highlights.push(sourceText.slice(2400, 4200));
    }
  }

  return base;
}

function toDraftListItem(draft: IContractDraftRecord): IResumeDraftListItem {
  return {
    id: draft.id,
    name: draft.name,
    extractionStatus: draft.extractionStatus,
    extractionError: draft.extractionError,
    sourceFilename: draft.sourceFilename,
    updatedAt: draft.updatedAt.toISOString(),
    expiresAt: draft.expiresAt.toISOString(),
  };
}

function toDraftResponse(draft: IContractDraftRecord): IResumeDraftResponse {
  return {
    id: draft.id,
    userId: draft.userId,
    name: draft.name,
    json: draft.json,
    unclassified: draft.unclassified,
    warnings: draft.warnings,
    extractionStatus: draft.extractionStatus,
    extractionError: draft.extractionError,
    extractionAiRunId: draft.extractionAiRunId,
    sourceFilename: draft.sourceFilename,
    expiresAt: draft.expiresAt.toISOString(),
    createdAt: draft.createdAt.toISOString(),
    updatedAt: draft.updatedAt.toISOString(),
  };
}

export async function startContractServer(
  apiPrefix: string = DEFAULT_API_PREFIX,
): Promise<IContractServerHandle> {
  const sessions = new Map<string, IContractSessionRecord>();
  const userPlans = new Map<number, 'FREE' | 'PRO'>();
  const s3Objects = new Map<string, { buffer: Buffer; contentType: string }>();
  const drafts = new Map<string, IContractDraftRecord>();
  const resumes = new Map<number, IContractResumeRecord>();
  const aiRuns: IContractAiRunRecord[] = [];
  const autoAnalyseResumeIds: number[] = [];
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  let nextUserId = 1;
  let nextAiRunId = 1;
  let nextResumeId = 1;
  let clockOffsetMs = 0;
  let injectedWorkerError: {
    error: ResumeExtractionError;
    remainingFailures: number;
  } | null = null;
  let rawLlmOverride: Partial<IRawLlmResumeExtraction> | null = null;

  const getNow = (): Date => new Date(Date.now() + clockOffsetMs);

  const getPlan = (userId: number): 'FREE' | 'PRO' => userPlans.get(userId) ?? 'FREE';

  const countQuotaUsed = (
    userId: number,
    kind: 'RESUME_ANALYSIS' | 'RESUME_EXTRACTION',
    now: Date,
  ): number => {
    const windowStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const staleBefore = new Date(now.getTime() - 15 * 60 * 1000);

    return aiRuns.filter((run) => {
      if (run.userId !== userId || run.kind !== kind) {
        return false;
      }
      if (run.createdAt.getTime() < windowStart.getTime()) {
        return false;
      }
      if (run.status === 'SUCCEEDED') {
        return true;
      }
      if (run.status === 'RESERVED' && run.createdAt.getTime() >= staleBefore.getTime()) {
        return true;
      }
      return false;
    }).length;
  };

  const quotaLimitFor = (plan: 'FREE' | 'PRO'): number =>
    plan === 'PRO' ? PRO_DAILY_RUN_LIMIT : FREE_RUN_LIMIT;

  const scheduleExtractionJob = (
    draftId: string,
    s3Key: string,
    mime: SupportedResumeMime,
    sourceTextForRecall: string | null,
    links: string[],
  ): void => {
    const timer = setTimeout(() => {
      pendingTimers.delete(timer);
      const draft = drafts.get(draftId);
      if (!draft) {
        s3Objects.delete(s3Key);
        return;
      }

      const nowProcessing = getNow();
      draft.extractionStatus = 'PROCESSING';
      draft.updatedAt = nowProcessing;

      const aiRun = aiRuns.find((run) => run.id === draft.extractionAiRunId);

      if (injectedWorkerError && injectedWorkerError.remainingFailures > 0) {
        injectedWorkerError.remainingFailures -= 1;
        const settledAt = getNow();
        draft.extractionStatus = 'FAILED';
        draft.extractionError = injectedWorkerError.error;
        draft.updatedAt = settledAt;
        if (aiRun) {
          aiRun.status = 'FAILED';
          aiRun.settledAt = settledAt;
        }
        s3Objects.delete(s3Key);
        return;
      }

      const stored = s3Objects.get(s3Key);
      if (!stored) {
        const settledAt = getNow();
        draft.extractionStatus = 'FAILED';
        draft.extractionError = 'INTERNAL';
        draft.updatedAt = settledAt;
        if (aiRun) {
          aiRun.status = 'FAILED';
          aiRun.settledAt = settledAt;
        }
        return;
      }

      try {
        const rawLlm = rawLlmOverride
          ? buildRawLlmFixture(rawLlmOverride)
          : buildSynthesizedRawFromDocument(sourceTextForRecall, links, draft.sourceFilename);
        const normalized = normalizeExtractedResume(rawLlm, {
          sourceFilename: draft.sourceFilename,
          sourceTextForRecall:
            mime === 'image/png' || mime === 'image/jpeg' ? null : sourceTextForRecall,
        });

        const settledAt = getNow();
        draft.name = normalized.name;
        draft.json = normalized.json;
        draft.warnings = normalized.warnings;
        draft.unclassified = normalized.unclassified;
        draft.extractionStatus = 'DONE';
        draft.extractionError = null;
        draft.updatedAt = settledAt;
        if (aiRun) {
          aiRun.status = 'SUCCEEDED';
          aiRun.settledAt = settledAt;
        }
      } catch {
        const settledAt = getNow();
        draft.extractionStatus = 'FAILED';
        draft.extractionError = 'INTERNAL';
        draft.updatedAt = settledAt;
        if (aiRun) {
          aiRun.status = 'FAILED';
          aiRun.settledAt = settledAt;
        }
      } finally {
        s3Objects.delete(s3Key);
      }
    }, 20);

    pendingTimers.add(timer);
  };

  const handleExchange = (input: {
    method: string;
    url: string;
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
  }): IBuiltResponse => {
    const now = getNow();
    const rawUrl = input.url || '/';
    const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    const method = input.method.toUpperCase();

    if (!pathname.startsWith(apiPrefix)) {
      return buildProblemResponse(404, 'Cannot ' + method + ' ' + pathname, pathname, now);
    }

    const routePath = pathname.slice(apiPrefix.length) || '/';

    if (method === 'GET' && routePath === '/health') {
      return buildJsonResponse(200, { status: 'ok' });
    }

    const rawCookieHeader = input.headers.cookie;
    const cookieHeader = Array.isArray(rawCookieHeader)
      ? rawCookieHeader.join('; ')
      : rawCookieHeader;
    const cookies = parseCookies(cookieHeader);
    const token = cookies.access_token;
    const session = token ? sessions.get(token) : undefined;
    if (!session) {
      return buildProblemResponse(401, 'Unauthorized', rawUrl, now);
    }
    if (!session.verified) {
      return buildProblemResponse(403, 'Email verification required', rawUrl, now);
    }

    if (method === 'POST' && routePath === '/resumes/drafts/extract') {
      const rawContentType = input.headers['content-type'];
      const contentType = Array.isArray(rawContentType)
        ? (rawContentType[0] ?? '')
        : (rawContentType ?? '');
      const parts = parseMultipartFormData(contentType, input.rawBody);
      const filePart = parts.find((part) => part.fieldName === 'file');

      if (!filePart) {
        return buildProblemResponse(400, 'File is required', rawUrl, now);
      }
      if (filePart.buffer.length === 0) {
        return buildProblemResponse(400, 'Empty file is not allowed', rawUrl, now);
      }
      if (filePart.buffer.length > MAX_RESUME_FILE_BYTES) {
        return buildProblemResponse(413, 'File too large', rawUrl, now);
      }

      const detectedMime = sniffMagicMime(filePart.buffer);
      if (!detectedMime) {
        return buildProblemResponse(400, 'Unsupported or invalid resume file format', rawUrl, now);
      }

      let sourceTextForRecall: string | null = null;
      let harvestedLinks: string[] = [];

      try {
        if (detectedMime === 'application/pdf') {
          const pdfMeta = inspectPdfBuffer(filePart.buffer);
          sourceTextForRecall = pdfMeta.textLayer;
          harvestedLinks = pdfMeta.links;
        } else if (
          detectedMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ) {
          const docxMeta = inspectDocxBuffer(filePart.buffer);
          sourceTextForRecall = docxMeta.text;
          harvestedLinks = docxMeta.links;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Invalid resume file';
        return buildProblemResponse(400, message, rawUrl, now);
      }

      const used = countQuotaUsed(session.userId, 'RESUME_EXTRACTION', now);
      if (used >= DAILY_RESUME_UPLOAD_LIMIT) {
        return buildProblemResponse(
          429,
          'Daily resume upload limit reached. You can upload up to 12 resumes per UTC day.',
          rawUrl,
          now,
        );
      }

      const aiRun: IContractAiRunRecord = {
        id: nextAiRunId,
        userId: session.userId,
        kind: 'RESUME_EXTRACTION',
        status: 'RESERVED',
        createdAt: now,
        settledAt: null,
      };
      nextAiRunId += 1;
      aiRuns.push(aiRun);

      const draftId = createId();
      const s3Key = `extract-tmp/${session.userId}/${draftId}`;
      s3Objects.set(s3Key, { buffer: filePart.buffer, contentType: detectedMime });

      const sanitizedBaseName = filePart.filename
        ? filePart.filename
            .replace(/\.[^/.]+$/, '')
            .trim()
            .slice(0, 50) || 'Untitled'
        : 'Untitled';

      const draft: IContractDraftRecord = {
        id: draftId,
        userId: session.userId,
        name: sanitizedBaseName,
        json: {},
        unclassified: null,
        warnings: null,
        extractionStatus: 'QUEUED',
        extractionError: null,
        extractionAiRunId: aiRun.id,
        sourceFilename: filePart.filename || null,
        expiresAt: new Date(now.getTime() + DRAFT_TTL_MS),
        createdAt: now,
        updatedAt: now,
      };
      drafts.set(draftId, draft);

      scheduleExtractionJob(draftId, s3Key, detectedMime, sourceTextForRecall, harvestedLinks);

      return buildJsonResponse(202, { draft: toDraftResponse(draft) });
    }

    if (method === 'GET' && routePath === '/resumes/drafts') {
      const list = Array.from(drafts.values())
        .filter((d) => d.userId === session.userId && d.expiresAt.getTime() > now.getTime())
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .map(toDraftListItem);
      return buildJsonResponse(200, list);
    }

    if (method === 'POST' && routePath === '/resumes/drafts') {
      let parsedJson: unknown = {};
      if (input.rawBody.length > 0) {
        try {
          parsedJson = JSON.parse(input.rawBody.toString('utf8')) as unknown;
        } catch {
          return buildProblemResponse(400, 'Invalid JSON body', rawUrl, now);
        }
      }
      const validated = CreateResumeDraftSchema.safeParse(parsedJson);
      if (!validated.success) {
        return buildProblemResponse(
          400,
          'Invalid data provided',
          rawUrl,
          now,
          validated.error.issues.map((issue) => `${issue.path.join('.')} - ${issue.message}`),
        );
      }

      const draftId = createId();
      const draft: IContractDraftRecord = {
        id: draftId,
        userId: session.userId,
        name: validated.data.name ?? 'Untitled',
        json: validated.data.json ?? {},
        unclassified: null,
        warnings: null,
        extractionStatus: 'NONE',
        extractionError: null,
        extractionAiRunId: null,
        sourceFilename: null,
        expiresAt: new Date(now.getTime() + DRAFT_TTL_MS),
        createdAt: now,
        updatedAt: now,
      };
      drafts.set(draftId, draft);
      return buildJsonResponse(201, { draft: toDraftResponse(draft) });
    }

    const draftPublishMatch = /^\/resumes\/drafts\/([^/]+)\/publish$/.exec(routePath);
    if (method === 'POST' && draftPublishMatch?.[1]) {
      const draftId = draftPublishMatch[1];
      const draft = drafts.get(draftId);
      if (draft?.userId !== session.userId || draft.expiresAt.getTime() <= now.getTime()) {
        return buildProblemResponse(404, 'Draft not found', rawUrl, now);
      }

      const publishCheck = CreateResumeSchema.safeParse({
        name: draft.name,
        json: draft.json,
      });
      if (!publishCheck.success) {
        return buildProblemResponse(
          400,
          'Invalid data provided',
          rawUrl,
          now,
          publishCheck.error.issues.map((issue) => `${issue.path.join('.')} - ${issue.message}`),
        );
      }

      const resumeId = nextResumeId;
      nextResumeId += 1;
      const createdResume: IContractResumeRecord = {
        id: resumeId,
        userId: session.userId,
        name: publishCheck.data.name,
        json: publishCheck.data.json,
        autoAnalyseTriggered: true,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      resumes.set(resumeId, createdResume);
      drafts.delete(draftId);
      autoAnalyseResumeIds.push(resumeId);

      return buildJsonResponse(201, createdResume);
    }

    const draftIdMatch = /^\/resumes\/drafts\/([^/]+)$/.exec(routePath);
    if (draftIdMatch?.[1]) {
      const draftId = draftIdMatch[1];
      const draft = drafts.get(draftId);
      if (draft?.userId !== session.userId || draft.expiresAt.getTime() <= now.getTime()) {
        return buildProblemResponse(404, 'Draft not found', rawUrl, now);
      }

      if (method === 'GET') {
        return buildJsonResponse(200, toDraftResponse(draft));
      }

      if (method === 'PATCH') {
        let parsedJson: unknown = {};
        if (input.rawBody.length > 0) {
          try {
            parsedJson = JSON.parse(input.rawBody.toString('utf8')) as unknown;
          } catch {
            return buildProblemResponse(400, 'Invalid JSON body', rawUrl, now);
          }
        }

        const validated = UpdateResumeDraftSchema.safeParse(parsedJson);
        if (!validated.success) {
          return buildProblemResponse(
            400,
            'Invalid data provided',
            rawUrl,
            now,
            validated.error.issues.map((issue) => `${issue.path.join('.')} - ${issue.message}`),
          );
        }

        if (validated.data.name !== undefined) {
          draft.name = validated.data.name;
        }
        if (validated.data.json !== undefined) {
          draft.json = validated.data.json;
        }
        if (validated.data.unclassified !== undefined) {
          draft.unclassified = validated.data.unclassified;
        }
        if (validated.data.warnings !== undefined) {
          draft.warnings = validated.data.warnings;
        }
        if (validated.data.extractionStatus === 'NONE') {
          draft.extractionStatus = 'NONE';
          draft.extractionError = null;
        }
        draft.expiresAt = new Date(now.getTime() + DRAFT_TTL_MS);
        draft.updatedAt = now;

        return buildJsonResponse(200, toDraftResponse(draft));
      }

      if (method === 'DELETE') {
        drafts.delete(draftId);
        return buildJsonResponse(204, undefined);
      }
    }

    if (method === 'GET' && routePath === '/resumes') {
      const userResumes = Array.from(resumes.values()).filter(
        (item) => item.userId === session.userId,
      );
      return buildJsonResponse(200, userResumes);
    }

    const resumeByIdMatch = /^\/resumes\/([^/]+)$/.exec(routePath);
    if (method === 'GET' && resumeByIdMatch?.[1]) {
      const rawParam = resumeByIdMatch[1];
      if (!/^\d+$/.test(rawParam)) {
        return buildProblemResponse(
          400,
          'Validation failed (numeric string is expected)',
          rawUrl,
          now,
        );
      }
      const resumeId = Number.parseInt(rawParam, 10);
      const found = resumes.get(resumeId);
      if (found?.userId !== session.userId) {
        return buildProblemResponse(404, 'Resume not found', rawUrl, now);
      }
      return buildJsonResponse(200, found);
    }

    if (method === 'GET' && routePath === '/users/me/ai-usage') {
      const plan = getPlan(session.userId);
      const limit = quotaLimitFor(plan);
      const used = countQuotaUsed(session.userId, 'RESUME_ANALYSIS', now);
      const resetsAt = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
      ).toISOString();
      return buildJsonResponse(200, {
        plan,
        used,
        limit,
        window: 'day',
        resetsAt,
      });
    }

    return buildProblemResponse(404, 'Cannot ' + method + ' ' + pathname, rawUrl, now);
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const rawBody = await readRequestBody(req);
      const built = handleExchange({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        rawBody,
      });
      res.writeHead(built.status, built.headers);
      res.end(built.bodyBuffer);
    })();
  });

  let isListening = false;
  await new Promise<void>((resolve) => {
    const onError = () => {
      resolve();
    };
    server.once('error', onError);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError);
      isListening = true;
      resolve();
    });
  });

  const getIsListening = () => isListening;
  const address = getIsListening() ? server.address() : null;
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const baseUrl = port > 0 ? `http://127.0.0.1:${port}` : '';

  const stopListening = async (): Promise<void> => {
    if (!isListening) {
      return;
    }
    isListening = false;
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  };

  return {
    baseUrl,
    apiPrefix,
    createSession: (opts = {}) => {
      const userId = nextUserId;
      nextUserId += 1;
      const verified = opts.verified ?? true;
      const plan = opts.plan ?? 'FREE';
      const token = `contract_tok_${userId}_${createId()}`;
      userPlans.set(userId, plan);
      sessions.set(token, { userId, token, verified, plan });
      return {
        userId,
        cookie: `access_token=${token}`,
        verified,
      };
    },
    dispatchInProcess: (input) => {
      const built = handleExchange({
        method: input.method,
        url: input.url,
        headers: input.headers,
        rawBody: input.body ?? Buffer.alloc(0),
      });
      return {
        status: built.status,
        headers: built.headers,
        rawBody: built.rawBody,
      };
    },
    stopListening,
    controls: {
      setQuotaUsed: (userId, used) => {
        for (let i = aiRuns.length - 1; i >= 0; i -= 1) {
          if (aiRuns[i]?.userId === userId) {
            aiRuns.splice(i, 1);
          }
        }
        const now = getNow();
        for (let i = 0; i < used; i += 1) {
          aiRuns.push({
            id: nextAiRunId,
            userId,
            kind: 'RESUME_EXTRACTION',
            status: 'SUCCEEDED',
            createdAt: now,
            settledAt: now,
          });
          nextAiRunId += 1;
        }
      },
      setPlan: (userId, plan) => {
        userPlans.set(userId, plan);
        for (const sess of sessions.values()) {
          if (sess.userId === userId) {
            sess.plan = plan;
          }
        }
      },
      injectWorkerError: (error, options = {}) => {
        if (error === null) {
          injectedWorkerError = null;
          return;
        }
        injectedWorkerError = {
          error,
          remainingFailures: options.attemptsBeforeSuccess ?? 1,
        };
      },
      setRawLlmOverride: (raw) => {
        rawLlmOverride = raw;
      },
      advanceClockMs: (ms) => {
        clockOffsetMs += ms;
      },
      runExpiredDraftCleanup: () => {
        const now = getNow();
        let deleted = 0;
        for (const [id, draft] of drafts.entries()) {
          if (draft.expiresAt.getTime() <= now.getTime()) {
            drafts.delete(id);
            deleted += 1;
          }
        }
        return deleted;
      },
      getInternalState: () => ({
        s3Keys: Array.from(s3Objects.keys()),
        aiRuns: aiRuns.map((run) => ({ ...run })),
        drafts: Array.from(drafts.values()).map((d) => ({ ...d })),
        resumes: Array.from(resumes.values()).map((r) => ({ ...r })),
        autoAnalyseResumeIds: [...autoAnalyseResumeIds],
        clockOffsetMs,
      }),
    },
    close: async () => {
      for (const timer of pendingTimers) {
        clearTimeout(timer);
      }
      pendingTimers.clear();
      await stopListening();
    },
  };
}
