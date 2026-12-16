import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import twilioLib from 'twilio';
import { maskPhoneNumber, redactOptions, serializers } from '../../src/lib/logger.js';

/** A logger with the app's redaction, writing JSON lines to an array. */
function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { log: pino({ redact: redactOptions, serializers }, stream), output: () => lines.join('') };
}

describe('maskPhoneNumber (#8)', () => {
  it('keeps the last 4 digits and masks the rest', () => {
    expect(maskPhoneNumber('+12025550199')).toBe('+•••••••0199');
  });

  it('leaves short and non-string values alone', () => {
    expect(maskPhoneNumber('0199')).toBe('0199');
    expect(maskPhoneNumber(undefined)).toBeUndefined();
  });
});

describe('logger redaction (#8)', () => {
  it('never writes a full phone number, at the sites that log one today', () => {
    const { log, output } = capture();
    log.info({ callSid: 'CA1', from: '+12025550199' }, 'inbound call webhook received'); // src/server.ts
    log.error({ callerPhoneNumber: '+12025550199' }, 'caller context resolution failed'); // inbound/callerContext.ts
    log.info({ contact: { phoneNumber: '+12025550199' } }, 'nested');
    expect(output()).not.toContain('2025550199');
    expect(output()).toContain('0199');
  });

  it('never writes what was said to the other party — voicemail text and raw tool arguments', () => {
    const { log, output } = capture();
    const message = 'Hi, this is Steve calling about his MRI results appointment.';
    log.error({ taskId: 't1', outcome: { kind: 'voicemail_left', message } }, 'Failed to send notification SMS');
    log.warn({ argsStr: `{"message":"${message}"}` }, 'failed to parse function_call arguments as JSON');
    expect(output()).not.toContain('MRI');
    expect(output()).toContain('voicemail_left'); // the kind stays: it's what you debug with
  });

  it('a wildcard-matched nested field is masked, not a crash that drops the line', () => {
    const { log, output } = capture();
    log.info({ contact: { phoneNumber: '+12025550199' } }, 'nested contact');
    expect(output()).toContain('nested contact');
    expect(output()).toContain('+•••••••0199');
  });

  it('keeps everything else as it was', () => {
    const { log, output } = capture();
    log.info({ callId: 'c1', reason: 'insufficient_quota' }, 'Call ended');
    expect(output()).toContain('insufficient_quota');
  });
});

describe('logged errors carry no credentials or content', () => {
  it("never writes the Twilio auth token or message when a request can't reach Twilio", async () => {
    const { log, output } = capture();
    const token = 'token-canary';
    const client = twilioLib('ACcanary', token);
    // The SDK's own HTTP client, pointed at a port nothing listens on.
    const httpClient = client.httpClient;
    const request = httpClient.request.bind(httpClient);
    httpClient.request = ((opts: Parameters<typeof request>[0]) => request({ ...opts, uri: 'http://127.0.0.1:1/' })) as typeof httpClient.request;
    const err = await client.messages.create({ to: '+12025550199', from: '+12025550100', body: 'BODY-CANARY' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    log.error({ err }, 'Failed to send notification SMS');
    expect(output()).not.toContain(Buffer.from(`ACcanary:${token}`).toString('base64'));
    expect(output()).not.toContain(token);
    expect(output()).not.toContain('BODY-CANARY');
    expect(output()).not.toContain('2025550199');
    expect(output()).toContain('ECONNREFUSED'); // still says what went wrong
  });

  it("never writes a failed query's values, and keeps the database's reason", () => {
    const { log, output } = capture();
    const cause = Object.assign(new Error('duplicate key value violates unique constraint "x"'), {
      code: '23505',
      detail: 'Key (phone_number)=(+12025550199) already exists.',
    });
    log.error({ err: new DrizzleQueryError('insert into "t" values ($1, $2)', ['TRANSCRIPT-CANARY', '+12025550199'], cause) }, 'failed to save');
    expect(output()).not.toContain('TRANSCRIPT-CANARY');
    expect(output()).not.toContain('2025550199');
    expect(output()).toContain('insert into');
    expect(output()).toContain('23505');
    expect(output()).toContain('logger.test.ts'); // the stack's frames stay
  });

  it('logs tool arguments that could not be parsed as a length', () => {
    const { log, output } = capture();
    log.warn({ unparsedArguments: '{"message":"CANARY' }, 'tool call rejected');
    expect(output()).not.toContain('CANARY');
    expect(output()).toContain('[redacted: 18 chars]');
  });
});
