import JSZip from 'jszip';
import mammoth from 'mammoth';

import { InvalidResumeFileError, MAX_DOCX_UNCOMPRESSED_BYTES } from './file-validator';

/**
 * Extracted plain-text representation and harvested external links from a DOCX archive.
 */
export interface IDocxContent {
  text: string;
  harvestedLinks: string[];
}

interface IInternalZipObjectData {
  uncompressedSize?: number;
}

interface IDestroyableReadableStream extends NodeJS.ReadableStream {
  destroy?: (error?: Error) => void;
}

interface IByteCounter {
  inflatedBytes: number;
}

const HEADER_XML_REGEX = /^word\/header[^/]*\.xml$/i;
const FOOTER_XML_REGEX = /^word\/footer[^/]*\.xml$/i;
const HEADER_RELS_REGEX = /^word\/_rels\/header[^/]*\.xml\.rels$/i;
const DOCUMENT_RELS_REGEX = /^word\/_rels\/document\.xml\.rels$/i;
const FOOTER_RELS_REGEX = /^word\/_rels\/footer[^/]*\.xml\.rels$/i;

const XML_COMMENT_REGEX = /<!--[\s\S]*?-->/g;
const XML_ENTITY_REGEX = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
const HEADER_FOOTER_TOKEN_REGEX =
  /<w:t(?:\s+[^>]*)?\/>|<w:t(?:\s+[^>]*?)?(?<!\/)>([\s\S]*?)<\/w:t>|<\/w:p(?:\s[^>]*)?>|<w:(?:br|cr)\b[^>]*>|<w:tab\s*\/>/g;
const RELATIONSHIP_TAG_REGEX = /<Relationship\b([^>]*)>/g;
const TARGET_ATTR_REGEX = /(?:^|\s)Target\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const TARGET_MODE_ATTR_REGEX = /(?:^|\s)TargetMode\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const ALLOWED_LINK_SCHEME_REGEX = /^(?:https?:|mailto:)/i;

const NAMED_XML_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

function getDeclaredUncompressedSize(entry: JSZip.JSZipObject): number {
  const data = (entry as unknown as { _data?: IInternalZipObjectData })._data;
  const size = data?.uncompressedSize ?? 0;
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
    return 0;
  }
  return size;
}

function getChunkByteLength(chunk: unknown): number {
  if (Buffer.isBuffer(chunk)) {
    return chunk.length;
  }
  if (typeof chunk === 'string') {
    return Buffer.byteLength(chunk);
  }
  if (chunk instanceof Uint8Array) {
    return chunk.byteLength;
  }
  return 0;
}

function measureStreamedEntryBytes(entry: JSZip.JSZipObject, counter: IByteCounter): Promise<void> {
  return new Promise((resolve, reject) => {
    let stream: NodeJS.ReadableStream;
    try {
      stream = entry.nodeStream('nodebuffer');
    } catch (error) {
      reject(new InvalidResumeFileError('Invalid or corrupt DOCX archive', { cause: error }));
      return;
    }

    let settled = false;

    function detachNonErrorListeners(): void {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
    }

    function onData(chunk: unknown): void {
      if (settled) {
        return;
      }

      counter.inflatedBytes += getChunkByteLength(chunk);
      if (counter.inflatedBytes <= MAX_DOCX_UNCOMPRESSED_BYTES) {
        return;
      }

      settled = true;
      detachNonErrorListeners();
      stream.pause();
      const destroyable = stream as IDestroyableReadableStream;
      if (typeof destroyable.destroy === 'function') {
        destroyable.destroy();
      }
      reject(
        new InvalidResumeFileError(
          `DOCX uncompressed size exceeds ${MAX_DOCX_UNCOMPRESSED_BYTES} bytes limit`,
        ),
      );
    }

    function onEnd(): void {
      if (settled) {
        return;
      }
      settled = true;
      detachNonErrorListeners();
      stream.removeListener('error', onError);
      resolve();
    }

    function onError(error: unknown): void {
      if (settled) {
        return;
      }
      settled = true;
      detachNonErrorListeners();
      stream.removeListener('error', onError);
      reject(new InvalidResumeFileError('Invalid or corrupt DOCX archive', { cause: error }));
    }

    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.on('error', onError);
  });
}

async function loadAndValidateDocx(buffer: Buffer): Promise<JSZip> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new InvalidResumeFileError('Invalid or corrupt DOCX archive');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new InvalidResumeFileError('Invalid or corrupt DOCX archive', { cause: error });
  }

  const documentEntry = zip.file('word/document.xml');
  if (!documentEntry || documentEntry.dir) {
    throw new InvalidResumeFileError('Invalid DOCX: missing word/document.xml');
  }

  const fileEntries = Object.values(zip.files).filter((entry) => !entry.dir);

  let declaredTotalBytes = 0;
  for (const entry of fileEntries) {
    declaredTotalBytes += getDeclaredUncompressedSize(entry);
    if (declaredTotalBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new InvalidResumeFileError(
        `DOCX uncompressed size exceeds ${MAX_DOCX_UNCOMPRESSED_BYTES} bytes limit`,
      );
    }
  }

  const counter: IByteCounter = { inflatedBytes: 0 };
  for (const entry of fileEntries) {
    await measureStreamedEntryBytes(entry, counter);
  }

  return zip;
}

