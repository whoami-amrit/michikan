import { ResumeExtractionStatus } from 'db';
import { z } from 'zod';

import { ExtractionWarningSchema, UnclassifiedBlockSchema } from '../../types/resume-extraction';

const DraftPersonalInfoSchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  github: z.string().optional(),
  portfolio: z.string().optional(),
  phone: z.string().optional(),
});

const DraftSkillEntrySchema = z.object({
  category: z.string().optional(),
  skills: z.string().optional(),
});

const DraftExperienceEntrySchema = z.object({
  title: z.string().optional(),
  company: z.string().optional(),
  location: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  isCurrentRole: z.boolean().optional(),
  highlights: z.string().optional(),
});

const DraftProjectEntrySchema = z.object({
  title: z.string().optional(),
  url: z.string().optional(),
  highlights: z.string().optional(),
  technologies: z.string().optional(),
});

const DraftEducationEntrySchema = z.object({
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
export type IDraftResumeJsonInput = z.input<typeof DraftResumeJsonSchema>;

const draftNameSchema = z
  .string()
  .trim()
  .min(1, 'Resume name is required')
  .max(50, 'Resume name must be less than 50 characters');

export const CreateResumeDraftSchema = z.object({
  name: draftNameSchema.optional(),
  json: DraftResumeJsonSchema.optional(),
});

export type ICreateResumeDraftDto = z.infer<typeof CreateResumeDraftSchema>;
export type ICreateResumeDraftDtoInput = z.input<typeof CreateResumeDraftSchema>;

export const UpdateResumeDraftSchema = z.object({
  name: draftNameSchema.optional(),
  json: DraftResumeJsonSchema.optional(),
  unclassified: z.array(UnclassifiedBlockSchema).optional(),
  warnings: z.array(ExtractionWarningSchema).optional(),
  extractionStatus: z.literal(ResumeExtractionStatus.NONE).optional(),
});

export type IUpdateResumeDraftDto = z.infer<typeof UpdateResumeDraftSchema>;
export type IUpdateResumeDraftDtoInput = z.input<typeof UpdateResumeDraftSchema>;
