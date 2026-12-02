import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

import { DEFAULT_SAMPLE_RESUMES_DIR } from './config';
import {
  type ICreateResumeDraftInput,
  type IRawLlmResumeExtraction,
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_RESUME_FILE_BYTES,
} from './contracts';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((value & 1) !== 0) {
        value = (value >>> 1) ^ 0xedb88320;
      } else {
        value = value >>> 1;
      }
    }
    table[i] = value >>> 0;
  }
  return table;
})();

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    const lookup = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = (crc >>> 8) ^ lookup;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface IPdfLinkSpec {
  page?: number;
  uri: string;
  rect?: [number, number, number, number];
}

export interface IPdfFixtureOptions {
  pages?: number;
  textPerPage?: string[] | 'dense' | 'sparse' | 'empty';
  twoColumn?: boolean;
  links?: IPdfLinkSpec[];
  encrypted?: boolean;
  version?: string;
  corrupt?: boolean;
}

function escapePdfLiteral(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildPageStreamLines(
  pageIndex: number,
  textPerPage: IPdfFixtureOptions['textPerPage'],
  twoColumn: boolean,
): string {
  if (textPerPage === 'empty') {
    return '';
  }

  if (textPerPage === 'sparse') {
    return `BT /F1 11 Tf 72 720 Td (${escapePdfLiteral(`Scan p${pageIndex + 1}`)}) Tj ET`;
  }

  if (Array.isArray(textPerPage)) {
    const raw = textPerPage[pageIndex] ?? '';
    if (raw.length === 0) {
      return '';
    }
    const lines = raw.split('\n');
    const ops: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const y = 740 - i * 16;
      const x = twoColumn && i % 2 === 0 ? 36 : twoColumn ? 240 : 54;
      ops.push(`BT /F1 10 Tf ${x} ${y} Td (${escapePdfLiteral(lines[i] ?? '')}) Tj ET`);
    }
    return ops.join('\n');
  }

  if (twoColumn) {
    const leftLines = [
      'Avery Lin - Staff Software Engineer',
      'San Francisco CA | avery@example.com',
      'SKILLS: TypeScript, NestJS, React, PostgreSQL',
      'LANGUAGES: English (Native), Mandarin (Fluent)',
      'CERTIFICATIONS: AWS Solutions Architect',
    ];
    const rightLines = [
      `EXPERIENCE - Page ${pageIndex + 1}`,
      'Staff Engineer at Horizon Cloud (2022 - Present)',
      'Led distributed document ingestion pipeline processing millions of resumes',
      'Senior Engineer at Northstar Labs (2019 - 2022)',
      'EDUCATION: B.S. Computer Science UC Berkeley 2019',
    ];
    const ops: string[] = [];
    for (let i = 0; i < leftLines.length; i += 1) {
      const y = 730 - i * 20;
      ops.push(`BT /F1 10 Tf 36 ${y} Td (${escapePdfLiteral(leftLines[i] ?? '')}) Tj ET`);
    }
    for (let i = 0; i < rightLines.length; i += 1) {
      const y = 730 - i * 20;
      ops.push(`BT /F1 10 Tf 240 ${y} Td (${escapePdfLiteral(rightLines[i] ?? '')}) Tj ET`);
    }
    return ops.join('\n');
  }

  const defaultLines = [
    `Jordan Taylor - Senior Full Stack Engineer (Page ${pageIndex + 1})`,
    'Email: jordan.taylor@example.com | Phone: +1-415-555-0192',
    'Experience: Principal Engineer at Vertex Systems from Jan 2021 to Present',
    'Built reliable resume extraction pipelines using TypeScript, Node.js, and Postgres',
  ];
  return defaultLines
    .map((line, i) => `BT /F1 11 Tf 54 ${740 - i * 20} Td (${escapePdfLiteral(line)}) Tj ET`)
    .join('\n');
}

