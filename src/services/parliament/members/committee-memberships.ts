/** @fileoverview Filter 250 committee roles, keyed by person and canonical committee path. */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { committeeIndex } from '../committee-index.js';
import { isoDate, upstreamContract } from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { type Delistings, getSource } from '../source.js';
import { type committeeRole, memberCredit, padSchema } from './member-schemas.js';

const rowSchema = z.object({
  GP: z.string(),
  GREMIUM: z.enum(['Nationalrat', 'Bundesrat']),
  PAD_INTERN: padSchema,
  FUNKTION: z.string().min(1).nullable(),
  AUSSCHUSS: z.string().min(1).nullable(),
  '#4': z.string(),
  '#6': z.string(),
  PERSONENREGISTER: z.string().nullish(),
});
const legacyPath = /^\/PAKT\/VHG\/(BR|[IVX]+)\/([A-Z0-9-]+)\/\2_(\d+)_(\d+)\/index\.shtml$/;
const tenure = /\((\d\d\.\d\d\.\d{4})(?: - (\d\d\.\d\d\.\d{4}))?\)$/;
const date = z.iso.date();
type Role = z.infer<typeof committeeRole>;

function invalidCommittee() {
  return validationError(
    'Supply a committee code from atparl_list_reference with topic committees.',
    { reason: 'invalid_filter' },
  );
}

/** Read only the period and chamber before validating the full code against filter 2008. */
export function committeeSelector(code: string) {
  const period = /^\/ausschuss\/(BR|[IVX]+)\/[A-Z0-9-]+\/[1-9]\d*\/\d+$/.exec(code)?.[1];
  if (!period) throw invalidCommittee();
  const chamber: 'NR' | 'BR' = period === 'BR' ? 'BR' : 'NR';
  return { code, chamber, period };
}

/** Normalized committee data is separately attributable from person records and speeches. */
export const committeeSource = memberCredit(`${ORIGIN}/Filter/api/filter/data/250`);

type Selector = { pad: string } | ReturnType<typeof committeeSelector>;

/** Group listed roles by PAD, preserving separate functions and repeated terms of service. */
export async function committeeMemberships(
  selector: Selector,
  policy: Delistings,
  signal: AbortSignal,
) {
  const dimensions: Record<string, string[]> =
    'pad' in selector ? { PAD_INTERN: [selector.pad] } : { GP: [selector.period] };
  const { rows, lastSync } = await getSource().filter(250, dimensions, { showAll: true }, signal);
  const byPad = new Map<string, Role[]>();
  const notices = new Set<string>();
  for (const row of rows) {
    const result = rowSchema.safeParse(row);
    if (!result.success) upstreamContract('Parliament returned an invalid committee membership.');
    const r = result.data;
    if ('pad' in selector ? r.PAD_INTERN !== selector.pad : r.GP !== selector.period)
      upstreamContract('Parliament returned an out-of-scope committee membership.');
    const path = r['#6'];
    if (
      r.PERSONENREGISTER &&
      !r.FUNKTION &&
      !r.AUSSCHUSS &&
      path.startsWith('<a href="/dokument/')
    ) {
      notices.add('Historical register links without structured committee roles are excluded.');
      continue;
    }
    const parts = legacyPath.exec(path);
    const chamber = r.GREMIUM === 'Bundesrat' ? 'BR' : 'NR';
    if (
      !parts ||
      parts[1] !== r.GP ||
      (r.GP === 'BR') !== (chamber === 'BR') ||
      !r.FUNKTION ||
      !r.AUSSCHUSS
    )
      upstreamContract('Parliament returned an inconsistent committee identity.');
    const code = `/ausschuss/${r.GP}/${parts[2]}/${Number(parts[3])}/${parts[4]}`;
    if ('code' in selector && code !== selector.code) continue;
    if (policy.blocked(path) || policy.blocked(code)) {
      notices.add('Delisted committee roles were withheld.');
      continue;
    }
    const span = tenure.exec(r['#4']);
    const from = isoDate(span?.[1]);
    const to = isoDate(span?.[2]);
    if (!from || !date.safeParse(from).success || (span?.[2] && !date.safeParse(to).success))
      upstreamContract('Parliament returned an invalid committee tenure.');
    if (to && to < from) {
      notices.add(
        'Parliament lists a committee role ending before it began. Its dates cannot establish service.',
      );
      if ('code' in selector) continue;
    }
    const roles = byPad.get(r.PAD_INTERN) ?? [];
    roles.push({ name: r.AUSSCHUSS, role: r.FUNKTION, code, chamber, period: r.GP, from, to });
    byPad.set(r.PAD_INTERN, roles);
  }
  return { byPad, notices, lastSync };
}

/** Validate the complete path even if the role register contains no matching members. */
export async function committeeRoster(
  selector: ReturnType<typeof committeeSelector>,
  scope: { start_date: string; end_date: string | null },
  sittingOn: string | undefined,
  policy: Delistings,
  signal: AbortSignal,
) {
  const index = await committeeIndex(selector.chamber, selector.period, policy, signal);
  const committee = index.entries.find(({ r }) => r.LINK === selector.code);
  if (!committee) throw invalidCommittee();
  const { start, end, r } = committee;
  if (
    r.GREMIUM !== selector.chamber ||
    (selector.chamber === 'NR' && r.GP_CODE !== selector.period) ||
    (r.AUS_BIS && !date.safeParse(end).success) ||
    (r.AUS_VON && !date.safeParse(start).success)
  )
    upstreamContract('Parliament returned an inconsistent committee record.');
  if ((end && end < scope.start_date) || (scope.end_date && start && scope.end_date < start))
    throw validationError('The committee did not exist during the selected period.', {
      reason: 'invalid_filter',
    });
  const roster = await committeeMemberships(selector, policy, signal);
  const current = !sittingOn && !end && !scope.end_date;
  for (const [pad, roles] of roster.byPad) {
    const selected = roles.filter(({ from, to }) =>
      sittingOn
        ? from <= sittingOn && (!to || to >= sittingOn)
        : current
          ? !to
          : (!scope.end_date || from <= scope.end_date) && (!to || to >= scope.start_date),
    );
    if (selected.length) roster.byPad.set(pad, selected);
    else roster.byPad.delete(pad);
  }
  return { ...roster, current, indexSync: index.lastSync };
}
