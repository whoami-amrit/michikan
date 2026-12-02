import { CreateResumeSchema, type IExtractionWarning, UnclassifiedBlockSchema } from 'shared';

import { type RawLlmResumeExtraction } from './resume-extraction.zod';
import { normalizeExtractedResume, normalizeMonthPickerDate } from './resume-normalizer';

function createBaseRawExtraction(
  overrides: Partial<RawLlmResumeExtraction> = {},
): RawLlmResumeExtraction {
  return {
    suggestedDocumentName: 'Jane Doe - Senior Backend Engineer',
    personalInfo: {
      name: 'Jane Doe',
      email: 'jane.doe@example.com',
      github: 'https://github.com/janedoe',
      portfolio: 'https://janedoe.dev',
      phone: '+1-415-555-0192',
    },
    summary: 'Backend engineer specializing in TypeScript, PostgreSQL, and distributed systems.',
    skills: [
      { category: 'Languages', skills: 'TypeScript, Go, SQL' },
      { category: 'Infrastructure', skills: 'PostgreSQL, Redis, Docker' },
    ],
    experience: [
      {
        title: 'Senior Software Engineer',
        company: 'Acme Corp',
        location: 'San Francisco, CA',
        startDateRaw: 'Sep 2023',
        endDateRaw: 'Present',
        highlights: [
          '• Reduced p99 API latency by 42% across checkout endpoints.',
          '– Led zero-downtime Postgres 16 migration across 12 services.',
        ],
      },
      {
        title: 'Software Engineer',
        company: 'Beta Labs',
        location: 'Remote',
        startDateRaw: '06/2020',
        endDateRaw: 'August 2023',
        highlights: ['- Built event-driven billing pipeline handling 50k events/min.'],
      },
    ],
    projects: [
      {
        title: 'Michikan CLI',
        url: 'github.com/janedoe/michikan-cli',
        technologies: 'TypeScript, Node.js, Commander',
        highlights: ['* Published open-source CLI with 1,200 weekly downloads.'],
      },
    ],
    education: [
      {
        institution: 'University of California, Berkeley',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDateRaw: 'Spring 2020',
        specialRemark: 'Magna Cum Laude',
      },
    ],
    unclassifiedSections: [],
    ...overrides,
  };
}

function createMinimalRawExtraction(
  overrides: Partial<RawLlmResumeExtraction> = {},
): RawLlmResumeExtraction {
  return {
    suggestedDocumentName: '',
    personalInfo: {
      name: '',
      email: '',
      github: '',
      portfolio: '',
      phone: '',
    },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    unclassifiedSections: [],
    ...overrides,
  };
}

