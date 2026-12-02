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

function mockFetch(respond: () => Response | Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
}

/** The value shown under a tile's label. */
const tileValue = (label: string) => screen.getByText(label).nextElementSibling;

describe('DashboardPage', () => {
  it('shows skeletons and announces loading while the stats load', () => {
    mockFetch(() => new Promise<Response>(() => {}));

    renderWithQueryClient(<DashboardPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading dashboard…');
    expect(screen.getByRole('region', { name: 'Ticket metrics' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('requests the stats and shows the five metrics', async () => {
    const fetchMock = mockFetch(() => Response.json({ stats }));

    renderWithQueryClient(<DashboardPage />);

    expect(await screen.findByText('Total tickets')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/dashboard/stats');
    expect(tileValue('Total tickets')).toHaveTextContent('103');
    expect(tileValue('Open tickets')).toHaveTextContent('41');
    expect(tileValue('Resolved by AI')).toHaveTextContent('12');
    expect(tileValue('Resolved by AI (share)')).toHaveTextContent(/11[.,]7\s?%/);
    expect(tileValue('Average resolution time')).toHaveTextContent('2 d 4 h');
    expect(screen.getByRole('region', { name: 'Ticket metrics' })).not.toHaveAttribute('aria-busy');
  });

  it('shows a dash for the share and the average when there is nothing to measure', async () => {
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
    expect(tileValue('Resolved by AI (share)')).toHaveTextContent('—');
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
