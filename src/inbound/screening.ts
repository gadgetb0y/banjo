import { z } from 'zod';
import { config } from '../config/index.js';
import { spokenNameRule } from '../contacts/pronunciation.js';
import { getContact } from '../contacts/service.js';
import { childLogger } from '../lib/logger.js';
import { sendOwnerMessage } from '../notifications/owner.js';
import { hangUpAfterSpeaking, runToolSafely } from '../voice/tools/callTools.js';
import { defineVoiceTool, type VoiceTool } from '../voice/tools/defineVoiceTool.js';
import { buildBaseSystemPromptGuidance, buildFrontendSystemPromptGuidance } from '../voice/systemPrompt.js';
import type { CallerGreetingContext } from './callerContext.js';
import { callerText, UNVERIFIED_CALLER_NOTE } from './callerText.js';
import { updateInboundCall } from './service.js';
import type { InboundCallContext } from './types.js';

/**
 * Inbound screening (INBOUND_MODE=screen): Banjo answers calls the principal
 * didn't take. The carrier forwards unanswered calls to Banjo's number, and
 * with the iPhone's Silence Unknown Callers on, that is every unknown caller.
 * Banjo finds out who is calling and why, and either passes a message on or
 * ends an unwanted call. It books nothing, shares nothing about the principal,
 * and puts no one through: transfer_to_owner is left off this mode entirely.
 */

const log = childLogger({ module: 'inbound.screening' });

/** Never throws into the call: a failed write only loses the trial count. */
async function recordScreenResult(ctx: InboundCallContext, screenResult: 'message' | 'unwanted'): Promise<void> {
  try {
    await updateInboundCall(ctx.inboundCallId, { screenResult });
  } catch (err) {
    log.error({ err, inboundCallId: ctx.inboundCallId }, 'failed to record screen result');
  }
}

/**
 * The owner's message. Banjo writes the frame; the caller's words go in each
 * on their own labelled line, without links and cut short (callerText), so
 * the whole still fits one notification. `unverifiedContact`: the number is a
 * contact's, but the carrier didn't vouch for it. It goes only to the owner (sendOwnerMessage), never to the
 * task webhook or an agent.
 */
export function buildScreenedMessage(
  input: { callerName?: string; about: string; message?: string; callbackNumber?: string },
  callerPhoneNumber: string,
  { unverifiedContact = false }: { unverifiedContact?: boolean } = {},
): string {
  const name = callerText(input.callerName ?? '', 80);
  const message = callerText(input.message ?? '', 600);
  const callbackNumber = callerText(input.callbackNumber ?? '', 40);
  const lines = [`Message from ${name ? `${name} (${callerPhoneNumber})` : callerPhoneNumber}`, `About: ${callerText(input.about, 150)}`];
  if (message) lines.push(`Message: ${message}`);
  if (callbackNumber) lines.push(`Call back on: ${callbackNumber}`);
  if (unverifiedContact) lines.push(UNVERIFIED_CALLER_NOTE);
  return lines.join('\n');
}

type TakeMessageInput = { callerName?: string; about: string; message?: string; callbackNumber?: string; urgent?: boolean };

export const takeMessageAndEndCallTool: VoiceTool<TakeMessageInput, InboundCallContext> = defineVoiceTool({
  name: 'take_message_and_end_call',
  description:
    'Pass the caller\'s message on and end the call. Use it once you know who is calling and why, have read the message back, and have said goodbye in the same turn.',
  schema: z.object({
    callerName: z.string().optional().describe('Who is calling, as they gave it: a name, and their business if they said one.'),
    about: z.string().describe('What the call is about, in a few words.'),
    message: z.string().optional().describe('Anything they asked to have passed on, in their words.'),
    callbackNumber: z.string().optional().describe('A number to call back on, only if they gave one different from the number they are calling from.'),
    urgent: z.boolean().optional().describe('True only if they said it cannot wait.'),
  }),
  endsCall: true,
  yieldsToCallee: true,
  requiresGoodbye: true,
  handler: async (input, ctx) => {
    return runToolSafely('take_message_and_end_call', async () => {
      await recordScreenResult(ctx, 'message');
      // Urgent (past quiet hours) only for a caller in contacts: anyone else
      // can say it's urgent. The message says when a contact's number wasn't
      // verified.
      await sendOwnerMessage(buildScreenedMessage(input, ctx.callerPhoneNumber, { unverifiedContact: ctx.callerKnown && !ctx.callerVerified }), { urgent: ctx.callerKnown && input.urgent === true });
      await hangUpAfterSpeaking(ctx);
      return { ok: true };
    });
  },
});

/**
 * Tells the owner right away that someone in their contacts called and left no
 * message: they hung up, or the call dropped. Before this, the only sign was
 * a line in the daily digest. Never throws: if the name can't be looked up,
 * the number goes alone. Says so when the carrier didn't verify the number.
 */
