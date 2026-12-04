import { initials } from '@/lib/initials';
import { cn } from '@/lib/utils';

const tones = {
  /** People on the team (assignees, agents): the brand teal. */
  team: 'bg-primary/15 text-primary',
  /** Students writing in: neutral. */
  student: 'bg-muted text-muted-foreground ring-1 ring-border',
} as const;

/**
 * A round initials avatar. Decorative (`aria-hidden`): always render the person's name as text
 * next to it. The initials are drawn by CSS (`content: attr(data-initials)`), so they stay out of
 * the cell's text: a row reads "Agent Smith", not "ASAgent Smith".
 */
export function UserAvatar({
  name,
  tone = 'team',
  size = 'md',
  className,
}: {
  name: string;
  tone?: keyof typeof tones;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-initials={initials(name)}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none before:content-[attr(data-initials)]',
        size === 'sm' ? 'size-8 text-sm' : 'size-10 text-base',
        tones[tone],
        className,
      )}
    />
  );
}
