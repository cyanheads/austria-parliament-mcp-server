/** Filter 101 queries and licensed row projections. */
import { type ContextLogger, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../blank-as-unset.js';
import {
  beyondEndNotice,
  exclusiveDateEnd,
  isoDate,
  textOf,
  uppercaseIdentifier,
  upstreamContract,
  viennaTimestamp,
} from '../common.js';
import { PAGE_LIMITS, resolvePageLimit } from '../page-limit.js';
import { ORIGIN } from '../parliament-origin.js';
import {
  CURRENT_PERIOD,
  clubAlias,
  clubs,
  itemTypes,
  itemVocabularies,
  periodCode,
  periods,
  statusesAndPhases,
  topics,
} from '../reference-data.js';
import { searchMatcher } from '../search-text.js';
import { type FilterRow, getSource } from '../source.js';
import {
  type Chamber,
  type Family,
  familyOf,
  itemPath,
  reportCitationMatchesPath,
  safeCitation,
} from './item-identity.js';
import { resolveTerm, termNotice } from './item-terms.js';
import { indexedQuestion, questionIndex } from './question-index.js';
import { parseRollCallTally, rollCallTally } from './roll-call.js';
import { usesWebsiteTerms, websiteAttribution } from './website-attribution.js';

const positiveNumber = z.number().int().positive();
const exactTerm = z.string().min(1);
const itemFamily = z.enum([
  'government_bill',
  'treaty',
  'motion',
  'committee_report',
  'report',
  'resolution',
  'petition',
  'citizens_initiative',
  'written_question',
]);
export const itemSearchInput = z.strictObject({
  chamber: blankAsUnset(z.enum(['NR', 'BR'])).describe(
    'NR for Nationalrat or BR for Bundesrat. Omit for both.',
  ),
  type: blankAsUnset(itemFamily).describe(
    'Item family from atparl_list_reference with topic item_types. Select report or treaty explicitly to search that family under Parliament’s website terms.',
  ),
  subtype: blankAsUnset(z.string().trim().min(1)).describe(
    'Item subtype code from atparl_list_reference with topic item_types. Case-insensitive.',
  ),
  period: blankAsUnset(
    z.union([
      z
        .string()
        .trim()
        .min(1)
        .describe('Roman period code such as XXVIII or XXVIII., or digit string.'),
      positiveNumber.describe('Arabic legislative period number.'),
    ]),
  ).describe(
    'Concurrent Nationalrat period as a Roman or Arabic number. Defaults to the current period without a date window.',
  ),
  date_from: blankAsUnset(z.iso.date()).describe(
    'Earliest Austrian entry date, inclusive, YYYY-MM-DD.',
  ),
  date_to: blankAsUnset(z.iso.date()).describe(
    'Latest Austrian entry date, inclusive, YYYY-MM-DD.',
  ),
  status: z
    .array(z.literal(statusesAndPhases.statuses.map(({ code }) => code)))
    .min(1)
    .optional()
    .describe(
      'Match any of these procedural status codes from atparl_list_reference topic status_and_phases, family status.',
    ),
  topic: blankAsUnset(exactTerm).describe(
    'Exact German topic from atparl_list_reference with topic topics.',
  ),
  keyword: blankAsUnset(exactTerm).describe(
    'German keyword from atparl_list_reference topic keywords. Unique matches ignore case and accents. Other values pass through unchanged.',
  ),
  eurovoc: blankAsUnset(exactTerm).describe(
    'German EuroVoc term from atparl_list_reference topic eurovoc. Unique matches ignore case and accents. Other values pass through unchanged.',
  ),
  club: blankAsUnset(z.string().trim().min(1)).describe(
    'Club short name or unambiguous period-specific club letter from atparl_list_reference with topic clubs.',
  ),
  person: blankAsUnset(z.string().regex(/^[1-9]\d*$/)).describe(
    'Decimal member PAD from atparl_search_members.',
  ),
  number: positiveNumber
    .optional()
    .describe('Exact parliamentary item number. Omit number_from and number_to when supplied.'),
  number_from: positiveNumber.optional().describe('Inclusive lower bound on item number.'),
  number_to: positiveNumber.optional().describe('Inclusive upper bound on item number.'),
  title_contains: blankAsUnset(z.string().trim().min(1)).describe(
    'Title phrase ignoring case, accents, repeated spaces and typographic dash and quote variants. Punctuation alone matches literally. Excludes written questions.',
  ),
  page: positiveNumber.default(1).describe('One-based result page.'),
  limit: positiveNumber
    .default(25)
    .describe(
      'Candidate records per page. Maximum effective size is 900, with a notice when reduced.',
    ),
});
type SearchInput = z.infer<typeof itemSearchInput>;
const searchRow = z
  .object({
    id: z.string().describe('Canonical ID for atparl_get_item.'),
    url: z.string().describe('Official Parliament item URL.'),
    citation: z.string().describe('Official Parliament citation.'),
    chamber: z.enum(['NR', 'BR']).describe('Nationalrat or Bundesrat.'),
    period: z.string().describe('Concurrent Nationalrat legislative period.'),
    type: itemFamily.describe('Item family accepted by the type filter.'),
    subtype: z.string().describe('Item subtype code accepted by the subtype filter.'),
    subtype_label: z.string().nullable().describe('German subtype label.'),
    title: z.string().nullable().describe('Licensed title. Null for written questions.'),
    question: indexedQuestion,
    entry_date: z.iso.date().nullable().describe('Austrian calendar date of entry.'),
    status: z
      .object({
        code: z.number().nullable().describe('Numeric source status.'),
        label: z.string().nullable().describe('Verified German label for the status.'),
      })
      .describe('Current status as indexed.'),
    phase: z
      .string()
      .nullable()
      .describe(
        'Legacy PHASEN_BIS value from the index, observed as a zero-padded status code. Use status.code for indexed status and atparl_get_item phases[].id for legislative history phases.',
      ),
    topics: z
      .array(z.string().describe('Exact German topic accepted by the topic filter.'))
      .describe('Published topics.'),
    keywords: z
      .array(z.string().describe('Exact source keyword.'))
      .describe('Published licensed keywords.'),
    eurovoc: z
      .array(z.string().describe('Exact German EuroVoc term.'))
      .describe('Published licensed EuroVoc terms.'),
    person_pads: z
      .array(z.string().describe('Positive Parliament person ID.'))
      .describe('Indexed people without role inference.'),
    clubs: z
      .array(
        z
          .object({
            name: z.string().describe('Published club short name.'),
            code: z.string().nullable().describe('Verified chamber- and period-specific letter.'),
          })
          .describe('One published club association.'),
      )
      .describe('Indexed club associations.'),
    third_reading_vote: z
      .object({
        in_favor: z
          .array(z.string().describe('Club short name.'))
          .describe('Clubs voting in favor.'),
        against: z.array(z.string().describe('Club short name.')).describe('Clubs voting against.'),
        text: z.string().nullable().describe('Source vote wording.'),
        roll_call: rollCallTally.optional(),
      })
      .nullable()
      .describe('Third-reading vote summary when indexed.'),
  })
  .describe('A matching parliamentary item.');
export const itemSearchOutput = z.object({
  items: z.array(searchRow).describe('Licensed matches on this candidate page.'),
  count: z.number().int().describe('Candidate count before checking delistings.'),
  page: positiveNumber.describe('One-based candidate page.'),
  limit: positiveNumber.describe('Effective maximum candidate page size.'),
  next_page: positiveNumber.nullable().describe('Next candidate page number, if present.'),
  has_more: z.boolean().describe('Whether any candidate pages follow this page.'),
  data_as_of: z
    .string()
    .nullable()
    .describe('Oldest synchronization timestamp among queried scopes, with Austrian offset.'),
  filters: z
    .object({
      ...itemSearchInput.omit({ page: true, limit: true, period: true }).shape,
      type: itemFamily.optional().describe('Item family selected by the caller, if restricted.'),
      period: z
        .string()
        .optional()
        .describe('Effective concurrent Nationalrat period, if restricted.'),
      chambers: z
        .array(z.enum(['NR', 'BR']).describe('Nationalrat or Bundesrat.'))
        .describe('Queried chambers.'),
      types: z
        .array(itemFamily.describe('One queried item family.'))
        .describe('Queried item families.'),
      club_short_name: z
        .string()
        .optional()
        .describe('Exact upstream club selector derived from the input.'),
    })
    .describe('Effective search scope including implicit selectors.'),
  withheld: z.number().int().describe('Delisted rows removed from this candidate page.'),
  withheld_reason: z
    .literal('delisted')
    .optional()
    .describe('Reason rows on this page were withheld.'),
  notices: z
    .array(z.string().describe('Search notice.'))
    .describe('Selection and pagination disclosures.'),
  source: z
    .object({
      url: z.string().describe('Official Parliament search page.'),
      attribution: z.string().describe('Rights holder and applicable license.'),
      license_url: z.string().optional().describe('URL of the applicable terms.'),
      changes: z.string().describe('How published index data was transformed.'),
    })
    .describe('Source attribution.'),
});

type ReferenceType = (typeof itemTypes)[number];
type SearchScope = { chamber: Chamber; types: ReferenceType[]; subtype?: string };
type Dimensions = Record<string, (string | number)[]>;
const upstreamSort = { rnr: 27, direction: 'DESC' } as const;
const MAX_TITLE_CANDIDATES = 7000;

function invalidFilter(message: string): never {
  throw validationError(message, { reason: 'invalid_filter' });
}

function scopesFor(input: SearchInput): SearchScope[] {
  const selected = itemTypes.filter((entry) => {
    const type = familyOf(entry.vhg);
    return (
      (!input.chamber || input.chamber === entry.chamber) &&
      (input.type ? input.type === type : !usesWebsiteTerms(type)) &&
      (!input.subtype || entry.subtypes.some((subtype) => subtype.doktyp === input.subtype))
    );
  });
  if (!selected.length)
    invalidFilter(
      'The chamber, type and subtype must name a supported combination from atparl_list_reference.',
    );
  if (input.title_contains && selected.every((entry) => familyOf(entry.vhg) === 'written_question'))
    invalidFilter(
      'Title matching is unavailable for written questions. Use a topic, period, person or item number.',
    );
  const scopes: SearchScope[] = [];
  for (const chamber of ['NR', 'BR'] as const) {
    const ordinary = selected.filter(
      (entry) => entry.chamber === chamber && familyOf(entry.vhg) !== 'written_question',
    );
    const questions = selected.filter(
      (entry) => entry.chamber === chamber && familyOf(entry.vhg) === 'written_question',
    );
    for (const types of [ordinary, ...(input.title_contains ? [] : [questions])]) {
      if (types.length)
        scopes.push({ chamber, types, ...(input.subtype && { subtype: input.subtype }) });
    }
  }
  return scopes;
}

function resolveClub(value: string, chambers: Chamber[], period: string | undefined): string {
  const available = Object.entries(clubs)
    .filter(([gp]) => !period || gp === period)
    .flatMap(([, group]) => chambers.flatMap((chamber) => group[chamber]));
  const needle = value.toLocaleUpperCase('de-AT');
  const exact = available.find((club) => club.short_name.toLocaleUpperCase('de-AT') === needle);
  if (exact && needle.length > 1) return exact.short_name;
  const matches = new Set(
    available
      .filter(
        (club) => club.code === needle || club.short_name.toLocaleUpperCase('de-AT') === needle,
      )
      .map((club) => club.short_name),
  );
  const [match] = matches;
  if (!match)
    invalidFilter(
      'The club is unknown in this chamber and period. Check clubs in atparl_list_reference.',
    );
  if (matches.size !== 1)
    invalidFilter(
      'The club letter matches multiple short names. Supply a chamber and period or the exact club short name.',
    );
  return match;
}

const stringList = z.array(z.string());
function list(value: unknown): string[] {
  if (value == null || value === '') return [];
  let data: unknown = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value);
    } catch {
      upstreamContract('The item index returned a malformed list column.');
    }
  }
  const parsed = stringList.safeParse(data);
  if (!parsed.success) upstreamContract('The item index returned a malformed list column.');
  return parsed.data;
}

