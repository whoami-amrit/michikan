import JSZip from 'jszip';
import mammoth from 'mammoth';

import { extractDocxContent, validateDocxBuffer } from './docx-extractor';
import { InvalidResumeFileError, MAX_DOCX_UNCOMPRESSED_BYTES } from './file-validator';

interface IDocxFixtureOptions {
  includeDocumentXml?: boolean;
  documentXml?: string;
  bodyParagraphs?: string[];
  headers?: Record<string, string>;
  footers?: Record<string, string>;
  rels?: Record<string, string>;
  extraEntries?: Record<string, Buffer | string>;
  compression?: 'STORE' | 'DEFLATE';
  directoryEntries?: string[];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildDocumentXml(paragraphs: string[]): string {
  const body = paragraphs
    .map((text) => `<w:p><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p>`)
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body>` +
    '</w:document>'
  );
}

interface IRelationshipInput {
  id?: string;
  target: string;
  targetMode?: string;
  type?: string;
  rawTarget?: boolean;
}

function buildRelsXml(relationships: IRelationshipInput[]): string {
  const items = relationships
    .map((rel, index) => {
      const id = rel.id ?? `rId${index + 1}`;
      const type =
        rel.type ?? 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
      const targetModeAttr =
        rel.targetMode === undefined ? '' : ` TargetMode="${escapeXml(rel.targetMode)}"`;
      const encodedTarget = rel.rawTarget ? rel.target : escapeXml(rel.target);
      return `<Relationship Id="${escapeXml(id)}" Type="${escapeXml(type)}" Target="${encodedTarget}"${targetModeAttr}/>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `${items}</Relationships>`
  );
}

async function buildDocxFixture(options: IDocxFixtureOptions = {}): Promise<Buffer> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );

  for (const dirPath of options.directoryEntries ?? []) {
    zip.folder(dirPath);
  }

  if (options.includeDocumentXml !== false) {
    const docXml =
      options.documentXml ??
      buildDocumentXml(
        options.bodyParagraphs ?? ['Alex Rivera - Staff Engineer', 'Built scalable NestJS APIs'],
      );
    zip.file('word/document.xml', docXml);
  }

  for (const [name, xml] of Object.entries(options.headers ?? {})) {
    zip.file(`word/${name}`, xml);
  }

  for (const [name, xml] of Object.entries(options.footers ?? {})) {
    zip.file(`word/${name}`, xml);
  }

  for (const [name, xml] of Object.entries(options.rels ?? {})) {
    zip.file(`word/_rels/${name}`, xml);
  }

  for (const [name, content] of Object.entries(options.extraEntries ?? {})) {
    zip.file(name, content);
  }

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: options.compression ?? 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}

