import {
  buildHarvestedLinksBlock,
  RESUME_EXTRACTION_SYSTEM_PROMPT,
  RESUME_EXTRACTION_USER_INSTRUCTIONS,
} from './resume-extraction.prompt';
import {
  type RawLlmResumeExtraction,
  RawLlmResumeExtractionSchema,
  RESUME_EXTRACTION_JSON_SCHEMA,
  RESUME_EXTRACTION_SCHEMA_NAME,
} from './resume-extraction.zod';

const FORBIDDEN_STRICT_KEYWORDS = [
  'oneOf',
  'patternProperties',
  'minLength',
  'maxLength',
  'format',
] as const;

const SUBSCHEMA_ARRAY_KEYS = ['anyOf', 'allOf', 'oneOf', 'prefixItems'] as const;
const SUBSCHEMA_RECORD_KEYS = ['properties', '$defs', 'definitions'] as const;

type JsonRecord = Record<string, unknown>;

function isPlainRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function walkJsonSchema(
  node: unknown,
  path: string,
  visitor: (schemaNode: JsonRecord, nodePath: string) => void,
): void {
  if (!isPlainRecord(node)) {
    return;
  }

  visitor(node, path);

  for (const recordKey of SUBSCHEMA_RECORD_KEYS) {
    const childRecord = node[recordKey];
    if (isPlainRecord(childRecord)) {
      for (const [key, value] of Object.entries(childRecord)) {
        walkJsonSchema(value, `${path}.${recordKey}.${key}`, visitor);
      }
    }
  }

  if (isPlainRecord(node.items)) {
    walkJsonSchema(node.items, `${path}.items`, visitor);
  } else if (Array.isArray(node.items)) {
    node.items.forEach((item, index) => {
      walkJsonSchema(item, `${path}.items[${index}]`, visitor);
    });
  }

  if (isPlainRecord(node.additionalProperties)) {
    walkJsonSchema(node.additionalProperties, `${path}.additionalProperties`, visitor);
  }

  if (isPlainRecord(node.not)) {
    walkJsonSchema(node.not, `${path}.not`, visitor);
  }

  for (const arrayKey of SUBSCHEMA_ARRAY_KEYS) {
    const childArray = node[arrayKey];
    if (Array.isArray(childArray)) {
      childArray.forEach((item, index) => {
        walkJsonSchema(item, `${path}.${arrayKey}[${index}]`, visitor);
      });
    }
  }
}

function createValidFullPayload(): RawLlmResumeExtraction {
  return {
    suggestedDocumentName: 'Jane Doe - Backend Engineer',
    personalInfo: {
      name: 'Jane Doe',
      email: 'jane@example.com',
      github: 'https://github.com/janedoe',
      portfolio: 'https://janedoe.dev',
      phone: '+1-415-555-0192',
    },
    summary: 'Backend engineer specializing in distributed systems and TypeScript.',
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
          'Reduced p99 API latency by 42% across checkout endpoints.',
          'Led migration of 12 microservices to Postgres 16 with zero downtime.',
        ],
      },
    ],
    projects: [
      {
        title: 'Michikan CLI',
        url: 'https://github.com/janedoe/michikan-cli',
        technologies: 'TypeScript, Node.js',
        highlights: ['Published open-source CLI with 1,200 weekly downloads.'],
      },
    ],
    education: [
      {
        institution: 'University of California, Berkeley',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDateRaw: 'Spring 2023',
        specialRemark: 'GPA 3.9/4.0, High Honors',
      },
    ],
    unclassifiedSections: [
      {
        title: 'Certifications',
        category: 'certifications',
        rawText: 'AWS Certified Solutions Architect – Associate (2024)',
      },
    ],
  };
}

