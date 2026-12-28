/** @fileoverview Parliament filter envelopes, official record routes and daily delistings. */
import { z } from '@cyanheads/mcp-ts-core';
import { forbidden, serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import { upstreamContract } from './common.js';
import { ORIGIN } from './parliament-origin.js';
import { isLicensedDocumentPath } from './proceedings/document-path.js';
import { trySittingPath } from './proceedings/sitting-path.js';
import { itemTypes } from './reference-data.js';
import { ParliamentTransport } from './transport.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const pageTypes = new Set(itemTypes.flatMap((type) => type.subtypes.map((sub) => sub.sample.ityp)));
type FilterId = 101 | 211 | 250 | 251 | 409 | 600 | 2008;
type Dimensions = Readonly<Record<string, readonly (string | number)[]>>;
type Sort = { rnr: number; direction: 'ASC' | 'DESC' };
type FilterQuery = { showAll: true; sort?: Sort } | { page: number; pageSize: number; sort?: Sort };
export type FilterRow = Record<string, unknown>;
export type Delistings = { blocked(pathOrUrl: string): boolean };
export type DocumentResult = { kind: 'html'; html: string } | { kind: 'pdf' };
const responseSchema = z.object({
  count: z.number().int().nonnegative(),
  pages: z.number().int().nonnegative(),
  lastSync: z.string(),
  header: z.array(
    z.object({
      rnr: z.number().int().positive(),
      feld_name: z.string().nullish(),
      label: z.string().nullish(),
    }),
  ),
  rows: z.array(z.array(z.unknown())).optional(),
});

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Native JSON parser errors can include excerpts of upstream text.
    upstreamContract('Parliament returned invalid JSON.');
  }
}
function canonical(path: string) {
  return path.replace(/^\/sitzung(?:his)?\//, '/gegenstand/').replace(/\/$/, '');
}
function parseDelistings(text: string): Delistings {
  const paths = new Set<string>();
  if (!/^user-agent\s*:/im.test(text))
    upstreamContract('Parliament returned an invalid robots policy.');
  for (const line of text.split('\n')) {
    const rule = /^\s*disallow\s*:\s*([^#\s]+)/i.exec(line)?.[1];
    if (rule && !rule.includes('*')) paths.add(canonical(rule).replace(/\$$/, ''));
  }
  return {
    blocked(input) {
      const url = URL.parse(input, ORIGIN);
      if (url?.hostname !== 'www.parlament.gv.at') return false;
      let path = canonical(url.pathname);
      for (;;) {
        if (paths.has(path)) return true;
        const slash = path.lastIndexOf('/');
        if (slash < 0) return false;
        path = path.slice(0, slash);
      }
    },
  };
}

/** Parses one response using the descriptors delivered with that response. */
function parseFilter(text: string): {
  count: number;
  pages: number;
  lastSync: string;
  rows: FilterRow[];
} {
  const parsed = responseSchema.safeParse(parseJson(text));
  if (!parsed.success) upstreamContract('Parliament returned an incomplete filter envelope.');
  const { count, pages, lastSync, header, rows } = parsed.data;
  if (!rows && count) upstreamContract('Parliament omitted the requested filter rows.');
  const keys = header.map((h) => h.feld_name || h.label);
  // A name shared by several columns stays reachable only by its #rnr key.
  const unique = new Set(keys.filter((key) => keys.indexOf(key) === keys.lastIndexOf(key)));
  const projected = (rows ?? []).map((cells) => {
    if (cells.length !== header.length)
      upstreamContract('Parliament returned a row with an unexpected column count.');
    const row: FilterRow = Object.create(null);
    for (const [i, h] of header.entries()) {
      row[`#${h.rnr}`] = cells[i];
      const key = keys[i];
      if (key && unique.has(key)) row[key] = cells[i];
    }
    return row;
  });
  return { count, pages, lastSync, rows: projected };
}

export class ParliamentSource {
  readonly #transport: ParliamentTransport;
  #policy: { until: number; value: Delistings } | undefined;
  constructor(request: typeof fetch = (url, options) => fetch(url, options)) {
    this.#transport = new ParliamentTransport(request);
  }

  async delistings(signal: AbortSignal): Promise<Delistings> {
    signal.throwIfAborted();
    if (this.#policy && this.#policy.until > Date.now()) return this.#policy.value;
    const res = await this.#transport.read(
      new URL('/robots.txt', ORIGIN),
      undefined,
      0,
      signal,
      () => false,
    );
    if (res.status !== 200) throw serviceUnavailable('Parliament’s robots policy is unavailable.');
    const value = parseDelistings(res.text);
    this.#policy = { until: Date.now() + DAY, value };
    return value;
  }

  async filter(id: FilterId, dimensions: Dimensions, query: FilterQuery, signal: AbortSignal) {
    const url = new URL(`/Filter/api/filter/data/${id}`, ORIGIN);
    url.searchParams.set('js', 'eval');
    if ('showAll' in query) url.searchParams.set('showAll', 'true');
    else {
      url.searchParams.set('page', String(query.page));
      url.searchParams.set('pagesize', String(query.pageSize));
    }
    if (query.sort) {
      url.searchParams.set('sortrnr', String(query.sort.rnr));
      url.searchParams.set('ascDesc', query.sort.direction);
    }
    const body = JSON.stringify(
      Object.fromEntries(Object.entries(dimensions).sort(([a], [b]) => a.localeCompare(b))),
    );
    const res = await this.#transport.read(
      url,
      body,
      id === 250 || id === 409 || id === 2008 ? DAY : HOUR,
      signal,
      () => false,
    );
    if (res.status === 404) upstreamContract(`Parliament could not resolve filter ${id}.`);
    const result = parseFilter(res.text);
    if ('showAll' in query && result.rows.length !== result.count)
      upstreamContract('Parliament returned an incomplete full filter result.');
    return result;
  }

  async #readRecord(path: string, document: boolean, signal: AbortSignal) {
    const url = URL.parse(path, ORIGIN);
    if (
      !url ||
      !path.startsWith('/') ||
      url.origin !== ORIGIN ||
      url.pathname !== path ||
      url.username ||
      url.password
    )
      throw validationError('Use a canonical Parliament record path.', {
        reason: 'invalid_identifier',
      });
    if (document) {
      if (!isLicensedDocumentPath(path))
        throw forbidden('This document is outside the permitted document families.', {
          reason: 'not_licensed',
        });
    } else {
      const item = /^\/gegenstand\/(?:[IVXL]+|BR|PN|KN)\/([A-Z0-9-]+)\/[0-9]+$/.exec(path);
      const sitting = trySittingPath(path);
      if (
        !/^\/person\/\d+$/.test(path) &&
        sitting?.path !== path &&
        !(item?.[1] && pageTypes.has(item[1]))
      )
        throw validationError('Use an item, sitting or member path from search.', {
          reason: 'invalid_identifier',
        });
      url.searchParams.set('json', 'TRUE');
    }
    const policy = await this.delistings(signal);
    if (policy.blocked(path))
      throw forbidden('Parliament has delisted this record.', { reason: 'delisted' });
    return this.#transport.read(
      url,
      undefined,
      document ? 4 * HOUR : HOUR,
      signal,
      (next) => {
        if (
          next.origin !== ORIGIN ||
          next.username ||
          next.password ||
          next.hash ||
          next.search !== url.search
        )
          return false;
        const sameRecord = document
          ? isLicensedDocumentPath(next.pathname) &&
            next.pathname.slice(0, next.pathname.lastIndexOf('/')) ===
              path.slice(0, path.lastIndexOf('/'))
          : canonical(next.pathname) === canonical(path);
        if (sameRecord && policy.blocked(next.href))
          throw forbidden('Parliament has delisted this record.', { reason: 'delisted' });
        return sameRecord;
      },
      document,
    );
  }

  async page(path: string, signal: AbortSignal): Promise<unknown | null> {
    const res = await this.#readRecord(path, false, signal);
    if (res.status === 404) return null;
    return parseJson(res.text);
  }

  async document(path: string, signal: AbortSignal): Promise<DocumentResult | null> {
    const res = await this.#readRecord(path, true, signal);
    if (res.status === 404) return null;
    if (res.mime === 'application/pdf') return { kind: 'pdf' };
    return { kind: 'html', html: res.text };
  }
}

let source: ParliamentSource;
/** One connection budget and cache per server process. */
export function getSource() {
  source ??= new ParliamentSource();
  return source;
}
