import { DrizzleQueryError } from 'drizzle-orm/errors';

/** How far down a chain of `cause`s to look. */
const MAX_CAUSES = 5;

function causeOf(err: Error): unknown {
  return (err as { cause?: unknown }).cause;
}

function isDatabaseError(err: unknown, depth = 0): boolean {
  if (err instanceof DrizzleQueryError) return true;
  return err instanceof Error && depth < MAX_CAUSES && isDatabaseError(causeOf(err), depth + 1);
}

/**
 * An error's message for anyone but the owner's logs: an MCP client, or the
 * model on a live call. A failed query's message holds its SQL and every
 * value in the row (names, numbers, what was said), so it's replaced.
 */
export function publicErrorMessage(err: unknown): string {
  if (isDatabaseError(err)) return 'A database error stopped this. Details are in the Banjo log.';
  return err instanceof Error ? err.message : String(err);
}

/** drizzle's message is "Failed query: <sql>\nparams: <values>", and the values are row contents. */
function messageForLog(err: Error): string {
  return err instanceof DrizzleQueryError ? `Failed query: ${err.query}` : err.message;
}

/** What else an error may put in the log. Everything here is a code, a status or a name, never a request or a row. */
const LOGGED_FIELDS = ['code', 'status', 'statusCode', 'errno', 'syscall', 'hostname', 'moreInfo', 'retryable', 'constraint_name', 'table_name'] as const;

/**
 * The log's version of an error: its type, message, stack and LOGGED_FIELDS
 * only. pino's own serializer copies every property, and an HTTP client's
 * error carries the whole request: Twilio's has the account's auth token in
 * `config.headers.Authorization` and the message in `config.data`. So this
 * lists what goes in rather than what stays out.
 */
export function errorForLog(err: unknown, depth = 0): unknown {
  if (!(err instanceof Error)) return err;
  const out: Record<string, unknown> = { type: err.constructor?.name ?? err.name, message: messageForLog(err) };
  for (const field of LOGGED_FIELDS) {
    const value = (err as unknown as Record<string, unknown>)[field];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[field] = value;
  }
  // The stack starts with the original message, so keep only its frames.
  const frames = (err.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  if (frames.length) out.stack = frames.join('\n');
  const cause = causeOf(err);
  if (cause instanceof Error && depth < MAX_CAUSES) out.cause = errorForLog(cause, depth + 1);
  return out;
}
