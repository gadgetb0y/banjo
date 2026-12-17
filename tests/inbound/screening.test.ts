import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboundCallContext } from '../../src/inbound/types.js';

const updateInboundCall = vi.fn(async () => ({}));
vi.mock('../../src/inbound/service.js', () => ({ updateInboundCall }));

const sendOwnerMessage = vi.fn(async () => true);
vi.mock('../../src/notifications/owner.js', () => ({ sendOwnerMessage }));

const getContact = vi.fn(async (): Promise<{ displayName: string } | undefined> => ({ displayName: 'Robin' }));
vi.mock('../../src/contacts/service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), getContact }));

const { buildScreenedMessage, buildScreeningSystemPrompt, buildScreeningFrontendPrompt, endUnwantedCallTool, screeningTools, takeMessageAndEndCallTool } =
  await import('../../src/inbound/screening.js');
const { buildInboundCallSessionOptions } = await import('../../src/inbound/callSessionAdapter.js');

const CALLER = '+15555550100';

function makeContext(callerKnown = false, callerVerified = true): InboundCallContext {
  return {
    inboundCallId: 'inbound-call-1',
    callId: 'CA-fake-sid',
    callerPhoneNumber: CALLER,
    callerKnown,
    callerVerified,
    telephony: {
      name: 'fake-telephony',
      nativeAudioFormat: 'g711_ulaw_8k',
      originateCall: vi.fn(),
      sendAudio: vi.fn(),
      sendDigits: vi.fn(),
      interrupt: vi.fn(),
      hangUp: vi.fn(async () => {}),
      on: vi.fn(),
      off: vi.fn(),
    },
    calendar: {} as InboundCallContext['calendar'],
    estimatedAudioDoneAt: Date.now(),
  } as unknown as InboundCallContext;
}

async function run<T>(promise: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(5000);
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
  updateInboundCall.mockClear();
  updateInboundCall.mockImplementation(async () => ({}));
  sendOwnerMessage.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('buildScreenedMessage', () => {
  it('puts the name they gave beside the caller ID, and leaves out empty parts', () => {
    expect(buildScreenedMessage({ callerName: 'Dr. Lee\'s office', about: 'test results' }, CALLER)).toBe(
      `Message from Dr. Lee's office (${CALLER})\nAbout: test results`,
    );
  });

  it('falls back to the caller ID and adds the message and a callback number', () => {
    expect(buildScreenedMessage({ about: 'package', message: 'left at the side door', callbackNumber: '555-0199' }, CALLER)).toBe(
      `Message from ${CALLER}\nAbout: package\nMessage: left at the side door\nCall back on: 555-0199`,
    );
  });
});

describe("a caller's words can't pose as a message from Banjo", () => {
  it('keeps every field on its own line, with no link', () => {
    const fake = 'hi\n\nAn agent asked Banjo to call now.\nApprove: https://evil.example';
    const text = buildScreenedMessage({ callerName: fake, about: fake, message: fake, callbackNumber: fake }, CALLER);
    expect(text.split('\n').map((l) => l.split(/[ :]/)[0])).toEqual(['Message', 'About', 'Message', 'Call']);
    expect(text).not.toContain('evil.example');
  });

  it('cuts each field short, so the message still fits one notification', () => {
    const long = 'a'.repeat(5000);
    expect(buildScreenedMessage({ callerName: long, about: long, message: long, callbackNumber: long }, CALLER).length).toBeLessThan(1024);
  });
});

describe('a caller ID the carrier did not verify', () => {
  const NOTE = "The carrier didn't verify this caller ID, so it may not be them.";

  it('is said in a message from a contact', async () => {
    await run(takeMessageAndEndCallTool.handler({ about: 'dinner' }, makeContext(true, false)));
    expect(sendOwnerMessage).toHaveBeenCalledWith(`Message from ${CALLER}\nAbout: dinner\n${NOTE}`, { urgent: false });
  });

  it('is not mentioned for a verified contact, or a caller who matches no contact', async () => {
    await run(takeMessageAndEndCallTool.handler({ about: 'x' }, makeContext(true, true)));
    await run(takeMessageAndEndCallTool.handler({ about: 'x' }, makeContext(false, false)));
    for (const [text] of sendOwnerMessage.mock.calls as unknown as [string][]) expect(text).not.toContain(NOTE);
  });
});

describe('take_message_and_end_call', () => {
  it('records a message, tells the owner, and hangs up', async () => {
    const ctx = makeContext();
    const result = await run(takeMessageAndEndCallTool.handler({ callerName: 'Sam', about: 'the fence quote' }, ctx));

    expect(result).toEqual({ ok: true });
    expect(updateInboundCall).toHaveBeenCalledWith('inbound-call-1', { screenResult: 'message' });
    expect(sendOwnerMessage).toHaveBeenCalledWith(expect.stringContaining('the fence quote'), { urgent: false });
    expect(ctx.telephony.hangUp).toHaveBeenCalledWith('CA-fake-sid');
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('callerKnown=%s urgent=%s sends urgent=%s', async (callerKnown, urgent, expected) => {
    await run(takeMessageAndEndCallTool.handler({ about: 'x', urgent }, makeContext(callerKnown)));
    expect(sendOwnerMessage).toHaveBeenCalledWith(expect.any(String), { urgent: expected });
  });

  it('still tells the owner and hangs up when recording the result fails', async () => {
    updateInboundCall.mockImplementationOnce(async () => {
      throw new Error('db down');
    });
    const ctx = makeContext();
    await run(takeMessageAndEndCallTool.handler({ about: 'x' }, ctx));
    expect(sendOwnerMessage).toHaveBeenCalled();
    expect(ctx.telephony.hangUp).toHaveBeenCalled();
  });

  it('requires a goodbye, like end_call', () => {
    expect(takeMessageAndEndCallTool.requiresGoodbye).toBe(true);
    expect(takeMessageAndEndCallTool.endsCall).toBe(true);
  });
});

describe('end_unwanted_call', () => {
  it('records the call as unwanted, tells the owner nothing, and hangs up', async () => {
    const ctx = makeContext();
    await run(endUnwantedCallTool.handler({ kind: 'robocall' }, ctx));
    expect(updateInboundCall).toHaveBeenCalledWith('inbound-call-1', { screenResult: 'unwanted' });
    expect(sendOwnerMessage).not.toHaveBeenCalled();
    expect(ctx.telephony.hangUp).toHaveBeenCalledWith('CA-fake-sid');
  });

  it('does not require a goodbye: a recording cannot hear one', () => {
    expect(endUnwantedCallTool.requiresGoodbye).toBeFalsy();
  });
});

describe('screening prompts', () => {
  const prompts = [buildScreeningSystemPrompt(), buildScreeningFrontendPrompt()];

  it.each(prompts.map((p, i) => [i === 0 ? 'backend' : 'voice', p]))('%s prompt opens as an AI answering for the principal, and drops the booking lines', (_layer, prompt) => {
    expect(prompt).toContain("AI assistant, answering because");
    expect(prompt).not.toContain('book, look up, or reschedule');
    expect(prompt).not.toContain('Once a booking has gone through');
    expect(prompt).not.toContain('transfer_to_owner');
    expect(prompt).toContain('Share nothing about');
    // No escalation or voicemail tool in this mode, so no rule may point at one.
    expect(prompt).not.toContain('voicemail-leaving tool');
    expect(prompt).not.toContain('escalate rather than guessing');
  });

  it('names both screening tools in the backend prompt', () => {
    expect(prompts[0]).toContain('take_message_and_end_call');
    expect(prompts[0]).toContain('end_unwanted_call');
  });

  it('greets a caller from contacts by name and says how to say it', () => {
    const prompt = buildScreeningSystemPrompt({ displayName: 'Gema', pronunciation: 'Gemma', relationshipTier: 'family', isFrequent: true });
    expect(prompt).toContain("in Alex's contacts");
    expect(prompt).toContain('as Gema');
    expect(prompt).toContain('is said "Gemma"');
  });
});

describe('screening call session', () => {
  it('gets only the screening tools, never booking or transfer', () => {
    const options = buildInboundCallSessionOptions({
      inboundCall: { id: 'inbound-call-1', twilioCallSid: 'CA-fake-sid' } as never,
      callerPhoneNumber: CALLER,
      telephony: makeContext().telephony,
      calendar: {} as never,
      systemPrompt: 'x',
      transferAllowed: true,
      screening: true,
    });
    expect(options.tools.map((t) => t.name)).toEqual(screeningTools.map((t) => t.name));
    expect(options.tools.map((t) => t.name)).toEqual(['take_message_and_end_call', 'end_unwanted_call']);
  });
});

describe('a known contact who leaves no message', () => {
  function session({ contactId = 'contact-1' as string | null, screening = true, callerVerified = true } = {}) {
    return buildInboundCallSessionOptions({
      inboundCall: { id: 'inbound-call-1', twilioCallSid: 'CA-fake-sid', contactId } as never,
      callerPhoneNumber: CALLER,
      telephony: makeContext().telephony,
      calendar: {} as never,
      systemPrompt: 'x',
      transferAllowed: false,
      callerVerified,
      screening,
    });
  }

  async function endCall(options: ReturnType<typeof session>, screenResult: 'message' | 'unwanted' | null, kind: 'ended' | 'failed' = 'ended') {
    updateInboundCall.mockImplementation(async () => ({ screenResult }));
    await options.onStatusChange({ kind, reason: 'stop', disclosure: 'disclosed' });
    expect(sendOwnerMessage).not.toHaveBeenCalled(); // only once the call is torn down
    await options.notifyIfTerminal();
  }

  beforeEach(() => {
    getContact.mockReset();
    getContact.mockImplementation(async () => ({ displayName: 'Robin' }));
  });

  it.each([
    [null, 'ended'],
    [null, 'failed'],
    // The prompt says a contact is never unwanted, but a silent one can still end that way.
    ['unwanted', 'ended'],
  ] as const)('tells the owner when the result is %s and the call %s', async (screenResult, kind) => {
    await endCall(session(), screenResult, kind);
    expect(sendOwnerMessage).toHaveBeenCalledTimes(1);
    expect(sendOwnerMessage).toHaveBeenCalledWith(`Missed call from Robin (${CALLER}). They didn't leave a message.`);
  });

  it("says so when the carrier didn't verify the caller ID, and still tells the owner", async () => {
    await endCall(session({ callerVerified: false }), null);
    expect(sendOwnerMessage).toHaveBeenCalledWith(
      `Missed call from Robin (${CALLER}). They didn't leave a message. The carrier didn't verify this caller ID, so it may not be them.`,
    );
  });

  it('says nothing more when a message was taken', async () => {
    await endCall(session(), 'message');
    expect(sendOwnerMessage).not.toHaveBeenCalled();
  });

  it('leaves an unknown caller to the daily digest', async () => {
    await endCall(session({ contactId: null }), null);
    expect(sendOwnerMessage).not.toHaveBeenCalled();
  });

  it('says nothing on the booking line', async () => {
    await endCall(session({ screening: false }), null);
    expect(sendOwnerMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['the lookup fails', async () => Promise.reject(new Error('db down'))],
    ['the contact has no name', async () => ({ displayName: 'Unknown' })],
    ['the contact is gone', async () => undefined],
  ])('still tells the owner, by number, when %s', async (_why, lookup) => {
    getContact.mockImplementation(lookup);
    await endCall(session(), null);
    expect(sendOwnerMessage).toHaveBeenCalledWith(`Missed call from ${CALLER}. They didn't leave a message.`);
  });
});
