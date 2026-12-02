import * as zlib from 'node:zlib';

import {
  buildDocxFixture,
  buildJpegFixture,
  buildOversizeFileFixture,
  buildPartialDraftInput,
  buildPdfFixture,
  buildPngFixture,
  buildRawLlmFixture,
  buildSpoofedFixture,
  buildValidResumeInput,
  corruptPdf,
  corruptZipDocx,
  crc32,
  createE2EHarness,
  CreateResumeDraftSchema,
  disguisedTextAsPdf,
  docxMissingDocumentXml,
  DRAFT_TTL_MS,
  DraftResumeJsonSchema,
  encryptedPdf,
  expectAiUsageResponse,
  expectDraftListResponse,
  expectDraftResponse,
  expectExtractResponse,
  expectPassesCreateResumeSchema,
  expectProblemDetails,
  expectPublishedResume,
  FREE_RUN_LIMIT,
  type IE2EHarness,
  loadE2EConfig,
  loadRealSampleResumes,
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_RESUME_FILE_BYTES,
  oversizePdfBuffer,
  ResumeDraftResponseSchema,
  scannedImageOnlyPdf,
  sixPagePdf,
  twoColumnLinkedInPdf,
  UpdateResumeDraftSchema,
  validDocxWithHeadersAndLinks,
  validFivePagePdf,
  validSinglePagePdf,
  zeroPagePdf,
  zipBombDocxOver25Mb,
} from '../harness';

function parseZipEntrySummaries(
  buf: Buffer,
): { name: string; method: number; declaredSize: number; inflated: Buffer }[] {
  const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const eocdOffset = buf.lastIndexOf(eocdSig);
  expect(eocdOffset).toBeGreaterThan(-1);

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const centralOffset = buf.readUInt32LE(eocdOffset + 16);
  const results: { name: string; method: number; declaredSize: number; inflated: Buffer }[] = [];
  let cursor = centralOffset;

  for (let i = 0; i < entryCount; i += 1) {
    expect(buf.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const declaredSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);
    const inflated = method === 8 ? zlib.inflateRawSync(rawSlice) : rawSlice;
    results.push({ name, method, declaredSize, inflated });
  }

  return results;
}

