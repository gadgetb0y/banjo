import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

describe('docker-compose.yml', () => {
  // The password is a fixed default, so only this machine may reach it.
  it('publishes Postgres on localhost only', () => {
    const compose = parse(readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8'));
    for (const port of compose.services.postgres.ports) expect(port).toMatch(/^127\.0\.0\.1:/);
  });
});
