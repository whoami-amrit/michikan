import {
  CreateResumeSchema,
  type IProblemDetails,
  ResumeJsonSchema,
  UpdateResumeSchema,
} from 'shared';
import { z } from 'zod';

export { CreateResumeSchema, type IProblemDetails, ResumeJsonSchema, UpdateResumeSchema };

export const MAX_RESUME_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 5;
export const MAX_DOCX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
export const DRAFT_TTL_DAYS = 30;
export const DRAFT_TTL_MS = DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000;
export const FREE_RUN_LIMIT = 10;
export const PRO_DAILY_RUN_LIMIT = 100;
export const DAILY_RESUME_UPLOAD_LIMIT = 12;
export const MIN_PDF_TEXT_CHARS_PER_PAGE = 50;

export const ALLOWED_RESUME_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
] as const;

export type SupportedResumeMime = (typeof ALLOWED_RESUME_MIME_TYPES)[number];

export const RESUME_EXTRACTION_STATUSES = [
  'NONE',
  'QUEUED',
  'PROCESSING',
  'DONE',
  'FAILED',
] as const;

export const ResumeExtractionStatusSchema = z.enum(RESUME_EXTRACTION_STATUSES);
export type ResumeExtractionStatus = z.infer<typeof ResumeExtractionStatusSchema>;

export const RESUME_EXTRACTION_ERRORS = [
  'QUOTA_EXCEEDED',
  'PROVIDER_UNAVAILABLE',
  'INVALID_FILE',
  'INTERNAL',
] as const;

export const ResumeExtractionErrorSchema = z.enum(RESUME_EXTRACTION_ERRORS);
export type ResumeExtractionError = z.infer<typeof ResumeExtractionErrorSchema>;

export const EXTRACTION_WARNING_CODES = [
  'MISSING_REQUIRED_FIELD',
  'DATE_INFERRED',
  'INVALID_URL_OMITTED',
  'INVALID_PHONE_OMITTED',
  'TRUNCATED_FIELD',
  'ARRAY_LIMIT_EXCEEDED',
  'PARTIAL_OCR_LOW_CONFIDENCE',
] as const;

export const ExtractionWarningCodeSchema = z.enum(EXTRACTION_WARNING_CODES);
export type ExtractionWarningCode = z.infer<typeof ExtractionWarningCodeSchema>;

export const UNCLASSIFIED_CATEGORIES = [
  'certifications',
  'publications',
  'awards',
  'volunteer',
  'languages',
  'interests',
  'overflow',
  'other',
] as const;

export const UnclassifiedCategorySchema = z.enum(UNCLASSIFIED_CATEGORIES);
export type UnclassifiedCategory = z.infer<typeof UnclassifiedCategorySchema>;

export const ExtractionWarningSchema = z.object({
  code: ExtractionWarningCodeSchema,
  fieldPath: z.string(),
  message: z.string(),
  originalValue: z.string().optional(),
});
export type IExtractionWarning = z.infer<typeof ExtractionWarningSchema>;

export const UnclassifiedBlockSchema = z.object({
  id: z.string(),
  suggestedTitle: z.string(),
  category: UnclassifiedCategorySchema,
  rawText: z.string(),
  reason: z.string(),
});
export type IUnclassifiedBlock = z.infer<typeof UnclassifiedBlockSchema>;

export const DraftPersonalInfoSchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  github: z.string().optional(),
  portfolio: z.string().optional(),
  phone: z.string().optional(),
});

export const DraftSkillEntrySchema = z.object({
  category: z.string().optional(),
  skills: z.string().optional(),
});

export const DraftExperienceEntrySchema = z.object({
  title: z.string().optional(),
  company: z.string().optional(),
  location: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  isCurrentRole: z.boolean().optional(),
  highlights: z.string().optional(),
});

export const DraftProjectEntrySchema = z.object({
  title: z.string().optional(),
  url: z.string().optional(),
  highlights: z.string().optional(),
  technologies: z.string().optional(),
});

