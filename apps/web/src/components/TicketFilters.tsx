import { useEffect, useEffectEvent, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  CATEGORIES,
  MAX_TICKET_SEARCH_LENGTH,
  NOT_SET,
  PRIORITIES,
  TICKET_STATUSES,
  type ListTicketsQuery,
} from '@ticket/shared';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { categoryLabel, priorityLabel, statusLabel } from '@/lib/ticket-labels';
import { hasActiveFilters } from '@/lib/tickets-query';

/** Search waits for a pause in typing before it updates the URL (and requests tickets). */
export const SEARCH_DEBOUNCE_MS = 300;

/** Select value for "no filter"; maps to an absent query param. */
const ALL = 'all';

type SelectKey = 'status' | 'priority' | 'category' | 'assignee';

interface Item {
  label: string;
  value: string;
}

const notSetItem: Item = { label: 'Not set', value: NOT_SET };

const selects: { key: SelectKey; label: string; items: Item[] }[] = [
  {
    key: 'status',
    label: 'Status',
    items: [
      { label: 'All statuses', value: ALL },
      ...TICKET_STATUSES.map((s) => ({ label: statusLabel[s], value: s })),
    ],
  },
  {
    key: 'priority',
    label: 'Priority',
    items: [
      { label: 'All priorities', value: ALL },
      ...PRIORITIES.map((p) => ({ label: priorityLabel[p], value: p })),
      notSetItem,
    ],
  },
  {
    key: 'category',
    label: 'Category',
    items: [
      { label: 'All categories', value: ALL },
      ...CATEGORIES.map((c) => ({ label: categoryLabel[c], value: c })),
      notSetItem,
    ],
  },
  {
    key: 'assignee',
    label: 'Assignee',
    items: [
      { label: 'Anyone', value: ALL },
      { label: 'Assigned to me', value: 'me' },
      { label: 'Unassigned', value: 'unassigned' },
    ],
  },
];

interface TicketFiltersProps {
  query: ListTicketsQuery;
  /** Called with the changed fields; `undefined` removes a filter. */
  onChange: (changes: Partial<ListTicketsQuery>) => void;
  /** Removes every filter and the search (the sort stays). */
  onClear: () => void;
}

/** Search box + one select per filter, above the tickets table. */
export function TicketFilters({ query, onChange, onClear }: TicketFiltersProps) {
  const urlSearch = query.q ?? '';
  const [search, setSearch] = useState(urlSearch);
  const [syncedSearch, setSyncedSearch] = useState(urlSearch);

  // Follow URL changes made elsewhere (Clear filters, back/forward) without an effect. When
  // the change is our own debounced commit, keep the typed text (e.g. a trailing space).
  if (urlSearch !== syncedSearch) {
    setSyncedSearch(urlSearch);
    if (search.trim() !== urlSearch) setSearch(urlSearch);
  }

  const commitSearch = useEffectEvent((text: string) => onChange({ q: text || undefined }));

  useEffect(() => {
    const text = search.trim();
    if (text === urlSearch) return;
    const timer = setTimeout(() => commitSearch(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, urlSearch]);

  // One compact toolbar: the labels are visually hidden (each select names itself through its
  // label and shows its current value, e.g. "All statuses"), a set filter is tinted teal.
  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Filter tickets">
      <div className="min-w-44 flex-1 basis-56 md:max-w-sm">
        <Label htmlFor="ticket-search" className="sr-only">
          Search tickets
        </Label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="ticket-search"
            type="search"
            placeholder="Subject, name or email"
            maxLength={MAX_TICKET_SEARCH_LENGTH}
            className="pl-8"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      {selects.map(({ key, label, items }) => (
        <div key={key}>
          <Label htmlFor={`ticket-filter-${key}`} className="sr-only">
            {label}
          </Label>
          <Select
            items={items}
            value={query[key] ?? ALL}
            onValueChange={(value) =>
              onChange({ [key]: value === ALL || value === null ? undefined : value })
            }
          >
            <SelectTrigger
              id={`ticket-filter-${key}`}
              className={cn(
                'w-40',
                query[key] !== undefined && 'border-primary/50 bg-primary/5 text-primary',
              )}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}

      {/* Always shown (keeps the bar from shifting); usable only while something is filtered. */}
      <Button variant="ghost" onClick={onClear} disabled={!hasActiveFilters(query)}>
        <X aria-hidden="true" />
        Clear filters
      </Button>
    </div>
  );
}
