import { ResumeExtractionError } from 'db';
import type { ICreateResumeDto, ICreateResumeDtoInput, IDraftResumeJson } from 'shared';

export const DEFAULT_RESUME_NAME = 'Untitled';
export const SUMMARY_MAX_LENGTH = 1000;
const MAX_RESUME_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_RESUME_EXTENSIONS = ['.pdf', '.docx', '.png', '.jpg', '.jpeg'] as const;
export const ACCEPTED_RESUME_INPUT = '.pdf,.docx,.png,.jpg,.jpeg';

export interface IResumeFormHandle {
  appendSummary: (text: string) => {
    appended: boolean;
    truncated: boolean;
    nextSummary: string;
  };
  setSummary: (nextSummary: string) => void;
  getValues: () => ICreateResumeDtoInput;
  getActiveTab: () => string;
  isDirty: () => boolean;
  validateAndGetValues: () => Promise<ICreateResumeDto | null>;
}

export const getBlankResumeFormValues = (): ICreateResumeDtoInput => ({
  name: DEFAULT_RESUME_NAME,
  json: {
    personalInfo: {
      name: '',
      email: '',
      github: '',
      phone: '',
      portfolio: '',
    },
    skills: [],
    experience: [],
    projects: [],
    education: [],
    summary: '',
  },
});

const toStringValue = (value: unknown): string => (typeof value === 'string' ? value : '');

const toOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

export const normalizeDraftName = (name: string | null | undefined): string => {
  const trimmed = (name ?? '').trim();
  if (!trimmed) {
    return DEFAULT_RESUME_NAME;
  }

  return trimmed.slice(0, 50);
};

export const mergeDraftWithBlankDefaults = (
  name: string | null | undefined,
  json: IDraftResumeJson | null | undefined,
): ICreateResumeDtoInput => ({
  name: normalizeDraftName(name),
  json: {
    personalInfo: {
      name: toStringValue(json?.personalInfo?.name),
      email: toStringValue(json?.personalInfo?.email),
      github: toStringValue(json?.personalInfo?.github),
      portfolio: toStringValue(json?.personalInfo?.portfolio),
      phone: toStringValue(json?.personalInfo?.phone),
    },
    skills: Array.isArray(json?.skills)
      ? json.skills.map((item) => ({
          category: toStringValue(item.category),
          skills: toStringValue(item.skills),
        }))
      : [],
    experience: Array.isArray(json?.experience)
      ? json.experience.map((item) => ({
          title: toStringValue(item.title),
          company: toStringValue(item.company),
          location: toStringValue(item.location),
          startDate: toStringValue(item.startDate),
          endDate: toStringValue(item.endDate),
          highlights: toStringValue(item.highlights),
        }))
      : [],
    projects: Array.isArray(json?.projects)
      ? json.projects.map((item) => ({
          title: toStringValue(item.title),
          url: toStringValue(item.url),
          highlights: toStringValue(item.highlights),
          technologies: toStringValue(item.technologies),
        }))
      : [],
    education: Array.isArray(json?.education)
      ? json.education.map((item) => ({
          institution: toStringValue(item.institution),
          degree: toStringValue(item.degree),
          field: toStringValue(item.field),
          graduationDate: toStringValue(item.graduationDate),
          specialRemark: toStringValue(item.specialRemark),
        }))
      : [],
    summary: toStringValue(json?.summary),
  },
});

