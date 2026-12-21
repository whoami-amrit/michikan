import { Add01Icon, Cancel01Icon, TriangleAlertIcon } from '@hugeicons/core-free-icons';
import {
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { SortableDragHandle, SortableItem, SortableList } from '@/components/ui/sortable';
import {
  type IResolvedFinding,
  resumeBulletFieldId,
  resumeFieldId,
  useFieldLintFindings,
} from '@/lib/resume-lint';
import { cn } from '@/lib/utils';

interface IBulletRow {
  id: string;
  text: string;
}

interface IHighlightsState {
  syncedValue: string;
  rows: IBulletRow[];
}

interface IPendingFocus {
  rowId: string;
  caret?: number;
}

export interface IHighlightsInputProps {
  fieldName: string;
  value?: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  placeholder?: string;
  maxHeightClassName?: string;
  disabled?: boolean;
}

const LEADING_BULLET_REGEX = /^\s*(?:[•●◦▪▫‣⁃–—]|[-*])\s+/;
const STANDALONE_BULLET_REGEX = /^\s*[•●◦▪▫‣⁃]\s*/;

let rowIdCounter = 0;

function createRowId(prefix: string): string {
  rowIdCounter += 1;
  return `${prefix}-row-${rowIdCounter}`;
}

function stripBulletPrefix(line: string): string {
  return line.replace(LEADING_BULLET_REGEX, '').replace(STANDALONE_BULLET_REGEX, '');
}

function parseHighlightsToRows(value: string, prefix: string): IBulletRow[] {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return [{ id: createRowId(prefix), text: '' }];
  }

  return lines.map((text) => ({
    id: createRowId(prefix),
    text,
  }));
}

function serializeRows(rows: readonly IBulletRow[]): string {
  return rows
    .map((row) => row.text.replace(/\r?\n/g, ' '))
    .filter((text) => text.trim().length > 0)
    .join('\n');
}

function reorderList<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) {
    next.splice(to, 0, moved);
  }
  return next;
}

