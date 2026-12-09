import { ArrowUpRight01Icon, SparklesIcon } from '@hugeicons/core-free-icons';
import { useState } from 'react';
import { type IResumeAnalysisSnapshot } from 'shared';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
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

interface IFindingProps {
  resolved: Pick<IResolvedFinding, 'label' | 'line'>;
  severity: FindingSeverityType;
  fix: string;
}

const FILTER_CHIPS: readonly IFindingFilterChip[] = [
  { id: 'all', label: 'All' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
  { id: 'quick-fixes', label: 'Quick fixes' },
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

function FindingBody({ resolved, severity, fix }: IFindingProps) {
  const severityBadge = SEVERITY_BADGES[severity];

  return (
    <>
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
          <Icon icon={ArrowUpRight01Icon} className="size-3.5 sm:size-3" aria-hidden />
        </span>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{fix}</p>
    </>
  );
}

export function AnalysisReport({
  report,
  resumeJson,
  usageLabel,
  showReanalyse = false,
  isReanalysing = false,
  onReanalyse,
  onOpenField,
}: {
  report: IResumeAnalysisSnapshot;
  resumeJson: unknown;
  usageLabel?: string;
  showReanalyse?: boolean;
  isReanalysing?: boolean;
  onReanalyse?: () => void;
  onOpenField: (target: IResolvedFinding) => void;
}) {
  const [selectedFilter, setSelectedFilter] = useState<FindingFilterType>('all');

  const groups = groupFindings(report, resumeJson);
  const resolvedFindings = groups.flatMap((group) => group.findings.map(({ finding }) => finding));
  const counts = countFindingsByFilter(resolvedFindings);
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
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline gap-2">
            <span className="font-heading text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">
              {report.score}
            </span>
            <span className="text-sm font-medium text-muted-foreground tabular-nums">/ 100</span>
          </div>
          <p className="text-sm text-muted-foreground tabular-nums">
            {counts.all === 0
              ? 'No wording or formatting issues found.'
              : `${counts.all} ${counts.all === 1 ? 'finding' : 'findings'}${summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : ''}`}
          </p>
        </div>

        {(Boolean(usageLabel) || (showReanalyse && Boolean(onReanalyse))) && (
          <div className="flex flex-col items-start gap-2 sm:items-end">
            {showReanalyse && onReanalyse && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isReanalysing}
                onClick={onReanalyse}
              >
                {isReanalysing ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Icon icon={SparklesIcon} aria-hidden />
                )}
                Re-analyse
              </Button>
            )}
            {usageLabel && (
              <span className="text-xs text-muted-foreground tabular-nums">{usageLabel}</span>
            )}
          </div>
        )}
      </div>

      {groups.length > 0 && (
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

                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onOpenField(resolved)}
                        className="group flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
                      >
                        <FindingBody resolved={resolved} severity={severity} fix={finding.fix} />
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