export function buildPdfFixture(opts: IPdfFixtureOptions = {}): Buffer {
  if (opts.corrupt) {
    return Buffer.from(
      '%PDF-1.5\n%corrupt-truncated-stream\n1 0 obj\n<< /Type /Catalog /Pages 99 0 R',
      'utf8',
    );
  }

  const version = opts.version ?? '1.4';
  const pageCount = opts.pages ?? 1;
  const twoColumn = opts.twoColumn ?? false;
  const links = opts.links ?? [];

  const objects: { id: number; body: string }[] = [];
  let nextId = 4;

  const pageIds: number[] = [];
  const pageEntries: { pageId: number; contentId: number; annotIds: number[] }[] = [];

  for (let p = 0; p < pageCount; p += 1) {
    const pageId = nextId;
    nextId += 1;
    const contentId = nextId;
    nextId += 1;
    pageIds.push(pageId);

    const pageLinks = links.filter((link) => (link.page ?? 0) === p);
    const annotIds: number[] = [];

    for (const link of pageLinks) {
      const annotId = nextId;
      nextId += 1;
      annotIds.push(annotId);
      const rect = link.rect ?? [54, 680, 220, 700];
      objects.push({
        id: annotId,
        body: `<< /Type /Annot /Subtype /Link /Rect [${rect.join(' ')}] /Border [0 0 0] /A << /S /URI /URI (${escapePdfLiteral(link.uri)}) >> >>`,
      });
    }

    const streamData = buildPageStreamLines(p, opts.textPerPage ?? 'dense', twoColumn);
    const streamBytes = Buffer.byteLength(streamData, 'utf8');
    objects.push({
      id: contentId,
      body: `<< /Length ${streamBytes} >>\nstream\n${streamData}\nendstream`,
    });

    const annotsField =
      annotIds.length > 0 ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(' ')}]` : '';
    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R${annotsField} >>`,
    });

    pageEntries.push({ pageId, contentId, annotIds });
  }

  let encryptId: number | null = null;
  if (opts.encrypted) {
    encryptId = nextId;
    nextId += 1;
    objects.push({
      id: encryptId,
      body: '<< /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O (ownerhash00000000000000000000000) /U (userhash000000000000000000000000) >>',
    });
  }

  objects.push({ id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' });
  objects.push({
    id: 2,
    body: `<< /Type /Pages /Count ${pageCount} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`,
  });
  objects.push({
    id: 3,
    body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  });

  objects.sort((a, b) => a.id - b.id);

  const chunks: Buffer[] = [Buffer.from(`%PDF-${version}\n%\x80\x81\x82\x83\n`, 'latin1')];
  const offsets: number[] = [0];
  let currentOffset = chunks[0]?.length ?? 0;

  for (const obj of objects) {
    offsets[obj.id] = currentOffset;
    const serialized = `${obj.id} 0 obj\n${obj.body}\nendobj\n`;
    const buf = Buffer.from(serialized, 'latin1');
    chunks.push(buf);
    currentOffset += buf.length;
  }

  const xrefOffset = currentOffset;
  const totalObjects = objects.length + 1;
  const xrefLines = [`xref\n0 ${totalObjects}\n0000000000 65535 f \n`];
  for (let id = 1; id < totalObjects; id += 1) {
    const offset = offsets[id] ?? 0;
    xrefLines.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  }

  const encryptTrailer = encryptId !== null ? ` /Encrypt ${encryptId} 0 R` : '';
  const trailer = `trailer\n<< /Size ${totalObjects} /Root 1 0 R${encryptTrailer} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'latin1'));

  return Buffer.concat(chunks);
}

export function validSinglePagePdf(): Buffer {
  return buildPdfFixture({
    pages: 1,
    textPerPage: 'dense',
    links: [
      { page: 0, uri: 'mailto:jordan.taylor@example.com' },
      { page: 0, uri: 'https://github.com/jordantaylor' },
      { page: 0, uri: 'https://jordantaylor.dev' },
    ],
  });
}

export function validFivePagePdf(): Buffer {
  return buildPdfFixture({
    pages: 5,
    textPerPage: 'dense',
    links: [
      { page: 0, uri: 'https://github.com/senior-engineer' },
      { page: 4, uri: 'https://linkedin.com/in/senior-engineer' },
    ],
  });
}

export function sixPagePdf(): Buffer {
  return buildPdfFixture({
    pages: 6,
    textPerPage: 'dense',
  });
}

export function zeroPagePdf(): Buffer {
  return buildPdfFixture({
    pages: 0,
    textPerPage: 'empty',
  });
}

export function scannedImageOnlyPdf(): Buffer {
  return buildPdfFixture({
    pages: 1,
    textPerPage: 'sparse',
  });
}

export function twoColumnLinkedInPdf(): Buffer {
  return buildPdfFixture({
    pages: 2,
    twoColumn: true,
    links: [
      { page: 0, uri: 'https://www.linkedin.com/in/avery-lin-staff', rect: [36, 650, 140, 665] },
      { page: 0, uri: 'https://github.com/averylin', rect: [36, 630, 140, 645] },
      { page: 0, uri: 'mailto:avery@example.com', rect: [36, 610, 140, 625] },
      { page: 1, uri: 'https://averylin.io/publications', rect: [240, 650, 380, 665] },
    ],
  });
}

export function encryptedPdf(): Buffer {
  return buildPdfFixture({
    pages: 1,
    textPerPage: 'dense',
    encrypted: true,
  });
}

export function corruptPdf(): Buffer {
  return buildPdfFixture({ corrupt: true });
}

export function disguisedTextAsPdf(): Buffer {
  return Buffer.from(
    'This is plain UTF-8 text pretending to be a resume.pdf without PDF magic bytes.',
    'utf8',
  );
}

export function oversizePdfBuffer(sizeBytes: number = MAX_RESUME_FILE_BYTES + 1): Buffer {
  const base = validSinglePagePdf();
  if (base.length >= sizeBytes) {
    return base;
  }
  const padding = Buffer.alloc(sizeBytes - base.length, 0x20);
  return Buffer.concat([base, padding]);
}

export interface IZipEntryInput {
  name: string;
  data: Buffer;
  spoofUncompressedSize?: number;
  compress?: boolean;
}

export function buildZipBuffer(entries: IZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const useCompression = entry.compress !== false;
    const compressedData = useCompression ? zlib.deflateRawSync(entry.data) : entry.data;
    const compressionMethod = useCompression ? 8 : 0;
    const entryCrc = crc32(entry.data);
    const uncompressedSize = (entry.spoofUncompressedSize ?? entry.data.length) >>> 0;
    const compressedSize = compressedData.length >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(entryCrc, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(compressionMethod, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(entryCrc, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset >>> 0, 42);

    localParts.push(localHeader, nameBuf, compressedData);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

export interface IDocxLinkInput {
  id?: string;
  target: string;
  external?: boolean;
}

export interface IDocxFixtureOptions {
  bodyParagraphs?: string[];
  headers?: string[];
  footers?: string[];
  documentLinks?: IDocxLinkInput[];
  headerLinks?: IDocxLinkInput[];
  footerLinks?: IDocxLinkInput[];
  includeDocumentXml?: boolean;
  spoofUncompressedBytes?: number;
  inflateOverBytes?: number;
  corrupt?: boolean;
}

function buildWordProcessingXml(rootTag: 'document' | 'hdr' | 'ftr', paragraphs: string[]): Buffer {
  const paragraphXml = paragraphs
    .map((text) => `<w:p><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p>`)
    .join('');

  if (rootTag === 'document') {
    return Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphXml}</w:body></w:document>`,
      'utf8',
    );
  }

  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${rootTag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${paragraphXml}</w:${rootTag}>`,
    'utf8',
  );
}

function buildRelsXml(links: IDocxLinkInput[]): Buffer {
  const rels = links
    .map((link, idx) => {
      const relId = link.id ?? `rId${idx + 1}`;
      const mode = link.external === false ? '' : ' TargetMode="External"';
      return `<Relationship Id="${escapeXml(relId)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.target)}"${mode}/>`;
    })
    .join('');

  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
    'utf8',
  );
}

export function buildDocxFixture(opts: IDocxFixtureOptions = {}): Buffer {
  if (opts.corrupt) {
    return Buffer.from('PK\x03\x04corrupt-zip-without-central-directory', 'latin1');
  }

  const entries: IZipEntryInput[] = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
        'utf8',
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        'utf8',
      ),
    },
  ];

  if (opts.includeDocumentXml !== false) {
    const paragraphs = opts.bodyParagraphs ?? [
      'Morgan Patel - Senior Backend Engineer',
      'Built high-throughput NestJS and PostgreSQL services from 2021 to Present',
      'Skills: TypeScript, Node.js, PostgreSQL, Redis, Docker',
    ];
    let docData = buildWordProcessingXml('document', paragraphs);
    if (opts.inflateOverBytes !== undefined && opts.inflateOverBytes > docData.length) {
      const fillSize = opts.inflateOverBytes - docData.length;
      docData = Buffer.concat([docData, Buffer.alloc(fillSize, 0x20)]);
    }
    entries.push({
      name: 'word/document.xml',
      data: docData,
      spoofUncompressedSize: opts.spoofUncompressedBytes,
    });
  }

  const headers = opts.headers ?? [];
  headers.forEach((headerText, idx) => {
    entries.push({
      name: `word/header${idx + 1}.xml`,
      data: buildWordProcessingXml('hdr', [headerText]),
    });
  });

  const footers = opts.footers ?? [];
  footers.forEach((footerText, idx) => {
    entries.push({
      name: `word/footer${idx + 1}.xml`,
      data: buildWordProcessingXml('ftr', [footerText]),
    });
  });

  if (opts.documentLinks && opts.documentLinks.length > 0) {
    entries.push({
      name: 'word/_rels/document.xml.rels',
      data: buildRelsXml(opts.documentLinks),
    });
  }

  if (opts.headerLinks && opts.headerLinks.length > 0) {
    entries.push({
      name: 'word/_rels/header1.xml.rels',
      data: buildRelsXml(opts.headerLinks),
    });
  }

  if (opts.footerLinks && opts.footerLinks.length > 0) {
    entries.push({
      name: 'word/_rels/footer1.xml.rels',
      data: buildRelsXml(opts.footerLinks),
    });
  }

  return buildZipBuffer(entries);
}

export function validDocxWithHeadersAndLinks(): Buffer {
  return buildDocxFixture({
    headers: ['Morgan Patel | morgan.patel@example.com | +1 (415) 555-0188'],
    footers: ['Portfolio & Open Source Work — Page 1'],
    bodyParagraphs: [
      'EXPERIENCE: Staff Platform Engineer at CloudScale Inc (Mar 2021 - Present)',
      'PROJECTS: Distributed Queue Inspector using TypeScript, BullMQ, Redis',
      'EDUCATION: M.S. Software Engineering, Stanford University, May 2019',
    ],
    documentLinks: [
      { target: 'https://github.com/morganpatel' },
      { target: 'http://morganpatel.example.com' },
      { target: 'javascript:alert(1)' },
    ],
    headerLinks: [
      { target: 'mailto:morgan.patel@example.com' },
      { target: 'https://www.linkedin.com/in/morganpatel' },
    ],
  });
}

export function docxMissingDocumentXml(): Buffer {
  return buildDocxFixture({
    includeDocumentXml: false,
    headers: ['Header without word/document.xml'],
  });
}

export function zipBombDocxOver25Mb(mode: 'inflated' | 'declared' = 'inflated'): Buffer {
  const overCapBytes = MAX_DOCX_UNCOMPRESSED_BYTES + 1024 * 1024;
  if (mode === 'declared') {
    return buildDocxFixture({
      spoofUncompressedBytes: overCapBytes,
    });
  }
  return buildDocxFixture({
    inflateOverBytes: overCapBytes,
  });
}

export function corruptZipDocx(): Buffer {
  return buildDocxFixture({ corrupt: true });
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length >>> 0, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

export function buildPngFixture(opts: { width?: number; height?: number } = {}): Buffer {
  const width = opts.width ?? 2;
  const height = opts.height ?? 2;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(2, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const stride = 1 + width * 3;
  const rawScanlines = Buffer.alloc(stride * height, 0xff);
  for (let row = 0; row < height; row += 1) {
    rawScanlines[row * stride] = 0;
  }
  const idat = zlib.deflateSync(rawScanlines);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function buildJpegFixture(opts: { comment?: string } = {}): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01,
    0x00, 0x00,
  ]);
  const parts: Buffer[] = [soi, app0];

  if (opts.comment) {
    const commentBytes = Buffer.from(opts.comment, 'utf8');
    const comHeader = Buffer.alloc(4);
    comHeader.writeUInt8(0xff, 0);
    comHeader.writeUInt8(0xfe, 1);
    comHeader.writeUInt16BE(commentBytes.length + 2, 2);
    parts.push(comHeader, commentBytes);
  }

  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
  ]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f]);
  const eoi = Buffer.from([0xff, 0xd9]);

  parts.push(sof0, sos, eoi);
  return Buffer.concat(parts);
}

export type SpoofedFixtureKind =
  | 'png-as-pdf'
  | 'jpeg-as-docx'
  | 'text-as-pdf'
  | 'text-as-docx'
  | 'exe-as-pdf'
  | 'empty';

export function buildSpoofedFixture(kind: SpoofedFixtureKind): Buffer {
  switch (kind) {
    case 'png-as-pdf':
      return buildPngFixture();
    case 'jpeg-as-docx':
      return buildJpegFixture();
    case 'text-as-pdf':
      return disguisedTextAsPdf();
    case 'text-as-docx':
      return Buffer.from('Plain text pretending to be a DOCX archive.', 'utf8');
    case 'exe-as-pdf':
      return Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    case 'empty':
      return Buffer.alloc(0);
  }
}

export function buildOversizeFileFixture(
  mime: 'pdf' | 'docx' | 'png' | 'jpeg' = 'pdf',
  sizeBytes: number = MAX_RESUME_FILE_BYTES + 1,
): Buffer {
  let base: Buffer;
  switch (mime) {
    case 'pdf':
      base = validSinglePagePdf();
      break;
    case 'docx':
      base = validDocxWithHeadersAndLinks();
      break;
    case 'png':
      base = buildPngFixture();
      break;
    case 'jpeg':
      base = buildJpegFixture();
      break;
  }

  if (base.length >= sizeBytes) {
    return base.subarray(0, sizeBytes);
  }
  const padding = Buffer.alloc(sizeBytes - base.length, 0x41);
  return Buffer.concat([base, padding]);
}

export interface ISampleResumeFixture {
  filename: string;
  path: string;
  bytes: number;
  buffer: Buffer;
  magicHex: string;
}

export interface ISampleResumesResult {
  available: boolean;
  dir: string;
  reason?: string;
  files: ISampleResumeFixture[];
}

function nonEmptyTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function loadRealSampleResumes(dir?: string): ISampleResumesResult {
  const targetDir =
    nonEmptyTrimmed(dir) ??
    nonEmptyTrimmed(process.env.E2E_SAMPLE_RESUMES_DIR) ??
    DEFAULT_SAMPLE_RESUMES_DIR;

  try {
    fs.accessSync(targetDir, fs.constants.R_OK);
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    const files: ISampleResumeFixture[] = [];

    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const fullPath = path.join(targetDir, entry.name);
      const buffer = fs.readFileSync(fullPath);
      files.push({
        filename: entry.name,
        path: fullPath,
        bytes: buffer.length,
        buffer,
        magicHex: buffer.subarray(0, 8).toString('hex'),
      });
    }

    files.sort((a, b) => a.filename.localeCompare(b.filename));

    if (files.length === 0) {
      return {
        available: false,
        dir: targetDir,
        reason: 'Directory contains no readable resume files',
        files: [],
      };
    }

    return {
      available: true,
      dir: targetDir,
      files,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      available: false,
      dir: targetDir,
      reason: message,
      files: [],
    };
  }
}

export interface IValidResumeInput {
  name: string;
  json: {
    personalInfo: {
      name: string;
      email: string;
      github?: string;
      portfolio?: string;
      phone?: string;
    };
    skills?: { category: string; skills: string }[];
    experience?: {
      title: string;
      company: string;
      location?: string;
      startDate: string;
      endDate?: string;
      isCurrentRole: boolean;
      highlights: string;
    }[];
    projects?: {
      title: string;
      url?: string;
      highlights: string;
      technologies: string;
    }[];
    education?: {
      institution: string;
      degree: string;
      field: string;
      graduationDate: string;
      specialRemark?: string;
    }[];
    summary?: string;
  };
}

export function buildValidResumeInput(
  overrides: Partial<IValidResumeInput> = {},
): IValidResumeInput {
  return {
    name: overrides.name ?? 'Senior Platform Engineer Resume',
    json: overrides.json ?? {
      personalInfo: {
        name: 'Jordan Taylor',
        email: 'jordan.taylor@example.com',
        github: 'https://github.com/jordantaylor',
        portfolio: 'https://jordantaylor.dev',
        phone: '+1-415-555-0192',
      },
      summary: 'Staff backend engineer specializing in distributed Node.js and Postgres systems.',
      skills: [
        {
          category: 'Languages',
          skills: 'TypeScript, JavaScript, SQL',
        },
        {
          category: 'Infrastructure',
          skills: 'NestJS, BullMQ, PostgreSQL, Redis',
        },
      ],
      experience: [
        {
          title: 'Principal Software Engineer',
          company: 'Vertex Systems',
          location: 'San Francisco, CA',
          startDate: '2021-01-15',
          isCurrentRole: true,
          highlights: 'Architected automated resume ingestion and normalization pipeline.',
        },
      ],
      projects: [
        {
          title: 'Michikan Extraction Engine',
          url: 'https://github.com/jordantaylor/michikan',
          highlights: 'Built deterministic normalizer with zero-drop overflow routing.',
          technologies: 'TypeScript, NestJS, Zod',
        },
      ],
      education: [
        {
          institution: 'University of California, Berkeley',
          degree: 'B.S.',
          field: 'Computer Science',
          graduationDate: '2018-05-15',
          specialRemark: 'Magna Cum Laude',
        },
      ],
    },
  };
}

export function buildPartialDraftInput(
  overrides: Partial<ICreateResumeDraftInput> = {},
): ICreateResumeDraftInput {
  return {
    name: overrides.name ?? 'Untitled',
    json: overrides.json ?? {
      personalInfo: {
        name: 'Jordan Taylor',
      },
      summary: 'Initial draft summary',
    },
  };
}

export function buildRawLlmFixture(
  overrides: Partial<IRawLlmResumeExtraction> = {},
): IRawLlmResumeExtraction {
  return {
    suggestedDocumentName: overrides.suggestedDocumentName ?? 'Jordan Taylor Resume',
    personalInfo: overrides.personalInfo ?? {
      name: 'Jordan Taylor',
      email: 'jordan.taylor@example.com',
      github: 'github.com/jordantaylor',
      portfolio: 'https://jordantaylor.dev',
      phone: '+1-415-555-0192 ext 402',
    },
    summary: overrides.summary ?? 'Experienced backend engineer building reliable services.',
    skills: overrides.skills ?? [
      {
        category: 'Backend',
        skills: 'TypeScript, NestJS, PostgreSQL',
      },
    ],
    experience: overrides.experience ?? [
      {
        title: 'Senior Software Engineer',
        company: 'Vertex Systems',
        location: 'San Francisco, CA',
        startDateRaw: 'Sep 2021',
        endDateRaw: 'Present',
        highlights: [
          '• Designed resilient BullMQ job orchestration',
          '- Reduced extraction latency by 45%',
        ],
      },
    ],
    projects: overrides.projects ?? [
      {
        title: 'Resume Parser',
        url: 'https://github.com/jordantaylor/parser',
        technologies: 'TypeScript, Zod, Node.js',
        highlights: ['* Processed PDF and DOCX resumes safely'],
      },
    ],
    education: overrides.education ?? [
      {
        institution: 'UC Berkeley',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDateRaw: 'May 2018',
        specialRemark: 'Honors',
      },
    ],
    unclassifiedSections: overrides.unclassifiedSections ?? [
      {
        title: 'Certifications',
        category: 'certifications',
        rawText: 'AWS Certified Solutions Architect - Associate',
      },
    ],
  };
}
