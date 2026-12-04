import type { ReactNode } from 'react';

/**
 * The rounded, bordered card around a data table, with extra padding before the first column
 * and after the last so the text doesn't touch the border. Header rows: `bg-muted/60`.
 */
export function TableFrame({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4">
      {children}
    </div>
  );
}
