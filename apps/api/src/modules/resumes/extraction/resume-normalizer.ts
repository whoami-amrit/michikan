import { randomUUID } from 'node:crypto';

import { type IDraftResumeJson, type IExtractionWarning, type IUnclassifiedBlock } from 'shared';

import { type RawLlmResumeExtraction } from './resume-extraction.zod';

const MAX_DOCUMENT_NAME_LENGTH = 50;
const MAX_PERSON_NAME_LENGTH = 255;
const MAX_EMAIL_LENGTH = 100;
const MAX_URL_LENGTH = 500;
const MAX_PHONE_LENGTH = 20;
const MAX_SUMMARY_LENGTH = 1000;
const MAX_SKILL_CATEGORY_LENGTH = 50;
const MAX_SKILLS_TEXT_LENGTH = 500;
const MAX_EXPERIENCE_TITLE_LENGTH = 100;
const MAX_EXPERIENCE_COMPANY_LENGTH = 100;
const MAX_EXPERIENCE_LOCATION_LENGTH = 100;
const MAX_HIGHLIGHTS_LENGTH = 2000;
const MAX_PROJECT_TITLE_LENGTH = 100;
const MAX_PROJECT_TECHNOLOGIES_LENGTH = 50;
const MAX_EDUCATION_INSTITUTION_LENGTH = 100;
const MAX_EDUCATION_DEGREE_LENGTH = 50;
const MAX_EDUCATION_FIELD_LENGTH = 50;
const MAX_EDUCATION_REMARK_LENGTH = 100;

const MAX_SKILLS_ENTRIES = 10;
const MAX_EXPERIENCE_ENTRIES = 20;
const MAX_PROJECT_ENTRIES = 20;
const MAX_EDUCATION_ENTRIES = 10;

const MIN_VALID_YEAR = 1900;
const MAX_VALID_YEAR = 2100;
const WORD_RECALL_MAX_MISSING_RATIO = 0.2;

const CURRENT_ROLE_REGEX = /^(present|current|now|ongoing|till date|to date)$/i;
const URL_AUTO_PREFIX_REGEX = /^(?:github\.com\/|gitlab\.com\/|linkedin\.com\/|www\.)/i;
const PHONE_EXTENSION_REGEX = /[,;\s]*(?:ext\.?|extension|x)\s*\d+\s*$/i;
const ANCHORED_PHONE_REGEX =
  /^(?:([+]\d{1,4})[-.\s]?)?(?:[(](\d{1,3})[)][-.\s]?)?(\d{1,4})[-.\s]?(\d{1,4})[-.\s]?(\d{1,9})$/;
const LEADING_BULLET_REGEX = /^\s*[•–—\-*·]+\s*/;

const MONTH_NAME_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const SEASON_MONTH_MAP: Readonly<Record<string, string>> = {
  spring: '05',
  summer: '08',
  fall: '12',
  autumn: '12',
  winter: '01',
};

export interface INormalizeExtractedResumeOptions {
  sourceFilename?: string;
  sourceTextForRecall?: string | null;
}

export interface INormalizedResumeResult {
  name: string;
  json: IDraftResumeJson;
  unclassified: IUnclassifiedBlock[];
  warnings: IExtractionWarning[];
}

function isValidResumeYear(yearText: string): boolean {
  const year = Number.parseInt(yearText, 10);
  return year >= MIN_VALID_YEAR && year <= MAX_VALID_YEAR;
}

function sanitizeDocumentName(suggestedDocumentName: string, sourceFilename?: string): string {
  const cleanedSuggested = suggestedDocumentName.replace(/\s+/g, ' ').trim();
  if (cleanedSuggested.length > 0) {
    const clamped = cleanedSuggested.slice(0, MAX_DOCUMENT_NAME_LENGTH).trim();
    if (clamped.length > 0) {
      return clamped;
    }
  }

  if (sourceFilename) {
    const basename = sourceFilename.split(/[/\\]/).pop() ?? '';
    const withoutExtension = basename.replace(/\.[^/.]+$/, '');
    const cleanedFilename = withoutExtension
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanedFilename.length > 0) {
      const clamped = cleanedFilename.slice(0, MAX_DOCUMENT_NAME_LENGTH).trim();
      if (clamped.length > 0) {
        return clamped;
      }
    }
  }

  return 'Untitled';
}