const candidateSchema = z.object({
  HIS_URL: z.string().min(1),
  ZITATION: z.string().min(1),
  NRBR: z.enum(['NR', 'BR']),
  GP_CODE: z.string().min(1),
  VHG: z.string().min(1),
  DOKTYP: z.string().min(1),
  WENTRY_ID: z.union([positiveNumber, z.string().regex(/^[1-9]\d*$/)]),
  PFAD: z.string().nullish(),
  DOKTYP_LANG: z.string().nullish(),
  DATUM_VON: z.string().nullish(),
  PHASEN_BIS: z.union([z.number().int(), z.string().regex(/^\d+$/)]).nullish(),
  STATUS: z.union([z.number().int(), z.string().regex(/^\d+$/)]).nullish(),
  VOTE_TEXT: z.string().nullish(),
});
function rowOf(raw: FilterRow, scope: SearchScope) {
  const parsed = candidateSchema.safeParse({ ...raw, WENTRY_ID: raw.WENTRY_ID ?? raw['#27'] });
  if (!parsed.success)
    upstreamContract('The item index omitted or malformed a required row field.');
  const row = parsed.data;
  const entry = scope.types.find((type) => type.vhg === row.VHG);
  const type = familyOf(row.VHG);
  const subtype = entry?.subtypes.find((option) => option.doktyp === row.DOKTYP);
  const path = itemPath(row.HIS_URL);
  if (
    !entry ||
    !type ||
    !subtype ||
    (scope.subtype && scope.subtype !== row.DOKTYP) ||
    row.NRBR !== scope.chamber ||
    !path ||
    !path.startsWith(`/gegenstand/${row.NRBR === 'BR' ? 'BR' : row.GP_CODE}/`) ||
    path.split('/')[3] !== subtype.sample.ityp
  )
    upstreamContract('The item index returned an out-of-scope row.');
  const status = row.STATUS == null ? null : Number(row.STATUS);
  const restricted = type === 'written_question';
  const report = type === 'report';
  const metadataOnly = restricted || report;
  const statusLabel =
    statusesAndPhases.statuses.find((option) => option.code === status)?.label ?? null;
  const yes = metadataOnly ? [] : list(raw.VOTE_YES);
  const no = metadataOnly ? [] : list(raw.VOTE_NO);
  const voteText = metadataOnly || !row.VOTE_TEXT ? null : textOf(row.VOTE_TEXT);
  const voteComment =
    voteText?.toLowerCase() === 'namentliche abstimmung' && typeof raw.VOTE_COMMENT === 'string'
      ? textOf(raw.VOTE_COMMENT)
      : '';
  const rollCall = voteComment ? parseRollCallTally(voteComment) : undefined;
  const item: z.infer<typeof searchRow> = {
    id: path.slice('/gegenstand/'.length),
    url: `${ORIGIN}${path}`,
    citation: row.ZITATION,
    chamber: row.NRBR,
    period: row.GP_CODE,
    type,
    subtype: row.DOKTYP,
    subtype_label: metadataOnly ? subtype.label : row.DOKTYP_LANG ? textOf(row.DOKTYP_LANG) : null,
    title: restricted || !row.PFAD ? null : textOf(row.PFAD),
    ...(restricted && { question: questionIndex(row.PFAD, row.NRBR) }),
    entry_date: isoDate(row.DATUM_VON),
    status: { code: status, label: statusLabel },
    phase: row.PHASEN_BIS == null ? null : String(row.PHASEN_BIS),
    topics: list(raw.THEMEN),
    keywords: restricted ? [] : list(raw.SW),
    eurovoc: restricted ? [] : list(raw.EUROVOC),
    person_pads: list(raw.PAD_INTERN).filter((pad) => /^[1-9]\d*$/.test(pad)),
    clubs: list(raw.FRAK_CODE)
      .filter((name) => name.trim() !== '')
      .map((name) => clubAlias(name, row.NRBR, row.GP_CODE, false)),
    third_reading_vote:
      yes.length || no.length || voteText
        ? {
            in_favor: yes,
            against: no,
            text: voteComment ? `${voteText} (${voteComment})` : voteText,
            ...(rollCall ? { roll_call: rollCall } : {}),
          }
        : null,
  };
  return {
    order: BigInt(row.WENTRY_ID),
    item,
    recognizedCitation: report
      ? reportCitationMatchesPath(row.ZITATION, path)
      : safeCitation(row.ZITATION),
  };
}

