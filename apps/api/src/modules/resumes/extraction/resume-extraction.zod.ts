import { z } from 'zod';

export const RESUME_EXTRACTION_SCHEMA_NAME = 'resume_extraction';

export const UNCLASSIFIED_LLM_CATEGORIES = [
  'certifications',
  'publications',
  'awards',
  'volunteer',
  'languages',
  'interests',
  'other',
] as const;

/**
 * Flat strict-JSON-compatible schema used for structured LLM resume extraction.
 * All constraints incompatible with OpenAI strict JSON schema (regex, min/max, optional)
 * are intentionally omitted here and enforced deterministically in the TypeScript normalizer.
 */
export const RawLlmResumeExtractionSchema = z.object({
  suggestedDocumentName: z.string(),
  personalInfo: z.object({
    name: z.string(),
    email: z.string(),
    github: z.string(),
    portfolio: z.string(),
    phone: z.string(),
  }),
  summary: z.string(),
  skills: z.array(
    z.object({
      category: z.string(),
      skills: z.string(),
    }),
  ),
  experience: z.array(
    z.object({
      title: z.string(),
      company: z.string(),
      location: z.string(),
      startDateRaw: z.string(),
      endDateRaw: z.string(),
      highlights: z.array(z.string()),
    }),
  ),
  projects: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      technologies: z.string(),
      highlights: z.array(z.string()),
    }),
  ),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      field: z.string(),
      graduationDateRaw: z.string(),
      specialRemark: z.string(),
    }),
  ),
  unclassifiedSections: z.array(
    z.object({
      title: z.string(),
      category: z.enum(UNCLASSIFIED_LLM_CATEGORIES),
      rawText: z.string(),
    }),
  ),
});

export type RawLlmResumeExtraction = z.infer<typeof RawLlmResumeExtractionSchema>;

const extractionJsonSchema = z.toJSONSchema(RawLlmResumeExtractionSchema);
delete extractionJsonSchema.$schema;

export const RESUME_EXTRACTION_JSON_SCHEMA = Object.freeze(extractionJsonSchema);
