import { Priority } from '@ticket/shared';
import { priorityLabel } from '@/lib/ticket-labels';
import { cn } from '@/lib/utils';

const dotColor: Record<Priority, string> = {
  [Priority.High]: 'bg-destructive',
  [Priority.Medium]: 'bg-warning',
  [Priority.Low]: 'bg-muted-foreground/50',
};

/**
 * Priority as a coloured dot + its label, so high-priority tickets stand out when scanning a
 * list. The label is the text; the dot only repeats it visually.
 */
export function PriorityIndicator({ priority }: { priority: Priority }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={cn('size-2.5 shrink-0 rounded-full', dotColor[priority])}
      />
      <span className={cn(priority === Priority.High && 'font-medium')}>
        {priorityLabel[priority]}
      </span>
    </span>
  );
}
