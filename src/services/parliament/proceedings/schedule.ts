/**
 * @fileoverview Read filter 600 in calendar order. A planned meeting may have no sitting identity.
 * @module services/parliament/proceedings/schedule
 */
import { z } from '@cyanheads/mcp-ts-core';
import { exclusiveDateEnd, isoDate, textOf, upstreamContract } from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { getSource } from '../source.js';
import { trySittingPath } from './sitting-path.js';

const kinds = { plenary: 'Plenarsitzung', committee: 'Ausschusssitzung oder Ausschuss' } as const;
const chambers = { NR: 'Nationalrat', BR: 'Bundesrat' } as const;
const calendarDate = z.iso.date();
const time = z.union([z.literal('..:..'), z.iso.time({ precision: -1 })]);
const calendarRow = z.object({
  DATUM: z.string(),
  ZEIT: time.nullish(),
  TEXT: z.string(),
  GREMIUM: z.enum([chambers.NR, chambers.BR]),
  TERMINART: z.enum([kinds.plenary, kinds.committee]),
  Link: z.string().nullish(),
});

type Window = {
  chamber: keyof typeof chambers | null;
  kind: keyof typeof kinds | null;
  date_from: string;
  date_to: string | null;
};

/** Keep committee session parameters, but never expose unrelated event or document links. */
function meetingUrl(
  value: string | null | undefined,
  kind: keyof typeof kinds,
  chamber: keyof typeof chambers,
) {
  if (!value) return null;
  const url = URL.parse(value, ORIGIN);
  if (
    !url ||
    url.origin !== ORIGIN ||
    url.username ||
    url.password ||
    (kind === 'plenary'
      ? trySittingPath(url.pathname)?.chamber !== chamber
      : !url.pathname.startsWith('/ausschuss/') ||
        url.pathname.startsWith('/ausschuss/BR/') !== (chamber === 'BR'))
  )
    upstreamContract('Parliament returned an unexpected meeting URL.');
  return url.href;
}

/** Fetch a candidate page before applying Parliament's delisting policy. */
export async function readSchedule(
  filters: Window,
  page: number,
  limit: number,
  signal: AbortSignal,
) {
  const { date_from, date_to, chamber, kind } = filters;
  const source = getSource();
  const policy = await source.delistings(signal);
  const dates = [date_from];
  if (date_to && date_to !== '9999-12-31') dates.push(exclusiveDateEnd(date_to));
  const offset = (page - 1) * limit;
  // Parliament wraps overflowing signed offsets back to page one or returns HTTP 500.
  const countOnly = offset + limit > 2_147_483_647;
  const result = await source.filter(
    600,
    {
      DATERANGE: dates,
      TERMINART: kind ? [kinds[kind]] : Object.values(kinds),
      ...(chamber && { GREMIUM: [chambers[chamber]] }),
    },
    {
      page: countOnly ? 1 : page,
      pageSize: countOnly ? 1 : limit,
      sort: { rnr: 2, direction: 'ASC' },
    },
    signal,
  );
  const rows = countOnly ? [] : result.rows;
  if (rows.length !== Math.min(limit, Math.max(0, result.count - offset)))
    upstreamContract('Parliament returned an inconsistent calendar page.');
  const items = rows.flatMap((raw) => {
    const parsed = calendarRow.safeParse(raw);
    if (!parsed.success) upstreamContract('Parliament returned an incompatible calendar row.');
    const row = parsed.data;
    const date = isoDate(row.DATUM);
    const title = textOf(row.TEXT);
    if (
      !title ||
      !date ||
      !calendarDate.safeParse(date).success ||
      date < date_from ||
      (date_to && date > date_to) ||
      (kind && row.TERMINART !== kinds[kind]) ||
      (chamber && row.GREMIUM !== chambers[chamber])
    )
      upstreamContract(
        'Parliament returned a calendar entry outside the requested scope or without a valid date or title.',
      );
    const rowKind: keyof typeof kinds = row.TERMINART === kinds.plenary ? 'plenary' : 'committee';
    const rowChamber: keyof typeof chambers = row.GREMIUM === chambers.NR ? 'NR' : 'BR';
    const url = meetingUrl(row.Link, rowKind, rowChamber);
    if (url && policy.blocked(url)) return [];
    return [
      {
        date,
        start_time: row.ZEIT === '..:..' ? null : (row.ZEIT ?? null),
        kind: rowKind,
        chamber: rowChamber,
        title,
        reserved: title.includes('(Reserviert für Sitzung'),
        url,
      },
    ];
  });
  return {
    items,
    count: result.count,
    lastSync: result.lastSync,
    withheld: rows.length - items.length,
  };
}
