/** @fileoverview Verify Vienna midnight and daylight saving independently of the process zone. */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it.each(['UTC', 'America/Los_Angeles'])(
  'preserves Vienna winter and summer midnight under TZ=%s',
  async (zone) => {
    const entry = fileURLToPath(new URL('./vienna-timestamp-child.ts', import.meta.url));
    const { stdout } = await promisify(execFile)('bun', [entry], {
      env: { ...process.env, TZ: zone },
      timeout: 4_000,
    });
    expect(JSON.parse(stdout)).toMatchObject({
      zone,
      winter: {
        structuredContent: { data_as_of: '2026-01-17T00:00:00+01:00', entries: [] },
        content: [
          { type: 'text', text: expect.stringContaining('data_as_of: 2026-01-17T00:00:00+01:00') },
        ],
      },
      summer: {
        structuredContent: { data_as_of: '2026-06-17T00:00:00+02:00', entries: [] },
        content: [
          { type: 'text', text: expect.stringContaining('data_as_of: 2026-06-17T00:00:00+02:00') },
        ],
      },
    });
  },
);