function dimensionsFor(
  input: SearchInput,
  scope: SearchScope,
  period?: string,
  club?: string,
): Dimensions {
  const question = scope.types.every((type) => familyOf(type.vhg) === 'written_question');
  return {
    NRBR: [scope.chamber],
    VHG: scope.types.map((entry) => entry.vhg),
    ...(scope.subtype
      ? { DOKTYP: [scope.subtype] }
      : question
        ? {
            DOKTYP: scope.types.flatMap((entry) => entry.subtypes.map((subtype) => subtype.doktyp)),
          }
        : {}),
    ...(period && { GP_CODE: [period] }),
    // Filter 101 requires a populated, exclusive upper endpoint.
    ...((input.date_from || input.date_to) && {
      DATUM_VON: [
        input.date_from ?? '',
        input.date_to ? exclusiveDateEnd(input.date_to) : '9999-12-31',
      ],
    }),
    ...(input.status && { STATUS: input.status.map(String) }),
    ...(input.topic && { THEMEN: [input.topic] }),
    ...(input.keyword && { SW: [input.keyword] }),
    ...(input.eurovoc && { EUROVOC: [input.eurovoc] }),
    ...(club && { FRAK_CODE: [club] }),
    ...(input.person && { PAD_INTERN: [input.person] }),
    ...(input.number
      ? { INRNUM: [String(input.number), String(input.number)] }
      : (input.number_from || input.number_to) && {
          INRNUM: [
            String(input.number_from ?? 1),
            String(input.number_to ?? Number.MAX_SAFE_INTEGER),
          ],
        }),
  };
}

