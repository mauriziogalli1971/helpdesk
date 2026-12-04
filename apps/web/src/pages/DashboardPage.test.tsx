import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import type { DashboardStatsResponse } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { DashboardPage } from './DashboardPage';

const stats: DashboardStatsResponse['stats'] = {
  totalTickets: 103,
  openTickets: 41,
  resolvedByAi: 12,
  resolvedByAiPercent: 11.7,
  averageResolutionSeconds: 2 * 86_400 + 4 * 3600,
};

/** Answers the stats request with `respond`; the chart's request stays pending (tested on its own). */
function mockFetch(respond: () => Response | Promise<Response>) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) =>
      String(input).startsWith('/api/dashboard/stats')
        ? respond()
        : new Promise<Response>(() => {}),
    );
}

/** The value shown under a tile's label. */
const tileValue = (label: string) => screen.getByText(label).nextElementSibling;
/** The hint under a tile's value. */
const tileHint = (label: string) => tileValue(label)?.nextElementSibling;
/** The tile labels, in order. */
const tileLabels = () =>
  Array.from(
    screen.getByRole('region', { name: 'Ticket metrics' }).querySelectorAll('dt'),
    (dt) => dt.textContent,
  );

describe('DashboardPage', () => {
  it('shows the tickets-per-day chart below the metrics', () => {
    mockFetch(() => new Promise<Response>(() => {}));

    renderWithQueryClient(<DashboardPage />);

    const metrics = screen.getByRole('region', { name: 'Ticket metrics' });
    const chart = screen.getByRole('region', { name: 'New tickets per day' });
    expect(metrics.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows skeletons and announces loading while the stats load', () => {
    mockFetch(() => new Promise<Response>(() => {}));

    renderWithQueryClient(<DashboardPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByText('Loading dashboard…')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('region', { name: 'Ticket metrics' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('requests the stats and shows the four metrics, open tickets first', async () => {
    const fetchMock = mockFetch(() => Response.json({ stats }));

    renderWithQueryClient(<DashboardPage />);

    expect(await screen.findByText('Total tickets')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('/api/dashboard/stats');
    expect(tileValue('Total tickets')).toHaveTextContent('103');
    expect(tileValue('Open tickets')).toHaveTextContent('41');
    expect(tileValue('Resolved by AI')).toHaveTextContent('12');
    expect(tileHint('Resolved by AI')).toHaveTextContent(/11[.,]7\s?% of all tickets/);
    expect(tileValue('Average resolution time')).toHaveTextContent('2 d 4 h');
    expect(tileLabels()).toEqual([
      'Open tickets',
      'Total tickets',
      'Resolved by AI',
      'Average resolution time',
    ]);
    expect(screen.getByRole('region', { name: 'Ticket metrics' })).not.toHaveAttribute('aria-busy');
  });

  it('shows no share and a dash for the average when there is nothing to measure', async () => {
    mockFetch(() =>
      Response.json({
        stats: {
          totalTickets: 0,
          openTickets: 0,
          resolvedByAi: 0,
          resolvedByAiPercent: null,
          averageResolutionSeconds: null,
        },
      } satisfies DashboardStatsResponse),
    );

    renderWithQueryClient(<DashboardPage />);

    expect(await screen.findByText('Total tickets')).toBeInTheDocument();
    expect(tileHint('Resolved by AI')).toHaveTextContent('No tickets yet');
    expect(tileValue('Average resolution time')).toHaveTextContent('—');
  });

  it('shows the server error', async () => {
    mockFetch(() => Response.json({ error: 'Unauthorized' }, { status: 401 }));

    renderWithQueryClient(<DashboardPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the dashboard: Unauthorized',
    );
  });
});