function InlineBulletFindings({ findings }: { findings: readonly IResolvedFinding[] }) {
  if (findings.length === 0) {
    return null;
  }

  return (
    <ul data-slot="resume-lint-findings" className="mt-1 flex flex-col gap-1 pb-0.5">
      {findings.map(({ finding, label }, index) => (
        <li
          key={`${finding.section_id}:${finding.issue}:${index}`}
          className="flex items-start gap-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-400"
        >
          <Icon icon={TriangleAlertIcon} className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-medium">{label}.</span> {finding.fix}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function HighlightsInput({
  fieldName,
  value,
  onChange,
  onBlur,
  invalid = false,
  placeholder = 'Led migration of 14 services to edge caching, cutting p95 latency by 42%.',
  maxHeightClassName = 'max-h-80',
  disabled = false,
}: IHighlightsInputProps) {
  const instanceId = useId();
  const anchorId = resumeFieldId(fieldName);
  const normalizedProp = value ?? '';

  const [state, setState] = useState<IHighlightsState>(() => ({
    syncedValue: normalizedProp,
    rows: parseHighlightsToRows(normalizedProp, instanceId),
  }));

  if (normalizedProp !== state.syncedValue) {
    setState({
      syncedValue: normalizedProp,
      rows: parseHighlightsToRows(normalizedProp, instanceId),
    });
  }

  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusRef = useRef<IPendingFocus | null>(null);

  const findings = useFieldLintFindings(fieldName);

  const { rowEntries, unattachedFindings } = useMemo(() => {
    const byBullet = new Map<number, IResolvedFinding[]>();
    const unattached: IResolvedFinding[] = [];

    for (const item of findings) {
      if (item.line === undefined) {
        unattached.push(item);
        continue;
      }

      const list = byBullet.get(item.line);
      if (list) {
        list.push(item);
      } else {
        byBullet.set(item.line, [item]);
      }
    }

    let kept = 0;
    const matchedLines = new Set<number>();
    const entries = state.rows.map((row) => {
      const hasContent = row.text.trim().length > 0;
      const bulletNumber = hasContent ? ++kept : undefined;
      const rowFindings = bulletNumber !== undefined ? (byBullet.get(bulletNumber) ?? []) : [];

      if (bulletNumber !== undefined && rowFindings.length > 0) {
        matchedLines.add(bulletNumber);
      }

      return { row, bulletNumber, rowFindings };
    });

    for (const [line, list] of byBullet.entries()) {
      if (!matchedLines.has(line)) {
        unattached.push(...list);
      }
    }

    return { rowEntries: entries, unattachedFindings: unattached };
  }, [findings, state.rows]);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) {
      return;
    }

    pendingFocusRef.current = null;
    const textarea = textareaRefs.current.get(pending.rowId);
    if (!textarea) {
      return;
    }

    textarea.focus();
    if (pending.caret !== undefined) {
      const pos = Math.min(pending.caret, textarea.value.length);
      textarea.setSelectionRange(pos, pos);
    }
  }, [state.rows]);

  const commitRows = (nextRows: IBulletRow[], nextFocus?: IPendingFocus) => {
    const safeRows = nextRows.length > 0 ? nextRows : [{ id: createRowId(instanceId), text: '' }];
    if (nextFocus) {
      pendingFocusRef.current = nextFocus;
    }

    const prevSerialized = serializeRows(state.rows);
    const nextSerialized = serializeRows(safeRows);

    if (nextSerialized !== prevSerialized) {
      setState({ syncedValue: nextSerialized, rows: safeRows });
      onChange(nextSerialized);
    } else {
      setState((prev) => ({ syncedValue: prev.syncedValue, rows: safeRows }));
    }
  };

  const handleRowChange = (index: number, rawValue: string) => {
    if (!/\r?\n/.test(rawValue)) {
      const nextRows = state.rows.map((row, i) => (i === index ? { ...row, text: rawValue } : row));
      commitRows(nextRows);
      return;
    }

    const parts = rawValue.split(/\r?\n/);
    const currentRow = state.rows.at(index);
    if (!currentRow) {
      return;
    }

    const updatedCurrent: IBulletRow = { ...currentRow, text: parts[0] ?? '' };
    const insertedRows: IBulletRow[] = parts.slice(1).map((part) => ({
      id: createRowId(instanceId),
      text: stripBulletPrefix(part),
    }));

    const nextRows = [
      ...state.rows.slice(0, index),
      updatedCurrent,
      ...insertedRows,
      ...state.rows.slice(index + 1),
    ];
    const focusRow = insertedRows[insertedRows.length - 1] ?? updatedCurrent;
    commitRows(nextRows, { rowId: focusRow.id, caret: focusRow.text.length });
  };

  const handleRowKeyDown = (index: number, event: KeyboardEvent<HTMLTextAreaElement>) => {
    const row = state.rows.at(index);
    if (!row) {
      return;
    }

    const textarea = event.currentTarget;
    const { selectionStart, selectionEnd } = textarea;

    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();

      if (row.text.trim().length === 0 && index === state.rows.length - 1) {
        return;
      }

      const before = row.text.slice(0, selectionStart);
      const after = row.text.slice(selectionEnd);
      const newRow: IBulletRow = {
        id: createRowId(instanceId),
        text: after.replace(/^\s+/, ''),
      };

      const nextRows = [
        ...state.rows.slice(0, index),
        { ...row, text: before.replace(/\s+$/, '') },
        newRow,
        ...state.rows.slice(index + 1),
      ];

      commitRows(nextRows, { rowId: newRow.id, caret: 0 });
      return;
    }

    if (event.key === 'Backspace' && selectionStart === 0 && selectionEnd === 0 && index > 0) {
      const prevRow = state.rows.at(index - 1);
      if (!prevRow) {
        return;
      }

      event.preventDefault();
      const caret = prevRow.text.length;
      const mergedText = `${prevRow.text}${row.text}`;
      const nextRows = [
        ...state.rows.slice(0, index - 1),
        { ...prevRow, text: mergedText },
        ...state.rows.slice(index + 1),
      ];

      commitRows(nextRows, { rowId: prevRow.id, caret });
      return;
    }

    if (event.key === 'ArrowUp' && selectionStart === 0 && selectionEnd === 0 && index > 0) {
      const prevRow = state.rows.at(index - 1);
      if (!prevRow) {
        return;
      }

      event.preventDefault();
      const prevTextarea = textareaRefs.current.get(prevRow.id);
      if (prevTextarea) {
        prevTextarea.focus();
        prevTextarea.setSelectionRange(prevTextarea.value.length, prevTextarea.value.length);
      }
      return;
    }

    if (
      event.key === 'ArrowDown' &&
      selectionStart === row.text.length &&
      selectionEnd === row.text.length &&
      index < state.rows.length - 1
    ) {
      const nextRow = state.rows.at(index + 1);
      if (!nextRow) {
        return;
      }

      event.preventDefault();
      const nextTextarea = textareaRefs.current.get(nextRow.id);
      if (nextTextarea) {
        nextTextarea.focus();
        nextTextarea.setSelectionRange(0, 0);
      }
    }
  };

  const handleRowPaste = (index: number, event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text/plain');
    if (!pasted) {
      return;
    }

    const row = state.rows.at(index);
    if (!row) {
      return;
    }

    const hasMultipleLines = /\r?\n/.test(pasted);
    const hasLeadingBullet =
      LEADING_BULLET_REGEX.test(pasted) || STANDALONE_BULLET_REGEX.test(pasted);

    if (!hasMultipleLines && !hasLeadingBullet) {
      return;
    }

    const cleanedLines = pasted
      .split(/\r?\n/)
      .map((line) => stripBulletPrefix(line).trim())
      .filter((line) => line.length > 0);

    if (cleanedLines.length === 0) {
      return;
    }

    event.preventDefault();
    const textarea = event.currentTarget;
    const before = row.text.slice(0, textarea.selectionStart);
    const after = row.text.slice(textarea.selectionEnd);

    if (cleanedLines.length === 1) {
      const inserted = cleanedLines[0] ?? '';
      const nextText = `${before}${inserted}${after}`;
      const nextRows = state.rows.map((item, i) =>
        i === index ? { ...item, text: nextText } : item,
      );
      commitRows(nextRows, { rowId: row.id, caret: before.length + inserted.length });
      return;
    }

    const firstLine = `${before}${cleanedLines[0] ?? ''}`;
    const lastLineRaw = cleanedLines[cleanedLines.length - 1] ?? '';
    const lastLine = `${lastLineRaw}${after}`;
    const middleLines = cleanedLines.slice(1, -1);

    const updatedCurrent: IBulletRow = { ...row, text: firstLine };
    const newMiddleRows: IBulletRow[] = middleLines.map((text) => ({
      id: createRowId(instanceId),
      text,
    }));
    const newLastRow: IBulletRow = {
      id: createRowId(instanceId),
      text: lastLine,
    };

    const nextRows = [
      ...state.rows.slice(0, index),
      updatedCurrent,
      ...newMiddleRows,
      newLastRow,
      ...state.rows.slice(index + 1),
    ];

    commitRows(nextRows, { rowId: newLastRow.id, caret: lastLineRaw.length });
  };

  const handleRemoveRow = (index: number) => {
    if (state.rows.length <= 1) {
      const onlyRow = state.rows.at(0);
      if (!onlyRow || onlyRow.text.length === 0) {
        return;
      }

      commitRows([{ ...onlyRow, text: '' }], { rowId: onlyRow.id, caret: 0 });
      return;
    }

    const targetFocusRow = state.rows.at(index - 1) ?? state.rows.at(index + 1);
    const nextRows = state.rows.filter((_, i) => i !== index);
    commitRows(
      nextRows,
      targetFocusRow ? { rowId: targetFocusRow.id, caret: targetFocusRow.text.length } : undefined,
    );
  };

  const handleAddRow = () => {
    const lastRow = state.rows.at(-1);
    if (lastRow?.text.trim().length === 0) {
      textareaRefs.current.get(lastRow.id)?.focus();
      return;
    }

    const newRow: IBulletRow = { id: createRowId(instanceId), text: '' };
    commitRows([...state.rows, newRow], { rowId: newRow.id, caret: 0 });
  };

  const handleReorder = (oldIndex: number, newIndex: number) => {
    commitRows(reorderList(state.rows, oldIndex, newIndex));
  };

  const handleContainerBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && containerRef.current?.contains(nextTarget)) {
      return;
    }

    onBlur?.();
  };

  const canReorder = !disabled && state.rows.length > 1;
  const showSingleEmptyRow = state.rows.length === 1 && state.rows[0]?.text.length === 0;

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={containerRef}
        id={anchorId}
        role="group"
        aria-invalid={invalid || undefined}
        onBlur={handleContainerBlur}
        data-slot="highlights-input"
        className={cn(
          'flex w-full flex-col overflow-hidden rounded-2xl border border-transparent bg-input/50 transition-[color,box-shadow,background-color]',
          'has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-ring/30',
          'aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-3 aria-[invalid=true]:ring-destructive/20 dark:aria-[invalid=true]:border-destructive/50 dark:aria-[invalid=true]:ring-destructive/40',
          disabled && 'cursor-not-allowed opacity-50',
        )}
      >
        <div className={cn('overflow-y-auto', maxHeightClassName)}>
          <SortableList
            items={state.rows.map((row) => row.id)}
            onReorder={handleReorder}
            disabled={!canReorder}
            className="gap-0 divide-y divide-border/40"
          >
            {rowEntries.map(({ row, bulletNumber, rowFindings }, index) => (
              <SortableItem
                key={row.id}
                id={row.id}
                disabled={!canReorder}
                className="group/bullet px-2 py-1.5 data-[dragging]:rounded-xl data-[dragging]:bg-card"
              >
                <div className="flex items-start gap-1">
                  <SortableDragHandle
                    size="icon-xs"
                    aria-label={`Reorder highlight ${index + 1}`}
                    disabled={!canReorder}
                    className={cn(
                      'mt-0.5 shrink-0 transition-opacity',
                      canReorder
                        ? 'opacity-50 sm:opacity-35 sm:group-hover/bullet:opacity-100 sm:group-focus-within/bullet:opacity-100 focus-visible:opacity-100'
                        : 'opacity-25',
                    )}
                  />
                  <span
                    aria-hidden
                    className="mt-2.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/70"
                  />
                  <div className="min-w-0 flex-1 pl-1.5">
                    <textarea
                      ref={(node) => {
                        if (node) {
                          textareaRefs.current.set(row.id, node);
                        } else {
                          textareaRefs.current.delete(row.id);
                        }
                      }}
                      id={
                        bulletNumber !== undefined
                          ? resumeBulletFieldId(anchorId, bulletNumber)
                          : undefined
                      }
                      rows={1}
                      value={row.text}
                      disabled={disabled}
                      placeholder={
                        index === 0 ? placeholder : 'Add another impact-focused bullet...'
                      }
                      aria-label={`Highlight ${index + 1}`}
                      onChange={(event) => handleRowChange(index, event.target.value)}
                      onKeyDown={(event) => handleRowKeyDown(index, event)}
                      onPaste={(event) => handleRowPaste(index, event)}
                      className="block field-sizing-content min-h-7 w-full resize-none bg-transparent py-1 text-base leading-snug outline-none placeholder:text-muted-foreground/70 md:text-sm"
                    />
                    <InlineBulletFindings findings={rowFindings} />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={disabled || showSingleEmptyRow}
                    aria-label={
                      state.rows.length === 1 ? 'Clear highlight' : `Remove highlight ${index + 1}`
                    }
                    onClick={() => handleRemoveRow(index)}
                    className={cn(
                      'mt-0.5 size-6 shrink-0 text-muted-foreground transition-opacity hover:text-destructive',
                      showSingleEmptyRow
                        ? 'pointer-events-none opacity-0'
                        : 'opacity-60 sm:opacity-0 sm:group-hover/bullet:opacity-100 sm:group-focus-within/bullet:opacity-100 focus-visible:opacity-100',
                    )}
                  >
                    <Icon icon={Cancel01Icon} className="size-3.5" />
                  </Button>
                </div>
              </SortableItem>
            ))}
          </SortableList>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={handleAddRow}
          className="flex w-full items-center justify-between gap-2 border-t border-border/40 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:bg-muted/40 focus-visible:text-foreground focus-visible:outline-none disabled:pointer-events-none"
        >
          <span className="inline-flex items-center gap-1.5">
            <Icon icon={Add01Icon} className="size-3.5" />
            Add bullet
          </span>
        </button>
      </div>
      {unattachedFindings.length > 0 && (
        <ul data-slot="resume-lint-findings" className="flex flex-col gap-1">
          {unattachedFindings.map(({ finding, label, line }, index) => (
            <li
              key={`${finding.section_id}:${finding.issue}:${index}`}
              className="flex items-start gap-2 text-sm text-amber-600 dark:text-amber-400"
            >
              <Icon icon={TriangleAlertIcon} className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {line !== undefined && <span className="font-medium">Bullet {line}: </span>}
                <span className="font-medium">{label}.</span> {finding.fix}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
