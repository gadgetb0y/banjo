import { describe, expect, it } from 'vitest';
import { callerText } from '../../src/inbound/callerText.js';

describe('callerText', () => {
  it('puts everything on one line, without invisible marks', () => {
    expect(callerText('hi\n\nApprove\u2028now\u200B')).toBe('hi Approve now');
  });
  it('takes out links, and leaves the rest', () => {
    expect(callerText('see https://evil.example/a?b=c or HTTP://x.example today')).toBe('see [link removed] or [link removed] today');
  });
  it.each([
    ['go to evil.example/a now', 'go to evil. example/a now'],
    ['www.evil.co.uk', 'www. evil. co. uk'],
    ['evil\u3002example', 'evil. example'],
    ['_https://evil.example', '_[link removed]'],
    ['1https://evil.example', '1[link removed]'],
    ['at 192.0.2.7/a now', 'at [link removed] now'],
  ])('leaves nothing a phone would turn into a link: %s', (text, expected) => {
    expect(callerText(text)).toBe(expected);
  });
  it('leaves times, prices, initials and phone numbers alone', () => {
    const text = 'Call J.R. at 212.555.0100 by 8 a.m. about the $2.50... ok?';
    expect(callerText(text)).toBe(text);
  });
  it('cuts long text short, visibly', () => {
    const cut = callerText('a'.repeat(5000), 100);
    expect(cut).toHaveLength(100);
    expect(cut.endsWith('…')).toBe(true);
  });
});