function truncateAtBoundary(
  text: string,
  maxLen: number,
  preferSentenceBoundary: boolean,
): { kept: string; remainder: string } {
  const minBoundary = Math.floor(maxLen * 0.5);

  if (preferSentenceBoundary) {
    const sentenceWindow = text.slice(0, maxLen + 1);
    const sentenceEndRegex = /[.!?](?=\s|$)/g;
    let lastSentenceEnd = -1;
    let match = sentenceEndRegex.exec(sentenceWindow);
    while (match !== null) {
      if (match.index < maxLen) {
        lastSentenceEnd = match.index + 1;
      }
      match = sentenceEndRegex.exec(sentenceWindow);
    }
    if (lastSentenceEnd >= minBoundary) {
      const kept = text.slice(0, lastSentenceEnd).trimEnd();
      if (kept.length > 0) {
        return { kept, remainder: text.slice(lastSentenceEnd).trim() };
      }
    }
  }

  let cutIdx = maxLen;
  if (!/\s/.test(text.charAt(maxLen))) {
    for (let i = maxLen - 1; i >= minBoundary; i -= 1) {
      if (/\s/.test(text.charAt(i))) {
        cutIdx = i;
        break;
      }
    }
  }

  const kept = text.slice(0, cutIdx).trimEnd();
  if (kept.length > 0) {
    return { kept, remainder: text.slice(cutIdx).trim() };
  }

  return {
    kept: text.slice(0, maxLen),
    remainder: text.slice(maxLen).trim(),
  };
}

function clampScalar(
  rawValue: string,
  maxLen: number,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawValue.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }

  warnings.push({
    code: 'TRUNCATED_FIELD',
    fieldPath,
    message: `Field ${fieldPath} exceeded ${maxLen} characters and was truncated.`,
    originalValue: trimmed,
  });

  return truncateAtBoundary(trimmed, maxLen, false).kept;
}

function clampSummary(
  rawSummary: string,
  warnings: IExtractionWarning[],
  unclassified: IUnclassifiedBlock[],
): string {
  const trimmed = rawSummary.trim();
  if (trimmed.length <= MAX_SUMMARY_LENGTH) {
    return trimmed;
  }

  const { kept, remainder } = truncateAtBoundary(trimmed, MAX_SUMMARY_LENGTH, true);

  warnings.push({
    code: 'TRUNCATED_FIELD',
    fieldPath: 'summary',
    message: `Summary exceeded ${MAX_SUMMARY_LENGTH} characters; overflow moved to unmapped content.`,
    originalValue: trimmed,
  });

  if (remainder.length > 0) {
    unclassified.push({
      id: randomUUID(),
      suggestedTitle: 'Overflow from Summary',
      category: 'overflow',
      rawText: remainder,
      reason: `Summary exceeded ${MAX_SUMMARY_LENGTH}-character limit`,
    });
  }

  return kept;
}

function clampTechnologies(
  rawValue: string,
  maxLen: number,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawValue.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }

  warnings.push({
    code: 'TRUNCATED_FIELD',
    fieldPath,
    message: `Technologies exceeded ${maxLen} characters and were truncated.`,
    originalValue: trimmed,
  });

  if (trimmed.charAt(maxLen) === ',') {
    const exactCommaKept = trimmed.slice(0, maxLen).trimEnd();
    if (exactCommaKept.length > 0) {
      return exactCommaKept;
    }
  }

  const slice = trimmed.slice(0, maxLen);
  const lastComma = slice.lastIndexOf(',');
  if (lastComma > 0) {
    const commaKept = slice.slice(0, lastComma).trim();
    if (commaKept.length > 0) {
      return commaKept;
    }
  }

  return truncateAtBoundary(trimmed, maxLen, false).kept;
}

