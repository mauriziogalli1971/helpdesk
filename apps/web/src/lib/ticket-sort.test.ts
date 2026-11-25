import { describe, expect, it } from 'vitest';
import { DEFAULT_TICKETS_QUERY } from '@ticket/shared';
import { fromSortingState, parseTicketSort, toSortingState, writeTicketSort } from './ticket-sort';

const params = (query: string) => new URLSearchParams(query);

describe('parseTicketSort', () => {
  it('returns the default when no params are set', () => {
    expect(parseTicketSort(params(''))).toEqual({ sort: 'lastMessageAt', order: 'desc' });
  });

  it('reads a valid column and order', () => {
    expect(parseTicketSort(params('sort=priority&order=asc'))).toEqual({
      sort: 'priority',
      order: 'asc',
    });
  });

  it('defaults a missing order to desc, like the API', () => {
    expect(parseTicketSort(params('sort=subject'))).toEqual({ sort: 'subject', order: 'desc' });
  });

  it.each(['sort=bogus&order=asc', 'sort=subject&order=up'])(
    'falls back to the default for %s',
    (query) => {
      expect(parseTicketSort(params(query))).toEqual(DEFAULT_TICKETS_QUERY);
    },
  );
});

describe('sorting state conversion', () => {
  it('round-trips a query through TanStack sorting state', () => {
    const query = { sort: 'assignee', order: 'asc' } as const;
    expect(toSortingState(query)).toEqual([{ id: 'assignee', desc: false }]);
    expect(fromSortingState(toSortingState(query))).toEqual(query);
  });

  it('maps an empty or unknown sorting state to the default', () => {
    expect(fromSortingState([])).toEqual(DEFAULT_TICKETS_QUERY);
    expect(fromSortingState([{ id: 'bogus', desc: true }])).toEqual(DEFAULT_TICKETS_QUERY);
  });
});

describe('writeTicketSort', () => {
  it('sets sort and order, keeping other params', () => {
    const next = writeTicketSort(params('status=open'), { sort: 'assignee', order: 'asc' });
    expect(next.toString()).toBe('status=open&sort=assignee&order=asc');
  });

  it('removes sort and order for the default sort', () => {
    const next = writeTicketSort(
      params('sort=subject&order=asc&status=open'),
      DEFAULT_TICKETS_QUERY,
    );
    expect(next.toString()).toBe('status=open');
  });

  it('does not mutate the input params', () => {
    const input = params('sort=subject&order=asc');
    writeTicketSort(input, { sort: 'id', order: 'desc' });
    expect(input.toString()).toBe('sort=subject&order=asc');
  });
});
