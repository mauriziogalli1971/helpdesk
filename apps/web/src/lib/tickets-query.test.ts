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
      page: 1,
      pageSize: 25,
    });
  });

  it('reads page and pageSize, each falling back on its own', () => {
    expect(parseTicketsQuery(params('page=3&pageSize=50'))).toMatchObject({
      page: 3,
      pageSize: 50,
    });
    expect(parseTicketsQuery(params('page=0&pageSize=50'))).toMatchObject({
      page: 1,
      pageSize: 50,
    });
    expect(parseTicketsQuery(params('page=2&pageSize=30'))).toMatchObject({
      page: 2,
      pageSize: 25,
    });
    expect(parseTicketsQuery(params('page=abc'))).toMatchObject({ page: 1 });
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

  it('writes a non-default page and page size, and drops the defaults', () => {
    expect(writeTicketsQuery(params(''), query({ page: 3, pageSize: 50 })).toString()).toBe(
      'page=3&pageSize=50',
    );
    expect(writeTicketsQuery(params('page=3&pageSize=50'), query({})).toString()).toBe('');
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
  it('always sends sort, order and paging, plus the defined filters', () => {
    expect(toRequestParams(DEFAULT_TICKETS_QUERY).toString()).toBe(
      'sort=lastMessageAt&order=desc&page=1&pageSize=25',
    );
    expect(
      toRequestParams({ ...DEFAULT_TICKETS_QUERY, priority: 'none', q: 'a b', page: 2 }).toString(),
    ).toBe('sort=lastMessageAt&order=desc&priority=none&q=a+b&page=2&pageSize=25');
  });
});

describe('filters helpers', () => {
  it('hasActiveFilters ignores the sort and paging', () => {
    expect(hasActiveFilters({ ...DEFAULT_TICKETS_QUERY, sort: 'subject', page: 3 })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_TICKETS_QUERY, assignee: 'me' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_TICKETS_QUERY, q: 'x' })).toBe(true);
  });

  it('clearFilters keeps the sort and page size, back on page 1', () => {
    expect(
      clearFilters({
        sort: 'subject',
        order: 'asc',
        status: TicketStatus.Closed,
        q: 'x',
        assignee: 'me',
        page: 4,
        pageSize: 50,
      }),
    ).toEqual({ sort: 'subject', order: 'asc', page: 1, pageSize: 50 });
  });
});

describe('sorting state conversion', () => {
  it('round-trips the sort through TanStack sorting state', () => {
    const query = { ...DEFAULT_TICKETS_QUERY, sort: 'assignee', order: 'asc' } as const;
    expect(toSortingState(query)).toEqual([{ id: 'assignee', desc: false }]);
    expect(fromSortingState(toSortingState(query))).toEqual({ sort: 'assignee', order: 'asc' });
  });

  it('maps an empty or unknown sorting state to the default sort', () => {
    expect(fromSortingState([])).toEqual({ sort: 'lastMessageAt', order: 'desc' });
    expect(fromSortingState([{ id: 'bogus', desc: false }])).toEqual({
      sort: 'lastMessageAt',
      order: 'desc',
    });
  });
});
