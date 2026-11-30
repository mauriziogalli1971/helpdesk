import { describe, expect, it } from 'vitest';
import {
  cleanBody,
  getHeader,
  htmlToText,
  isAutoReply,
  MAX_BODY_LENGTH,
  normalizeMessageId,
  normalizeSubject,
  parseEmailDate,
  referencedMessageIds,
  stripQuotedText,
  subjectTicketId,
} from './parse-inbound.js';
import { INBOUND_LIMITS, postmarkInboundSchema } from './postmark-inbound.js';

const h = (Name: string, Value: string) => ({ Name, Value });

describe('getHeader', () => {
  it('matches header names case-insensitively', () => {
    expect(getHeader([h('message-id', '<a@x>')], 'Message-ID')).toBe('<a@x>');
  });

  it('returns undefined when the header is missing', () => {
    expect(getHeader([h('Subject', 'hi')], 'Message-ID')).toBeUndefined();
  });
});

describe('normalizeMessageId', () => {
  it('strips angle brackets and whitespace', () => {
    expect(normalizeMessageId('  <abc.123@mail.example.com> ')).toBe('abc.123@mail.example.com');
  });

  it('returns null for empty or missing values', () => {
    expect(normalizeMessageId(undefined)).toBeNull();
    expect(normalizeMessageId('  <> ')).toBeNull();
  });

  it('ignores ids too long to index', () => {
    expect(normalizeMessageId(`<${'a'.repeat(256)}@x>`)).toBeNull();
  });
});

describe('referencedMessageIds', () => {
  it('lists In-Reply-To first, then References newest first, without duplicates', () => {
    const headers = [h('In-Reply-To', '<c@x>'), h('References', '<a@x> <b@x>\r\n <c@x>')];
    expect(referencedMessageIds(headers)).toEqual(['c@x', 'b@x', 'a@x']);
  });

  it('accepts bare ids', () => {
    expect(referencedMessageIds([h('References', 'a@x b@x')])).toEqual(['b@x', 'a@x']);
  });

  it('checks only the newest 20 References after In-Reply-To', () => {
    const refs = Array.from({ length: 30 }, (_, i) => `<r${i}@x>`).join(' ');
    const ids = referencedMessageIds([h('In-Reply-To', '<irt@x>'), h('References', refs)]);
    expect(ids).toHaveLength(21);
    expect(ids.slice(0, 3)).toEqual(['irt@x', 'r29@x', 'r28@x']);
  });

  it('is empty for a new email', () => {
    expect(referencedMessageIds([h('Message-ID', '<a@x>')])).toEqual([]);
  });
});

describe('isAutoReply', () => {
  it.each([
    ['Auto-Submitted', 'auto-replied'],
    ['Auto-Submitted', 'auto-generated'],
    ['X-Autoreply', 'yes'],
    ['X-Autorespond', 'Out of office'],
    ['Precedence', 'bulk'],
    ['Precedence', 'auto_reply'],
    ['precedence', 'List'],
    ['Precedence', 'Junk'],
    ['PRECEDENCE', ' list '],
    ['X-Autoreply', ''],
  ])('detects %s: %s', (name, value) => {
    expect(isAutoReply([h(name, value)])).toBe(true);
  });

  it('treats Auto-Submitted: no as a person', () => {
    expect(isAutoReply([h('Auto-Submitted', 'no')])).toBe(false);
    expect(isAutoReply([h('auto-submitted', '  No ')])).toBe(false);
  });

  it('treats ordinary email as a person', () => {
    expect(isAutoReply([h('Precedence', 'first-class'), h('X-Spam-Status', 'No')])).toBe(false);
  });
});

describe('subjectTicketId', () => {
  it('reads the [#id] token', () => {
    expect(subjectTicketId('Re: Refund please [#42]')).toBe(42);
  });

  it('returns null without a token', () => {
    expect(subjectTicketId('Re: Refund please #42')).toBeNull();
  });

  it('only sees tokens within the first 1000 characters of a parsed subject', () => {
    const subjectWithTokenAt = (offset: number) =>
      postmarkInboundSchema.parse({
        MessageID: 'pm-1',
        FromFull: { Email: 'student@example.com' },
        Subject: `${'s'.repeat(offset)} [#42]`,
      }).Subject;
    expect(subjectTicketId(subjectWithTokenAt(900))).toBe(42);
    expect(subjectTicketId(subjectWithTokenAt(INBOUND_LIMITS.subject))).toBeNull();
  });
});

describe('normalizeSubject', () => {
  it('drops reply/forward prefixes and the ticket token', () => {
    expect(normalizeSubject('Re: RE: Fwd: Login broken [#7]')).toBe('Login broken');
  });

  it('caps the stored subject at 300 characters', () => {
    expect(normalizeSubject(`Re: ${'s'.repeat(1_000)}`)).toBe('s'.repeat(300));
  });

  it('collapses runs of whitespace', () => {
    expect(normalizeSubject('Login \t  broken\n now')).toBe('Login broken now');
  });

  it('uses a placeholder for blank subjects', () => {
    expect(normalizeSubject('  ')).toBe('(no subject)');
    expect(normalizeSubject('Re: [#3]')).toBe('(no subject)');
  });
});

describe('stripQuotedText', () => {
  it('removes > lines and everything after "On … wrote:"', () => {
    const text = [
      'Thanks, that worked!',
      '',
      'On Mon, 3 Nov 2026 at 10:00, Support <support@example.com> wrote:',
      '> Try clearing your cache.',
    ].join('\n');
    expect(stripQuotedText(text).trim()).toBe('Thanks, that worked!');
  });

  it('drops inline > lines but keeps the text around them', () => {
    expect(stripQuotedText('first\n> quoted\n  > indented quote\nsecond')).toBe('first\nsecond');
  });

  it('stops at an Outlook "Original Message" separator', () => {
    expect(stripQuotedText('Yes\n-----Original Message-----\nold').trim()).toBe('Yes');
  });
});

