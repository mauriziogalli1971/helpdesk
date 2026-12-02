import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { TicketsPerDay, TicketsPerDayResponse } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { niceTicks } from '@/lib/day-chart';
import { TicketsPerDayChart } from './TicketsPerDayChart';

/** 30 days ending 2026-12-02: 3 tickets on Dec 2, 1 on Nov 30, none otherwise. */
const days: TicketsPerDay[] = Array.from({ length: 30 }, (_, i) => {
  const date = new Date(2026, 10, 3 + i);
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return { date: iso, count: iso === '2026-12-02' ? 3 : iso === '2026-11-30' ? 1 : 0 };
});

function mockFetch(respond: () => Response | Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
}

const longDate = (y: number, m: number, d: number) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(
    new Date(y, m - 1, d),
  );

describe('niceTicks', () => {
  it.each([
    [0, [0, 1]],
    [1, [0, 1]],
    [3, [0, 1, 2, 3]],
    [7, [0, 5, 10]],
    [12, [0, 5, 10, 15]],
    [40, [0, 20, 40]],
    [130, [0, 50, 100, 150]],
  ])('max %i → %o', (max, ticks) => {
    expect(niceTicks(max)).toEqual(ticks);
  });
});

describe('TicketsPerDayChart', () => {
  it('announces loading and requests the days in the browser time zone', () => {
    const fetchMock = mockFetch(() => new Promise<Response>(() => {}));

    renderWithQueryClient(<TicketsPerDayChart />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading chart…');
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `/api/dashboard/tickets-per-day?${new URLSearchParams({ tz }).toString()}`,
    );
  });

  it('draws one labelled bar per day, oldest first', async () => {
    mockFetch(() => Response.json({ days } satisfies TicketsPerDayResponse));

    renderWithQueryClient(<TicketsPerDayChart />);

    const chart = await screen.findByRole('region', { name: 'New tickets per day' });
    const bars = await within(chart).findAllByRole('img');
    expect(bars).toHaveLength(30);
    expect(bars.at(-1)).toHaveAccessibleName(`${longDate(2026, 12, 2)}: 3 tickets`);
    expect(bars.at(-3)).toHaveAccessibleName(`${longDate(2026, 11, 30)}: 1 ticket`);
    expect(bars[0]).toHaveAccessibleName(`${longDate(2026, 11, 3)}: 0 tickets`);
  });

  it('shows a tooltip with the count and the day on focus', async () => {
    mockFetch(() => Response.json({ days } satisfies TicketsPerDayResponse));

    renderWithQueryClient(<TicketsPerDayChart />);

    const bars = await screen.findAllByRole('img');
    fireEvent.focus(bars.at(-1)!);
    expect(bars.at(-1)).toHaveTextContent(`3 tickets${longDate(2026, 12, 2)}`);
    fireEvent.blur(bars.at(-1)!);
    expect(bars.at(-1)).toHaveTextContent('');
  });

  it('switches to a table with every day and back', async () => {
    mockFetch(() => Response.json({ days } satisfies TicketsPerDayResponse));

    renderWithQueryClient(<TicketsPerDayChart />);

    fireEvent.click(await screen.findByRole('button', { name: 'Show table' }));
    const table = screen.getByRole('table', { name: 'New tickets per day' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(30);
    expect(
      within(rows.at(-1)!)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual([
      new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
        new Date(2026, 11, 2),
      ),
      '3',
    ]);
    expect(rows.at(-1)?.querySelector('time')).toHaveAttribute('datetime', '2026-12-02');

    fireEvent.click(screen.getByRole('button', { name: 'Show chart' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(30);
  });

  it('shows the server error', async () => {
    mockFetch(() => Response.json({ error: 'Unknown time zone' }, { status: 400 }));

    renderWithQueryClient(<TicketsPerDayChart />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the chart: Unknown time zone',
    );
    expect(screen.queryByRole('button', { name: 'Show table' })).not.toBeInTheDocument();
  });
});
