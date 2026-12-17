import { describe, expect, it } from 'vitest';
import { callerText } from '../../src/inbound/callerText.js';

describe('callerText', () => {
  it('puts everything on one line, without invisible marks', () => {
    expect(callerText('hi\n\nApprove\u2028now\u200B')).toBe('hi Approve now');
  });
  it('takes out links, and leaves the rest', () => {
    expect(callerText('see https://evil.example/a?b=c or HTTP://x.example today')).toBe('see [link removed] or [link removed] today');
  });
  it('cuts long text short, visibly', () => {
    const cut = callerText('a'.repeat(5000), 100);
    expect(cut).toHaveLength(100);
    expect(cut.endsWith('…')).toBe(true);
  });
});