export const DraftEducationEntrySchema = z.object({
  institution: z.string().optional(),
  degree: z.string().optional(),
  field: z.string().optional(),
  graduationDate: z.string().optional(),
  specialRemark: z.string().optional(),
});

export const DraftResumeJsonSchema = z.object({
  personalInfo: DraftPersonalInfoSchema.optional(),
  skills: z.array(DraftSkillEntrySchema).optional(),
  experience: z.array(DraftExperienceEntrySchema).optional(),
  projects: z.array(DraftProjectEntrySchema).optional(),
  education: z.array(DraftEducationEntrySchema).optional(),
  summary: z.string().optional(),
});

export type IDraftResumeJson = z.infer<typeof DraftResumeJsonSchema>;

export const CreateResumeDraftSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  json: DraftResumeJsonSchema.optional(),
});
export type ICreateResumeDraftInput = z.input<typeof CreateResumeDraftSchema>;

export const UpdateResumeDraftSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  json: DraftResumeJsonSchema.optional(),
  unclassified: z.array(UnclassifiedBlockSchema).optional(),
  warnings: z.array(ExtractionWarningSchema).optional(),
  extractionStatus: z.literal('NONE').optional(),
});
export type IUpdateResumeDraftInput = z.input<typeof UpdateResumeDraftSchema>;

export const ResumeDraftListItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(50),
  extractionStatus: ResumeExtractionStatusSchema,
  extractionError: ResumeExtractionErrorSchema.nullable(),
  sourceFilename: z.string().nullable(),
  updatedAt: z.string(),
  expiresAt: z.string(),
});
export type IResumeDraftListItem = z.infer<typeof ResumeDraftListItemSchema>;

export const ResumeDraftResponseSchema = z.object({
  id: z.string().min(1),
  userId: z.number().int().positive().optional(),
  name: z.string().min(1).max(50),
  json: DraftResumeJsonSchema,
  unclassified: z.array(UnclassifiedBlockSchema).nullable(),
  warnings: z.array(ExtractionWarningSchema).nullable(),
  extractionStatus: ResumeExtractionStatusSchema,
  extractionError: ResumeExtractionErrorSchema.nullable(),
  extractionAiRunId: z.number().int().positive().nullable().optional(),
  sourceFilename: z.string().nullable(),
  expiresAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type IResumeDraftResponse = z.infer<typeof ResumeDraftResponseSchema>;

export const ExtractResumeDraftResponseSchema = z.object({
  draft: ResumeDraftResponseSchema,
});
export type IExtractResumeDraftResponse = z.infer<typeof ExtractResumeDraftResponseSchema>;

export const ProblemDetailsSchema = z.object({
  status: z.number().int(),
  title: z.string(),
  detail: z.union([z.string(), z.array(z.string())]).optional(),
  timestamp: z.string(),
  instance: z.string(),
});

export const PublishedResumeResponseSchema = z
  .object({
    id: z.number().int().positive(),
    userId: z.number().int().positive(),
    name: z.string().min(1).max(50),
    json: ResumeJsonSchema,
    autoAnalyseTriggered: z.boolean().optional(),
  })
  .passthrough();
export type IPublishedResumeResponse = z.infer<typeof PublishedResumeResponseSchema>;

export const AiUsageResponseSchema = z.object({
  plan: z.enum(['FREE', 'PRO']),
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  window: z.literal('day'),
  resetsAt: z.string(),
});
export type IAiUsageResponse = z.infer<typeof AiUsageResponseSchema>;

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
      category: z.enum([
        'certifications',
        'publications',
        'awards',
        'volunteer',
        'languages',
        'interests',
        'other',
      ]),
      rawText: z.string(),
    }),
  ),
});
export type IRawLlmResumeExtraction = z.infer<typeof RawLlmResumeExtractionSchema>;
