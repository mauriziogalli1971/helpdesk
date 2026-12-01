import { describe, expect, it } from 'vitest';
import { Category, Priority, type TicketDetail } from '@ticket/shared';
import { awaitsClassification, CLASSIFICATION_WAIT_MS } from './use-tickets';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const ticket = (fields: Pick<TicketDetail, 'category' | 'priority'>, ageMs = 10_000) =>
  ({ ...fields, lastMessageAt: new Date(NOW - ageMs).toISOString() }) as TicketDetail;

describe('awaitsClassification', () => {
  it('waits for a recent ticket that is not fully classified', () => {
    expect(awaitsClassification(ticket({ category: null, priority: null }), NOW)).toBe(true);
    expect(
      awaitsClassification(ticket({ category: Category.RefundRequest, priority: null }), NOW),
    ).toBe(true);
  });

  it('stops once both fields are set', () => {
    expect(
      awaitsClassification(
        ticket({ category: Category.RefundRequest, priority: Priority.High }),
        NOW,
      ),
    ).toBe(false);
  });

  it('stops when the last message is older than the wait window', () => {
    expect(
      awaitsClassification(ticket({ category: null, priority: null }, CLASSIFICATION_WAIT_MS), NOW),
    ).toBe(false);
  });
});
