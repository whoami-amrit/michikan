import { ArrowUpRight01Icon, CheckmarkCircle02Icon, LockIcon } from '@hugeicons/core-free-icons';
import { useMemo, useState } from 'react';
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
  filterFindingGroups,
  type FindingFilterType,
  type FindingSeverityType,
  getFindingSeverity,
  groupFindings,
} from '@/lib/resume-analysis';
import { type IResolvedFinding } from '@/lib/resume-lint';

interface IFindingFilterChip {
  id: FindingFilterType;
  label: string;
}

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

const FILTER_CHIPS: readonly IFindingFilterChip[] = [
  { id: 'all', label: 'All' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
];

const SEVERITY_BADGES: Record<FindingSeverityType, { label: string; className?: string }> = {
  high: {
    label: 'High',
    className: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300',
  },
  medium: {
    label: 'Medium',
    className: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  },
  low: {
    label: 'Low',
  },
};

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
  const [selectedFilter, setSelectedFilter] = useState<FindingFilterType>('all');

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

  const activeFilter = counts[selectedFilter] > 0 ? selectedFilter : 'all';
  const filteredGroups = filterFindingGroups(groups, activeFilter);

  const summaryParts: string[] = [];
  if (counts.high > 0) {
    summaryParts.push(`${counts.high} high`);
  }
  if (counts.medium > 0) {
    summaryParts.push(`${counts.medium} medium`);
  }
  if (counts.low > 0) {
    summaryParts.push(`${counts.low} low`);
  }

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
          <p className="text-sm text-muted-foreground tabular-nums">
            {counts.all === 0
              ? 'No deterministic lint issues found.'
              : `${counts.all} deterministic ${counts.all === 1 ? 'issue' : 'issues'} found${summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : ''}`}
          </p>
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
        <>
          <div
            role="group"
            aria-label="Filter findings"
            className="flex flex-wrap items-center gap-2"
          >
            {FILTER_CHIPS.map(({ id, label }) => {
              const count = counts[id];
              const isActive = activeFilter === id;

              if (!count) {
                return null;
              }

              return (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant={isActive ? 'default' : 'outline'}
                  aria-pressed={isActive}
                  onClick={() => setSelectedFilter(isActive && id !== 'all' ? 'all' : id)}
                >
                  <span>{label}</span>
                  <span
                    className={
                      isActive
                        ? 'text-xs text-primary-foreground/80 tabular-nums'
                        : 'text-xs text-muted-foreground tabular-nums'
                    }
                  >
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>

          <div className="flex flex-col gap-6">
            {filteredGroups.map((group) => (
              <section key={group.sectionId} className="flex flex-col gap-2.5">
                <div className="flex items-baseline justify-between gap-2 px-1">
                  <h3 className="text-sm font-medium text-foreground">{group.title}</h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {group.findings.length} {group.findings.length === 1 ? 'issue' : 'issues'}
                  </span>
                </div>
                <div className="divide-y overflow-hidden rounded-2xl border bg-card">
                  {group.findings.map(({ finding, resolved }, index) => {
                    const key = `${finding.source}-${finding.section_id}-${finding.issue}-${index}`;
                    const severity = getFindingSeverity(finding.issue);
                    const severityBadge = SEVERITY_BADGES[severity];

                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onOpenField(resolved)}
                        className="group flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
                      >
                        <div className="flex w-full items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-foreground">{resolved.label}</span>
                            {resolved.line !== undefined && (
                              <span className="text-xs text-muted-foreground tabular-nums">
                                Bullet {resolved.line}
                              </span>
                            )}
                            <Badge variant="secondary" className={severityBadge.className}>
                              {severityBadge.label}
                            </Badge>
                          </div>
                          <span className="ml-auto flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium text-muted-foreground opacity-100 transition-opacity duration-150 group-hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100">
                            <span className="hidden sm:inline">Edit</span>
                            <Icon
                              icon={ArrowUpRight01Icon}
                              className="size-3.5 sm:size-3"
                              aria-hidden
                            />
                          </span>
                        </div>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          {finding.fix}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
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
              {card.rows.map((row) => {
                const severityBadge = SEVERITY_BADGES[row.severity];
                return (
                  <div key={row.label} className="flex flex-col gap-1.5 px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{row.label}</span>
                      {row.bullet !== undefined && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          Bullet {row.bullet}
                        </span>
                      )}
                      <Badge variant="secondary" className={severityBadge.className}>
                        {severityBadge.label}
                      </Badge>
                    </div>
                    <p className="text-sm leading-relaxed text-muted-foreground">{row.fix}</p>
                  </div>
                );
              })}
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
