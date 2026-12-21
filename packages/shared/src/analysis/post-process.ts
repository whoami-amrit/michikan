import { splitHighlights } from './highlights';
import type { ILooseResumeJson } from './id-map';
import type { ILlmFeedback } from './schema';
import type { IFinding } from './snapshot';
import {
  LLM_ISSUE_CODES,
  type LlmIssueCodeType,
  type MaybeType,
  type SectionIdType,
} from './types';

export const MAX_LLM_FINDINGS = 10;

export interface IPostProcessResumeJson extends ILooseResumeJson {
  experience?: MaybeType<
    readonly {
      title?: MaybeType<string>;
      company?: MaybeType<string>;
      highlights?: MaybeType<string>;
    }[]
  >;
  projects?: MaybeType<
    readonly {
      title?: MaybeType<string>;
      technologies?: MaybeType<string>;
      highlights?: MaybeType<string>;
    }[]
  >;
  education?: MaybeType<
    readonly {
      degree?: MaybeType<string>;
      field?: MaybeType<string>;
    }[]
  >;
}

const PRIORITY: Record<LlmIssueCodeType, number> = Object.fromEntries(
  LLM_ISSUE_CODES.map((code, index) => [code, index]),
) as Record<LlmIssueCodeType, number>;

const SK_MULTI_CODES: ReadonlySet<string> = new Set<LlmIssueCodeType>([
  'HIDDEN_SKILL',
  'ORPHAN_SKILL',
  'TECH_CASING',
]);

const TECH_CASING_FORWARD_REGEX =
  /^(?:write|change|replace|capitalize|spell|update|fix)\s+['"`]?([^'"`]+?)['"`]?\s+(?:as|to|with)\s+['"`]?([^'"`]+?)['"`]?\.?$/i;

const TECH_CASING_REVERSE_REGEX =
  /^use\s+['"`]?([^'"`]+?)['"`]?\s+instead\s+of\s+['"`]?([^'"`]+?)['"`]?\.?$/i;

const MULTI_TOKEN_SEPARATOR_REGEX = /,|\band\b/i;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseTechCasingFix(fix: string): { wrong: string; right: string } | null {
  const trimmed = fix.trim();
  const forward = TECH_CASING_FORWARD_REGEX.exec(trimmed);
  if (forward) {
    const wrong = forward[1].trim();
    const right = forward[2].trim();
    if (
      !wrong ||
      !right ||
      MULTI_TOKEN_SEPARATOR_REGEX.test(wrong) ||
      MULTI_TOKEN_SEPARATOR_REGEX.test(right)
    ) {
      return null;
    }
    return { wrong, right };
  }

  const reverse = TECH_CASING_REVERSE_REGEX.exec(trimmed);
  if (reverse) {
    const right = reverse[1].trim();
    const wrong = reverse[2].trim();
    if (
      !wrong ||
      !right ||
      MULTI_TOKEN_SEPARATOR_REGEX.test(wrong) ||
      MULTI_TOKEN_SEPARATOR_REGEX.test(right)
    ) {
      return null;
    }
    return { wrong, right };
  }

  return null;
}

function containsTokenCaseSensitive(text: string, token: string): boolean {
  const left = token.startsWith('.') ? '(?<![A-Za-z0-9_])' : '(?<![A-Za-z0-9_.])';
  const right = '(?![A-Za-z0-9_])(?!(?:\\.[A-Za-z0-9_]))';
  return new RegExp(`${left}${escapeRegex(token)}${right}`).test(text);
}

function buildSectionTexts(json: IPostProcessResumeJson): Map<SectionIdType, string> {
  const texts = new Map<SectionIdType, string>();

  if (typeof json.summary === 'string' && json.summary.trim()) {
    texts.set('SUM', json.summary);
  }

  const skillLines = (json.skills ?? [])
    .map((entry) => [entry.category?.trim(), entry.skills?.trim()].filter(Boolean).join(': '))
    .filter(Boolean);
  if (skillLines.length > 0) {
    texts.set('SK', skillLines.join('\n'));
  }

  (json.experience ?? []).forEach((entry, i) => {
    const id = `E${i + 1}`;
    texts.set(id, [entry.title?.trim(), entry.company?.trim()].filter(Boolean).join(' '));
    splitHighlights(entry.highlights).forEach((bullet, m) => {
      texts.set(`${id}.${m + 1}`, bullet);
    });
  });

  (json.projects ?? []).forEach((entry, i) => {
    const id = `P${i + 1}`;
    texts.set(id, [entry.title?.trim(), entry.technologies?.trim()].filter(Boolean).join(' '));
    splitHighlights(entry.highlights).forEach((bullet, m) => {
      texts.set(`${id}.${m + 1}`, bullet);
    });
  });

  (json.education ?? []).forEach((entry, i) => {
    texts.set(`ED${i + 1}`, [entry.degree?.trim(), entry.field?.trim()].filter(Boolean).join(' '));
  });

  return texts;
}

function resolveTechCasingItem(
  item: ILlmFeedback['feedback'][number],
  sectionTexts: ReadonlyMap<SectionIdType, string>,
): ILlmFeedback['feedback'][number] | null {
  if (item.issue !== 'TECH_CASING') {
    return item;
  }

  const parsed = parseTechCasingFix(item.fix);
  if (!parsed) {
    return item;
  }

  if (parsed.wrong === parsed.right) {
    return null;
  }

  const citedText = sectionTexts.get(item.section_id);
  if (citedText !== undefined && containsTokenCaseSensitive(citedText, parsed.wrong)) {
    return item;
  }

  for (const [sectionId, text] of sectionTexts) {
    if (containsTokenCaseSensitive(text, parsed.wrong)) {
      return { ...item, section_id: sectionId };
    }
  }

  return null;
}

export function postProcessLlmFindings(
  raw: ILlmFeedback,
  idMap: Readonly<Record<SectionIdType, string>>,
  resumeJson?: IPostProcessResumeJson,
): IFinding[] {
  const sectionOrderMap = new Map(Object.keys(idMap).map((id, index) => [id, index]));
  const sectionTexts = resumeJson ? buildSectionTexts(resumeJson) : null;

  const bestFeedbackByKeyMap = new Map<string, ILlmFeedback['feedback'][number]>();
  for (const rawItem of raw.feedback) {
    if (rawItem.section_id === 'PI') {
      continue;
    }

    const item = sectionTexts ? resolveTechCasingItem(rawItem, sectionTexts) : rawItem;
    if (!item || !sectionOrderMap.has(item.section_id)) {
      continue;
    }

    const key =
      item.section_id === 'SK' && SK_MULTI_CODES.has(item.issue)
        ? `SK:${item.issue}`
        : item.section_id;
    const current = bestFeedbackByKeyMap.get(key);
    if (!current || PRIORITY[item.issue] < PRIORITY[current.issue]) {
      bestFeedbackByKeyMap.set(key, item);
    }
  }

  return [...bestFeedbackByKeyMap.values()]
    .sort(
      (a, b) =>
        PRIORITY[a.issue] - PRIORITY[b.issue] ||
        sectionOrderMap.get(a.section_id)! - sectionOrderMap.get(b.section_id)!,
    )
    .slice(0, MAX_LLM_FINDINGS)
    .map((item) => ({
      source: 'llm' as const,
      section_id: item.section_id,
      issue: item.issue,
      fix: item.fix,
    }));
}
