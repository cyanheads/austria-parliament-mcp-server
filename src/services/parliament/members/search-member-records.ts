/** Filter-409 member roster selection and projection. */
import { type ContextLogger, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../blank-as-unset.js';
import { beyondEndNotice, isoDate, textOf, upstreamContract, viennaTimestamp } from '../common.js';
import { resolvePageLimit } from '../page-limit.js';
import { ORIGIN } from '../parliament-origin.js';
import {
  CURRENT_PERIOD,
  memberClubCandidates,
  memberDimensions,
  periodCode,
  periods,
} from '../reference-data.js';
import { searchMatcher } from '../search-text.js';
import { type FilterRow, getSource } from '../source.js';
import { committeeRoster, committeeSelector, committeeSource } from './committee-memberships.js';
import {
  chamberSchema,
  type mandateSchema,
  memberCredit,
  memberPaginationInput,
  type memberSummarySchema,
  padSchema,
} from './member-schemas.js';

const prefix = 'ATTR_JSON.mandate_detail.';
const chamberNames = {
  NR: 'Nationalrat',
  BR: 'Bundesrat',
  PN: 'Provisorische Nationalversammlung',
  KN: 'Konstituierende Nationalversammlung',
};
const chamberCodes = new Map(chamberSchema.options.map((code) => [chamberNames[code], code]));

const affiliationKeys = [
  ['club', 'fraktion'],
  ['electoral_party', 'wahlpartei_full_txt'],
  ['bundesland', 'wahlkreis_bundesland'],
  ['constituency', 'wahlkreis'],
] as const;

/** Supported member roster filters. */
export const memberFilters = {
  chamber: blankAsUnset(chamberSchema).describe(
    'NR Nationalrat, BR Bundesrat, PN Provisorische Nationalversammlung, or KN Konstituierende Nationalversammlung. Defaults to the committee chamber or NR.',
  ),
  committee: blankAsUnset(z.string().trim()).describe(
    'Committee code from atparl_list_reference topic committees. Use sitting_on for a dated roster. Otherwise returns current roles or overlapping tenures for a dissolved committee or ended period. Omit period and chamber to infer them. Incompatible with period all.',
  ),
  period: blankAsUnset(
    z.union([
      z
        .string()
        .trim()
        .min(1)
        .describe('Roman numeral, historical assembly code, Bundesrat era, or all'),
      z.number().int().positive().describe('Nationalrat period number'),
    ]),
  ).describe(
    'Nationalrat period as a Roman numeral or number, PN or KN for historical assemblies, or BR1, BR2 or an exact Bundesrat era label. Use all with name_contains for NR or BR without affiliation or sitting_on. Omit to infer the scope from sitting_on or use the chamber default.',
  ),
  sitting_on: blankAsUnset(z.iso.date()).describe(
    'Austrian calendar date, YYYY-MM-DD. Include mandates covering the date. Omit period to infer a unique period or era from the date.',
  ),
  club: blankAsUnset(z.string().trim().min(1)).describe(
    'Exact member club name from atparl_list_reference with topic clubs, or a verified short name or unambiguous letter for the selected chamber and period.',
  ),
  electoral_party: blankAsUnset(z.string().trim().min(1)).describe(
    'Exact electoral party from member_filters in atparl_list_reference with topic clubs.',
  ),
  bundesland: blankAsUnset(z.string().trim().min(1)).describe(
    'Exact federal state or nationwide designation from member_filters in atparl_list_reference with topic clubs.',
  ),
  constituency: blankAsUnset(z.string().trim().min(1)).describe(
    'Exact constituency from member_filters in atparl_list_reference with topic clubs.',
  ),
  gender: blankAsUnset(z.enum(['M', 'W'])).describe(
    'Register gender code, M for male or W for female.',
  ),
  presidents_only: z
    .boolean()
    .optional()
    .describe('Only members identified by Parliament as presidents'),
  name_contains: blankAsUnset(z.string().trim().min(1)).describe(
    'Current or former name substring, or whole name parts separated by commas or spaces in any order. Ignores case, accents, spacing differences and typographic dash and quote variants. Punctuation alone matches literally.',
  ),
};

const searchInput = z.strictObject({ ...memberFilters, ...memberPaginationInput });
type SearchInput = z.infer<typeof searchInput>;
type Mandate = z.infer<typeof mandateSchema>;
type Member = z.infer<typeof memberSummarySchema>;

const nullableString = z.string().nullish();
const rawMandate = z.object({
  gremium_name: z.string(),
  gp_code: z.string(),
  gp_text_full_short: z.string(),
  mandat_von: nullableString,
  mandat_bis: nullableString,
  wahlkreis: nullableString,
  wahlkreis_bundesland: nullableString,
  fraktion: nullableString,
  wahlpartei_full_txt: nullableString,
});

const rawMember = z.object({
  pad_intern: z.union([z.number().int().positive(), padSchema]),
  zit: nullableString,
  fruehere_namen_nvg: z.union([z.string(), z.array(z.string())]).nullish(),
  aktiv: z.boolean().nullish(),
  mandate_detail: z.array(rawMandate),
});

type Period = (typeof periods)[number];
type Scope = { era: Period; concurrent?: Period };
const brEras = periods.filter((period) => period.member_chamber === 'BR');
const brCode = (period: Period) => (period.end_date ? 'BR1' : 'BR2');
const scopeCode = (period: Period) => period.code ?? brCode(period);

function invalid(message: string) {
  return validationError(message, { reason: 'invalid_filter' });
}

function containsDate(date: string, start: string | null, end: string | null): boolean {
  return start !== null && start <= date && (end === null || date <= end);
}

function scopeFor(
  chamber: Mandate['chamber'],
  period: SearchInput['period'],
  sitting_on: SearchInput['sitting_on'],
): Scope {
  if (sitting_on !== undefined && period === undefined) {
    const covering = periods.filter(
      (entry) =>
        entry.member_chamber === chamber &&
        containsDate(sitting_on, entry.start_date, entry.end_date),
    );
    const [era] = covering;
    if (!era) throw invalid(`No ${chamber} period covers ${sitting_on}.`);
    if (covering.length > 1) {
      const candidates = covering.map(scopeCode);
      throw validationError(
        `${sitting_on} falls in multiple ${chamber} periods. Supply one of: ${candidates.join(', ')}.`,
        { reason: 'invalid_filter', candidates },
      );
    }
    return { era };
  }
  if (chamber === 'BR') {
    const requestedCode = typeof period === 'string' ? period.toUpperCase() : period;
    const era = brEras.find(
      (entry) => period === entry.member_label || (requestedCode ?? 'BR2') === brCode(entry),
    );
    if (era) return { era };
  }
  const code =
    period === undefined ? (chamber === 'NR' ? CURRENT_PERIOD : chamber) : periodCode(period);
  const selected = periods.find((entry) => entry.code === code);
  if (selected?.member_chamber === chamber) return { era: selected };
  if (chamber === 'BR' && selected?.member_chamber === 'NR') {
    const era = brEras.find(
      (entry) =>
        (!entry.end_date || selected.start_date <= entry.end_date) &&
        (!selected.end_date || selected.end_date >= entry.start_date),
    );
    if (era) return { era, concurrent: selected };
  }
  throw invalid(
    `Period ${code} is unavailable for ${chamber}. Use a period listed for this chamber.`,
  );
}

function parseMember(row: FilterRow) {
  let attrs = row.ATTR_JSON;
  if (typeof attrs === 'string') {
    try {
      attrs = JSON.parse(attrs);
    } catch {
      upstreamContract('Parliament returned unreadable member attributes.');
    }
  }
  const parsed = rawMember.safeParse(attrs);
  if (!parsed.success) upstreamContract('Parliament returned an invalid member roster record.');
  const raw = parsed.data;
  const name = textOf(typeof row.PERSON_NAME === 'string' ? row.PERSON_NAME : (raw.zit ?? ''));
  if (!name) upstreamContract('Parliament did not provide a name for a member roster record.');
  const pad = String(raw.pad_intern);
  const formerNames =
    typeof raw.fruehere_namen_nvg === 'string'
      ? [raw.fruehere_namen_nvg]
      : (raw.fruehere_namen_nvg ?? []);
  const member: Member = {
    pad,
    name,
    former_names: formerNames.map(textOf).filter(Boolean),
    active: raw.aktiv ?? null,
    url: new URL(`/person/${pad}`, ORIGIN).href,
    mandates: raw.mandate_detail.map((mandate): Mandate => {
      const chamber = chamberCodes.get(mandate.gremium_name);
      if (!chamber) upstreamContract('Parliament returned a mandate with an unknown chamber.');
      const from = isoDate(mandate.mandat_von);
      const to = isoDate(mandate.mandat_bis);
      return {
        chamber,
        period: chamber === 'BR' ? mandate.gp_text_full_short : mandate.gp_code,
        from,
        to,
        constituency: mandate.wahlkreis ?? null,
        bundesland: mandate.wahlkreis_bundesland ?? null,
        club: mandate.fraktion ?? null,
        electoral_party: mandate.wahlpartei_full_txt ?? null,
      };
    }),
  };
  return { member, searchNames: [name, raw.zit ?? '', ...member.former_names] };
}

const germanNames = new Intl.Collator('de-AT');

/** Search the scoped roster and apply all chamber, period and affiliation constraints to each mandate. */
export async function searchMemberRecords(
  input: SearchInput,
  signal: AbortSignal,
  log?: ContextLogger,
) {
  const { gender, presidents_only, name_contains, page, sitting_on } = input;
  const committee = input.committee !== undefined ? committeeSelector(input.committee) : undefined;
  const chamber = input.chamber ?? committee?.chamber ?? 'NR';
  const allPeriods = typeof input.period === 'string' && input.period.toLowerCase() === 'all';
  if (committee && (allPeriods || committee.chamber !== chamber))
    throw invalid('Use the committee chamber and a compatible period, or omit both.');
  const matchesName =
    name_contains !== undefined ? searchMatcher(name_contains, 'name') : undefined;
  if (allPeriods) {
    if (sitting_on !== undefined)
      throw invalid('Supply a concrete period or omit period when using sitting_on.');
    if (chamber !== 'NR' && chamber !== 'BR')
      throw invalid('An all-period name search is only available for NR and BR.');
    if (!matchesName) throw invalid('Supply a nonblank name_contains for an all-period search.');
    if (affiliationKeys.some(([field]) => input[field] !== undefined))
      throw invalid('Supply a concrete period when filtering by affiliation.');
  }
  if (name_contains !== undefined && !matchesName)
    throw invalid('name_contains must contain at least one searchable character.');
  const requestedPeriod =
    input.period ?? (committee?.chamber === 'NR' ? committee.period : undefined);
  const scope = allPeriods ? null : scopeFor(chamber, requestedPeriod, sitting_on);
  const period = scope ? scopeCode(scope.concurrent ?? scope.era) : 'all';
  if (committee?.chamber === 'NR' && period !== committee.period)
    throw invalid('The requested period differs from the committee period.');
  if (
    sitting_on !== undefined &&
    scope &&
    (!containsDate(sitting_on, scope.era.start_date, scope.era.end_date) ||
      (scope.concurrent &&
        !containsDate(sitting_on, scope.concurrent.start_date, scope.concurrent.end_date)))
  ) {
    throw invalid(`Period ${period} for ${chamber} does not cover ${sitting_on}.`);
  }
  const dimensions: Record<string, string[]> = {
    [`${prefix}gremium_name`]: [chamberNames[chamber]],
  };
  if (scope) dimensions[`${prefix}gp_text_full_short`] = [scope.era.member_label];
  const affiliations = affiliationKeys.flatMap(([field, key]) => {
    let value = input[field];
    if (value === undefined) return [];
    const dimension = `${prefix}${key}` as const;
    if (!memberDimensions[dimension].some((entry) => entry.value === value)) {
      const candidates = field === 'club' ? memberClubCandidates(value, chamber, period) : [];
      if (candidates.length > 1) {
        throw validationError(
          `The club alias matches multiple register names in ${chamber} ${period}. Use one of: ${candidates.join(', ')}.`,
          { reason: 'invalid_filter', candidates },
        );
      }
      [value] = candidates;
      if (!value) {
        throw invalid(`Unknown ${field} value. Use an exact value from atparl_list_reference.`);
      }
    }
    dimensions[dimension] = [value];
    return [{ field, value }];
  });
  if (gender) dimensions.GESCHL_CODE = [gender];
  if (presidents_only) dimensions.PRAES = ['J'];

  const resolvedLimit = resolvePageLimit('atparl_search_members', input.limit, log);
  const limit = resolvedLimit.limit;
  const source = getSource();
  const policy = await source.delistings(signal);
  const roster =
    committee && scope
      ? await committeeRoster(committee, scope.concurrent ?? scope.era, sitting_on, policy, signal)
      : undefined;
  const { rows, lastSync } = await source.filter(409, dimensions, { showAll: true }, signal);
  const mandatePeriod = chamber === 'BR' ? scope?.era.member_label : scope?.era.code;
  const concurrent = scope?.concurrent;
  const members = rows.map(parseMember);
  if (roster && !affiliations.length && !gender && !presidents_only) {
    const indexed = new Set(members.map(({ member }) => member.pad));
    if ([...roster.byPad.keys()].some((pad) => !indexed.has(pad)))
      roster.notices.add(
        'Some committee roles could not be joined to the member register. The roster may be incomplete.',
      );
  }
  const qualifies = (mandate: Mandate) =>
    mandate.chamber === chamber &&
    (allPeriods || mandate.period === mandatePeriod) &&
    affiliations.every(({ field, value }) => mandate[field] === value) &&
    (sitting_on === undefined || containsDate(sitting_on, mandate.from, mandate.to)) &&
    (!concurrent ||
      (mandate.from !== null &&
        (mandate.to === null || mandate.to >= concurrent.start_date) &&
        (!concurrent.end_date || mandate.from <= concurrent.end_date)));
  const matching = members.filter(({ member, searchNames }) => {
    if (matchesName && !searchNames.some(matchesName)) return false;
    if (!roster) return member.mandates.some(qualifies);
    const memberships = roster.byPad.get(member.pad);
    if (!memberships) return false;
    const mandates = member.mandates.filter(qualifies);
    const roles = memberships.filter((role) =>
      mandates.some(
        (mandate) =>
          mandate.from !== null &&
          (!roster.current || mandate.to === null) &&
          (!role.to || mandate.from <= role.to) &&
          (!mandate.to || mandate.to >= role.from),
      ),
    );
    if (!affiliations.length && roles.length !== memberships.length)
      roster.notices.add(
        'Some committee roles lack a matching mandate for the requested dates. The roster may be incomplete.',
      );
    if (!roles.length) return false;
    member.committees = roles;
    return true;
  });
  const selected = new Map<string, Member>();
  matching.sort(
    (a, b) =>
      germanNames.compare(a.member.name, b.member.name) ||
      a.member.pad.length - b.member.pad.length ||
      a.member.pad.localeCompare(b.member.pad),
  );
  for (const { member } of matching) {
    if (!selected.has(member.pad)) selected.set(member.pad, member);
  }

  const count = selected.size;
  const offset = (page - 1) * limit;
  const candidates = [...selected.values()].slice(offset, offset + limit);
  const items = candidates.filter((member) => !policy.blocked(member.url));
  const withheld = candidates.length - items.length;
  const club = affiliations.find(({ field }) => field === 'club')?.value;
  const notices: string[] = roster ? [...roster.notices] : [];
  if (resolvedLimit.notice) notices.push(resolvedLimit.notice);
  if (!count) {
    const where = allPeriods ? 'across all periods' : `in ${period}`;
    notices.push(`No members matched ${chamber} ${where} with the requested filters.`);
  }
  if (count && !candidates.length) notices.push(beyondEndNotice);
  const sync = roster ? [lastSync, roster.lastSync, roster.indexSync].sort()[0] : lastSync;
  return {
    items,
    count,
    page,
    limit,
    has_more: offset + limit < count,
    next_page: offset + limit < count ? page + 1 : null,
    withheld,
    ...(withheld ? { withheld_reason: 'delisted' as const } : {}),
    data_as_of: sync ? viennaTimestamp(sync) : null,
    ...(roster && { committee_source: committeeSource }),
    filters: {
      chamber,
      ...(committee && { committee: committee.code }),
      ...(sitting_on !== undefined && { sitting_on }),
      ...(club && { club }),
      ...(input.electoral_party !== undefined && { electoral_party: input.electoral_party }),
      ...(input.bundesland !== undefined && { bundesland: input.bundesland }),
      ...(input.constituency !== undefined && { constituency: input.constituency }),
      ...(gender !== undefined && { gender }),
      ...(presidents_only !== undefined && { presidents_only }),
      ...(name_contains !== undefined && { name_contains }),
      period,
    },
    source: memberCredit(`${ORIGIN}/Filter/api/filter/data/409`),
    notices,
  };
}
