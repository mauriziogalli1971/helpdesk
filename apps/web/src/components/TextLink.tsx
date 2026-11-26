import { Link, type LinkProps } from 'react-router';
import { cn } from '@/lib/utils';

/**
 * An in-content link (table cells, page text, "Back to …"): underlined on hover. Use it
 * instead of a bare `Link` so the style lives in one place; `className` adds to or overrides
 * the defaults (e.g. a muted colour). Navigation chrome (sidebar `NavLink`s, the app title)
 * has its own styling and doesn't use this.
 */
export function TextLink({ className, ...props }: LinkProps) {
  return <Link className={cn('underline-offset-4 hover:underline', className)} {...props} />;
}
