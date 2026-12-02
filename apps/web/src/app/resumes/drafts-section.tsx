import { ArrowDown01Icon, Delete02Icon } from '@hugeicons/core-free-icons';
import { ResumeExtractionStatus } from 'db';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { IResumeDraftListItem } from 'shared';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

interface IDraftsSectionProps {
  drafts: IResumeDraftListItem[];
  onDelete: (id: string) => Promise<void>;
  deletingId: string | null;
}

const getExpiryLabel = (expiresAt: Date | string, nowMs: number): string => {
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days < 1) {
    return 'Expires today';
  }

  return `Expires in ${days}d`;
};

function DraftStatusBadge({ status }: { status: ResumeExtractionStatus }) {
  if (status === ResumeExtractionStatus.QUEUED || status === ResumeExtractionStatus.PROCESSING) {
    return (
      <Badge variant="secondary">
        <Spinner className="size-3" />
        Extracting...
      </Badge>
    );
  }

  if (status === ResumeExtractionStatus.FAILED) {
    return <Badge variant="destructive">Extraction failed</Badge>;
  }

  return <Badge variant="secondary">Draft</Badge>;
}

export function DraftsSection({ drafts, onDelete, deletingId }: IDraftsSectionProps) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(true);
  const [nowMs] = useState(() => Date.now());

  if (drafts.length === 0) {
    return null;
  }

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className="flex flex-col gap-2">
      <CollapsibleTrigger
        render={
          <button
            type="button"
            className="flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          />
        }
      >
        <Icon
          icon={ArrowDown01Icon}
          className={cn('size-4 transition-transform', !isOpen && '-rotate-90')}
        />
        <span>Drafts ({drafts.length})</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="rounded-2xl border divide-y overflow-hidden bg-card">
          {drafts.map((draft) => {
            const isDeleting = deletingId === draft.id;
            return (
              <div
                key={draft.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  void navigate(`/resumes/drafts/${draft.id}`);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    void navigate(`/resumes/drafts/${draft.id}`);
                  }
                }}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/50 hover:cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-medium truncate">{draft.name}</span>
                  <DraftStatusBadge status={draft.extractionStatus} />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    {getExpiryLabel(draft.expiresAt, nowMs)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete draft ${draft.name}`}
                    disabled={isDeleting}
                    onClick={(event) => {
                      event.stopPropagation();
                      void onDelete(draft.id);
                    }}
                  >
                    {isDeleting ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Icon icon={Delete02Icon} className="size-4 text-muted-foreground" />
                    )}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
