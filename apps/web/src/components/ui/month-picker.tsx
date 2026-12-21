import { ArrowLeft01Icon, Cancel01Icon } from '@hugeicons/core-free-icons';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface YearMonth {
  year: number;
  month: number;
}

interface MonthPickerProps {
  id?: string;
  value?: string;
  onChange?: (value: string | undefined) => void;
  onBlur?: () => void;
  ref?: React.Ref<HTMLButtonElement>;
  disabled?: boolean;
  invalid?: boolean;
  /** Placeholder text shown when no month is selected. Defaults to 'Select month'. */
  placeholder?: string;
  /** Whether a clear button is shown when a month is selected. */
  clearable?: boolean;
  /** Earliest selectable month. Defaults to 100 years ago. */
  startMonth?: Date;
  /** Latest selectable month. Defaults to the current month. */
  endMonth?: Date;
}

const MONTHS = Array.from({ length: 12 }, (_, month) =>
  new Date(2000, month, 1).toLocaleString('default', { month: 'short' }),
);

const formatValue = ({ year, month }: YearMonth) =>
  `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-15`;

const fromValue = (value?: string): YearMonth | undefined => {
  if (!value) {
    return undefined;
  }

  const date = new Date(value);
  if (isNaN(date.getTime())) {
    return undefined;
  }

  return { year: date.getFullYear(), month: date.getMonth() };
};

const monthsSinceYear0 = ({ year, month }: YearMonth) => year * 12 + month;

const dateToYearMonth = (date: Date): YearMonth => ({
  year: date.getFullYear(),
  month: date.getMonth(),
});

function MonthPicker({
  id,
  value,
  onChange,
  onBlur,
  ref,
  disabled,
  invalid = false,
  placeholder = 'Select month',
  clearable = false,
  startMonth,
  endMonth,
}: MonthPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<'year' | 'month'>('year');
  const [pendingYear, setPendingYear] = React.useState<number>();

  const selected = fromValue(value);
  const now = new Date();
  const minMonth = dateToYearMonth(startMonth ?? new Date(now.getFullYear() - 100, 0));
  const maxMonth = dateToYearMonth(endMonth ?? now);

  const years = Array.from(
    { length: Math.max(0, maxMonth.year - minMonth.year + 1) },
    (_, i) => minMonth.year + i,
  );

  const isMonthInRange = (year: number, month: number) => {
    const index = monthsSinceYear0({ year, month });
    return index >= monthsSinceYear0(minMonth) && index <= monthsSinceYear0(maxMonth);
  };

  const handleOpenChange = (shouldOpen: boolean) => {
    setOpen(shouldOpen);

    if (shouldOpen) {
      if (years.length === 1) {
        setView('month');
        setPendingYear(years[0]);
      } else {
        setView('year');
        setPendingYear(undefined);
      }
    } else {
      onBlur?.();
    }
  };

  // Scroll the selected (or current, clamped to range) year into view within the year grid only.
  // Using scrollTop avoids Element.scrollIntoView(), which also scrolls the page to the
  // unpositioned portal at (0, 0) on mount.
  const initialYearRef = React.useRef<HTMLButtonElement | null>(null);
  const rawInitialYear = selected?.year ?? now.getFullYear();
  const initialYear = Math.min(Math.max(rawInitialYear, minMonth.year), maxMonth.year);
  const scrollIntoViewRef = React.useCallback((node: HTMLButtonElement | null) => {
    initialYearRef.current = node;
    const container = node?.parentElement;
    if (!node || !container) {
      return;
    }

    container.scrollTop = node.offsetTop - (container.clientHeight - node.offsetHeight) / 2;
  }, []);

  const showClear = Boolean(clearable && selected && !disabled);

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      <div className="relative flex w-full items-center">
        <PopoverTrigger
          render={
            <Button
              id={id}
              type="button"
              ref={ref}
              variant="secondary"
              aria-invalid={invalid || undefined}
              className={cn(
                'w-full justify-start rounded-3xl bg-input/50 px-3 font-normal hover:bg-input/70',
                !selected && 'text-muted-foreground',
                showClear && 'pr-9',
              )}
              disabled={disabled}
            >
              {selected ? `${MONTHS[selected.month]} ${selected.year}` : placeholder}
            </Button>
          }
        />
        {showClear && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Clear date"
            className="absolute right-1.5 text-muted-foreground hover:text-foreground"
            onClick={() => {
              onChange?.('');
              setOpen(false);
            }}
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        )}
      </div>
      <PopoverContent
        className="w-64 gap-2 p-3"
        align="start"
        initialFocus={() => {
          if (initialYearRef.current) {
            initialYearRef.current.focus({ preventScroll: true });
            return false;
          }

          return true;
        }}
      >
        <div className="flex h-8 items-center gap-1">
          {view === 'month' && years.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Back to years"
              onClick={() => setView('year')}
            >
              <Icon icon={ArrowLeft01Icon} />
            </Button>
          )}
          <span className="px-1 font-medium">{view === 'year' ? 'Select year' : pendingYear}</span>
        </div>
        {/* 3 columns x 3 visible rows (h-9 + gap-2), scrollable */}
        <div className="relative grid max-h-[7.75rem] grid-cols-3 gap-2 overflow-y-auto">
          {view === 'year'
            ? years.map((year) => (
                <Button
                  key={year}
                  type="button"
                  ref={year === initialYear ? scrollIntoViewRef : undefined}
                  variant={year === selected?.year ? 'default' : 'ghost'}
                  className={cn(
                    'tabular-nums',
                    year === now.getFullYear() && year !== selected?.year && 'border-border',
                  )}
                  onClick={() => {
                    setPendingYear(year);
                    setView('month');
                  }}
                >
                  {year}
                </Button>
              ))
            : MONTHS.flatMap((label, month) => {
                const year = pendingYear!;
                if (!isMonthInRange(year, month)) {
                  return [];
                }

                const isSelected = selected?.year === year && selected.month === month;

                return [
                  <Button
                    key={label}
                    type="button"
                    variant={isSelected ? 'default' : 'ghost'}
                    onClick={() => {
                      onChange?.(formatValue({ year, month }));
                      handleOpenChange(false);
                    }}
                  >
                    {label}
                  </Button>,
                ];
              })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { MonthPicker };