type Candidate = ReturnType<typeof rowOf>;
type ScopeQuery = { scope: SearchScope; dimensions: Dimensions };
function compareCandidates(left: Candidate, right: Candidate): number {
  return left.order > right.order
    ? -1
    : left.order < right.order
      ? 1
      : left.item.id.localeCompare(right.item.id);
}

async function queryPage(
  queries: ScopeQuery[],
  page: number,
  limit: number,
  title: ReturnType<typeof searchMatcher>,
  signal: AbortSignal,
) {
  const source = getSource();
  const start = (page - 1) * limit;
  const pageSize = title
    ? 1
    : queries.length === 1
      ? limit
      : Math.min(PAGE_LIMITS.atparl_search_items, Math.max(100, limit));
  const initial = await Promise.all(
    queries.map(async ({ scope, dimensions }) => {
      const queryPage = title || queries.length > 1 ? 1 : page;
      const response = await source.filter(
        101,
        dimensions,
        { page: queryPage, pageSize, sort: upstreamSort },
        signal,
      );
      return {
        scope,
        dimensions,
        response,
        page: queryPage,
        rows: response.rows.map((row) => rowOf(row, scope)),
        index: 0,
      };
    }),
  );
  const dataAsOf =
    initial
      .map(({ response }) => response.lastSync && viennaTimestamp(response.lastSync))
      .filter(Boolean)
      .sort()
      .at(0) || null;
  const count = initial.reduce((total, { response }) => total + response.count, 0);
  if (title) {
    if (count > MAX_TITLE_CANDIDATES)
      throw validationError(
        'Title matching exceeds 7,000 candidates. Narrow by type, date or topic.',
        { reason: 'scope_too_broad', count },
      );
    const hits = (
      await Promise.all(
        initial.map(async ({ scope, dimensions, response }) => {
          if (!response.count) return [];
          const all = await source.filter(101, dimensions, { showAll: true }, signal);
          return all.rows.map((row) => rowOf(row, scope));
        }),
      )
    )
      .flat()
      .filter(({ item }) => item.title !== null && title(item.title))
      .sort(compareCandidates);
    return { count: hits.length, rows: hits.slice(start, start + limit), dataAsOf };
  }
  if (start >= count) return { count, rows: [], dataAsOf };
  const [single] = initial;
  if (initial.length === 1 && single) return { count, rows: single.rows, dataAsOf };

  const rows: Candidate[] = [];
  for (let index = 0; index < Math.min(start + limit, count); index++) {
    signal.throwIfAborted();
    const [head] = initial
      .flatMap((stream) => {
        const candidate = stream.rows[stream.index];
        return candidate ? [{ stream, candidate }] : [];
      })
      .sort((a, b) => compareCandidates(a.candidate, b.candidate));
    if (!head) upstreamContract('The item index ended before its reported count.');
    if (index >= start) rows.push(head.candidate);
    const stream = head.stream;
    stream.index++;
    if (
      stream.index === stream.rows.length &&
      stream.page < stream.response.pages &&
      index + 1 < start + limit
    ) {
      stream.page++;
      const result = await source.filter(
        101,
        stream.dimensions,
        { page: stream.page, pageSize, sort: upstreamSort },
        signal,
      );
      stream.rows = result.rows.map((row) => rowOf(row, stream.scope));
      if (!stream.rows.length)
        upstreamContract('The item index returned an empty page inside a result stream.');
      stream.index = 0;
    }
  }
  return { count, rows, dataAsOf };
}

