import { Cancel01Icon, TriangleAlertIcon } from '@hugeicons/core-free-icons';
import type { IExtractionWarning } from 'shared';

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

interface IExtractionWarningsBannerProps {
  warnings: IExtractionWarning[];
  onDismiss: () => Promise<void> | void;
  isDismissing?: boolean;
}

export function ExtractionWarningsBanner({
  warnings,
  onDismiss,
  isDismissing = false,
}: IExtractionWarningsBannerProps) {
  const visibleWarnings = warnings.filter((warning) => warning.code !== 'MISSING_REQUIRED_FIELD');

  if (visibleWarnings.length === 0) {
    return null;
  }

  return (
    <Alert variant="warning">
      <Icon icon={TriangleAlertIcon} aria-hidden />
      <AlertTitle>Review extracted resume details</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4 space-y-1">
          {visibleWarnings.map((warning, index) => (
            <li key={`${warning.code}-${warning.fieldPath}-${index}`}>{warning.message}</li>
          ))}
        </ul>
      </AlertDescription>
      <AlertAction>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isDismissing}
          onClick={() => {
            void onDismiss();
          }}
        >
          <Icon icon={Cancel01Icon} />
          Dismiss
        </Button>
      </AlertAction>
    </Alert>
  );
}
