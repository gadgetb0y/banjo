import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it } from 'vitest';
import { publicErrorMessage } from '../../src/lib/errors.js';
import { runToolSafely } from '../../src/voice/tools/callTools.js';

const dbError = new DrizzleQueryError('insert into "contacts" values ($1)', ['ROW-CANARY'], new Error('connection lost'));

describe('publicErrorMessage', () => {
  it("hides a failed query's SQL and values", () => {
    expect(publicErrorMessage(dbError)).toBe('A database error stopped this. Details are in the Banjo log.');
  });

  it('hides it when another error wraps it', () => {
    const wrapped = new Error('could not save: ' + dbError.message, { cause: dbError });
    expect(publicErrorMessage(wrapped)).not.toContain('ROW-CANARY');
  });

  it('passes on every other error as it is', () => {
    expect(publicErrorMessage(new Error('Contact not found: 1'))).toBe('Contact not found: 1');
    expect(publicErrorMessage('plain')).toBe('plain');
  });

  it('is what the model on a call gets', async () => {
    const result = await runToolSafely('check', async () => {
      throw dbError;
    });
    expect(JSON.stringify(result)).not.toContain('ROW-CANARY');
  });
});
