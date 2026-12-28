/** @fileoverview Verified vocabularies for the Parliament's filter service. */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import clubTable from './data/clubs.json' with { type: 'json' };
import itemTerms from './data/item-terms.json' with { type: 'json' };
import typeTable from './data/item-types.json' with { type: 'json' };
import memberClubTable from './data/member-clubs.json' with { type: 'json' };
import memberTable from './data/member-dimensions.json' with { type: 'json' };
import periodTable from './data/periods.json' with { type: 'json' };
import speechTable from './data/speech-kinds.json' with { type: 'json' };
import statusTable from './data/status-and-phases.json' with { type: 'json' };
import topicTable from './data/topics.json' with { type: 'json' };

export const periods = periodTable.entries;
type Subtype = (typeof typeTable.entries)[number]['subtypes'][number];
export const itemTypes: { chamber: string; vhg: string; label: string; subtypes: Subtype[] }[] =
  typeTable.entries;
export const topics = topicTable.entries;
/** Snapshot of FP_001 SW and EUROVOC selectors, open to new values upstream. */
export const itemVocabularies = { keywords: itemTerms.keywords, eurovoc: itemTerms.eurovoc };
type Club = { short_name: string; code: string | null };
export const clubs: Record<
  keyof typeof clubTable.entries,
  Record<'NR' | 'BR', Club[]>
> = clubTable.entries;
export const memberDimensions = memberTable.entries;
export const statusesAndPhases = statusTable.entries;
export const speechKinds = speechTable.entries;

const nationalPeriods = periods
  .filter((entry) => entry.member_chamber === 'NR')
  .toSorted((a, b) => a.start_date.localeCompare(b.start_date));
const current = nationalPeriods.find((entry) => entry.end_date === null);
if (!current?.code) throw new Error('The period table needs a current Nationalrat period.');
export const CURRENT_PERIOD = current.code;

/** Resolve Roman numerals with an optional terminal dot, chronological NR numbers and assembly codes. */
export function periodCode(value: string | number): string {
  const text = String(value)
    .trim()
    .toUpperCase()
    .replace(/^([IVX]+)\.$/u, '$1');
  const entry = /^\d+$/.test(text)
    ? nationalPeriods[Number(text) - 1]
    : periods.find((row) => row.code === text);
  if (!entry?.code)
    throw validationError(
      'Unknown period. Use atparl_list_reference with topic periods for valid codes.',
      { reason: 'invalid_filter' },
    );
  return entry.code;
}

function clubOptions(chamber: 'NR' | 'BR', period: string): Club[] {
  return Object.entries(clubs).find(([key]) => key === period)?.[1][chamber] ?? [];
}

/** Match register letters and verified item short names to exact roster labels in one scope. */
export function memberClubCandidates(
  value: string,
  chamber: 'NR' | 'BR' | 'PN' | 'KN',
  period: string,
): string[] {
  const alias = value.toLocaleUpperCase('de-AT');
  const distinctShortName = memberClubTable.entries.some((club) => club.short_name === alias);
  const era = period === 'BR1' || period === 'BR2';
  const candidates = memberClubTable.entries.filter((club) => {
    if (club.chamber !== chamber || !club.periods.includes(period)) return false;
    if (club.code === alias) return true;
    if (club.short_name || distinctShortName) return club.short_name === alias;
    if (chamber === 'PN' || chamber === 'KN') return false;
    const scopes = era ? club.periods : [period];
    return scopes.some((scope) =>
      clubOptions(chamber, scope).some(
        ({ code, short_name }) =>
          code === club.code && short_name.toLocaleUpperCase('de-AT') === alias,
      ),
    );
  });
  return [...new Set(candidates.map(({ name }) => name))].sort();
}

/** Pair a club short name, or a club letter when `byCode`, with its other form for one chamber and period. */
export function clubAlias(
  value: string,
  chamber: 'NR' | 'BR',
  period: string,
  byCode: boolean,
): { code: string | null; name: string } {
  const options = clubOptions(chamber, period);
  if (!byCode)
    return { name: value, code: options.find((club) => club.short_name === value)?.code ?? null };
  const matches = options.filter((club) => club.code === value);
  const name = matches.length === 1 ? matches[0]?.short_name : null;
  return { name: name ?? value, code: value };
}
