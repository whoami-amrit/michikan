import { Cancel01Icon, Copy01Icon, SparklesIcon } from '@hugeicons/core-free-icons';
import type { IUnclassifiedBlock, UnclassifiedCategory } from 'shared';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toast } from '@/components/ui/toast';

interface IUnmappedContentSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  blocks: IUnclassifiedBlock[];
  onAppendToSummary: (block: IUnclassifiedBlock) => void;
  onDismissBlock: (blockId: string) => Promise<void> | void;
  dismissingId?: string | null;
}

const CATEGORY_LABELS: Record<UnclassifiedCategory, string> = {
  certifications: 'Certifications',
  publications: 'Publications',
  awards: 'Awards',
  volunteer: 'Volunteer',
  languages: 'Languages',
  interests: 'Interests',
  overflow: 'Overflow',
  other: 'Other',
};

export function UnmappedContentSheet({
  open,
  onOpenChange,
  blocks,
  onAppendToSummary,
  onDismissBlock,
  dismissingId,
}: IUnmappedContentSheetProps) {
  const handleCopy = async (rawText: string) => {
    try {
      await navigator.clipboard.writeText(rawText);
      toast.add({
        type: 'success',
        title: 'Copied to clipboard',
      });
    } catch {
      toast.add({
        type: 'error',
        title: 'Copy failed',
        description: 'Could not access clipboard.',
      });
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-md flex flex-col">
        <SheetHeader>
          <SheetTitle>Unmapped Content ({blocks.length})</SheetTitle>
          <SheetDescription>
            Sections that did not fit standard resume fields. Copy, append to your summary, or
            dismiss them.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-6 pb-6 flex flex-col gap-3">
          {blocks.length === 0 ? (
            <p className="text-sm text-muted-foreground">All unmapped content has been reviewed.</p>
          ) : (
            blocks.map((block) => (
              <Card key={block.id} size="sm">
                <CardHeader>
                  <CardTitle className="text-sm">{block.suggestedTitle}</CardTitle>
                  <CardAction>
                    <Badge variant="secondary">{CATEGORY_LABELS[block.category]}</Badge>
                  </CardAction>
                  <CardDescription className="text-xs">{block.reason}</CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="whitespace-pre-wrap break-words font-sans text-xs bg-muted/50 rounded-xl p-3 max-h-48 overflow-y-auto">
                    {block.rawText}
                  </pre>
                </CardContent>
                <CardFooter className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      void handleCopy(block.rawText);
                    }}
                  >
                    <Icon icon={Copy01Icon} />
                    Copy
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => onAppendToSummary(block)}
                  >
                    <Icon icon={SparklesIcon} />
                    Append to Summary
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={dismissingId === block.id}
                    onClick={() => {
                      void onDismissBlock(block.id);
                    }}
                  >
                    <Icon icon={Cancel01Icon} />
                    Dismiss
                  </Button>
                </CardFooter>
              </Card>
            ))
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
