import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { DragDropVerticalIcon } from '@hugeicons/core-free-icons';
import {
  type ComponentProps,
  createContext,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
} from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';

type UseSortableReturn = ReturnType<typeof useSortable>;

interface SortableItemContextValue {
  attributes: UseSortableReturn['attributes'];
  listeners: UseSortableReturn['listeners'];
  setActivatorNodeRef: UseSortableReturn['setActivatorNodeRef'];
  isDragging: boolean;
  disabled: boolean;
}

const SortableListContext = createContext(false);
const SortableItemContext = createContext<SortableItemContextValue | null>(null);

interface SortableListProps {
  items: readonly UniqueIdentifier[];
  onReorder: (oldIndex: number, newIndex: number) => void;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}

function SortableList({ items, onReorder, disabled, children, className }: SortableListProps) {
  const isDisabled = disabled ?? items.length <= 1;
  const sortableItems = useMemo(() => [...items], [items]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) {
        return;
      }

      const oldIndex = items.indexOf(active.id);
      const newIndex = items.indexOf(over.id);

      if (oldIndex !== -1 && newIndex !== -1) {
        onReorder(oldIndex, newIndex);
      }
    },
    [items, onReorder],
  );

  return (
    <SortableListContext.Provider value={isDisabled}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={sortableItems}
          strategy={verticalListSortingStrategy}
          disabled={isDisabled}
        >
          <div data-slot="sortable-list" className={cn('flex flex-col gap-4', className)}>
            {children}
          </div>
        </SortableContext>
      </DndContext>
    </SortableListContext.Provider>
  );
}

interface SortableItemProps extends Omit<ComponentProps<'div'>, 'id'> {
  id: UniqueIdentifier;
  disabled?: boolean;
}

function SortableItem({ id, disabled, className, style, children, ...props }: SortableItemProps) {
  const listDisabled = useContext(SortableListContext);
  const isDisabled = Boolean(disabled) || listDisabled;

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: isDisabled });

  const contextValue = useMemo<SortableItemContextValue>(
    () => ({
      attributes,
      listeners,
      setActivatorNodeRef,
      isDragging,
      disabled: isDisabled,
    }),
    [attributes, listeners, setActivatorNodeRef, isDragging, isDisabled],
  );

  const mergedStyle: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    ...style,
  };

  return (
    <SortableItemContext.Provider value={contextValue}>
      <div
        ref={setNodeRef}
        data-slot="sortable-item"
        data-dragging={isDragging || undefined}
        style={mergedStyle}
        className={cn(
          'group/sortable-item relative',
          isDragging &&
            'z-[8] rounded-4xl shadow-lg ring-1 ring-foreground/15 dark:ring-foreground/20',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </SortableItemContext.Provider>
  );
}

type SortableDragHandleProps = Omit<ComponentProps<typeof Button>, 'children'>;

function SortableDragHandle({
  variant = 'ghost',
  size = 'icon-sm',
  disabled,
  'aria-label': ariaLabel = 'Drag to reorder',
  className,
  ...props
}: SortableDragHandleProps) {
  const context = useContext(SortableItemContext);
  if (!context) {
    throw new Error('SortableDragHandle must be used within a SortableItem');
  }

  const isDisabled = Boolean(disabled) || context.disabled;

  return (
    <Button
      ref={isDisabled ? undefined : context.setActivatorNodeRef}
      type="button"
      variant={variant}
      size={size}
      disabled={isDisabled}
      aria-label={ariaLabel}
      data-slot="sortable-drag-handle"
      className={cn(
        'touch-none text-muted-foreground',
        isDisabled
          ? 'cursor-not-allowed disabled:pointer-events-auto disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground dark:disabled:hover:bg-transparent'
          : 'cursor-grab active:cursor-grabbing',
        className,
      )}
      {...(isDisabled ? {} : context.attributes)}
      {...(isDisabled ? {} : context.listeners)}
      {...props}
    >
      <Icon icon={DragDropVerticalIcon} />
    </Button>
  );
}

export { SortableDragHandle, SortableItem, SortableList };
