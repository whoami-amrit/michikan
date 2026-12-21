import { CheckmarkCircle02Icon, LockIcon } from '@hugeicons/core-free-icons';
import { useMemo } from 'react';
import {
  buildIdMap,
  type ICreateResumeDtoInput,
  type IResumeAnalysisSnapshot,
  lintResume,
} from 'shared';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import {
  countFindingsByFilter,
  type FindingSeverityType,
  groupFindings,
} from '@/lib/resume-analysis';
import { type IResolvedFinding } from '@/lib/resume-lint';

import { AnalysisFindingsList, FindingsSummary, SeverityBadge } from './analysis-findings';

interface ILockedPreviewRow {
  label: string;
  bullet?: number;
  severity: FindingSeverityType;
  fix: string;
}

interface ILockedPreviewCard {
  id: string;
  title: string;
  description: string;
  rows: readonly ILockedPreviewRow[];
}

const LOCKED_PREVIEW_CARDS: readonly ILockedPreviewCard[] = [
  {
    id: 'impact',
    title: 'Impact & Outcomes Audit',
    description: 'Surface missing metrics, vague claims, and unclear personal ownership.',
    rows: [
      {
        label: 'No result stated',
        bullet: 1,
        severity: 'medium',
        fix: 'Add a concrete latency, throughput, or business outcome showing the effect of your work.',
      },
      {
        label: 'Vague claim',
        bullet: 2,
        severity: 'medium',
        fix: 'Replace broad phrasing with the exact mechanism and measurable scale you delivered.',
      },
      {
        label: 'Unclear personal contribution',
        bullet: 3,
        severity: 'medium',
        fix: 'Clarify the architecture or implementation piece you personally owned on the project.',
      },
    ],
  },
  {
    id: 'skills',
    title: 'Skills Alignment Check',
    description:
      'Catch skills demonstrated in bullets that are missing from Skills and vice versa.',
    rows: [
      {
        label: 'Skill missing from Skills',
        severity: 'low',
        fix: 'Add gRPC to your Frameworks & Tools section because it appears in your project entry.',
      },
      {
        label: 'Skill never demonstrated',
        severity: 'low',
        fix: 'Show Docker in an experience or project bullet, or trim unused entries from Skills.',
      },
      {
        label: 'Technology name miscased',
        severity: 'low',
        fix: 'Standardize capitalization across PostgreSQL, Node.js, and TypeScript references.',
      },
    ],
  },
  {
    id: 'structure',
    title: 'Structure & PII Review',
    description: 'Flag sensitive personal details, unnecessary summaries, and misclassified roles.',
    rows: [
      {
        label: 'Personal information',
        severity: 'high',
        fix: 'Remove private identifiers such as street addresses or unnecessary personal metadata.',
      },
      {
        label: 'Summary not needed',
        severity: 'medium',
        fix: 'Skip the summary unless framing a career change, leadership scope, or employment gap.',
      },
      {
        label: 'Unpaid activity listed as work',
        severity: 'high',
        fix: 'Move unpaid student clubs or academic work out of paid Work Experience.',
      },
    ],
  },
];

export function GuestAnalysisReport({
  resumeJson,
  onOpenField,
  onRequestLogin,
}: {
  resumeJson: ICreateResumeDtoInput['json'];
  onOpenField: (target: IResolvedFinding) => void;
  onRequestLogin: () => void;
}) {
  const { groups, counts } = useMemo(() => {
    const idMap = buildIdMap(resumeJson);
    const findings = lintResume(resumeJson);
    const snapshot: IResumeAnalysisSnapshot = {
      score: 0,
      resumeJsonUpdatedAt: '',
      analysedAt: '',
      idMap,
      findings,
    };
    const nextGroups = groupFindings(snapshot, resumeJson);
    const resolvedFindings = nextGroups.flatMap((group) =>
      group.findings.map(({ finding }) => finding),
    );
    return {
      groups: nextGroups,
      counts: countFindingsByFilter(resolvedFindings),
    };
  }, [resumeJson]);

  return (
    <div className="flex flex-col gap-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-5">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-3">
            <div
              aria-hidden
              className="pointer-events-none flex items-baseline gap-2 blur-sm select-none"
            >
              <span className="font-heading text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">
                82
              </span>
              <span className="text-sm font-medium text-muted-foreground tabular-nums">/ 100</span>
            </div>
            <Badge variant="secondary" className="gap-1">
              <Icon icon={LockIcon} className="size-3" aria-hidden />
              <span>AI Score</span>
            </Badge>
          </div>
          <FindingsSummary
            counts={counts}
            emptyText="No deterministic lint issues found."
            singularLabel="deterministic issue found"
            pluralLabel="deterministic issues found"
          />
        </div>

        <Button type="button" size="sm" onClick={onRequestLogin}>
          <Icon icon={LockIcon} aria-hidden />
          Unlock AI Score · Log in
        </Button>
      </div>

      {groups.length === 0 ? (
        <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-emerald-600 dark:text-emerald-400">
            <Icon icon={CheckmarkCircle02Icon} className="size-4" aria-hidden />
          </div>
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-medium text-foreground">
              Zero deterministic lint issues found
            </p>
            <p className="text-sm text-muted-foreground">
              Your formatting and phrasing passed every local check. Log in to unlock the full AI
              audit for impact, skill alignment, and structure review.
            </p>
          </div>
        </div>
      ) : (
        <AnalysisFindingsList groups={groups} counts={counts} onOpenField={onOpenField} />
      )}

      <div className="flex flex-col gap-4">
        {LOCKED_PREVIEW_CARDS.map((card) => (
          <div
            key={card.id}
            className="relative min-h-60 overflow-hidden rounded-2xl border bg-card"
          >
            <div
              aria-hidden
              className="pointer-events-none divide-y opacity-80 blur-[5px] select-none"
            >
              {card.rows.map((row) => (
                <div key={row.label} className="flex flex-col gap-1.5 px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{row.label}</span>
                    {row.bullet !== undefined && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Bullet {row.bullet}
                      </span>
                    )}
                    <SeverityBadge severity={row.severity} />
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">{row.fix}</p>
                </div>
              ))}
            </div>

            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-card/65 p-5 text-center backdrop-blur-[2px]">
              <div className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Icon icon={LockIcon} className="size-4" aria-hidden />
              </div>
              <h3 className="font-heading text-base font-medium text-foreground">{card.title}</h3>
              <p className="max-w-md text-sm text-muted-foreground">{card.description}</p>
              <Button type="button" size="sm" variant="secondary" onClick={onRequestLogin}>
                Log in to unlock
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
