/** @fileoverview Filter 2008 committee selectors shared by reference and member search. */
import { z } from '@cyanheads/mcp-ts-core';
import { isoDate, upstreamContract } from './common.js';
import { type Delistings, getSource } from './source.js';

const committeeRow = z.object({
  TITLE: z.string(),
  LINK: z.string(),
  GREMIUM: z.string(),
  GP_CODE: z.string().nullish(),
  SITZUNGEN_LINK: z.string().nullish(),
  RECENTAGENDA: z.string().nullish(),
  AKTIV_TEXT: z.string(),
  AUS_ART: z.string(),
  AUS_VON: z.string().nullish(),
  AUS_BIS: z.string().nullish(),
});

/** BR committees span legislative periods. Include dissolved bodies for historical lookups. */
export async function committeeIndex(
  chamber: 'NR' | 'BR',
  period: string | null,
  policy: Delistings,
  signal: AbortSignal,
) {
  const dimensions: Record<string, string[]> = {
    GREMIUM: [chamber],
    AUS_ART: ['AUS', 'UA', 'USA'],
  };
  if (chamber === 'NR' && period) dimensions.GP_CODE = [period];
  if (chamber === 'BR') dimensions.AKTIV = ['J', 'N'];
  const { rows, lastSync } = await getSource().filter(2008, dimensions, { showAll: true }, signal);
  const entries = rows.flatMap((raw) => {
    const parsed = committeeRow.safeParse(raw);
    if (!parsed.success) upstreamContract('Parliament returned an incomplete committee record.');
    const r = parsed.data;
    if (policy.blocked(r.LINK)) return [];
    return [{ r, start: isoDate(r.AUS_VON), end: isoDate(r.AUS_BIS) }];
  });
  return { entries, lastSync };
}