function decodeXmlEntities(value: string): string {
  return value.replace(XML_ENTITY_REGEX, (fullMatch, token: string) => {
    const namedEntity = NAMED_XML_ENTITIES.get(token);
    if (namedEntity !== undefined) {
      return namedEntity;
    }

    const isHex = token.startsWith('#x');
    const codePoint = Number.parseInt(token.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    if (
      !Number.isInteger(codePoint) ||
      codePoint <= 0 ||
      codePoint > 0x10ffff ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return fullMatch;
    }

    return String.fromCodePoint(codePoint);
  });
}

function extractWordXmlText(xml: string): string {
  const sanitized = xml.replace(XML_COMMENT_REGEX, '');
  const parts: string[] = [];

  for (const match of sanitized.matchAll(HEADER_FOOTER_TOKEN_REGEX)) {
    const token = match[0];
    const runText = match[1];

    if (runText !== undefined) {
      parts.push(decodeXmlEntities(runText));
    } else if (
      token.startsWith('</w:p') ||
      token.startsWith('<w:br') ||
      token.startsWith('<w:cr')
    ) {
      parts.push('\n');
    } else if (token.startsWith('<w:tab')) {
      parts.push('\t');
    }
  }

  return parts
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]+(?=\n)/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collectRelsLinks(xml: string, seenLinks: Set<string>, harvestedLinks: string[]): void {
  const sanitized = xml.replace(XML_COMMENT_REGEX, '');

  for (const match of sanitized.matchAll(RELATIONSHIP_TAG_REGEX)) {
    const attrs = match[1] ?? '';
    const modeMatch = TARGET_MODE_ATTR_REGEX.exec(attrs);
    const targetMode = (modeMatch?.[1] ?? modeMatch?.[2])?.trim();
    if (targetMode !== undefined && targetMode.toLowerCase() !== 'external') {
      continue;
    }

    const targetMatch = TARGET_ATTR_REGEX.exec(attrs);
    const rawTarget = targetMatch?.[1] ?? targetMatch?.[2];
    if (rawTarget === undefined) {
      continue;
    }

    const decodedTarget = decodeXmlEntities(rawTarget).trim();
    if (!ALLOWED_LINK_SCHEME_REGEX.test(decodedTarget) || seenLinks.has(decodedTarget)) {
      continue;
    }

    seenLinks.add(decodedTarget);
    harvestedLinks.push(decodedTarget);
  }
}

function getMatchingSortedEntries(zip: JSZip, pattern: RegExp): JSZip.JSZipObject[] {
  return Object.values(zip.files)
    .filter((entry) => !entry.dir && pattern.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

async function extractHeaderOrFooterText(entries: readonly JSZip.JSZipObject[]): Promise<string> {
  const sections: string[] = [];

  for (const entry of entries) {
    const xml = await entry.async('string');
    const extracted = extractWordXmlText(xml);
    if (extracted.length > 0) {
      sections.push(extracted);
    }
  }

  return sections.join('\n\n');
}

async function extractHarvestedLinks(zip: JSZip): Promise<string[]> {
  const relsEntries = [
    ...getMatchingSortedEntries(zip, HEADER_RELS_REGEX),
    ...getMatchingSortedEntries(zip, DOCUMENT_RELS_REGEX),
    ...getMatchingSortedEntries(zip, FOOTER_RELS_REGEX),
  ];

  const seenLinks = new Set<string>();
  const harvestedLinks: string[] = [];

  for (const entry of relsEntries) {
    const xml = await entry.async('string');
    collectRelsLinks(xml, seenLinks, harvestedLinks);
  }

  return harvestedLinks;
}

async function extractBodyText(buffer: Buffer): Promise<string> {
  try {
    const result = await mammoth.extractRawText({ buffer });
    return result.value.trim();
  } catch (error) {
    throw new InvalidResumeFileError('Invalid or corrupt DOCX archive', { cause: error });
  }
}

/**
 * Validates that a buffer is a well-formed DOCX archive with `word/document.xml`
 * and total declared and inflated entry sizes within `MAX_DOCX_UNCOMPRESSED_BYTES`.
 */
export async function validateDocxBuffer(buffer: Buffer): Promise<void> {
  await loadAndValidateDocx(buffer);
}

/**
 * Validates a DOCX buffer, extracts header, body, and footer text sections,
 * and harvests deduplicated external hyperlinks from `.rels` XML entries.
 */
export async function extractDocxContent(buffer: Buffer): Promise<IDocxContent> {
  const zip = await loadAndValidateDocx(buffer);

  const [headerText, footerText, bodyText, harvestedLinks] = await Promise.all([
    extractHeaderOrFooterText(getMatchingSortedEntries(zip, HEADER_XML_REGEX)),
    extractHeaderOrFooterText(getMatchingSortedEntries(zip, FOOTER_XML_REGEX)),
    extractBodyText(buffer),
    extractHarvestedLinks(zip),
  ]);

  const text = [headerText, bodyText, footerText]
    .map((section) => section.trim())
    .filter((section) => section.length > 0)
    .join('\n\n');

  return { text, harvestedLinks };
}
