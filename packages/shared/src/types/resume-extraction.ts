import { z } from 'zod';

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

export const ExtractionWarningSchema = z.object({
  code: ExtractionWarningCodeSchema,
  fieldPath: z.string(),
  message: z.string(),
  originalValue: z.string().optional(),
});
export type IExtractionWarning = z.infer<typeof ExtractionWarningSchema>;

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

export const UnclassifiedBlockSchema = z.object({
  id: z.string(),
  suggestedTitle: z.string(),
  category: UnclassifiedCategorySchema,
  rawText: z.string(),
  reason: z.string(),
});
export type IUnclassifiedBlock = z.infer<typeof UnclassifiedBlockSchema>;