/**
 * Coerces heterogeneous resume date strings into MonthPicker `YYYY-MM-15` strings,
 * emitting `DATE_INFERRED` for coarse year/season inputs or `MISSING_REQUIRED_FIELD`
 * when empty or unparseable.
 * @internal
 */
export function normalizeMonthPickerDate(
  rawDate: string,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawDate.trim();
  if (trimmed.length === 0) {
    warnings.push({
      code: 'MISSING_REQUIRED_FIELD',
      fieldPath,
      message: `Missing required date for ${fieldPath}.`,
    });
    return '';
  }

  const isoMatch = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(trimmed);
  if (isoMatch?.[1] && isoMatch[2]) {
    const yearStr = isoMatch[1];
    const monthStr = isoMatch[2];
    const monthNum = Number.parseInt(monthStr, 10);
    const dayNum = isoMatch[3] ? Number.parseInt(isoMatch[3], 10) : 15;
    if (
      isValidResumeYear(yearStr) &&
      monthNum >= 1 &&
      monthNum <= 12 &&
      dayNum >= 1 &&
      dayNum <= 31
    ) {
      return `${yearStr}-${monthStr}-15`;
    }
  }

  const slashMatch = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slashMatch?.[1] && slashMatch[2]) {
    const monthNum = Number.parseInt(slashMatch[1], 10);
    const yearStr = slashMatch[2];
    if (isValidResumeYear(yearStr) && monthNum >= 1 && monthNum <= 12) {
      return `${yearStr}-${String(monthNum).padStart(2, '0')}-15`;
    }
  }

  const namedMonthMatch = /^([A-Za-z]+)(?:\.?,?\s+|[.,]\s*)(\d{4})$/.exec(trimmed);
  if (namedMonthMatch?.[1] && namedMonthMatch[2]) {
    const token = namedMonthMatch[1].toLowerCase();
    const yearStr = namedMonthMatch[2];
    if (isValidResumeYear(yearStr)) {
      const mappedMonth = MONTH_NAME_MAP[token];
      if (mappedMonth) {
        return `${yearStr}-${mappedMonth}-15`;
      }
      const mappedSeason = SEASON_MONTH_MAP[token];
      if (mappedSeason) {
        warnings.push({
          code: 'DATE_INFERRED',
          fieldPath,
          message: `Inferred month from season "${trimmed}" for ${fieldPath}.`,
          originalValue: trimmed,
        });
        return `${yearStr}-${mappedSeason}-15`;
      }
    }
  }

  const yearOnlyMatch = /^(\d{4})$/.exec(trimmed);
  if (yearOnlyMatch?.[1] && isValidResumeYear(yearOnlyMatch[1])) {
    warnings.push({
      code: 'DATE_INFERRED',
      fieldPath,
      message: `Inferred mid-year date from year "${trimmed}" for ${fieldPath}.`,
      originalValue: trimmed,
    });
    return `${yearOnlyMatch[1]}-06-15`;
  }

  warnings.push({
    code: 'MISSING_REQUIRED_FIELD',
    fieldPath,
    message: `Could not parse date "${trimmed}" for ${fieldPath}.`,
    originalValue: trimmed,
  });
  return '';
}

