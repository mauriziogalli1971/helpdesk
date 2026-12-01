import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { ConversationSummaryResponse } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { ConversationSummary } from './ConversationSummary';

const SUMMARY_URL = '/api/tickets/7/summary';

/** Answers the summary requests in order with `responses`; the last one repeats. */
function serveSummaries(...responses: (() => Response | Promise<Response>)[]) {
  let call = 0;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const respond = responses[Math.min(call++, responses.length - 1)]!;
    return respond();
  });
}

const summary = (text: string) => () =>
  Response.json({ summary: text } satisfies ConversationSummaryResponse);
const pending = () => new Promise<Response>(() => {});

const region = () => screen.getByRole('region', { name: 'AI summary' });
const regenerate = () => screen.getByRole('button', { name: 'Regenerate' });

function renderSummary() {
  return renderWithQueryClient(<ConversationSummary ticketId={7} />);
}

describe('ConversationSummary', () => {
  it('requests a summary as soon as it opens and shows a loading state', async () => {
    const fetchMock = serveSummaries(pending);
    renderSummary();

    expect(await screen.findByRole('status')).toHaveTextContent('Summarizing conversation…');
    expect(within(region()).getByText('Summarizing conversation…').parentElement).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(regenerate()).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(SUMMARY_URL);
  });

  it('shows the summary with an AI-generated hint', async () => {
    serveSummaries(summary('The student asked for a refund; it was sent.'));
    renderSummary();

    expect(
      await screen.findByText('The student asked for a refund; it was sent.'),
    ).toBeInTheDocument();
    expect(within(region()).getByText(/AI-generated/)).toBeInTheDocument();
    expect(regenerate()).toBeEnabled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('regenerates on click, keeping the old summary until the new one arrives', async () => {
    let finish: (r: Response) => void = () => {};
    const fetchMock = serveSummaries(
      summary('First summary.'),
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    renderSummary();
    await screen.findByText('First summary.');

    fireEvent.click(regenerate());

    expect(await screen.findByRole('status')).toHaveTextContent('Summarizing conversation…');
    expect(screen.getByText('First summary.')).toBeInTheDocument();
    expect(regenerate()).toBeDisabled();

    finish(Response.json({ summary: 'Second summary.' } satisfies ConversationSummaryResponse));

    expect(await screen.findByText('Second summary.')).toBeInTheDocument();
    expect(screen.queryByText('First summary.')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('says summaries are not configured (503) and hides the button', async () => {
    serveSummaries(() =>
      Response.json({ error: 'Ticket summaries are not configured' }, { status: 503 }),
    );
    renderSummary();

    expect(await screen.findByText('AI summaries are not configured.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows an error without retrying, and can try again', async () => {
    const fetchMock = serveSummaries(
      () => Response.json({ error: 'Could not summarize the ticket' }, { status: 502 }),
      summary('Now it works.'),
    );
    renderSummary();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not summarize the conversation: Could not summarize the ticket',
    );
    expect(fetchMock).toHaveBeenCalledOnce();

    fireEvent.click(regenerate());

    expect(await screen.findByText('Now it works.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
