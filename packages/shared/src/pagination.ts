/** Rows-per-page choices for the tickets list. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;

export type PageSize = (typeof PAGE_SIZES)[number];

export const DEFAULT_PAGE_SIZE: PageSize = 25;

/** Highest accepted `page` (keeps OFFSET bounded). */
export const MAX_PAGE = 10_000;
