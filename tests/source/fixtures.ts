/** @fileoverview Synthetic Parliament responses for tests at the fetch boundary. */
import { expect, vi } from 'vitest';

export const origin = 'https://www.parlament.gv.at';

export function filterEnvelope(fields: string[], rows: unknown[][]) {
  return {
    header: fields.map((feld_name, index) => ({ rnr: index + 1, feld_name })),
    count: rows.length,
    pages: rows.length ? 1 : 0,
    lastSync: '2026-06-17 10:00:00',
    rows,
  };
}

export function robots(...paths: string[]) {
  return new Response(['User-agent: *', ...paths.map((path) => `Disallow: ${path}`)].join('\n'));
}

export function stubParliament(respond: (url: URL, init?: RequestInit) => Response) {
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(origin);
    return respond(url, init);
  });
  vi.stubGlobal('fetch', request);
  return request;
}

export function contentText(result: { content: ReadonlyArray<{ type: string; text?: unknown }> }) {
  return result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
}