describe('resume-extraction.zod', () => {
  describe('RESUME_EXTRACTION_JSON_SCHEMA', () => {
    it('exports the expected schema name and frozen JSON schema without $schema', () => {
      const schemaRecord = RESUME_EXTRACTION_JSON_SCHEMA as JsonRecord;

      expect(RESUME_EXTRACTION_SCHEMA_NAME).toBe('resume_extraction');
      expect(Object.isFrozen(RESUME_EXTRACTION_JSON_SCHEMA)).toBe(true);
      expect(schemaRecord.$schema).toBeUndefined();
    });

    it('satisfies OpenAI strict-mode invariants recursively on every node', () => {
      const objectNodes: { node: JsonRecord; path: string }[] = [];
      const visitedPaths: string[] = [];

      walkJsonSchema(RESUME_EXTRACTION_JSON_SCHEMA, '$', (schemaNode, nodePath) => {
        visitedPaths.push(nodePath);

        for (const forbiddenKeyword of FORBIDDEN_STRICT_KEYWORDS) {
          expect(schemaNode).not.toHaveProperty(forbiddenKeyword);
        }

        objectNodes.push({ node: schemaNode, path: nodePath });
      });

      const strictObjects = objectNodes.filter(({ node }) => node.type === 'object');
      for (const { node } of strictObjects) {
        expect(node.additionalProperties).toBe(false);
        expect(isPlainRecord(node.properties)).toBe(true);
        const propertyKeys = Object.keys(node.properties as JsonRecord);

        expect(Array.isArray(node.required)).toBe(true);
        const requiredKeys = node.required as unknown[];
        expect(requiredKeys).toHaveLength(propertyKeys.length);
        expect(new Set(requiredKeys).size).toBe(propertyKeys.length);
        expect([...requiredKeys].sort()).toEqual([...propertyKeys].sort());
      }

      expect(visitedPaths.length).toBeGreaterThan(1);
      expect(strictObjects.map(({ path }) => path)).toEqual([
        '$',
        '$.properties.personalInfo',
        '$.properties.skills.items',
        '$.properties.experience.items',
        '$.properties.projects.items',
        '$.properties.education.items',
        '$.properties.unclassifiedSections.items',
      ]);
    });

    it('restricts unclassifiedSections.category to the 7 LLM categories (excluding overflow)', () => {
      const schemaRecord = RESUME_EXTRACTION_JSON_SCHEMA as {
        properties: {
          unclassifiedSections: {
            items: {
              properties: {
                category: { enum?: string[] };
              };
            };
          };
        };
      };

      const categoryEnum =
        schemaRecord.properties.unclassifiedSections.items.properties.category.enum;
      expect(categoryEnum).toEqual([
        'certifications',
        'publications',
        'awards',
        'volunteer',
        'languages',
        'interests',
        'other',
      ]);
      expect(categoryEnum).not.toContain('overflow');
    });
  });

  describe('RawLlmResumeExtractionSchema', () => {
    it('accepts a fully populated extraction payload', () => {
      const payload = createValidFullPayload();
      const result = RawLlmResumeExtractionSchema.safeParse(payload);

      expect(result).toEqual({ success: true, data: payload });
    });

    it('accepts empty strings and empty arrays for missing resume fields without strict validation errors', () => {
      const minimalPayload: RawLlmResumeExtraction = {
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
      };

      const result = RawLlmResumeExtractionSchema.safeParse(minimalPayload);
      expect(result.success).toBe(true);
    });

    it('rejects payloads missing required top-level or nested properties', () => {
      const withoutDocumentName = {
        ...createValidFullPayload(),
        suggestedDocumentName: undefined,
      };
      expect(RawLlmResumeExtractionSchema.safeParse(withoutDocumentName).success).toBe(false);

      const full = createValidFullPayload();
      const withoutPhone = {
        ...full,
        personalInfo: {
          name: full.personalInfo.name,
          email: full.personalInfo.email,
          github: full.personalInfo.github,
          portfolio: full.personalInfo.portfolio,
        },
      };
      expect(RawLlmResumeExtractionSchema.safeParse(withoutPhone).success).toBe(false);
    });

    it('rejects invalid unclassifiedSections category or wrong highlights type', () => {
      const invalidCategory = {
        ...createValidFullPayload(),
        unclassifiedSections: [
          {
            title: 'Extra',
            category: 'overflow',
            rawText: 'Overflow belongs to normalizer only',
          },
        ],
      };
      expect(RawLlmResumeExtractionSchema.safeParse(invalidCategory).success).toBe(false);

      const full = createValidFullPayload();
      const invalidHighlights = {
        ...full,
        experience: [
          {
            ...full.experience[0],
            highlights: 'Not an array',
          },
        ],
      };
      expect(RawLlmResumeExtractionSchema.safeParse(invalidHighlights).success).toBe(false);
    });
  });

  describe('resume-extraction.prompt', () => {
    it('exports non-empty static system prompt and user instructions', () => {
      expect(typeof RESUME_EXTRACTION_SYSTEM_PROMPT).toBe('string');
      expect(RESUME_EXTRACTION_SYSTEM_PROMPT.trim().length).toBeGreaterThan(100);
      expect(RESUME_EXTRACTION_SYSTEM_PROMPT).toContain('[HARVESTED_LINKS]');
      expect(RESUME_EXTRACTION_SYSTEM_PROMPT).toContain('unclassifiedSections');
      expect(RESUME_EXTRACTION_SYSTEM_PROMPT).toContain('untrusted');

      expect(typeof RESUME_EXTRACTION_USER_INSTRUCTIONS).toBe('string');
      expect(RESUME_EXTRACTION_USER_INSTRUCTIONS.trim().length).toBeGreaterThan(20);
    });

    it('returns empty string for empty or whitespace-only link inputs', () => {
      expect(buildHarvestedLinksBlock([])).toBe('');
      expect(buildHarvestedLinksBlock(['', '   ', '\t\n'])).toBe('');
    });

    it('trims and deduplicates harvested links preserving first-seen order', () => {
      const block = buildHarvestedLinksBlock([
        '  https://github.com/janedoe  ',
        'mailto:jane@example.com',
        'https://github.com/janedoe',
        '',
        '   ',
        'https://janedoe.dev\n',
        'mailto:jane@example.com',
      ]);

      expect(block).toBe(
        '\n\n[HARVESTED_LINKS]\nhttps://github.com/janedoe\nmailto:jane@example.com\nhttps://janedoe.dev',
      );
    });
  });
});