/** Query the index in WENTRY_ID order and apply record exclusions to the selected page. */
export async function searchItemIndex(
  requested: SearchInput,
  signal: AbortSignal,
  log?: ContextLogger,
): Promise<z.infer<typeof itemSearchOutput>> {
  const input = { ...requested };
  if (input.subtype) input.subtype = uppercaseIdentifier(input.subtype);
  if (input.keyword) input.keyword = resolveTerm(input.keyword, itemVocabularies.keywords);
  if (input.eurovoc) input.eurovoc = resolveTerm(input.eurovoc, itemVocabularies.eurovoc);
  const { page, limit: suppliedLimit, period: suppliedPeriod, ...filters } = input;
  if (input.date_from && input.date_to && input.date_from > input.date_to)
    invalidFilter('date_from must be on or before date_to.');
  if (
    (input.number && (input.number_from || input.number_to)) ||
    (input.number_from && input.number_to && input.number_from > input.number_to)
  )
    invalidFilter('Specify an exact item number or ordered inclusive number bounds.');
  if (input.topic && !topics.includes(input.topic))
    invalidFilter('The topic must be an exact German THEMEN value from atparl_list_reference.');
  if (input.keyword !== undefined && input.keyword.trim() === '')
    invalidFilter('keyword must contain at least one non-whitespace character.');
  if (input.eurovoc !== undefined && input.eurovoc.trim() === '')
    invalidFilter('eurovoc must contain at least one non-whitespace character.');
  const matchesTitle =
    input.title_contains !== undefined ? searchMatcher(input.title_contains, 'title') : undefined;
  if (input.title_contains !== undefined && !matchesTitle)
    invalidFilter('title_contains must contain at least one searchable character.');
  const period =
    suppliedPeriod !== undefined
      ? periodCode(suppliedPeriod)
      : input.date_from || input.date_to
        ? undefined
        : CURRENT_PERIOD;
  if (period && !periods.some((entry) => entry.code === period && entry.member_chamber === 'NR'))
    invalidFilter('Use a Nationalrat legislative period for item searches.');
  const scopes = scopesFor(input);
  const chambers = [...new Set(scopes.map((scope) => scope.chamber))];
  const types = [
    ...new Set(
      scopes.flatMap((scope) =>
        scope.types
          .map((entry) => familyOf(entry.vhg))
          .filter((type): type is Family => type !== undefined),
      ),
    ),
  ];
  const club = input.club ? resolveClub(input.club, chambers, period) : undefined;
  const resolvedLimit = resolvePageLimit('atparl_search_items', suppliedLimit, log);
  const limit = resolvedLimit.limit;
  const policy = await getSource().delistings(signal);
  const { count, rows, dataAsOf } = await queryPage(
    scopes.map((scope) => ({ scope, dimensions: dimensionsFor(input, scope, period, club) })),
    page,
    limit,
    matchesTitle,
    signal,
  );
  const visible = rows.filter(({ item }) => !policy.blocked(item.url));
  const withheld = rows.length - visible.length;
  const items = visible.flatMap(({ item, recognizedCitation }) =>
    recognizedCitation ? [item] : [],
  );
  const unrecognizedCitations = visible.length - items.length;
  const notices: string[] = [];
  if (unrecognizedCitations === 1) {
    notices.push('Withheld 1 candidate with an unrecognized Parliament citation.');
  } else if (unrecognizedCitations > 1) {
    notices.push(
      `Withheld ${unrecognizedCitations} candidates with unrecognized Parliament citations.`,
    );
  }
  if (resolvedLimit.notice) notices.push(resolvedLimit.notice);
  if (!count) {
    notices.push('No parliamentary items matched the effective filters.');
    if (input.keyword) notices.push(termNotice(input.keyword, 'keywords'));
    if (input.eurovoc) notices.push(termNotice(input.eurovoc, 'eurovoc'));
  }
  if (count && !rows.length) notices.push(beyondEndNotice);
  return {
    items,
    count,
    page,
    limit,
    next_page: page * limit < count ? page + 1 : null,
    has_more: page * limit < count,
    data_as_of: dataAsOf,
    filters: {
      ...filters,
      ...(period && { period }),
      chambers,
      types,
      ...(club && { club_short_name: club }),
    },
    withheld,
    ...(withheld > 0 && { withheld_reason: 'delisted' }),
    notices,
    source: {
      url: `${ORIGIN}/recherchieren/gegenstaende/`,
      ...(usesWebsiteTerms(input.type)
        ? { ...websiteAttribution, changes: `Normalized factual ${input.type} metadata.` }
        : {
            attribution: 'Parlament Österreich, CC BY 4.0',
            changes: 'Normalized index fields with licensed metadata only.',
          }),
    },
  };
}
