/** @fileoverview Parliament link, text, Austrian calendar and rendering helpers, plus the upstream contract failure. */
import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { load } from 'cheerio';
import { ORIGIN } from './parliament-origin.js';
import { restrictedCitation, restrictedTarget } from './restricted-record.js';
import type { Delistings } from './source.js';

/** Notice for an empty candidate page when the search has matches. */
export const beyondEndNotice = 'This page is beyond the end of the matching items.';

/** Fold the ASCII case of caller-supplied Parliament identifiers. */
export function uppercaseIdentifier(value: string): string {
  return value.replace(/[a-z]/g, (letter) => letter.toUpperCase());
}

/** Throw the typed failure for a Parliament payload that breaks its observed contract. */
export function upstreamContract(message: string): never {
  throw serializationError(message, { reason: 'upstream_contract' });
}

export function absoluteUrl(value: string): string | null {
  if (!value.trim()) return null;
  const url = URL.parse(value, ORIGIN);
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    ? url.href
    : null;
}

export function textOf(html: string): string {
  const $ = load(html, {}, false);
  $('script,style,template').remove();
  $('br').replaceWith('\n');
  $('p,div,li,tr').append('\n');
  return $.root().text().replace(/\s+/gu, ' ').trim();
}

export function linksOf(html: string, policy: Delistings): { label: string; url: string }[] {
  const $ = load(html, {}, false);
  return $('a[href]')
    .toArray()
    .flatMap((a) => {
      const url = absoluteUrl($(a).attr('href') ?? '');
      if (!url || policy.blocked(url)) return [];
      const restricted = restrictedTarget(url);
      const label = $(a).text().replace(/\s+/gu, ' ').trim();
      if (!restricted) return [{ label: label || url, url }];
      if (restricted.family === 'statement' || !restricted.citation) return [];
      return [
        {
          label:
            restrictedCitation(label)?.canonical === restricted.citation
              ? label
              : restricted.citation,
          url,
        },
      ];
    });
}

export function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('de-AT')
    .replaceAll('ß', 'ss');
}

/** Normalize a Parliament date, returning null for missing or unrecognized text. */
export function isoDate(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  const iso = /^(\d{4}-\d\d-\d\d)(?:$|[T ])/.exec(raw);
  if (iso) return iso[1] ?? null;
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:$|[ ,])/.exec(raw);
  if (de) return [de[3], de[2]?.padStart(2, '0'), de[1]?.padStart(2, '0')].join('-');
  // Some filters return Java Date.toString(), including an Austrian zone abbreviation.
  const java = /^\w{3} (\w{3}) (\d{1,2}) \d\d:\d\d:\d\d (?:CET|CEST) (\d{4})$/.exec(raw);
  if (!java) return null;
  const month =
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(
      java[1] ?? '',
    ) + 1;
  return month
    ? [java[3], String(month).padStart(2, '0'), java[2]?.padStart(2, '0')].join('-')
    : null;
}

/** Convert a validated ISO date for an exclusive Parliament endpoint. */
export function exclusiveDateEnd(date: string): string {
  // Parliament rejects dates with years longer than four digits.
  if (date === '9999-12-31') return `${date}T23:59:59.999`;
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' });

/** Austrian calendar day at request time, irrespective of the host's time zone. */
export function viennaToday(): string {
  return localDate.format(Date.now());
}

const austria = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Vienna',
  timeZoneName: 'longOffset',
});
export function viennaTimestamp(value: string): string {
  const stamp = value.trim().replace(' ', 'T');
  const utc = Date.parse(`${stamp}Z`);
  if (!Number.isFinite(utc)) upstreamContract('Invalid Parliament synchronization timestamp.');
  const offsetAt = (ms: number) =>
    austria
      .formatToParts(ms)
      .find((p) => p.type === 'timeZoneName')
      ?.value.slice(3);
  const initial = offsetAt(utc);
  const hours = Number(initial?.slice(0, 3));
  const offset = offsetAt(utc - hours * 3_600_000);
  if (!offset) upstreamContract('Invalid Austrian time offset.');
  return stamp + offset;
}

/** Render all fields with nesting, including links, empty collections and null values. */
export function formatRecord(result: object): { type: 'text'; text: string }[] {
  const lines: string[] = [];
  function render(value: unknown, depth: number, key?: string) {
    const label = key ? `${escapeMarkdownInline(key)}: ` : '';
    const prefix = `${'  '.repeat(depth)}- ${label}`;
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value);
      lines.push(prefix + (entries.length ? '' : Array.isArray(value) ? '[]' : '{}'));
      for (const [childKey, child] of entries)
        render(child, depth + 1, Array.isArray(value) ? undefined : childKey);
    } else if (typeof value === 'string' && /^https?:\/\/[^\s]+$/.test(value)) {
      lines.push(prefix + markdownLink(value, value));
    } else if (key === 'markdown' && typeof value === 'string') {
      lines.push(`${prefix}\n\n${value}\n`);
    } else {
      lines.push(
        prefix + (typeof value === 'string' ? escapeMarkdownInline(value) : String(value)),
      );
    }
  }
  for (const [key, value] of Object.entries(result)) render(value, 0, key);
  return [{ type: 'text', text: lines.join('\n') }];
}
