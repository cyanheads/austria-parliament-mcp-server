/** @fileoverview Verified vocabularies for the Parliament's filter service. */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import clubTable from './data/clubs.json' with { type: 'json' };
import typeTable from './data/item-types.json' with { type: 'json' };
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

/** Resolve Roman numerals, chronological NR numbers and assembly codes. */
export function periodCode(value: string | number): string {
  const text = String(value).trim().toUpperCase();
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