function patchZipDeclaredSizes(zipBuffer: Buffer, sizeOverrides: Record<string, number>): Buffer {
  const patched = Buffer.from(zipBuffer);

  let eocdOffset = -1;
  for (let i = patched.length - 22; i >= 0; i -= 1) {
    if (patched.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Could not find ZIP end of central directory');
  }

  const totalEntries = patched.readUInt16LE(eocdOffset + 10);
  let cursor = patched.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i += 1) {
    if (patched.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Invalid central directory header at offset ${String(cursor)}`);
    }

    const nameLength = patched.readUInt16LE(cursor + 28);
    const extraLength = patched.readUInt16LE(cursor + 30);
    const commentLength = patched.readUInt16LE(cursor + 32);
    const localHeaderOffset = patched.readUInt32LE(cursor + 42);
    const entryName = patched.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');

    if (Object.hasOwn(sizeOverrides, entryName)) {
      const overrideSize = sizeOverrides[entryName];
      patched.writeUInt32LE(overrideSize >>> 0, cursor + 24);
      if (patched.readUInt32LE(localHeaderOffset) === 0x04034b50) {
        patched.writeUInt32LE(overrideSize >>> 0, localHeaderOffset + 22);
      }
    }

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return patched;
}

describe('docx-extractor', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('validateDocxBuffer', () => {
    it('accepts a valid DOCX buffer', async () => {
      const buffer = await buildDocxFixture();
      await expect(validateDocxBuffer(buffer)).resolves.toBeUndefined();
    });

    it('rejects empty, non-ZIP, and corrupt ZIP buffers with InvalidResumeFileError', async () => {
      await expect(validateDocxBuffer(Buffer.alloc(0))).rejects.toThrow(InvalidResumeFileError);
      await expect(validateDocxBuffer(Buffer.from('plain text resume'))).rejects.toThrow(
        InvalidResumeFileError,
      );
      await expect(validateDocxBuffer(Buffer.from('%PDF-1.7\n%%EOF'))).rejects.toThrow(
        InvalidResumeFileError,
      );
      await expect(
        validateDocxBuffer(Buffer.from('PK\x03\x04truncated-corrupt-zip', 'latin1')),
      ).rejects.toThrow(InvalidResumeFileError);
    });

    it('rejects valid ZIP archives missing word/document.xml', async () => {
      const noDocBuffer = await buildDocxFixture({
        includeDocumentXml: false,
        headers: { 'header1.xml': '<w:hdr><w:p><w:r><w:t>Header</w:t></w:r></w:p></w:hdr>' },
      });

      await expect(validateDocxBuffer(noDocBuffer)).rejects.toThrow(
        'Invalid DOCX: missing word/document.xml',
      );
      await expect(validateDocxBuffer(noDocBuffer)).rejects.toThrow(InvalidResumeFileError);

      const dirInsteadOfFileBuffer = await buildDocxFixture({
        includeDocumentXml: false,
        directoryEntries: ['word/document.xml'],
      });
      await expect(validateDocxBuffer(dirInsteadOfFileBuffer)).rejects.toThrow(
        'Invalid DOCX: missing word/document.xml',
      );
    });

    it('rejects DOCX archives whose declared uncompressed size exceeds 25 MB before inflating', async () => {
      const baseDocx = await buildDocxFixture({
        extraEntries: { 'word/media/blob.bin': Buffer.from('small payload') },
      });

      const singleOverCap = patchZipDeclaredSizes(baseDocx, {
        'word/document.xml': MAX_DOCX_UNCOMPRESSED_BYTES + 1,
      });
      await expect(validateDocxBuffer(singleOverCap)).rejects.toThrow(InvalidResumeFileError);
      await expect(validateDocxBuffer(singleOverCap)).rejects.toThrow(
        `DOCX uncompressed size exceeds ${MAX_DOCX_UNCOMPRESSED_BYTES} bytes limit`,
      );

      const splitOverCap = patchZipDeclaredSizes(baseDocx, {
        'word/document.xml': 13 * 1024 * 1024,
        'word/media/blob.bin': 13 * 1024 * 1024,
      });
      await expect(validateDocxBuffer(splitOverCap)).rejects.toThrow(
        `DOCX uncompressed size exceeds ${MAX_DOCX_UNCOMPRESSED_BYTES} bytes limit`,
      );
    });

    it('rejects spoofed ZIP headers whose actual inflated bytes exceed 25 MB', async () => {
      const overCapPayload = Buffer.alloc(MAX_DOCX_UNCOMPRESSED_BYTES + 64 * 1024, 0x20);
      const bigZip = await buildDocxFixture({
        extraEntries: { 'word/bomb.bin': overCapPayload },
      });
      const spoofedBomb = patchZipDeclaredSizes(bigZip, { 'word/bomb.bin': 128 });

      await expect(validateDocxBuffer(spoofedBomb)).rejects.toThrow(InvalidResumeFileError);
      await expect(validateDocxBuffer(spoofedBomb)).rejects.toThrow(
        `DOCX uncompressed size exceeds ${MAX_DOCX_UNCOMPRESSED_BYTES} bytes limit`,
      );
    });

    it('rejects spoofed headers when cumulative inflated bytes across multiple entries exceed 25 MB', async () => {
      const thirteenMb = Buffer.alloc(13 * 1024 * 1024, 0x20);
      const multiEntryZip = await buildDocxFixture({
        extraEntries: {
          'word/part1.bin': thirteenMb,
          'word/part2.bin': thirteenMb,
        },
      });
      const spoofedSecondEntry = patchZipDeclaredSizes(multiEntryZip, {
        'word/part2.bin': 64,
      });

      await expect(validateDocxBuffer(spoofedSecondEntry)).rejects.toThrow(
        `DOCX uncompressed size exceeds ${MAX_DOCX_UNCOMPRESSED_BYTES} bytes limit`,
      );
    });

    it('rejects archives with mismatched or corrupt compressed entry streams', async () => {
      const baseDocx = await buildDocxFixture({
        extraEntries: { 'word/media/blob.bin': Buffer.from('exact 21 bytes payload') },
      });
      const mismatchedDeclared = patchZipDeclaredSizes(baseDocx, {
        'word/media/blob.bin': 5,
      });

      await expect(validateDocxBuffer(mismatchedDeclared)).rejects.toThrow(
        'Invalid or corrupt DOCX archive',
      );
    });
  });

  describe('extractDocxContent', () => {
    it('runs ZIP-bomb and word/document.xml validation before calling mammoth', async () => {
      const extractSpy = jest.spyOn(mammoth, 'extractRawText');

      const missingDoc = await buildDocxFixture({ includeDocumentXml: false });
      await expect(extractDocxContent(missingDoc)).rejects.toThrow(InvalidResumeFileError);
      expect(extractSpy).not.toHaveBeenCalled();

      const base = await buildDocxFixture();
      const declaredBomb = patchZipDeclaredSizes(base, {
        'word/document.xml': MAX_DOCX_UNCOMPRESSED_BYTES + 100,
      });
      await expect(extractDocxContent(declaredBomb)).rejects.toThrow(InvalidResumeFileError);
      expect(extractSpy).not.toHaveBeenCalled();
    });

    it('maps mammoth errors to InvalidResumeFileError for corrupt document.xml', async () => {
      const corruptDocXmlBuffer = await buildDocxFixture({
        documentXml: '<w:document><w:body><unclosed></w:document>',
      });
      jest
        .spyOn(mammoth, 'extractRawText')
        .mockRejectedValueOnce(new Error('Unexpected end of XML'));

      await expect(extractDocxContent(corruptDocXmlBuffer)).rejects.toThrow(InvalidResumeFileError);
    });

    it('extracts header and footer <w:t> runs in natural filename order with breaks and XML entities', async () => {
      const docx = await buildDocxFixture({
        headers: {
          'header10.xml':
            '<w:hdr><w:p><w:r><w:t>Header Ten &#123;End&#x7D; &#x1A; &amp;lt;tag&amp;gt;</w:t></w:r></w:p></w:hdr>',
          'header2.xml':
            '<w:hdr>' +
            '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs></w:pPr>' +
            '<w:r><w:t/><w:t xml:space="preserve">R&amp;D Lead</w:t><w:tab/><w:t>San Jose, CA</w:t></w:r></w:p>' +
            '</w:hdr>',
          'header1.xml':
            '<w:hdr>' +
            '<!-- <w:p><w:r><w:t>Commented Out</w:t></w:r></w:p> -->' +
            '<w:p><w:r><w:t>Jane &quot;J&quot; Doe</w:t></w:r></w:p>' +
            '<w:p><w:r><w:t>O&apos;Connor &lt;jane@example.com&gt;</w:t><w:br/><w:t>Line Two</w:t><w:cr/><w:t>Line&#x20;Three</w:t></w:r></w:p>' +
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell Text</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
            '</w:hdr>',
        },
        footers: {
          'footer1.xml':
            '<w:ftr><w:p><w:r><w:t>Page 1 &amp; Portfolio &#x26; Resume</w:t></w:r></w:p></w:ftr>',
          'footer2.xml': '<w:ftr><w:p><w:r><w:t>Confidential</w:t></w:r></w:p></w:ftr>',
        },
        bodyParagraphs: ['Senior Engineer at Acme Corp', 'TypeScript and NestJS'],
      });

      const result = await extractDocxContent(docx);

      expect(result.text).toBe(
        [
          'Jane "J" Doe\nO\'Connor <jane@example.com>\nLine Two\nLine Three\nCell Text',
          'R&D Lead\tSan Jose, CA',
          'Header Ten {End} \u001a &lt;tag&gt;',
          'Senior Engineer at Acme Corp\n\nTypeScript and NestJS',
          'Page 1 & Portfolio & Resume',
          'Confidential',
        ].join('\n\n'),
      );
      expect(result.harvestedLinks).toEqual([]);
    });

    it('harvests, decodes, trims, filters, and deduplicates external links across .rels files', async () => {
      const docx = await buildDocxFixture({
        bodyParagraphs: ['Contact section'],
        rels: {
          'header10.xml.rels': buildRelsXml([
            { target: 'https://header10.example.com' },
            { target: 'https://github.com/janedoe' },
          ]),
          'header1.xml.rels': buildRelsXml([
            { target: '  mailto:jane@example.com  ', targetMode: 'External' },
            { target: 'HTTPS://github.com/janedoe?tab=stars&sort=asc', targetMode: 'External' },
            { target: 'javascript:alert(1)', targetMode: 'External' },
            { target: '&#106;avascript:alert(2)', targetMode: 'External', rawTarget: true },
            { target: 'https://github.com/janedoe', targetMode: 'External' },
          ]),
          'document.xml.rels': buildRelsXml([
            {
              target: 'styles.xml',
              type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles',
            },
            { target: '../media/avatar.png', targetMode: 'Internal' },
            { target: 'file:///etc/passwd', targetMode: 'External' },
            { target: 'https://github.com/janedoe', targetMode: 'External' },
            { target: 'http://portfolio.janedoe.dev', targetMode: 'External' },
            { target: 'ftp://files.example.com/cv.pdf', targetMode: 'External' },
          ]),
          'footer1.xml.rels': buildRelsXml([
            { target: 'MailTo:jane@example.com' },
            { target: 'mailto:jane@example.com' },
            { target: 'https://linkedin.com/in/janedoe' },
          ]),
        },
      });

      const result = await extractDocxContent(docx);

      expect(result.harvestedLinks).toEqual([
        'mailto:jane@example.com',
        'HTTPS://github.com/janedoe?tab=stars&sort=asc',
        'https://github.com/janedoe',
        'https://header10.example.com',
        'http://portfolio.janedoe.dev',
        'MailTo:jane@example.com',
        'https://linkedin.com/in/janedoe',
      ]);
    });

    it('omits empty header, body, and footer sections cleanly without extra blank lines', async () => {
      const bodyOnlyDocx = await buildDocxFixture({
        headers: { 'header1.xml': '<w:hdr><w:p><w:r><w:t>   </w:t></w:r></w:p></w:hdr>' },
        footers: { 'footer1.xml': '<w:ftr><w:p><w:pPr/></w:p></w:ftr>' },
        bodyParagraphs: ['Only body content here'],
      });
      const bodyOnlyResult = await extractDocxContent(bodyOnlyDocx);
      expect(bodyOnlyResult.text).toBe('Only body content here');

      const headerFooterOnlyDocx = await buildDocxFixture({
        headers: { 'header1.xml': '<w:hdr><w:p><w:r><w:t>Header Line</w:t></w:r></w:p></w:hdr>' },
        footers: { 'footer1.xml': '<w:ftr><w:p><w:r><w:t>Footer Line</w:t></w:r></w:p></w:ftr>' },
        bodyParagraphs: [],
      });
      const headerFooterOnlyResult = await extractDocxContent(headerFooterOnlyDocx);
      expect(headerFooterOnlyResult.text).toBe('Header Line\n\nFooter Line');
    });
  });
});
