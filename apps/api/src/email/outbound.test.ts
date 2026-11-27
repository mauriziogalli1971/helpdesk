import { describe, expect, it } from 'vitest';
import {
  formatAddress,
  MAX_REFERENCES,
  newMessageId,
  replySubject,
  threadHeaders,
} from './outbound.js';

describe('replySubject', () => {
  it('adds "Re:" and the ticket token', () => {
    expect(replySubject('Cannot log in', 42)).toBe('Re: Cannot log in [#42]');
  });

  it('does not double "Re:" or the token', () => {
    expect(replySubject('RE: Cannot log in [#42]', 42)).toBe('RE: Cannot log in [#42]');
    expect(replySubject('re:Cannot log in', 42)).toBe('re:Cannot log in [#42]');
  });

  it('adds this ticket’s token even when another one is present', () => {
    expect(replySubject('Re: Old [#7]', 42)).toBe('Re: Old [#7] [#42]');
  });

  it('handles a blank subject', () => {
    expect(replySubject('  ', 5)).toBe('Re: [#5]');
  });
});

describe('newMessageId', () => {
  it('uses the sender’s domain and is unique', () => {
    const a = newMessageId('support@help.example.edu');
    expect(a).toMatch(/^[0-9a-f-]{36}@help\.example\.edu$/);
    expect(newMessageId('support@help.example.edu')).not.toBe(a);
  });
});

describe('threadHeaders', () => {
  it('is empty for a thread without stored Message-IDs', () => {
    expect(threadHeaders([])).toEqual({});
  });

  it('replies to the newest id and references the thread oldest first', () => {
    expect(threadHeaders(['a@x', 'b@x', 'c@x'])).toEqual({
      'In-Reply-To': '<c@x>',
      References: '<a@x> <b@x> <c@x>',
    });
  });

  it(`keeps only the newest ${MAX_REFERENCES} references`, () => {
    const ids = Array.from({ length: 30 }, (_, i) => `${i}@x`);
    const refs = threadHeaders(ids).References?.split(' ') ?? [];
    expect(refs).toHaveLength(MAX_REFERENCES);
    expect(refs.at(0)).toBe('<10@x>');
    expect(refs.at(-1)).toBe('<29@x>');
  });
});

describe('formatAddress', () => {
  it('quotes the display name', () => {
    expect(formatAddress('Ada Lovelace', 'ada@example.com')).toBe(
      '"Ada Lovelace" <ada@example.com>',
    );
  });

  it('strips quotes, backslashes and line breaks from the name', () => {
    expect(formatAddress('Eve "x"\r\nBcc: a@b\\', 'eve@example.com')).toBe(
      '"Eve x Bcc: a@b" <eve@example.com>',
    );
  });

  it('falls back to the bare address for a blank name', () => {
    expect(formatAddress(' "" ', 'a@example.com')).toBe('a@example.com');
  });
});