export const normalizeFormJsonToDraftJson = (
  json: ICreateResumeDtoInput['json'] | IDraftResumeJson | null | undefined,
): IDraftResumeJson => ({
  personalInfo: {
    name: toOptionalString(json?.personalInfo?.name),
    email: toOptionalString(json?.personalInfo?.email),
    github: toOptionalString(json?.personalInfo?.github),
    portfolio: toOptionalString(json?.personalInfo?.portfolio),
    phone: toOptionalString(json?.personalInfo?.phone),
  },
  skills: Array.isArray(json?.skills)
    ? json.skills.map((item) => ({
        category: toOptionalString(item.category),
        skills: toOptionalString(item.skills),
      }))
    : [],
  experience: Array.isArray(json?.experience)
    ? json.experience.map((item) => {
        const endDate = toOptionalString(item.endDate)?.trim();
        return {
          title: toOptionalString(item.title),
          company: toOptionalString(item.company),
          location: toOptionalString(item.location),
          startDate: toOptionalString(item.startDate),
          endDate: endDate && endDate.length > 0 ? endDate : undefined,
          highlights: toOptionalString(item.highlights),
        };
      })
    : [],
  projects: Array.isArray(json?.projects)
    ? json.projects.map((item) => ({
        title: toOptionalString(item.title),
        url: toOptionalString(item.url),
        highlights: toOptionalString(item.highlights),
        technologies: toOptionalString(item.technologies),
      }))
    : [],
  education: Array.isArray(json?.education)
    ? json.education.map((item) => ({
        institution: toOptionalString(item.institution),
        degree: toOptionalString(item.degree),
        field: toOptionalString(item.field),
        graduationDate: toOptionalString(item.graduationDate),
        specialRemark: toOptionalString(item.specialRemark),
      }))
    : [],
  summary: toOptionalString(json?.summary),
});

export const computeAppendedSummary = (
  currentSummary: string,
  addition: string,
): { appended: boolean; truncated: boolean; nextSummary: string } => {
  const cleanAddition = addition.trim();
  if (!cleanAddition) {
    return { appended: false, truncated: false, nextSummary: currentSummary };
  }

  const trimmedCurrent = currentSummary.trimEnd();
  const separator = trimmedCurrent.length > 0 ? '\n\n' : '';
  const available = SUMMARY_MAX_LENGTH - trimmedCurrent.length - separator.length;

  if (available <= 0) {
    return { appended: false, truncated: false, nextSummary: currentSummary };
  }

  if (cleanAddition.length <= available) {
    return {
      appended: true,
      truncated: false,
      nextSummary: `${trimmedCurrent}${separator}${cleanAddition}`,
    };
  }

  const slice = cleanAddition.slice(0, available).trimEnd();
  if (!slice) {
    return { appended: false, truncated: false, nextSummary: currentSummary };
  }

  return {
    appended: true,
    truncated: true,
    nextSummary: `${trimmedCurrent}${separator}${slice}`,
  };
};

export const validateResumeUploadFile = (
  file: File,
): { valid: true } | { valid: false; title: string; description: string } => {
  const lowerName = file.name.toLowerCase();
  const hasAllowedExtension = ACCEPTED_RESUME_EXTENSIONS.some((ext) => lowerName.endsWith(ext));

  if (!hasAllowedExtension) {
    return {
      valid: false,
      title: 'Unsupported file format',
      description: 'Please upload a PDF, DOCX, PNG, or JPEG file.',
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      title: 'Empty file',
      description: 'The selected file is empty. Please choose another file.',
    };
  }

  if (file.size > MAX_RESUME_FILE_BYTES) {
    return {
      valid: false,
      title: 'File too large',
      description: 'Resume files must be 10 MB or smaller.',
    };
  }

  return { valid: true };
};

export const getExtractionErrorMessage = (
  errorCode: ResumeExtractionError | null,
  mode: 'authenticated' | 'guest',
): string => {
  switch (errorCode) {
    case ResumeExtractionError.QUOTA_EXCEEDED:
      return mode === 'guest'
        ? 'You have reached the guest import limit. Create a free account for 12 daily resume uploads or continue editing manually.'
        : 'You have reached the daily resume upload limit. You can still continue manually or delete this draft.';
    case ResumeExtractionError.INVALID_FILE:
      return 'We could not process this file. Please upload a valid PDF (up to 5 pages), DOCX, PNG, or JPEG file under 10 MB.';
    case ResumeExtractionError.PROVIDER_UNAVAILABLE:
      return mode === 'guest'
        ? 'Our extraction service is temporarily unavailable. Try uploading again or continue editing manually.'
        : 'Our extraction service is temporarily unavailable. Try uploading again or continue manually.';
    case ResumeExtractionError.INTERNAL:
    default:
      return mode === 'guest'
        ? 'Something went wrong while extracting your resume. Try uploading a different file or continue editing manually.'
        : 'Something went wrong while extracting your resume. Try uploading a different file or continue manually.';
  }
};