describe('resume-normalizer', () => {
  describe('document name normalization', () => {
    it('trims, collapses internal whitespace, and clamps suggestedDocumentName to 50 chars', () => {
      const longTitle = `  Jane   Doe   -   ${'Principal Staff Distributed Systems Engineer '.repeat(2)} `;
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({ suggestedDocumentName: longTitle }),
      );

      expect(result.name).toHaveLength(50);
      expect(result.name.startsWith('Jane Doe - Principal')).toBe(true);
      expect(result.name).not.toContain('  ');
      expect(result.warnings).toEqual([]);
    });

    it('falls back to sanitized sourceFilename without extension when suggestedDocumentName is blank', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({ suggestedDocumentName: '   \n\t  ' }),
        {
          sourceFilename:
            'uploads/2026/  alex_rivera   staff   engineer   resume   final_version_2026.pdf  ',
        },
      );

      expect(result.name.length).toBeGreaterThan(0);
      expect(result.name.length).toBeLessThanOrEqual(50);
      expect(result.name).not.toContain('.pdf');
      expect(result.name).not.toContain('uploads/');
      expect(result.name).toBe('alex_rivera staff engineer resume final_version_20');
    });

    it('falls back to Untitled when both suggestedDocumentName and sourceFilename are empty or extension-only', () => {
      const emptyBoth = normalizeExtractedResume(createMinimalRawExtraction());
      expect(emptyBoth.name).toBe('Untitled');

      const dotExtensionOnly = normalizeExtractedResume(createMinimalRawExtraction(), {
        sourceFilename: '.pdf',
      });
      expect(dotExtensionOnly.name).toBe('Untitled');
    });
  });

  describe('normalizeMonthPickerDate', () => {
    it('coerces exact ISO, slash, and named month formats without emitting warnings', () => {
      const cases: [string, string][] = [
        ['2023-09-01', '2023-09-15'],
        ['2023-09', '2023-09-15'],
        ['09/2023', '2023-09-15'],
        ['9/2023', '2023-09-15'],
        ['Sep 2023', '2023-09-15'],
        ['Sept. 2023', '2023-09-15'],
        ['Sep, 2023', '2023-09-15'],
        ['September 2023', '2023-09-15'],
        ['january 2022', '2022-01-15'],
        ['DEC, 2024', '2024-12-15'],
      ];

      for (const [input, expected] of cases) {
        const warnings: IExtractionWarning[] = [];
        expect(normalizeMonthPickerDate(input, 'experience.0.startDate', warnings)).toBe(expected);
        expect(warnings).toEqual([]);
      }
    });

    it('coerces year-only and season-year inputs with DATE_INFERRED warnings', () => {
      const yearWarnings: IExtractionWarning[] = [];
      expect(normalizeMonthPickerDate('2024', 'experience.0.startDate', yearWarnings)).toBe(
        '2024-06-15',
      );
      expect(yearWarnings).toEqual([
        expect.objectContaining({
          code: 'DATE_INFERRED',
          fieldPath: 'experience.0.startDate',
          originalValue: '2024',
        }),
      ]);

      const seasonCases: [string, string][] = [
        ['Spring 2025', '2025-05-15'],
        ['Summer 2024', '2024-08-15'],
        ['Fall 2024', '2024-12-15'],
        ['Autumn 2024', '2024-12-15'],
        ['Winter 2024', '2024-01-15'],
      ];

      for (const [input, expected] of seasonCases) {
        const warnings: IExtractionWarning[] = [];
        expect(normalizeMonthPickerDate(input, 'education.0.graduationDate', warnings)).toBe(
          expected,
        );
        expect(warnings).toEqual([
          expect.objectContaining({
            code: 'DATE_INFERRED',
            fieldPath: 'education.0.graduationDate',
            originalValue: input,
          }),
        ]);
      }
    });

    it('returns empty string and emits MISSING_REQUIRED_FIELD for empty or unparseable dates', () => {
      const invalidInputs = ['', '   ', '13/2023', '2023-13', '2023-00-15', 'Unknown', 'Q3 2023'];

      for (const invalid of invalidInputs) {
        const warnings: IExtractionWarning[] = [];
        expect(normalizeMonthPickerDate(invalid, 'experience.0.endDate', warnings)).toBe('');
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatchObject({
          code: 'MISSING_REQUIRED_FIELD',
          fieldPath: 'experience.0.endDate',
        });
      }
    });
  });

  describe('experience current-role mutual exclusion', () => {
    it.each(['Present', 'current', 'NOW', 'Ongoing', 'till date', 'To Date'])(
      'maps endDateRaw "%s" to isCurrentRole: true and endDate: undefined without warnings',
      (endDateRaw) => {
        const result = normalizeExtractedResume(
          createMinimalRawExtraction({
            experience: [
              {
                title: 'Staff Engineer',
                company: 'Acme',
                location: 'NYC',
                startDateRaw: '2023-01',
                endDateRaw,
                highlights: ['Led platform team'],
              },
            ],
          }),
        );

        expect(result.json.experience?.[0]).toMatchObject({
          isCurrentRole: true,
        });
        expect(result.json.experience?.[0]?.endDate).toBeUndefined();
        expect(result.warnings).toEqual([]);
      },
    );

    it('sets isCurrentRole: false and normalizes endDate when not current', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          experience: [
            {
              title: 'Engineer',
              company: 'Acme',
              location: '',
              startDateRaw: '01/2021',
              endDateRaw: 'bad-date',
              highlights: ['Shipped API'],
            },
          ],
        }),
      );

      expect(result.json.experience?.[0]?.isCurrentRole).toBe(false);
      expect(result.json.experience?.[0]?.endDate).toBe('');
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'MISSING_REQUIRED_FIELD',
          fieldPath: 'experience.0.endDate',
          originalValue: 'bad-date',
        }),
      );
    });
  });

  describe('URL and phone normalization', () => {
    it('auto-prefixes known bare domains with https:// and omits invalid or oversized URLs', () => {
      const oversizedUrl = `https://example.com/${'a'.repeat(490)}`;
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'Jane Doe',
            email: 'jane@example.com',
            github: 'github.com/janedoe',
            portfolio: 'WWW.janedoe.dev/work',
            phone: '',
          },
          projects: [
            {
              title: 'Valid GitLab',
              url: 'gitlab.com/janedoe/repo',
              technologies: 'Go',
              highlights: ['Built daemon'],
            },
            {
              title: 'Valid LinkedIn',
              url: 'linkedin.com/in/janedoe',
              technologies: 'TS',
              highlights: ['Profile'],
            },
            {
              title: 'XSS Link',
              url: 'javascript:alert(1)',
              technologies: 'JS',
              highlights: ['Test'],
            },
            {
              title: 'Too Long',
              url: oversizedUrl,
              technologies: 'Rust',
              highlights: ['Long URL'],
            },
            {
              title: 'Blank',
              url: '   ',
              technologies: 'SQL',
              highlights: ['Blank URL'],
            },
          ],
        }),
      );

      expect(result.json.personalInfo?.github).toBe('https://github.com/janedoe');
      expect(result.json.personalInfo?.portfolio).toBe('https://WWW.janedoe.dev/work');
      expect(result.json.projects?.[0]?.url).toBe('https://gitlab.com/janedoe/repo');
      expect(result.json.projects?.[1]?.url).toBe('https://linkedin.com/in/janedoe');
      expect(result.json.projects?.[2]?.url).toBe('');
      expect(result.json.projects?.[3]?.url).toBe('');
      expect(result.json.projects?.[4]?.url).toBe('');

      expect(result.warnings).toEqual([
        expect.objectContaining({
          code: 'INVALID_URL_OMITTED',
          fieldPath: 'projects.2.url',
          originalValue: 'javascript:alert(1)',
        }),
        expect.objectContaining({
          code: 'INVALID_URL_OMITTED',
          fieldPath: 'projects.3.url',
          originalValue: oversizedUrl,
        }),
      ]);
    });

    it('strips phone extensions, works consistently across consecutive valid calls, and rejects >20-char phones', () => {
      const validPhones = [
        '+1-415-555-0192 ext. 402',
        '+1-415-555-0192 x402',
        '(415) 555-0192',
        '+44 20 7946 0958',
      ];
      const expectedPhones = [
        '+1-415-555-0192',
        '+1-415-555-0192',
        '(415) 555-0192',
        '+44 20 7946 0958',
      ];

      validPhones.forEach((phone, index) => {
        const res = normalizeExtractedResume(
          createMinimalRawExtraction({
            personalInfo: {
              name: 'Jane',
              email: 'jane@example.com',
              github: '',
              portfolio: '',
              phone,
            },
          }),
        );
        expect(res.json.personalInfo?.phone).toBe(expectedPhones[index]);
        expect(res.warnings).toEqual([]);
      });

      const overlongPhoneResult = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'Phone Overflow',
            email: 'phone@example.com',
            github: '',
            portfolio: '',
            phone: '+1-415-555-0192999999',
          },
        }),
      );

      expect(overlongPhoneResult.json.personalInfo?.phone).toBe('');
      expect(overlongPhoneResult.warnings).toContainEqual(
        expect.objectContaining({
          code: 'INVALID_PHONE_OMITTED',
          fieldPath: 'personalInfo.phone',
          originalValue: '+1-415-555-0192999999',
        }),
      );

      const invalidTextPhoneResult = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'Bad Phone',
            email: 'bad@example.com',
            github: '',
            portfolio: '',
            phone: 'call 555-1234',
          },
        }),
      );
      expect(invalidTextPhoneResult.json.personalInfo?.phone).toBe('');
      expect(invalidTextPhoneResult.warnings).toContainEqual(
        expect.objectContaining({
          code: 'INVALID_PHONE_OMITTED',
          fieldPath: 'personalInfo.phone',
        }),
      );
    });
  });

  describe('bullet joining, truncation caps, and zero-drop overflow routing', () => {
    it('strips leading bullet glyphs, drops empty bullets, and joins with newline', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          experience: [
            {
              title: 'Engineer',
              company: 'Acme',
              location: 'NYC',
              startDateRaw: '2022-01',
              endDateRaw: 'Present',
              highlights: [
                '  • Built service  ',
                ' -  ',
                '  — Reduced cost  ',
                '* Scaled queue',
                '· Monitored SLAs',
              ],
            },
          ],
        }),
      );

      expect(result.json.experience?.[0]?.highlights).toBe(
        'Built service\nReduced cost\nScaled queue\nMonitored SLAs',
      );
    });

    it('truncates multi-bullet highlights cleanly at last complete bullet <= 2000 and routes remainder to unclassified', () => {
      const bulletA = `• ${'Designed distributed storage layer '.repeat(35).trim()}`;
      const bulletB = `• ${'Implemented multi-region replication '.repeat(25).trim()}`;
      const bulletC = '• Added automated chaos testing across regions.';
      expect(bulletA.length).toBeLessThan(2000);
      expect(bulletA.length + 1 + bulletB.length).toBeGreaterThan(2000);

      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          experience: [
            {
              title: 'Staff Engineer',
              company: 'Acme',
              location: 'SF',
              startDateRaw: '2022-01',
              endDateRaw: 'Present',
              highlights: [bulletA, bulletB, bulletC],
            },
          ],
        }),
      );

      const highlights = result.json.experience?.[0]?.highlights ?? '';
      expect(highlights.length).toBeLessThanOrEqual(2000);
      expect(highlights).toBe(bulletA.replace(/^•\s*/, ''));
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'TRUNCATED_FIELD',
          fieldPath: 'experience.0.highlights',
        }),
      );

      const overflowBlock = result.unclassified.find((b) => b.category === 'overflow');
      expect(overflowBlock).toBeDefined();
      expect(overflowBlock?.rawText).toContain(bulletB.replace(/^•\s*/, ''));
      expect(overflowBlock?.rawText).toContain('Added automated chaos testing across regions.');
      expect(UnclassifiedBlockSchema.safeParse(overflowBlock).success).toBe(true);
    });

    it('truncates an oversized single first bullet at a word boundary <= 2000 without losing words', () => {
      const singleLongBullet = Array.from({ length: 300 }, (_, i) => `milestone${i}`).join(' ');
      expect(singleLongBullet.length).toBeGreaterThan(2000);

      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          projects: [
            {
              title: 'Big Project',
              url: '',
              technologies: 'Rust',
              highlights: [singleLongBullet, 'Secondary bullet preserved in overflow'],
            },
          ],
        }),
      );

      const highlights = result.json.projects?.[0]?.highlights ?? '';
      expect(highlights.length).toBeLessThanOrEqual(2000);
      expect(highlights.endsWith(' ')).toBe(false);
      // Verify no mid-word split: every kept token is a full milestoneN word
      for (const token of highlights.split(' ')) {
        expect(token).toMatch(/^milestone\d+$/);
      }

      const overflowBlock = result.unclassified.find((b) => b.category === 'overflow');
      expect(overflowBlock?.rawText).toContain('milestone299');
      expect(overflowBlock?.rawText).toContain('Secondary bullet preserved in overflow');
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'TRUNCATED_FIELD',
          fieldPath: 'projects.0.highlights',
        }),
      );
    });

    it('truncates summary > 1000 chars at sentence/word boundary and routes remainder to unclassified', () => {
      const firstPart = `${'Built resilient financial systems across multiple cloud regions. '.repeat(15).trim()}`;
      const overflowSentence =
        'Led company-wide observability migration across forty engineering squads.';
      const longSummary = `${firstPart} ${overflowSentence} ${'More context here. '.repeat(10).trim()}`;
      expect(firstPart.length).toBeLessThanOrEqual(1000);
      expect(firstPart.length).toBeGreaterThan(900);
      expect(longSummary.length).toBeGreaterThan(1000);

      const result = normalizeExtractedResume(createMinimalRawExtraction({ summary: longSummary }));

      const summary = result.json.summary ?? '';
      expect(summary).toBe(firstPart);
      expect(summary.length).toBeLessThanOrEqual(1000);
      expect(summary.endsWith('.')).toBe(true);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'TRUNCATED_FIELD',
          fieldPath: 'summary',
        }),
      );

      const overflowBlock = result.unclassified.find((b) => b.category === 'overflow');
      expect(overflowBlock).toBeDefined();
      expect(overflowBlock?.rawText).toContain(overflowSentence);

      // Word-boundary fallback when summary has no sentence terminator near the cap
      const wordOnlySummary = Array.from({ length: 160 }, (_, i) => `capability${i}`).join(' ');
      const wordFallbackResult = normalizeExtractedResume(
        createMinimalRawExtraction({ summary: wordOnlySummary }),
      );
      const keptWordsSummary = wordFallbackResult.json.summary ?? '';
      expect(keptWordsSummary.length).toBeLessThanOrEqual(1000);
      for (const token of keptWordsSummary.split(' ')) {
        expect(token).toMatch(/^capability\d+$/);
      }
      expect(wordFallbackResult.unclassified[0]?.rawText).toContain('capability159');
    });

    it('clamps project technologies on comma boundary <= 50 and keeps empty string when absent', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          projects: [
            {
              title: 'Web App',
              url: '',
              technologies: 'React, TypeScript, Next.js, Tailwind CSS, PostgreSQL, Redis',
              highlights: ['Built web app'],
            },
            {
              title: 'Empty Tech',
              url: '',
              technologies: '   ',
              highlights: ['No tech listed'],
            },
            {
              title: 'Single Long Token',
              url: '',
              technologies: 'SuperLongFrameworkNameWithoutAnyCommasOrSpacesExceedingFiftyChars',
              highlights: ['Single token'],
            },
          ],
        }),
      );

      expect(result.json.projects?.[0]?.technologies).toBe(
        'React, TypeScript, Next.js, Tailwind CSS',
      );
      expect((result.json.projects?.[0]?.technologies ?? '').length).toBeLessThanOrEqual(50);
      expect(result.json.projects?.[1]?.technologies).toBe('');
      expect(result.json.projects?.[2]?.technologies).toHaveLength(50);

      const techWarnings = result.warnings.filter(
        (w) => w.code === 'TRUNCATED_FIELD' && w.fieldPath.endsWith('.technologies'),
      );
      expect(techWarnings.map((w) => w.fieldPath)).toEqual([
        'projects.0.technologies',
        'projects.2.technologies',
      ]);
    });

    it('clamps all scalar fields to common.zod.ts max lengths and emits TRUNCATED_FIELD', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'A'.repeat(270),
            email: `${'u'.repeat(95)}@example.com`,
            github: '',
            portfolio: '',
            phone: '',
          },
          skills: [
            {
              category: 'C'.repeat(60),
              skills: 'S'.repeat(520),
            },
          ],
          experience: [
            {
              title: 'T'.repeat(110),
              company: 'M'.repeat(110),
              location: 'L'.repeat(110),
              startDateRaw: '2022-01',
              endDateRaw: 'Present',
              highlights: ['Did work'],
            },
          ],
          projects: [
            {
              title: 'P'.repeat(110),
              url: '',
              technologies: 'Go',
              highlights: ['Built project'],
            },
          ],
          education: [
            {
              institution: 'I'.repeat(110),
              degree: 'D'.repeat(60),
              field: 'F'.repeat(60),
              graduationDateRaw: '2020-05',
              specialRemark: 'R'.repeat(110),
            },
          ],
        }),
      );

      expect(result.json.personalInfo?.name).toHaveLength(255);
      expect(result.json.personalInfo?.email).toHaveLength(100);
      expect(result.json.skills?.[0]?.category).toHaveLength(50);
      expect(result.json.skills?.[0]?.skills).toHaveLength(500);
      expect(result.json.experience?.[0]?.title).toHaveLength(100);
      expect(result.json.experience?.[0]?.company).toHaveLength(100);
      expect(result.json.experience?.[0]?.location).toHaveLength(100);
      expect(result.json.projects?.[0]?.title).toHaveLength(100);
      expect(result.json.education?.[0]?.institution).toHaveLength(100);
      expect(result.json.education?.[0]?.degree).toHaveLength(50);
      expect(result.json.education?.[0]?.field).toHaveLength(50);
      expect(result.json.education?.[0]?.specialRemark).toHaveLength(100);

      const truncatedPaths = result.warnings
        .filter((w) => w.code === 'TRUNCATED_FIELD')
        .map((w) => w.fieldPath);
      expect(truncatedPaths).toEqual([
        'personalInfo.name',
        'personalInfo.email',
        'skills.0.category',
        'skills.0.skills',
        'experience.0.title',
        'experience.0.company',
        'experience.0.location',
        'projects.0.title',
        'education.0.institution',
        'education.0.degree',
        'education.0.field',
        'education.0.specialRemark',
      ]);
    });

    it('enforces array limits (10/20/20/10), routes excess entries to unclassified, and emits ARRAY_LIMIT_EXCEEDED', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          skills: Array.from({ length: 12 }, (_, i) => ({
            category: `Category ${i}`,
            skills: `SkillA${i}, SkillB${i}`,
          })),
          experience: Array.from({ length: 22 }, (_, i) => ({
            title: `Role ${i}`,
            company: `Company ${i}`,
            location: 'Remote',
            startDateRaw: '2021-01',
            endDateRaw: '2022-01',
            highlights: [`Delivered milestone ${i}`],
          })),
          projects: Array.from({ length: 21 }, (_, i) => ({
            title: `Project ${i}`,
            url: '',
            technologies: 'TypeScript',
            highlights: [`Built project ${i}`],
          })),
          education: Array.from({ length: 11 }, (_, i) => ({
            institution: `University ${i}`,
            degree: 'B.S.',
            field: 'CS',
            graduationDateRaw: '2020-05',
            specialRemark: `Remark ${i}`,
          })),
        }),
      );

      expect(result.json.skills).toHaveLength(10);
      expect(result.json.experience).toHaveLength(20);
      expect(result.json.projects).toHaveLength(20);
      expect(result.json.education).toHaveLength(10);

      expect(result.warnings.filter((w) => w.code === 'ARRAY_LIMIT_EXCEEDED')).toEqual([
        expect.objectContaining({ code: 'ARRAY_LIMIT_EXCEEDED', fieldPath: 'skills' }),
        expect.objectContaining({ code: 'ARRAY_LIMIT_EXCEEDED', fieldPath: 'experience' }),
        expect.objectContaining({ code: 'ARRAY_LIMIT_EXCEEDED', fieldPath: 'projects' }),
        expect.objectContaining({ code: 'ARRAY_LIMIT_EXCEEDED', fieldPath: 'education' }),
      ]);

      // 2 excess skills + 2 excess experience + 1 excess project + 1 excess education = 6 overflow blocks
      const overflowBlocks = result.unclassified.filter((b) => b.category === 'overflow');
      expect(overflowBlocks).toHaveLength(6);
      expect(overflowBlocks.map((b) => b.rawText).join('\n')).toContain('Category 11');
      expect(overflowBlocks.map((b) => b.rawText).join('\n')).toContain('Role 21');
      expect(overflowBlocks.map((b) => b.rawText).join('\n')).toContain('Project 20');
      expect(overflowBlocks.map((b) => b.rawText).join('\n')).toContain('University 10');
    });

    it('maps unclassifiedSections with unique IDs and skips entries with blank rawText', () => {
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          unclassifiedSections: [
            {
              title: '  Certifications  ',
              category: 'certifications',
              rawText: '  AWS Solutions Architect  ',
            },
            {
              title: 'Empty Section',
              category: 'other',
              rawText: '   \n  ',
            },
            {
              title: '  ',
              category: 'awards',
              rawText: 'Winner HackMIT 2024',
            },
          ],
        }),
      );

      expect(result.unclassified).toHaveLength(2);
      expect(result.unclassified[0]).toMatchObject({
        suggestedTitle: 'Certifications',
        category: 'certifications',
        rawText: 'AWS Solutions Architect',
      });
      expect(result.unclassified[1]).toMatchObject({
        suggestedTitle: 'Additional Section',
        category: 'awards',
        rawText: 'Winner HackMIT 2024',
      });
      expect(result.unclassified[0]?.id).toBeTruthy();
      expect(result.unclassified[1]?.id).toBeTruthy();
      expect(result.unclassified[0]?.id).not.toBe(result.unclassified[1]?.id);
      for (const block of result.unclassified) {
        expect(UnclassifiedBlockSchema.safeParse(block).success).toBe(true);
      }
    });
  });

  describe('word-recall sanity check', () => {
    it('passes without warning when missing unique >=4-char source words are <= 20%', () => {
      // 5 unique >=4-char words: jane, engineer, typescript, postgres, missingword (1/5 = 0.20 <= 0.20)
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'Jane',
            email: 'jane@example.com',
            github: '',
            portfolio: '',
            phone: '',
          },
          summary: 'Engineer using TypeScript and Postgres.',
        }),
        { sourceTextForRecall: 'Jane Engineer TypeScript Postgres missingword' },
      );

      expect(result.warnings.some((w) => w.code === 'PARTIAL_OCR_LOW_CONFIDENCE')).toBe(false);
    });

    it('emits PARTIAL_OCR_LOW_CONFIDENCE on root when > 20% of unique >=4-char source words are missing', () => {
      // 5 unique >=4-char words, 2 missing (2/5 = 0.40 > 0.20)
      // Also verifies JSON property names like "personalInfo" or "highlights" do not inflate recall
      const result = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'Jane',
            email: 'jane@example.com',
            github: '',
            portfolio: '',
            phone: '',
          },
          summary: 'Engineer using TypeScript.',
        }),
        { sourceTextForRecall: 'Jane Engineer TypeScript personalInfo highlights' },
      );

      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'PARTIAL_OCR_LOW_CONFIDENCE',
          fieldPath: 'root',
        }),
      );
    });

    it('includes unclassified section text in recall corpus and skips check when sourceTextForRecall is null', () => {
      const coveredByUnclassified = normalizeExtractedResume(
        createMinimalRawExtraction({
          personalInfo: {
            name: 'Jane',
            email: 'jane@example.com',
            github: '',
            portfolio: '',
            phone: '',
          },
          unclassifiedSections: [
            {
              title: 'Publications',
              category: 'publications',
              rawText: 'Distributed consensus algorithms paper.',
            },
          ],
        }),
        { sourceTextForRecall: 'Jane Distributed consensus algorithms paper' },
      );

      expect(
        coveredByUnclassified.warnings.some((w) => w.code === 'PARTIAL_OCR_LOW_CONFIDENCE'),
      ).toBe(false);

      const skippedNull = normalizeExtractedResume(createMinimalRawExtraction(), {
        sourceTextForRecall: null,
      });
      expect(skippedNull.warnings.some((w) => w.code === 'PARTIAL_OCR_LOW_CONFIDENCE')).toBe(false);
    });
  });

  describe('CreateResumeSchema compatibility', () => {
    it('produces normalized output that passes CreateResumeSchema.safeParse', () => {
      const raw = createBaseRawExtraction({
        unclassifiedSections: [
          {
            title: 'Certifications',
            category: 'certifications',
            rawText: 'AWS Certified Solutions Architect (2024)',
          },
        ],
      });

      const result = normalizeExtractedResume(raw, {
        sourceFilename: 'jane-doe-resume.pdf',
        sourceTextForRecall:
          'Jane Doe Senior Backend Engineer Acme Corp Beta Labs Michikan University California Berkeley Computer Science',
      });

      const firstPass = CreateResumeSchema.safeParse({
        name: result.name,
        json: result.json,
      });
      const secondPass = CreateResumeSchema.safeParse({
        name: result.name,
        json: result.json,
      });

      expect(firstPass.success).toBe(true);
      expect(secondPass.success).toBe(true);
      expect(result.unclassified).toHaveLength(1);
    });
  });
});