describe('htmlToText', () => {
  it('drops script and style contents, including an unclosed one', () => {
    expect(htmlToText('a<script>x</script>b<STYLE>y</STYLE >c<script>z').trim()).toBe('abc');
  });

  it('turns block tags into line breaks and decodes basic entities', () => {
    expect(
      htmlToText('<p>Hello &amp; welcome</p><p>Line<br>two</p><style>p{}</style>').trim(),
    ).toBe('Hello & welcome\nLine\ntwo');
  });
});

describe('linear-time parsing of hostile input', () => {
  // Each of these took tens of seconds with the original regexes (quadratic backtracking).
  const BUDGET_MS = 500;
  const timed = (fn: () => unknown) => {
    const start = performance.now();
    fn();
    return performance.now() - start;
  };

  it.each([
    ['unclosed "<"', '<'.repeat(INBOUND_LIMITS.body)],
    ['spaces without a newline', ' '.repeat(INBOUND_LIMITS.body) + 'x'],
    ['unclosed <script> tags', '<script>'.repeat(INBOUND_LIMITS.body / 8)],
    ['unclosed </p tags', '</p '.repeat(INBOUND_LIMITS.body / 4)],
  ])('htmlToText: %s', (_, html) => {
    expect(timed(() => htmlToText(html))).toBeLessThan(BUDGET_MS);
  });

  it('stripQuotedText: a huge single line', () => {
    expect(timed(() => stripQuotedText('On ' + 'x '.repeat(INBOUND_LIMITS.body / 2)))).toBeLessThan(
      BUDGET_MS,
    );
  });

  it('normalizeSubject: many reply prefixes', () => {
    expect(timed(() => normalizeSubject('re:'.repeat(INBOUND_LIMITS.subject)))).toBeLessThan(
      BUDGET_MS,
    );
  });
});

describe('cleanBody', () => {
  const parts = { TextBody: '', HtmlBody: '', StrippedTextReply: '' };

  it('uses the full text body for a new email', () => {
    expect(cleanBody({ ...parts, TextBody: ' Hello\n> not a quote here ' }, false)).toBe(
      'Hello\n> not a quote here',
    );
  });

  it("prefers Postmark's StrippedTextReply for replies", () => {
    expect(
      cleanBody({ ...parts, TextBody: 'Ok\n> old', StrippedTextReply: 'Ok thanks' }, true),
    ).toBe('Ok thanks');
  });

  it('strips quotes itself when StrippedTextReply is empty', () => {
    expect(cleanBody({ ...parts, TextBody: 'Ok\n> old' }, true)).toBe('Ok');
  });

  it('falls back to the HTML body', () => {
    expect(cleanBody({ ...parts, HtmlBody: '<div>Only <b>HTML</b></div>' }, false)).toBe(
      'Only HTML',
    );
  });

  it('caps the length', () => {
    expect(cleanBody({ ...parts, TextBody: 'x'.repeat(MAX_BODY_LENGTH + 10) }, false)).toHaveLength(
      MAX_BODY_LENGTH,
    );
  });
});

describe('parseEmailDate', () => {
  const now = new Date('2026-11-22T12:00:00.000Z');

  it('parses RFC 2822 dates', () => {
    expect(parseEmailDate('Thu, 5 Nov 2026 16:33:54 -0500', now).toISOString()).toBe(
      '2026-11-05T21:33:54.000Z',
    );
  });

  it.each([
    ['invalid', 'not a date'],
    ['missing', ''],
    ['more than 30 days old', 'Mon, 5 Oct 2026 10:00:00 +0000'],
    ['more than a day ahead', 'Thu, 24 Nov 2026 13:00:00 +0000'],
    ['out of range for Postgres', '-010000-01-01T00:00:00Z'],
  ])('falls back to now when %s', (_, value) => {
    expect(parseEmailDate(value, now)).toBe(now);
  });
});

describe('postmarkInboundSchema', () => {
  it('normalises missing and null optional fields', () => {
    const parsed = postmarkInboundSchema.parse({
      MessageID: 'pm-1',
      FromFull: { Email: 'student@example.com', Name: null },
      Subject: null,
      Headers: null,
    });
    expect(parsed).toMatchObject({
      FromFull: { Name: '' },
      Subject: '',
      TextBody: '',
      Headers: [],
    });
  });

  it('truncates oversized fields instead of rejecting them', () => {
    const parsed = postmarkInboundSchema.parse({
      MessageID: 'pm-1',
      FromFull: { Email: 'student@example.com', Name: 'n'.repeat(1_000) },
      Subject: 's'.repeat(5_000),
      TextBody: 't'.repeat(INBOUND_LIMITS.body + 1),
      Headers: Array.from({ length: 600 }, () => h('X-Test', 'v'.repeat(20_000))),
    });
    expect(parsed.FromFull.Name).toHaveLength(INBOUND_LIMITS.name);
    expect(parsed.Subject).toHaveLength(INBOUND_LIMITS.subject);
    expect(parsed.TextBody).toHaveLength(INBOUND_LIMITS.body);
    expect(parsed.Headers).toHaveLength(INBOUND_LIMITS.headers);
    expect(parsed.Headers.map((x) => x.Value.length)).toEqual(
      Array(INBOUND_LIMITS.headers).fill(INBOUND_LIMITS.headerValue),
    );
  });

  it('rejects a payload without a sender address', () => {
    expect(() => postmarkInboundSchema.parse({ MessageID: 'pm-1', FromFull: {} })).toThrow();
  });
});
