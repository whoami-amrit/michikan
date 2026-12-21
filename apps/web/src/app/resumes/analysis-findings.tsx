import { ArrowUpRight01Icon } from '@hugeicons/core-free-icons';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import {
  filterFindingGroups,
  type FindingFilterType,
  type FindingSeverityType,
  getFindingSeverity,
  type IFindingGroup,
} from '@/lib/resume-analysis';
import { type IResolvedFinding } from '@/lib/resume-lint';

interface IFindingFilterChip {
  id: FindingFilterType;
  label: string;
}

const BASE_FILTER_CHIPS: readonly IFindingFilterChip[] = [
  { id: 'all', label: 'All' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
];

const QUICK_FIX_CHIP: IFindingFilterChip = { id: 'quick-fixes', label: 'Quick fixes' };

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

function buildSeveritySummary(counts: Record<FindingFilterType, number>): string[] {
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
  return summaryParts;
}

export function SeverityBadge({ severity }: { severity: FindingSeverityType }) {
  const severityBadge = SEVERITY_BADGES[severity];

  return (
    <Badge variant="secondary" className={severityBadge.className}>
      {severityBadge.label}
    </Badge>
  );
}

export function FindingsSummary({
  counts,
  emptyText,
  singularLabel,
  pluralLabel,
}: {
  counts: Record<FindingFilterType, number>;
  emptyText: string;
  singularLabel: string;
  pluralLabel: string;
}) {
  if (counts.all === 0) {
    return <p className="text-sm text-muted-foreground tabular-nums">{emptyText}</p>;
  }

  const summaryParts = buildSeveritySummary(counts);
  const label = counts.all === 1 ? singularLabel : pluralLabel;
  const suffix = summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : '';

  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      {counts.all} {label}
      {suffix}
    </p>
  );
}

export function AnalysisFindingsList({
  groups,
  counts,
  showQuickFixes = false,
  onOpenField,
}: {
  groups: readonly IFindingGroup[];
  counts: Record<FindingFilterType, number>;
  showQuickFixes?: boolean;
  onOpenField: (target: IResolvedFinding) => void;
}) {
  const [selectedFilter, setSelectedFilter] = useState<FindingFilterType>('all');

  if (groups.length === 0) {
    return null;
  }

  const chips = showQuickFixes ? [...BASE_FILTER_CHIPS, QUICK_FIX_CHIP] : BASE_FILTER_CHIPS;
  const activeFilter = counts[selectedFilter] > 0 ? selectedFilter : 'all';
  const filteredGroups = filterFindingGroups(groups, activeFilter);

  return (
    <>
      <div role="group" aria-label="Filter findings" className="flex flex-wrap items-center gap-2">
        {chips.map(({ id, label }) => {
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
                    <div className="flex w-full items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{resolved.label}</span>
                        {resolved.line !== undefined && (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            Bullet {resolved.line}
                          </span>
                        )}
                        <SeverityBadge severity={severity} />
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
                    <p className="text-sm leading-relaxed text-muted-foreground">{finding.fix}</p>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
