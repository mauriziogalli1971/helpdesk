import { describe, expect, it } from 'vitest';
import { DEFAULT_TICKETS_QUERY, TicketStatus, type ListTicketsQuery } from '@ticket/shared';
import {
  clearFilters,
  fromSortingState,
  hasActiveFilters,
  parseTicketsQuery,
  toRequestParams,
  toSortingState,
  writeTicketsQuery,
} from './tickets-query';

const params = (query: string) => new URLSearchParams(query);

describe('parseTicketsQuery', () => {
  it('returns the default sort and no filters when no params are set', () => {
    expect(parseTicketsQuery(params(''))).toEqual({
      sort: 'lastMessageAt',
      order: 'desc',
      status: undefined,
      priority: undefined,
      category: undefined,
      assignee: undefined,
      q: undefined,
    });
  });

  it('reads sort, filters and search', () => {
    expect(
      parseTicketsQuery(
        params(
          'sort=priority&order=asc&status=open&priority=none&category=refund_request&assignee=me&q=%20login%20',
        ),
      ),
    ).toMatchObject({
      sort: 'priority',
      order: 'asc',
      status: 'open',
      priority: 'none',
      category: 'refund_request',
      assignee: 'me',
      q: 'login',
    });
  });

  it('defaults a missing order to desc, like the API', () => {
    expect(parseTicketsQuery(params('sort=subject'))).toMatchObject({
      sort: 'subject',
      order: 'desc',
    });
  });

  it('drops each invalid field on its own and keeps the rest', () => {
    expect(
      parseTicketsQuery(params('sort=bogus&order=asc&status=pending&priority=high&q=%20%20')),
    ).toMatchObject({
      sort: 'lastMessageAt',
      order: 'asc',
      status: undefined,
      priority: 'high',
      q: undefined,
    });
  });
});

describe('writeTicketsQuery', () => {
  const query = (changes: Partial<ListTicketsQuery>): ListTicketsQuery => ({
    ...DEFAULT_TICKETS_QUERY,
    ...changes,
  });

  it('writes filters and a non-default sort, keeping unrelated params', () => {
    const next = writeTicketsQuery(
      params('tab=mine'),
      query({ sort: 'assignee', order: 'asc', status: TicketStatus.Open, q: 'login' }),
    );
    expect(next.toString()).toBe('tab=mine&sort=assignee&order=asc&status=open&q=login');
  });

  it('removes the params for the default sort and absent filters', () => {
    const next = writeTicketsQuery(
      params('sort=subject&order=asc&status=open&q=x&tab=mine'),
      DEFAULT_TICKETS_QUERY,
    );
    expect(next.toString()).toBe('tab=mine');
  });

  it('keeps sort and order together when only one differs from the default', () => {
    expect(writeTicketsQuery(params(''), query({ sort: 'subject' })).toString()).toBe(
      'sort=subject&order=desc',
    );
    expect(writeTicketsQuery(params(''), query({ order: 'asc' })).toString()).toBe(
      'order=asc&sort=lastMessageAt',
    );
  });

  it('round-trips through parseTicketsQuery', () => {
    const original = query({
      sort: 'from',
      order: 'asc',
      category: 'none',
      assignee: 'unassigned',
    });
    expect(parseTicketsQuery(writeTicketsQuery(params(''), original))).toEqual(original);
  });

  it('does not mutate the input params', () => {
    const input = params('sort=subject&order=asc');
    writeTicketsQuery(input, DEFAULT_TICKETS_QUERY);
    expect(input.toString()).toBe('sort=subject&order=asc');
  });
});

describe('toRequestParams', () => {
  it('always sends sort and order, plus the defined filters', () => {
    expect(toRequestParams(DEFAULT_TICKETS_QUERY).toString()).toBe('sort=lastMessageAt&order=desc');
    expect(
      toRequestParams({ ...DEFAULT_TICKETS_QUERY, priority: 'none', q: 'a b' }).toString(),
    ).toBe('sort=lastMessageAt&order=desc&priority=none&q=a+b');
  });
});

describe('filters helpers', () => {
  it('hasActiveFilters ignores the sort', () => {
    expect(hasActiveFilters({ sort: 'subject', order: 'asc' })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_TICKETS_QUERY, assignee: 'me' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_TICKETS_QUERY, q: 'x' })).toBe(true);
  });

  it('clearFilters keeps only the sort', () => {
    expect(
      clearFilters({
        sort: 'subject',
        order: 'asc',
        status: TicketStatus.Closed,
        q: 'x',
        assignee: 'me',
      }),
    ).toEqual({ sort: 'subject', order: 'asc' });
  });
});

describe('sorting state conversion', () => {
  it('round-trips the sort through TanStack sorting state', () => {
    const query = { sort: 'assignee', order: 'asc' } as const;
    expect(toSortingState(query)).toEqual([{ id: 'assignee', desc: false }]);
    expect(fromSortingState(toSortingState(query))).toEqual(query);
  });

  it('maps an empty or unknown sorting state to the default sort', () => {
    expect(fromSortingState([])).toEqual({ sort: 'lastMessageAt', order: 'desc' });
    expect(fromSortingState([{ id: 'bogus', desc: false }])).toEqual({
      sort: 'lastMessageAt',
      order: 'desc',
    });
  });
});
