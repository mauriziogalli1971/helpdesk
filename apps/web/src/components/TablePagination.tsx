import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { PAGE_SIZES, type PageSize } from '@ticket/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const pageSizeItems = PAGE_SIZES.map((size) => ({ label: String(size), value: String(size) }));

const numberFormat = new Intl.NumberFormat();

interface TablePaginationProps {
  /** 1-based current page. */
  page: number;
  pageCount: number;
  pageSize: PageSize;
  /** Rows matching the filters, across all pages. */
  total: number;
  /** Rows shown on the current page. */
  rowsOnPage: number;
  /** Noun for the range text, e.g. "tickets". */
  itemLabel: string;
  /** While the next page loads: buttons and the select are disabled. */
  disabled?: boolean;
  canPreviousPage: boolean;
  canNextPage: boolean;
  onFirstPage: () => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
  onLastPage: () => void;
  onPageSizeChange: (pageSize: PageSize) => void;
}

/** "Showing 26–50 of 101", rows per page, "Page 2 of 5" and first/prev/next/last buttons. */
export function TablePagination({
  page,
  pageCount,
  pageSize,
  total,
  rowsOnPage,
  itemLabel,
  disabled = false,
  canPreviousPage,
  canNextPage,
  onFirstPage,
  onPreviousPage,
  onNextPage,
  onLastPage,
  onPageSizeChange,
}: TablePaginationProps) {
  const first = (page - 1) * pageSize + 1;
  const range =
    total === 0 || rowsOnPage === 0
      ? `${numberFormat.format(total)} ${itemLabel}`
      : `Showing ${numberFormat.format(first)}–${numberFormat.format(first + rowsOnPage - 1)} of ${numberFormat.format(total)}`;

  const buttons = [
    { label: 'First page', icon: ChevronsLeft, onClick: onFirstPage, enabled: canPreviousPage },
    {
      label: 'Previous page',
      icon: ChevronLeft,
      onClick: onPreviousPage,
      enabled: canPreviousPage,
    },
    { label: 'Next page', icon: ChevronRight, onClick: onNextPage, enabled: canNextPage },
    { label: 'Last page', icon: ChevronsRight, onClick: onLastPage, enabled: canNextPage },
  ];

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-base"
    >
      <p aria-live="polite" className="text-muted-foreground">
        {range}
      </p>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-2">
          <Label htmlFor="table-page-size">Rows per page</Label>
          <Select
            items={pageSizeItems}
            value={String(pageSize)}
            disabled={disabled}
            onValueChange={(value) => {
              const size = PAGE_SIZES.find((s) => String(s) === value);
              if (size) onPageSizeChange(size);
            }}
          >
            <SelectTrigger id="table-page-size" className="w-20">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <p className="tabular-nums">
          Page {numberFormat.format(page)} of {numberFormat.format(Math.max(pageCount, 1))}
        </p>

        <div className="flex items-center gap-1">
          {buttons.map(({ label, icon: Icon, onClick, enabled }) => (
            <Button
              key={label}
              variant="outline"
              size="icon"
              aria-label={label}
              disabled={disabled || !enabled}
              onClick={onClick}
            >
              <Icon aria-hidden="true" />
            </Button>
          ))}
        </div>
      </div>
    </nav>
  );
}