function normalizeOptionalUrl(
  rawUrl: string,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return '';
  }

  const candidate = URL_AUTO_PREFIX_REGEX.test(trimmed) ? `https://${trimmed}` : trimmed;

  if (candidate.length > MAX_URL_LENGTH || /\s/.test(candidate)) {
    warnings.push({
      code: 'INVALID_URL_OMITTED',
      fieldPath,
      message: `Omitted invalid URL for ${fieldPath}.`,
      originalValue: trimmed,
    });
    return '';
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      warnings.push({
        code: 'INVALID_URL_OMITTED',
        fieldPath,
        message: `Omitted unsupported URL protocol for ${fieldPath}.`,
        originalValue: trimmed,
      });
      return '';
    }
    return candidate;
  } catch {
    warnings.push({
      code: 'INVALID_URL_OMITTED',
      fieldPath,
      message: `Omitted invalid URL for ${fieldPath}.`,
      originalValue: trimmed,
    });
    return '';
  }
}

function normalizeOptionalPhone(
  rawPhone: string,
  fieldPath: string,
  warnings: IExtractionWarning[],
): string {
  const trimmed = rawPhone.trim();
  if (trimmed.length === 0) {
    return '';
  }

  const cleaned = trimmed.replace(PHONE_EXTENSION_REGEX, '').trim();
  if (
    cleaned.length === 0 ||
    cleaned.length > MAX_PHONE_LENGTH ||
    !ANCHORED_PHONE_REGEX.test(cleaned)
  ) {
    warnings.push({
      code: 'INVALID_PHONE_OMITTED',
      fieldPath,
      message: `Omitted invalid phone number for ${fieldPath}.`,
      originalValue: trimmed,
    });
    return '';
  }

  return cleaned;
}

function cleanBullets(bullets: readonly string[]): string[] {
  return bullets
    .map((bullet) => bullet.replace(LEADING_BULLET_REGEX, '').trim())
    .filter((bullet) => bullet.length > 0);
}

function joinBulletsWithLimit(
  bullets: readonly string[],
  maxLen: number,
  fieldPath: string,
  overflowTitle: string,
  warnings: IExtractionWarning[],
  unclassified: IUnclassifiedBlock[],
): string {
  const cleaned = cleanBullets(bullets);
  if (cleaned.length === 0) {
    return '';
  }

  const kept: string[] = [];
  const overflow: string[] = [];
  let currentLength = 0;

  for (const bullet of cleaned) {
    const separatorLength = kept.length > 0 ? 1 : 0;
    if (overflow.length === 0 && currentLength + separatorLength + bullet.length <= maxLen) {
      kept.push(bullet);
      currentLength += separatorLength + bullet.length;
    } else {
      overflow.push(bullet);
    }
  }

  if (overflow.length === 0) {
    return kept.join('\n');
  }

  let keptText: string;
  let overflowLines: string[];

  if (kept.length === 0) {
    const first = overflow.shift() ?? '';
    const { kept: firstKept, remainder } = truncateAtBoundary(first, maxLen, false);
    keptText = firstKept;
    overflowLines = remainder.length > 0 ? [remainder, ...overflow] : overflow;
  } else {
    keptText = kept.join('\n');
    overflowLines = overflow;
  }

  warnings.push({
    code: 'TRUNCATED_FIELD',
    fieldPath,
    message: `Highlights for ${fieldPath} exceeded ${maxLen} characters; overflow moved to unmapped content.`,
    originalValue: cleaned.join('\n'),
  });

  const overflowText = overflowLines.join('\n').trim();
  if (overflowText.length > 0) {
    unclassified.push({
      id: randomUUID(),
      suggestedTitle: overflowTitle,
      category: 'overflow',
      rawText: overflowText,
      reason: `Highlights exceeded ${maxLen}-character limit`,
    });
  }

  return keptText;
}

function buildOverflowTitle(prefix: string, label: string, fallback: string): string {
  const cleanedLabel = label.trim();
  return cleanedLabel.length > 0 ? `${prefix}: ${cleanedLabel}` : fallback;
}

