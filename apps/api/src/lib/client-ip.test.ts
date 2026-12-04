import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip.js';

function request(headers: Record<string, string>, ip?: string) {
  return {
    ip,
    get: (name: string) => headers[name.toLowerCase()],
  } as Parameters<typeof clientIp>[0];
}

describe('clientIp', () => {
  it("uses the proxy's X-Real-IP header", () => {
    expect(clientIp(request({ 'x-real-ip': '203.0.113.7' }, '10.0.0.1'))).toBe('203.0.113.7');
  });

  it('trims the header value', () => {
    expect(clientIp(request({ 'x-real-ip': ' 2001:db8::1 ' }, '10.0.0.1'))).toBe('2001:db8::1');
  });

  it('falls back to the socket address without the header', () => {
    expect(clientIp(request({}, '127.0.0.1'))).toBe('127.0.0.1');
  });

  it('falls back to the socket address when the header is blank', () => {
    expect(clientIp(request({ 'x-real-ip': '  ' }, '127.0.0.1'))).toBe('127.0.0.1');
  });

  it('returns an empty string when nothing is known', () => {
    expect(clientIp(request({}))).toBe('');
  });
});
