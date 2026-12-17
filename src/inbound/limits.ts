import { and, count, eq, gte, isNull } from 'drizzle-orm';
import { config } from '../config/index.js';
import { db } from '../db/index.js';
import { sendOwnerMessage } from '../notifications/owner.js';
import { inboundCalls } from './schema.js';
import { E164_PATTERN } from './service.js';

const WINDOW_MS = 24 * 3_600_000;

/** A contact may call this many times as often as an unknown number. Not without end: caller ID can be faked. */
const CONTACT_LIMIT_FACTOR = 4;

/**
 * Whether answering this call would pass a limit on answered calls in the
 * last 24 hours. Every answered call costs telephony and voice-AI time and
 * holds the only line, and anyone can dial it. `caller`: this number's own
 * limit. `unknown_callers`: the limit on everyone not in contacts together,
 * since a caller can change numbers.
 *
 * Counted from inbound_calls, so a restart doesn't reset it. Throws if the
 * count fails, and the webhook then declines the call.
 */
export async function inboundLimitReached(
  { callerPhoneNumber, contactId }: { callerPhoneNumber: string; contactId?: string },
  now = new Date(),
): Promise<'caller' | 'unknown_callers' | undefined> {
  const recent = gte(inboundCalls.createdAt, new Date(now.getTime() - WINDOW_MS));

  // A withheld number ("anonymous") is many callers, so it has no limit of its own.
  if (E164_PATTERN.test(callerPhoneNumber)) {
    const [own] = await db.select({ value: count() }).from(inboundCalls).where(and(eq(inboundCalls.callerPhoneNumber, callerPhoneNumber), recent));
    const limit = config.INBOUND_MAX_CALLS_PER_CALLER_PER_DAY * (contactId ? CONTACT_LIMIT_FACTOR : 1);
    if ((own?.value ?? 0) >= limit) return 'caller';
  }

  if (contactId) return undefined;
  const [unknown] = await db.select({ value: count() }).from(inboundCalls).where(and(isNull(inboundCalls.contactId), recent));
  return (unknown?.value ?? 0) >= config.INBOUND_MAX_UNKNOWN_CALLS_PER_DAY ? 'unknown_callers' : undefined;
}

let alertedAt: number | undefined;

/** Tells the owner that unknown callers are being declined, at most once in 24 hours: a real caller may be among them. */
export async function alertUnknownCallersLimit(now = new Date()): Promise<void> {
  if (alertedAt !== undefined && now.getTime() - alertedAt < WINDOW_MS) return;
  alertedAt = now.getTime();
  await sendOwnerMessage(
    `Banjo answered ${config.INBOUND_MAX_UNKNOWN_CALLS_PER_DAY} calls from people not in your contacts in the last 24 hours, so it's declining more of them for now. ` +
      'Your contacts still get through. To allow more, raise INBOUND_MAX_UNKNOWN_CALLS_PER_DAY.',
  );
}