function pushArrayLimitOverflow<T>(
  entries: readonly T[],
  limit: number,
  fieldPath: string,
  entityPluralLabel: string,
  warnings: IExtractionWarning[],
  unclassified: IUnclassifiedBlock[],
  formatEntry: (entry: T) => { suggestedTitle: string; rawText: string },
): void {
  if (entries.length <= limit) {
    return;
  }

  warnings.push({
    code: 'ARRAY_LIMIT_EXCEEDED',
    fieldPath,
    message: `Kept top ${limit} ${entityPluralLabel} out of ${entries.length}; excess entries moved to unmapped content.`,
  });

  for (const extra of entries.slice(limit)) {
    const { suggestedTitle, rawText } = formatEntry(extra);
    const trimmedRawText = rawText.trim();
    if (trimmedRawText.length === 0) {
      continue;
    }
    unclassified.push({
      id: randomUUID(),
      suggestedTitle,
      category: 'overflow',
      rawText: trimmedRawText,
      reason: `Exceeded maximum of ${limit} ${entityPluralLabel}`,
    });
  }
}

function extractRecallWords(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9]{4,}/g);
  return new Set(matches ?? []);
}

function collectStringValues(value: unknown, parts: string[]): void {
  if (typeof value === 'string') {
    if (value.trim().length > 0) {
      parts.push(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStringValues(item, parts);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const nested of Object.values(value)) {
      collectStringValues(nested, parts);
    }
  }
}

function runWordRecallCheck(
  sourceTextForRecall: string | null | undefined,
  json: IDraftResumeJson,
  unclassified: readonly IUnclassifiedBlock[],
  warnings: IExtractionWarning[],
): void {
  if (typeof sourceTextForRecall !== 'string' || sourceTextForRecall.trim().length === 0) {
    return;
  }

  const sourceWords = extractRecallWords(sourceTextForRecall);
  if (sourceWords.size === 0) {
    return;
  }

  const targetParts: string[] = [];
  collectStringValues(json, targetParts);
  for (const block of unclassified) {
    collectStringValues(
      { suggestedTitle: block.suggestedTitle, category: block.category, rawText: block.rawText },
      targetParts,
    );
  }

  const targetWords = extractRecallWords(targetParts.join(' '));
  let missingCount = 0;
  for (const word of sourceWords) {
    if (!targetWords.has(word)) {
      missingCount += 1;
    }
  }

  if (missingCount / sourceWords.size > WORD_RECALL_MAX_MISSING_RATIO) {
    warnings.push({
      code: 'PARTIAL_OCR_LOW_CONFIDENCE',
      fieldPath: 'root',
      message:
        'A significant share of words from the source document did not appear in the extracted resume. Please review for missing sections.',
    });
  }
}

/**
 * Deterministically normalizes raw LLM resume extraction output into Michikan draft shapes,
 * clamping fields to shared Zod schema limits, routing overflow and non-standard sections to
 * `unclassified`, emitting review warnings, and running an optional word-recall check.
 */
export function normalizeExtractedResume(
  raw: RawLlmResumeExtraction,
  options?: INormalizeExtractedResumeOptions,
): INormalizedResumeResult {
  const warnings: IExtractionWarning[] = [];
  const unclassified: IUnclassifiedBlock[] = [];

  for (const section of raw.unclassifiedSections) {
    const rawText = section.rawText.trim();
    if (rawText.length === 0) {
      continue;
    }
    const title = section.title.trim();
    unclassified.push({
      id: randomUUID(),
      suggestedTitle: title.length > 0 ? title : 'Additional Section',
      category: section.category,
      rawText,
      reason: 'Section does not map directly to standard resume fields',
    });
  }

  const name = sanitizeDocumentName(raw.suggestedDocumentName, options?.sourceFilename);

  const personalInfo = {
    name: clampScalar(raw.personalInfo.name, MAX_PERSON_NAME_LENGTH, 'personalInfo.name', warnings),
    email: clampScalar(raw.personalInfo.email, MAX_EMAIL_LENGTH, 'personalInfo.email', warnings),
    github: normalizeOptionalUrl(raw.personalInfo.github, 'personalInfo.github', warnings),
    portfolio: normalizeOptionalUrl(raw.personalInfo.portfolio, 'personalInfo.portfolio', warnings),
    phone: normalizeOptionalPhone(raw.personalInfo.phone, 'personalInfo.phone', warnings),
  };

  const summary = clampSummary(raw.summary, warnings, unclassified);

  const skills = raw.skills.slice(0, MAX_SKILLS_ENTRIES).map((entry, idx) => ({
    category: clampScalar(
      entry.category,
      MAX_SKILL_CATEGORY_LENGTH,
      `skills.${idx}.category`,
      warnings,
    ),
    skills: clampScalar(entry.skills, MAX_SKILLS_TEXT_LENGTH, `skills.${idx}.skills`, warnings),
  }));

  pushArrayLimitOverflow(
    raw.skills,
    MAX_SKILLS_ENTRIES,
    'skills',
    'skill categories',
    warnings,
    unclassified,
    (extra) => {
      const category = extra.category.trim();
      const skillList = extra.skills.trim();
      return {
        suggestedTitle: buildOverflowTitle('Overflow Skill', category, 'Overflow Skill'),
        rawText: [category, skillList].filter((part) => part.length > 0).join(': '),
      };
    },
  );

  const experience = raw.experience.slice(0, MAX_EXPERIENCE_ENTRIES).map((entry, idx) => {
    const title = clampScalar(
      entry.title,
      MAX_EXPERIENCE_TITLE_LENGTH,
      `experience.${idx}.title`,
      warnings,
    );
    const company = clampScalar(
      entry.company,
      MAX_EXPERIENCE_COMPANY_LENGTH,
      `experience.${idx}.company`,
      warnings,
    );
    const location = clampScalar(
      entry.location,
      MAX_EXPERIENCE_LOCATION_LENGTH,
      `experience.${idx}.location`,
      warnings,
    );
    const startDate = normalizeMonthPickerDate(
      entry.startDateRaw,
      `experience.${idx}.startDate`,
      warnings,
    );
    const isCurrentRole = CURRENT_ROLE_REGEX.test(entry.endDateRaw.trim());
    const endDate = isCurrentRole
      ? undefined
      : normalizeMonthPickerDate(entry.endDateRaw, `experience.${idx}.endDate`, warnings);
    const overflowLabel = [title, company].filter((part) => part.length > 0).join(' at ');
    const highlights = joinBulletsWithLimit(
      entry.highlights,
      MAX_HIGHLIGHTS_LENGTH,
      `experience.${idx}.highlights`,
      buildOverflowTitle(
        'Overflow Highlights',
        overflowLabel,
        `Overflow from experience.${idx}.highlights`,
      ),
      warnings,
      unclassified,
    );

    return {
      title,
      company,
      location,
      startDate,
      ...(endDate !== undefined ? { endDate } : {}),
      isCurrentRole,
      highlights,
    };
  });

  pushArrayLimitOverflow(
    raw.experience,
    MAX_EXPERIENCE_ENTRIES,
    'experience',
    'experience entries',
    warnings,
    unclassified,
    (extra) => {
      const header = [extra.title.trim(), extra.company.trim()]
        .filter((part) => part.length > 0)
        .join(' @ ');
      const location = extra.location.trim();
      const dates = [extra.startDateRaw.trim(), extra.endDateRaw.trim()]
        .filter((part) => part.length > 0)
        .join(' - ');
      const meta = [header, location, dates.length > 0 ? `(${dates})` : '']
        .filter((part) => part.length > 0)
        .join(' ');
      const bullets = cleanBullets(extra.highlights).join('\n');
      return {
        suggestedTitle: buildOverflowTitle('Overflow Experience', header, 'Overflow Experience'),
        rawText: [meta, bullets].filter((part) => part.length > 0).join('\n'),
      };
    },
  );

  const projects = raw.projects.slice(0, MAX_PROJECT_ENTRIES).map((entry, idx) => {
    const title = clampScalar(
      entry.title,
      MAX_PROJECT_TITLE_LENGTH,
      `projects.${idx}.title`,
      warnings,
    );
    const url = normalizeOptionalUrl(entry.url, `projects.${idx}.url`, warnings);
    const technologies = clampTechnologies(
      entry.technologies,
      MAX_PROJECT_TECHNOLOGIES_LENGTH,
      `projects.${idx}.technologies`,
      warnings,
    );
    const highlights = joinBulletsWithLimit(
      entry.highlights,
      MAX_HIGHLIGHTS_LENGTH,
      `projects.${idx}.highlights`,
      buildOverflowTitle('Overflow Highlights', title, `Overflow from projects.${idx}.highlights`),
      warnings,
      unclassified,
    );

    return {
      title,
      url,
      technologies,
      highlights,
    };
  });

  pushArrayLimitOverflow(
    raw.projects,
    MAX_PROJECT_ENTRIES,
    'projects',
    'projects',
    warnings,
    unclassified,
    (extra) => {
      const title = extra.title.trim();
      const tech = extra.technologies.trim();
      const url = extra.url.trim();
      const headerParts = [title, tech.length > 0 ? `(${tech})` : '', url].filter(
        (part) => part.length > 0,
      );
      const bullets = cleanBullets(extra.highlights).join('\n');
      return {
        suggestedTitle: buildOverflowTitle('Overflow Project', title, 'Overflow Project'),
        rawText: [headerParts.join(' '), bullets].filter((part) => part.length > 0).join('\n'),
      };
    },
  );

  const education = raw.education.slice(0, MAX_EDUCATION_ENTRIES).map((entry, idx) => ({
    institution: clampScalar(
      entry.institution,
      MAX_EDUCATION_INSTITUTION_LENGTH,
      `education.${idx}.institution`,
      warnings,
    ),
    degree: clampScalar(
      entry.degree,
      MAX_EDUCATION_DEGREE_LENGTH,
      `education.${idx}.degree`,
      warnings,
    ),
    field: clampScalar(entry.field, MAX_EDUCATION_FIELD_LENGTH, `education.${idx}.field`, warnings),
    graduationDate: normalizeMonthPickerDate(
      entry.graduationDateRaw,
      `education.${idx}.graduationDate`,
      warnings,
    ),
    specialRemark: clampScalar(
      entry.specialRemark,
      MAX_EDUCATION_REMARK_LENGTH,
      `education.${idx}.specialRemark`,
      warnings,
    ),
  }));

  pushArrayLimitOverflow(
    raw.education,
    MAX_EDUCATION_ENTRIES,
    'education',
    'education entries',
    warnings,
    unclassified,
    (extra) => {
      const institution = extra.institution.trim();
      const degreeField = [extra.degree.trim(), extra.field.trim()]
        .filter((part) => part.length > 0)
        .join(' in ');
      const gradDate = extra.graduationDateRaw.trim();
      const remark = extra.specialRemark.trim();
      const mainLine = [
        degreeField,
        institution.length > 0 ? `at ${institution}` : '',
        gradDate.length > 0 ? `(${gradDate})` : '',
      ]
        .filter((part) => part.length > 0)
        .join(' ');
      return {
        suggestedTitle: buildOverflowTitle('Overflow Education', institution, 'Overflow Education'),
        rawText: [mainLine, remark].filter((part) => part.length > 0).join('\n'),
      };
    },
  );

  const json: IDraftResumeJson = {
    personalInfo,
    summary,
    skills,
    experience,
    projects,
    education,
  };

  runWordRecallCheck(options?.sourceTextForRecall, json, unclassified, warnings);

  return {
    name,
    json,
    unclassified,
    warnings,
  };
}