export async function notifyKnownCallerLeftNoMessage(contactId: string, callerPhoneNumber: string, callerVerified: boolean): Promise<void> {
  let name: string | undefined;
  try {
    name = (await getContact(contactId))?.displayName;
  } catch (err) {
    log.error({ err, contactId }, 'contact lookup for a missed-call alert failed');
  }
  // 'Unknown' is the placeholder for a synced contact with no name.
  const who = name && name !== 'Unknown' ? `${name} (${callerPhoneNumber})` : callerPhoneNumber;
  await sendOwnerMessage(`Missed call from ${who}. They didn't leave a message.${callerVerified ? '' : ` ${UNVERIFIED_CALLER_NOTE}`}`);
}

const UNWANTED_KINDS = ['robocall', 'sales', 'scam', 'no_reason_given', 'other'] as const;

export const endUnwantedCallTool: VoiceTool<{ kind: (typeof UNWANTED_KINDS)[number] }, InboundCallContext> = defineVoiceTool({
  name: 'end_unwanted_call',
  description: 'End a call that is spam or otherwise unwanted. Nothing is passed on to the owner.',
  schema: z.object({
    kind: z.enum(UNWANTED_KINDS).describe('What kind of unwanted call it was.'),
  }),
  // No requiresGoodbye: a recording can't hear one, and a scammer needn't.
  endsCall: true,
  handler: async (input, ctx) => {
    return runToolSafely('end_unwanted_call', async () => {
      await recordScreenResult(ctx, 'unwanted');
      log.info({ inboundCallId: ctx.inboundCallId, kind: input.kind }, 'screened call ended as unwanted');
      await hangUpAfterSpeaking(ctx);
      return { ok: true };
    });
  },
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const screeningTools: VoiceTool<any, InboundCallContext>[] = [takeMessageAndEndCallTool, endUnwantedCallTool] as VoiceTool<any, InboundCallContext>[];

/** Who is calling, if they're in contacts. Their name only when the carrier verified the number: otherwise anyone faking it would be told whose it is. */
function screeningGreeting(callerContext: CallerGreetingContext | undefined, unverifiedContact: boolean): string {
  if (unverifiedContact) {
    return `\n\nThe number calling is in ${config.ASSISTANT_PRINCIPAL_NAME}'s contacts, but the phone company hasn't verified it. Ask who is calling, as with anyone, and don't say you recognize the number. Take their message: they are not an unwanted call.`;
  }
  if (!callerContext) return '';
  const { displayName, pronunciation } = callerContext;
  return `\n\nThe caller is in ${config.ASSISTANT_PRINCIPAL_NAME}'s contacts as ${displayName}.${spokenNameRule(displayName, pronunciation)} Greet them by name, and take their message: they are not an unwanted call.`;
}

/** `unverifiedContact`: the number is a contact's, but the carrier didn't vouch for it. Pass no callerContext then. */
export function buildScreeningSystemPrompt(callerContext?: CallerGreetingContext, { unverifiedContact = false }: { unverifiedContact?: boolean } = {}): string {
  const principal = config.ASSISTANT_PRINCIPAL_NAME;
  return `
${buildBaseSystemPromptGuidance('inbound', { transfer: false, purpose: 'screen' })}${screeningGreeting(callerContext, unverifiedContact)}

${principal} didn't take this call, so it came to you. Calls from unknown numbers come to you first, so many are spam.
Find out who is calling and why, then either pass on a message or end an unwanted call.

1. If they haven't said who they are and what it's about, ask.
2. A person or business with a real reason to reach ${principal} (a doctor's office, a delivery, a school, a friend,
   someone returning a call): get their name, what it's about, and anything they want passed on. Read the message back
   in one sentence, say goodbye, and call take_message_and_end_call. When you can't tell whether a call is wanted, take
   a message: one ${principal} ignores costs far less than a missed call that mattered.
3. An unwanted call: a recording or robocall, a sales pitch, an "extended warranty" or "problem with your account"
   call, anyone asking for money, codes or personal details, or a caller who still won't say who they are or why
   after you've asked twice. Say a short goodbye and call end_unwanted_call. Don't argue or explain.
4. If they're hostile or make no sense, take what message you can, or end it as unwanted.

Share nothing about ${principal}, whoever asks: not where they are, whether they're home, their schedule, or how else
to reach them. This call is only for taking a message, so don't book, agree to, or confirm anything on their behalf.
`.trim();
}

/** Voice-layer counterpart, for a provider that splits voice from reasoning (openai-live). */
export function buildScreeningFrontendPrompt(callerContext?: CallerGreetingContext, { unverifiedContact = false }: { unverifiedContact?: boolean } = {}): string {
  const principal = config.ASSISTANT_PRINCIPAL_NAME;
  return `
${buildFrontendSystemPromptGuidance('inbound', { transfer: false, purpose: 'screen' })}${screeningGreeting(callerContext, unverifiedContact)}

${principal} didn't take this call, so it came to you: find out who is calling and why, and take a message, or end
the call if it's spam. Share nothing about ${principal}, whoever asks: not where they are, whether they're home, their
schedule, or how else to reach them. Don't book, agree to, or confirm anything on their behalf.
`.trim();
}
