import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// DB-backed (banjo_test — see vitest.config.ts): the limits are counts over
// inbound_calls, so they hold across a restart.

const sendOwnerMessage = vi.fn(async (_body: string) => true);
vi.mock('../../src/notifications/owner.js', () => ({ sendOwnerMessage }));

let db: any;
let contacts: any;
let inboundCalls: any;
let limits: typeof import('../../src/inbound/limits.js');

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://banjo:banjo@localhost:5432/banjo_test';
  db = (await import('../../src/db/index.js')).db;
  contacts = (await import('../../src/contacts/schema.js')).contacts;
  ({ inboundCalls } = await import('../../src/inbound/schema.js'));
  limits = await import('../../src/inbound/limits.js');
});

async function clearTables() {
  await db.delete(inboundCalls);
  await db.delete(contacts);
}
beforeEach(async () => {
  await clearTables();
  sendOwnerMessage.mockClear();
});
afterAll(clearTables);

const NOW = new Date('2026-12-17T15:00:00Z');
const HOUR = 3_600_000;
const CALLER = '+12025550143';
let seq = 0;
async function answered(n: number, callerPhoneNumber: string | ((i: number) => string), { contactId, hoursAgo = 1 }: { contactId?: string; hoursAgo?: number } = {}) {
  await db.insert(inboundCalls).values(
    Array.from({ length: n }, (_, i) => ({
      twilioCallSid: `CA-limit-${seq++}`,
      callerPhoneNumber: typeof callerPhoneNumber === 'string' ? callerPhoneNumber : callerPhoneNumber(i),
      contactId,
      createdAt: new Date(NOW.getTime() - hoursAgo * HOUR),
    })),
  );
}
const contact = async () => (await db.insert(contacts).values({ displayName: 'Sam', phoneNumber: CALLER }).returning())[0].id as string;

describe('inboundLimitReached (defaults: 5 per caller, 30 unknown callers a day)', () => {
  it('declines an unknown number after its 5th call in 24 hours', async () => {
    await answered(4, CALLER);
    expect(await limits.inboundLimitReached({ callerPhoneNumber: CALLER }, NOW)).toBeUndefined();
    await answered(1, CALLER);
    expect(await limits.inboundLimitReached({ callerPhoneNumber: CALLER }, NOW)).toBe('caller');
    expect(await limits.inboundLimitReached({ callerPhoneNumber: '+12025550144' }, NOW)).toBeUndefined();
  });

  it('counts only the last 24 hours', async () => {
    await answered(40, CALLER, { hoursAgo: 25 });
    expect(await limits.inboundLimitReached({ callerPhoneNumber: CALLER }, NOW)).toBeUndefined();
  });

  it('allows a contact more, but not without end: their caller ID can be faked', async () => {
    const contactId = await contact();
    await answered(19, CALLER, { contactId });
    expect(await limits.inboundLimitReached({ callerPhoneNumber: CALLER, contactId }, NOW)).toBeUndefined();
    await answered(1, CALLER, { contactId });
    expect(await limits.inboundLimitReached({ callerPhoneNumber: CALLER, contactId }, NOW)).toBe('caller');
  });

  it('declines unknown callers after 30 in all, however many numbers they use, and still answers contacts', async () => {
    const contactId = await contact();
    await answered(30, (i) => `+1202555${String(1000 + i)}`);
    expect(await limits.inboundLimitReached({ callerPhoneNumber: '+12025550144' }, NOW)).toBe('unknown_callers');
    expect(await limits.inboundLimitReached({ callerPhoneNumber: CALLER, contactId }, NOW)).toBeUndefined();
  });

  it("doesn't count contacts' calls toward the unknown callers' total", async () => {
    const contactId = await contact();
    await answered(30, CALLER, { contactId });
    expect(await limits.inboundLimitReached({ callerPhoneNumber: '+12025550144' }, NOW)).toBeUndefined();
  });

  it("holds withheld numbers to the total only: they aren't all one caller", async () => {
    await answered(6, 'anonymous');
    expect(await limits.inboundLimitReached({ callerPhoneNumber: 'anonymous' }, NOW)).toBeUndefined();
    await answered(24, 'anonymous');
    expect(await limits.inboundLimitReached({ callerPhoneNumber: 'anonymous' }, NOW)).toBe('unknown_callers');
  });
});

describe('alertUnknownCallersLimit', () => {
  it('tells the owner once a day, naming the setting', async () => {
    await limits.alertUnknownCallersLimit(NOW);
    await limits.alertUnknownCallersLimit(new Date(NOW.getTime() + HOUR));
    expect(sendOwnerMessage).toHaveBeenCalledTimes(1);
    expect(sendOwnerMessage.mock.calls[0]![0]).toContain('INBOUND_MAX_UNKNOWN_CALLS_PER_DAY');
    await limits.alertUnknownCallersLimit(new Date(NOW.getTime() + 25 * HOUR));
    expect(sendOwnerMessage).toHaveBeenCalledTimes(2);
  });
});
