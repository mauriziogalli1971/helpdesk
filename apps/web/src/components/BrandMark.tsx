import { cn } from '@/lib/utils';

/**
 * The Helpdesk logo: a speech bubble with a check mark (a question answered) on the brand
 * teal. Decorative — the visible "Helpdesk" name carries the meaning. `public/favicon.svg`
 * draws the same shape; keep them in step.
 */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-8 shrink-0', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path
        d="M9 9.5h14a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5h-6.2L12 25v-3.5H9A2.5 2.5 0 0 1 6.5 19v-7A2.5 2.5 0 0 1 9 9.5Z"
        className="fill-primary-foreground"
      />
      <path
        d="m11.8 15.6 2.6 2.6 5.8-5.8"
        fill="none"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-primary"
      />
    </svg>
  );
}

/** Logo + product name, as shown in the sidebar and on the login page. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <BrandLogo />
      <span className="text-lg font-semibold tracking-tight">Helpdesk</span>
    </span>
  );
}
