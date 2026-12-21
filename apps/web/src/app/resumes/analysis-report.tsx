import { SparklesIcon } from '@hugeicons/core-free-icons';
import { type IResumeAnalysisSnapshot } from 'shared';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { countFindingsByFilter, groupFindings } from '@/lib/resume-analysis';
import { type IResolvedFinding } from '@/lib/resume-lint';

import { AnalysisFindingsList, FindingsSummary } from './analysis-findings';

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
  const groups = groupFindings(report, resumeJson);
  const resolvedFindings = groups.flatMap((group) => group.findings.map(({ finding }) => finding));
  const counts = countFindingsByFilter(resolvedFindings);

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
          <FindingsSummary
            counts={counts}
            emptyText="No wording or formatting issues found."
            singularLabel="finding"
            pluralLabel="findings"
          />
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

      <AnalysisFindingsList
        groups={groups}
        counts={counts}
        showQuickFixes
        onOpenField={onOpenField}
      />
    </div>
  );
}