describe('E2E-M1 Config, Fixtures & Dual-Mode Harness Smoke Suite', () => {
  describe('loadE2EConfig mode detection', () => {
    it('defaults to contract mode when no env overrides are provided', () => {
      const cfg = loadE2EConfig({});
      expect(cfg.mode).toBe('contract');
      expect(cfg.apiPrefix).toBe('/api/v1');
      expect(cfg.pollIntervalMs).toBeGreaterThan(0);
    });

    it('switches to live mode when E2E_MODE=live or E2E_API_URL is set', () => {
      const explicitLive = loadE2EConfig({
        E2E_MODE: 'live',
        E2E_API_URL: 'http://localhost:4000/',
      });
      expect(explicitLive.mode).toBe('live');
      expect(explicitLive.apiBaseUrl).toBe('http://localhost:4000');

      const urlInferred = loadE2EConfig({ E2E_API_URL: 'http://127.0.0.1:3001' });
      expect(urlInferred.mode).toBe('live');

      const forcedContract = loadE2EConfig({
        E2E_MODE: 'contract',
        E2E_API_URL: 'http://127.0.0.1:3001',
      });
      expect(forcedContract.mode).toBe('contract');
    });
  });

  describe('Pure-Node synthetic fixtures & sample loader', () => {
    it('builds valid 1-page, 5-page, 6-page, 0-page, scanned, 2-column, encrypted, and corrupt PDFs', () => {
      const single = validSinglePagePdf().toString('latin1');
      expect(single.startsWith('%PDF-1.4')).toBe(true);
      expect(single).toContain('/Count 1');
      expect(single).toContain('/Subtype /Link');
      expect(single).toContain('https://github.com/jordantaylor');
      expect(single).toContain('%%EOF');

      const five = validFivePagePdf().toString('latin1');
      expect(five).toContain('/Count 5');

      const six = sixPagePdf().toString('latin1');
      expect(six).toContain('/Count 6');

      const zero = zeroPagePdf().toString('latin1');
      expect(zero).toContain('/Count 0');

      const scanned = scannedImageOnlyPdf().toString('latin1');
      expect(scanned).toContain('Scan p1');

      const twoCol = twoColumnLinkedInPdf().toString('latin1');
      expect(twoCol).toContain('/Count 2');
      expect(twoCol).toContain('36 730 Td');
      expect(twoCol).toContain('240 730 Td');
      expect(twoCol).toContain('https://www.linkedin.com/in/avery-lin-staff');

      const enc = encryptedPdf().toString('latin1');
      expect(enc).toContain('/Encrypt');

      const bad = corruptPdf().toString('latin1');
      expect(bad.startsWith('%PDF-')).toBe(true);
      expect(bad).not.toContain('%%EOF');

      const disguised = disguisedTextAsPdf();
      expect(disguised.subarray(0, 5).toString('ascii')).not.toBe('%PDF-');

      const oversize = oversizePdfBuffer();
      expect(oversize.length).toBe(MAX_RESUME_FILE_BYTES + 1);
    });

    it('builds valid DOCX ZIP archives with headers, footers, rels, missing doc, and >25 MB zip-bombs', () => {
      const validDocx = validDocxWithHeadersAndLinks();
      expect(validDocx.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
      const entries = parseZipEntrySummaries(validDocx);
      const names = entries.map((e) => e.name);
      expect(names).toContain('[Content_Types].xml');
      expect(names).toContain('_rels/.rels');
      expect(names).toContain('word/document.xml');
      expect(names).toContain('word/header1.xml');
      expect(names).toContain('word/footer1.xml');
      expect(names).toContain('word/_rels/document.xml.rels');
      expect(names).toContain('word/_rels/header1.xml.rels');

      const missingDoc = parseZipEntrySummaries(docxMissingDocumentXml()).map((e) => e.name);
      expect(missingDoc).not.toContain('word/document.xml');

      const inflatedBomb = zipBombDocxOver25Mb('inflated');
      expect(inflatedBomb.length).toBeLessThan(200 * 1024);
      const bombEntries = parseZipEntrySummaries(inflatedBomb);
      const totalInflated = bombEntries.reduce((sum, item) => sum + item.inflated.length, 0);
      expect(totalInflated).toBeGreaterThan(MAX_DOCX_UNCOMPRESSED_BYTES);

      const declaredBomb = zipBombDocxOver25Mb('declared');
      const declaredEntries = parseZipEntrySummaries(declaredBomb);
      const totalDeclared = declaredEntries.reduce((sum, item) => sum + item.declaredSize, 0);
      expect(totalDeclared).toBeGreaterThan(MAX_DOCX_UNCOMPRESSED_BYTES);

      const corruptZip = corruptZipDocx();
      expect(corruptZip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
      expect(corruptZip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(-1);

      const customDocx = buildDocxFixture({
        bodyParagraphs: ['Custom Paragraph'],
        footerLinks: [{ target: 'https://example.org/footer' }],
      });
      const customNames = parseZipEntrySummaries(customDocx).map((e) => e.name);
      expect(customNames).toContain('word/_rels/footer1.xml.rels');
    });

    it('builds valid PNG, JPEG, spoofed, oversize, and structured resume fixtures', () => {
      const png = buildPngFixture({ width: 4, height: 3 });
      expect(
        png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      ).toBe(true);
      expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
      const ihdrData = png.subarray(16, 29);
      const ihdrCrcStored = png.readUInt32BE(29);
      expect(crc32(Buffer.concat([Buffer.from('IHDR', 'ascii'), ihdrData]))).toBe(ihdrCrcStored);

      const jpg = buildJpegFixture({ comment: 'resume-photo' });
      expect(jpg.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
      expect(jpg.subarray(jpg.length - 2).equals(Buffer.from([0xff, 0xd9]))).toBe(true);

      expect(buildSpoofedFixture('empty').length).toBe(0);
      expect(buildSpoofedFixture('png-as-pdf').subarray(0, 4).toString('hex')).toBe('89504e47');
      expect(buildOversizeFileFixture('png').length).toBe(MAX_RESUME_FILE_BYTES + 1);
      expect(buildPdfFixture({ pages: 2 }).toString('latin1')).toContain('/Count 2');

      const validInput = buildValidResumeInput();
      expectPassesCreateResumeSchema(validInput.name, validInput.json);
      expect(buildPartialDraftInput().name).toBe('Untitled');
      expect(buildRawLlmFixture().personalInfo.email).toBe('jordan.taylor@example.com');
    });

    it('loads real sample resumes gracefully without throwing on inaccessible paths', () => {
      const missingResult = loadRealSampleResumes('/nonexistent/path/for/e2e-samples');
      expect(missingResult.available).toBe(false);
      expect(missingResult.files).toEqual([]);
      expect(typeof missingResult.reason).toBe('string');

      const realResult = loadRealSampleResumes();
      expect(typeof realResult.available).toBe('boolean');
      expect(typeof realResult.dir).toBe('string');
      if (realResult.available) {
        expect(realResult.files.length).toBeGreaterThan(0);
        for (const file of realResult.files) {
          expect(file.bytes).toBeGreaterThan(0);
          expect(file.magicHex.startsWith('25504446')).toBe(true);
        }
      } else {
        expect(realResult.files).toEqual([]);
      }
    });
  });

  describe('Dual-mode HTTP E2E harness smoke lifecycle', () => {
    let harness: IE2EHarness | undefined;

    beforeAll(async () => {
      harness = await createE2EHarness({ mode: 'contract' });
    });

    afterAll(async () => {
      await harness?.close();
    });

    const getHarness = (): IE2EHarness => {
      if (!harness) {
        throw new Error('Harness was not initialized');
      }
      return harness;
    };

    it('enforces /api/v1 prefix, auth cookies, verification, and controller route precedence', async () => {
      const h = getHarness();
      const unauth = await h.rawRequest('get', '/resumes/drafts');
      expectProblemDetails(unauth, 401);

      const unverifiedSession = await h.createSession({ verified: false });
      const unverifiedRes = await h.listDrafts(unverifiedSession);
      expectProblemDetails(unverifiedRes, 403);

      const verifiedSession = await h.createSession({ verified: true });
      const draftsListRes = await h.listDrafts(verifiedSession);
      expect(expectDraftListResponse(draftsListRes)).toEqual([]);

      const nonNumericResumeId = await h.rawRequest('get', '/resumes/not-an-integer', {
        cookie: verifiedSession.cookie,
      });
      expectProblemDetails(nonNumericResumeId, 400);

      const outsidePrefix = await h.rawRequest('get', '/resumes/drafts', {
        cookie: verifiedSession.cookie,
        includeApiPrefix: false,
      });
      expectProblemDetails(outsidePrefix, 404);
    });

    it('supports manual draft create, patch, publish validation, and deletion', async () => {
      const h = getHarness();
      const session = await h.createSession();
      const createRes = await h.createDraft(session, buildPartialDraftInput());
      const created = expectExtractResponse(createRes, 201).draft;
      expect(created.extractionStatus).toBe('NONE');

      const invalidPublish = await h.publishDraft(session, created.id);
      expectProblemDetails(invalidPublish, 400, /Invalid data provided/);

      const stillExists = expectDraftResponse(await h.getDraft(session, created.id), 200);
      expect(stillExists.id).toBe(created.id);

      const validInput = buildValidResumeInput({ name: 'Manual Smoke Resume' });
      const patched = expectDraftResponse(
        await h.patchDraft(session, created.id, {
          name: validInput.name,
          json: validInput.json,
        }),
        200,
      );
      expect(patched.name).toBe('Manual Smoke Resume');

      const published = expectPublishedResume(await h.publishDraft(session, created.id), 201);
      expect(published.name).toBe('Manual Smoke Resume');

      const afterPublish = await h.getDraft(session, created.id);
      expectProblemDetails(afterPublish, 404);

      const tempDraft = expectExtractResponse(
        await h.createDraft(session, { name: 'To Delete' }),
        201,
      ).draft;
      const delRes = await h.deleteDraft(session, tempDraft.id);
      expect(delRes.status).toBe(204);
      expect(delRes.rawBody).toBeUndefined();
      expectProblemDetails(await h.getDraft(session, tempDraft.id), 404);
    });

    it('extracts valid PDF & DOCX through worker lifecycle, normalizes fields, cleans S3, and publishes', async () => {
      const h = getHarness();
      const session = await h.createSession();

      const pdfUpload = await h.extractDraft(session, {
        buffer: validSinglePagePdf(),
        filename: 'jordan-taylor.pdf',
        contentType: 'application/pdf',
      });
      const queuedPdf = expectExtractResponse(pdfUpload, 202).draft;
      expect(queuedPdf.extractionStatus).toBe('QUEUED');

      const settledPdf = await h.pollDraftUntilSettled(session, queuedPdf.id);
      expect(settledPdf.extractionStatus).toBe('DONE');
      expect(settledPdf.json.personalInfo?.email).toBe('jordan.taylor@example.com');
      expect(settledPdf.json.personalInfo?.github).toBe('https://github.com/jordantaylor');
      expectPassesCreateResumeSchema(settledPdf.name, settledPdf.json);

      const docxUpload = await h.extractDraft(session, {
        buffer: validDocxWithHeadersAndLinks(),
        filename: 'morgan-patel.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      const queuedDocx = expectExtractResponse(docxUpload, 202).draft;
      const settledDocx = await h.pollDraftUntilSettled(session, queuedDocx.id);
      expect(settledDocx.extractionStatus).toBe('DONE');
      expect(settledDocx.json.personalInfo?.email).toBe('morgan.patel@example.com');

      const state = h.contractControls?.getInternalState();
      expect(state?.s3Keys).toEqual([]);

      const published = expectPublishedResume(await h.publishDraft(session, settledPdf.id), 201);
      expect(published.id).toBeGreaterThan(0);
    });

    it('rejects invalid/oversize/corrupt/zip-bomb uploads fail-fast with zero quota consumed and enforces 402 quota', async () => {
      const h = getHarness();
      const session = await h.createSession();

      const oversizeRes = await h.extractDraft(session, {
        buffer: oversizePdfBuffer(),
        filename: 'huge.pdf',
        contentType: 'application/pdf',
      });
      expectProblemDetails(oversizeRes, [400, 413]);

      const sixPageRes = await h.extractDraft(session, {
        buffer: sixPagePdf(),
        filename: 'six.pdf',
        contentType: 'application/pdf',
      });
      expectProblemDetails(sixPageRes, 400);

      const encryptedRes = await h.extractDraft(session, {
        buffer: encryptedPdf(),
        filename: 'locked.pdf',
        contentType: 'application/pdf',
      });
      expectProblemDetails(encryptedRes, 400);

      const missingDocXmlRes = await h.extractDraft(session, {
        buffer: docxMissingDocumentXml(),
        filename: 'nodoc.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      expectProblemDetails(missingDocXmlRes, 400);

      const zipBombRes = await h.extractDraft(session, {
        buffer: zipBombDocxOver25Mb('inflated'),
        filename: 'bomb.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      expectProblemDetails(zipBombRes, 400);

      const spoofedRes = await h.extractDraft(session, {
        buffer: disguisedTextAsPdf(),
        filename: 'spoof.pdf',
        contentType: 'application/pdf',
      });
      expectProblemDetails(spoofedRes, 400);

      const usageAfterInvalid = expectAiUsageResponse(await h.getAiUsage(session));
      expect(usageAfterInvalid.used).toBe(0);

      h.contractControls?.setQuotaUsed(session.userId, FREE_RUN_LIMIT);
      const quotaExhaustedRes = await h.extractDraft(session, {
        buffer: validSinglePagePdf(),
        filename: 'valid.pdf',
        contentType: 'application/pdf',
      });
      expectProblemDetails(quotaExhaustedRes, 402, /AI feature use limit reached/);
    });

    it('enforces cross-user isolation and 30-day TTL expiration', async () => {
      const h = getHarness();
      const owner = await h.createSession();
      const other = await h.createSession();

      const created = expectExtractResponse(
        await h.createDraft(owner, { name: 'Private Draft' }),
        201,
      ).draft;

      expectProblemDetails(await h.getDraft(other, created.id), 404);
      expectProblemDetails(await h.patchDraft(other, created.id, { name: 'Hijacked' }), 404);
      expectProblemDetails(await h.deleteDraft(other, created.id), 404);

      h.contractControls?.advanceClockMs(DRAFT_TTL_MS + 1000);
      expectProblemDetails(await h.getDraft(owner, created.id), 404);
      expect(expectDraftListResponse(await h.listDrafts(owner))).toEqual([]);
      const purged = h.contractControls?.runExpiredDraftCleanup();
      expect(purged).toBeGreaterThanOrEqual(1);
    });

    it('matches M1 shared draft schemas, rejects >20-char phones, resists boundary collisions, and extracts real PDF 1.5 samples', async () => {
      const liveShape = {
        id: 'cm1234567890abcdef123456',
        name: 'Live Draft',
        json: {
          personalInfo: {
            name: 'Live User',
            email: 'live@example.com',
          },
        },
        unclassified: null,
        warnings: null,
        extractionStatus: 'NONE',
        extractionError: null,
        sourceFilename: null,
        expiresAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      expect(ResumeDraftResponseSchema.safeParse(liveShape).success).toBe(true);
      expect(UpdateResumeDraftSchema.safeParse({ warnings: null }).success).toBe(false);
      expect(UpdateResumeDraftSchema.safeParse({ unclassified: null }).success).toBe(false);
      expect(CreateResumeDraftSchema.safeParse({ name: '   ' }).success).toBe(false);
      const trimmedCreate = CreateResumeDraftSchema.parse({ name: '  Trimmed Name  ' });
      expect(trimmedCreate.name).toBe('Trimmed Name');
      const strippedJson = DraftResumeJsonSchema.parse({
        personalInfo: { name: 'Jane', extraUnknownKey: 'should-strip' },
      });
      expect(
        (strippedJson.personalInfo as Record<string, unknown>)?.extraUnknownKey,
      ).toBeUndefined();

      const h = getHarness();
      const session = await h.createSession();

      const boundaryCollisionPdf = buildPdfFixture({
        pages: 1,
        textPerPage: [
          'Boundary resilience check ----MichikanE2EBoundary7f9a2b3c inside PDF stream Software Engineer building resilient parsers and distributed pipelines.',
        ],
        links: [{ uri: 'mailto:boundary@example.com' }, { uri: 'https://github.com/boundarytest' }],
      });
      const boundaryRes = await h.extractDraft(session, {
        buffer: boundaryCollisionPdf,
        filename: 'boundary.pdf',
        contentType: 'application/pdf',
      });
      const boundaryDraft = expectExtractResponse(boundaryRes, 202).draft;
      const settledBoundary = await h.pollDraftUntilSettled(session, boundaryDraft.id);
      expect(settledBoundary.extractionStatus).toBe('DONE');
      expect(settledBoundary.json.personalInfo?.email).toBe('boundary@example.com');

      try {
        h.contractControls?.setRawLlmOverride({
          personalInfo: {
            name: 'Phone Overflow',
            email: 'phone@example.com',
            github: '',
            portfolio: '',
            phone: '+1-415-555-0192999999',
          },
        });
        const phoneRes = await h.extractDraft(session, {
          buffer: validSinglePagePdf(),
          filename: 'long-phone.pdf',
          contentType: 'application/pdf',
        });
        const phoneDraft = expectExtractResponse(phoneRes, 202).draft;
        const settledPhone = await h.pollDraftUntilSettled(session, phoneDraft.id);
        expect(settledPhone.extractionStatus).toBe('DONE');
        expect(settledPhone.json.personalInfo?.phone).toBe('');
        expect(
          settledPhone.warnings?.some(
            (w) => w.code === 'INVALID_PHONE_OMITTED' && w.fieldPath === 'personalInfo.phone',
          ),
        ).toBe(true);
      } finally {
        h.contractControls?.setRawLlmOverride(null);
      }

      const samples = loadRealSampleResumes();
      if (samples.available) {
        const bestSample = samples.files.find((f) => f.filename === 'best.pdf');
        if (bestSample) {
          const bestRes = await h.extractDraft(session, {
            buffer: bestSample.buffer,
            filename: bestSample.filename,
            contentType: 'application/pdf',
          });
          const bestQueued = expectExtractResponse(bestRes, 202).draft;
          const bestSettled = await h.pollDraftUntilSettled(session, bestQueued.id);
          expect(bestSettled.extractionStatus).toBe('DONE');
          expect(bestSettled.json.personalInfo?.email).toBe('elessar1802@gmail.com');
          expect(bestSettled.json.personalInfo?.github).toBe('https://github.com/elessar1802');
          expectPassesCreateResumeSchema(bestSettled.name, bestSettled.json);
        }

        const shivangiSample = samples.files.find((f) => f.filename === 'shivangi-overleaf.pdf');
        if (shivangiSample) {
          const shivangiRes = await h.extractDraft(session, {
            buffer: shivangiSample.buffer,
            filename: shivangiSample.filename,
            contentType: 'application/pdf',
          });
          const shivangiQueued = expectExtractResponse(shivangiRes, 202).draft;
          const shivangiSettled = await h.pollDraftUntilSettled(session, shivangiQueued.id);
          expect(shivangiSettled.extractionStatus).toBe('DONE');
          expect(shivangiSettled.json.personalInfo?.portfolio).toBe(
            'https://www.behance.net/creationsofshi',
          );
          expect(shivangiSettled.json.personalInfo?.github).toBe('');
          expectPassesCreateResumeSchema(shivangiSettled.name, shivangiSettled.json);
        }
      }
    });
  });
});
