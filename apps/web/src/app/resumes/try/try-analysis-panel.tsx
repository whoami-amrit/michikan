import {
  AiSearchLinesIcon,
  BotOffIcon,
  RefreshIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from '@hugeicons/core-free-icons';
import { ResumeAnalysisError, ResumeAnalysisStatus } from 'db';
import type { ICreateResumeDtoInput, IGuestAnalysisResponse } from 'shared';

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import type { IResumeJumpTarget } from '@/lib/resume-lint';

import { AnalysisReport } from '../analysis-report';
import { GuestAnalysisReport } from '../guest-analysis-report';

interface ITryAnalysisPanelProps {
  resumeJson: ICreateResumeDtoInput['json'];
  analysisJob: IGuestAnalysisResponse | null;
  analysisRateLimitMessage: string | null;
  isAiAnalysisUngated: boolean;
  isAiAnalysisInProgress: boolean;
  isAnalysisStale: boolean;
  onReanalyse: () => void;
  onOpenField: (target: IResumeJumpTarget) => void;
  onRequestLogin: () => void;
}

export function TryAnalysisPanel({
  resumeJson,
  analysisJob,
  analysisRateLimitMessage,
  isAiAnalysisUngated,
  isAiAnalysisInProgress,
  isAnalysisStale,
  onReanalyse,
  onOpenField,
  onRequestLogin,
}: ITryAnalysisPanelProps) {
  if (isAiAnalysisInProgress) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Spinner />
          </EmptyMedia>
          <EmptyTitle>Analysing your resume</EmptyTitle>
          <EmptyDescription>
            Checking your bullets for impact, clarity, and skill alignment. Results appear
            automatically.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (!isAiAnalysisUngated) {
    return (
      <GuestAnalysisReport
        resumeJson={resumeJson}
        onOpenField={onOpenField}
        onRequestLogin={onRequestLogin}
      />
    );
  }

  if (analysisRateLimitMessage) {
    return (
      <>
        <Alert role="status" variant="warning">
          <Icon icon={TriangleAlertIcon} aria-hidden />
          <AlertTitle>Guest AI analysis limit reached</AlertTitle>
          <AlertDescription>{analysisRateLimitMessage}</AlertDescription>
          <AlertAction>
            <Button type="button" size="sm" onClick={onRequestLogin}>
              Create free account
            </Button>
          </AlertAction>
        </Alert>
        <GuestAnalysisReport
          resumeJson={resumeJson}
          onOpenField={onOpenField}
          onRequestLogin={onRequestLogin}
        />
      </>
    );
  }

  if (analysisJob?.status === ResumeAnalysisStatus.DONE && analysisJob.report) {
    return (
      <div className="flex flex-col gap-6">
        {isAnalysisStale && (
          <Alert role="status" variant="warning">
            <Icon icon={TriangleAlertIcon} aria-hidden />
            <AlertTitle>Resume changed since this analysis</AlertTitle>
            <AlertDescription>Re-analyse to refresh the score and findings.</AlertDescription>
            <AlertAction>
              <Button
                type="button"
                size="sm"
                disabled={isAiAnalysisInProgress}
                onClick={onReanalyse}
              >
                <Icon icon={SparklesIcon} aria-hidden />
                Re-analyse
              </Button>
            </AlertAction>
          </Alert>
        )}
        <AnalysisReport
          report={analysisJob.report}
          resumeJson={resumeJson}
          showReanalyse={!isAnalysisStale}
          isReanalysing={isAiAnalysisInProgress}
          onReanalyse={onReanalyse}
          onOpenField={onOpenField}
        />
      </div>
    );
  }

  if (analysisJob?.status === ResumeAnalysisStatus.FAILED) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon icon={BotOffIcon} aria-hidden />
          </EmptyMedia>
          <EmptyTitle>Analysis failed</EmptyTitle>
          <EmptyDescription>
            {analysisJob.analysisError === ResumeAnalysisError.PROVIDER_UNAVAILABLE
              ? 'The analysis service is unavailable right now. Try again in a moment.'
              : 'Something went wrong while analysing your resume.'}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button type="button" disabled={isAiAnalysisInProgress} onClick={onReanalyse}>
            <Icon icon={RefreshIcon} aria-hidden />
            Try again
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon icon={AiSearchLinesIcon} aria-hidden />
        </EmptyMedia>
        <EmptyTitle>Ready to analyse</EmptyTitle>
        <EmptyDescription>
          Score this resume out of 100 and get line-level wording fixes tied directly to each
          bullet.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button type="button" disabled={isAiAnalysisInProgress} onClick={onReanalyse}>
          <Icon icon={AiSearchLinesIcon} aria-hidden />
          Analyse
        </Button>
      </EmptyContent>
    </Empty>
  );
}
