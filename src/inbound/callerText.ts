import { oneLine } from '../approvals/request.js';

/**
 * Words that came from a caller, for a message to the owner. On one line,
 * without links and cut short, so a caller can't write lines that look like
 * Banjo's own (an approval request with a link, say) into the owner's
 * notifications.
 */
export function callerText(text: string, maxChars = 300): string {
  const line = oneLine(text)
    .replace(/[a-z][a-z0-9+.-]{0,30}:\/\/\S*/gi, '[link removed]')
    .replace(/(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?!\d)\S*/g, '[link removed]')
    // Phones link a bare "example.com" too. A space after the dot stops that,
    // and costs nothing where it's only a missing space between sentences.
    .replace(/(?<=\S)[.\u3002\uFF0E\uFF61](?=\p{L}{2,})/gu, '. ');
  return line.length <= maxChars ? line : `${line.slice(0, maxChars - 1)}…`;
}

/** Added to what the owner is told when a contact's caller ID came without the carrier's full attestation (STIR/SHAKEN A). */
export const UNVERIFIED_CALLER_NOTE = "The carrier didn't verify this caller ID, so it may not be them.";
