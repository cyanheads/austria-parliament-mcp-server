/** @fileoverview Reference vocabularies and official committee agendas for both chambers. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, serializationError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import {
  absoluteUrl,
  formatRecord,
  isoDate,
  linksOf,
  ORIGIN,
  viennaTimestamp,
} from '../../../services/parliament/common.js';
import {
  CURRENT_PERIOD,
  clubs,
  itemTypes,
  memberDimensions,
  periodCode,
  periods,
  speechKinds,
  statusesAndPhases,
  topics,
} from '../../../services/parliament/reference-data.js';
import { getSource } from '../../../services/parliament/source.js';

const topic = z.enum([
  'periods',
  'item_types',
  'topics',
  'clubs',
  'status_and_phases',
  'speech_kinds',
  'committees',
]);
const chamber = z.enum(['NR', 'BR']);
const link = z
  .object({
    label: z.string().describe('Link label.'),
    url: z.string().describe('Absolute source URL.'),
  })
  .describe('Published agenda link.');
const entry = z.object({
  code: z.string().describe('Source code or public selector.'),
  label: z
    .string()
    .nullable()
    .describe('German label, null when the source does not identify a speech kind.'),
  chamber: z.string().optional().describe('Chamber or historical assembly.'),
  period: z.string().optional().describe('Concurrent Nationalrat period.'),
  start_date: z.string().nullable().optional().describe('Inclusive start date.'),
  end_date: z
    .string()
    .nullable()
    .optional()
    .describe('Inclusive end date, null for an open interval.'),
  member_label: z.string().optional().describe('Exact period label used by the member register.'),
  item_period: z.boolean().optional().describe('Whether the period has item-index coverage.'),
  family: z.string().optional().describe('Public item-family selector or reference category.'),
  vhg: z.string().optional().describe('Parliament’s own group code for this item subtype.'),
  path_type: z.string().optional().describe('Document type in the official item path.'),
  citation_suffix: z.string().optional().describe('Observed citation suffix.'),
  letter: z
    .string()
    .nullable()
    .optional()
    .describe('Club letter used for vote and speaker labels.'),
  status: z.string().optional().describe('Committee activity status.'),
  committee_type: z.string().optional().describe('Upstream committee kind.'),
  url: z.string().nullable().optional().describe('Official committee record.'),
  overview_url: z.string().nullable().optional().describe('Committee sitting overview.'),
  agenda_links: z
    .array(link)
    .optional()
    .describe('Published formats of the latest committee agenda.'),
});
type Entry = z.infer<typeof entry>;
const groupNames = new Map(
  Object.entries({
    RV: 'government_bill',
    ANTR: 'motion',
    'ANTR-BR': 'motion',
    AUB: 'committee_report',
    'AUB-BR': 'committee_report',
    BNR: 'resolution',
    PET: 'petition',
    J_JPR_M: 'written_question',
    'J_JPR_M-BR': 'written_question',
  }),
);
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

export const listReference = tool('atparl_list_reference', {
  description:
    'Look up Austrian parliamentary periods, item types, German topics, club codes, procedural statuses, speech kinds, or committees and their latest agendas. Use these values in search filters.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.object({
    topic: topic.describe(
      'Choose periods, item_types or topics for item search values, clubs for club and member affiliation values, status_and_phases or speech_kinds to interpret procedural codes, or committees for committee and agenda links.',
    ),
    period: blankAsUnset(
      z.union([
        z.string().describe('Roman period code.'),
        z.number().int().positive().describe('Numbered legislative period.'),
      ]),
    ).describe('Nationalrat period for clubs or committees. Defaults to the current period.'),
    chamber: blankAsUnset(chamber).describe(
      'Limit clubs or committees to Nationalrat (NR) or Bundesrat (BR).',
    ),
  }),
  output: z.object({
    topic: topic.describe('Requested table.'),
    entries: z
      .array(entry.describe('One reference entry.'))
      .describe('Reference entries for the selected scope.'),
    period: z
      .string()
      .nullable()
      .describe('Effective Nationalrat period for a period-scoped table.'),
    chamber: chamber.nullable().describe('Selected chamber or null for both.'),
    member_filters: z
      .array(
        z
          .object({
            dimension: z
              .string()
              .describe(
                'Parliament field name. fraktion maps to club, wahlpartei_full_txt to electoral_party, wahlkreis_bundesland to bundesland, and wahlkreis to constituency.',
              ),
            values: z.array(z.string()).describe('Exact available values.'),
          })
          .describe('Values accepted by one member-search filter.'),
      )
      .optional()
      .describe('Member-search filter vocabularies supplied with clubs.'),
    data_as_of: z
      .string()
      .optional()
      .describe(
        'Synchronization timestamp of the last queried committee index, with Austrian offset. Omitted for other topics.',
      ),
    source: z.string().describe('Parliament dataset or filter form URL.'),
    credit: z.string().describe('Source and licence attribution.'),
  }),
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A period or chamber is invalid for the requested table.',
      recovery: 'Select clubs or committees to use a period or chamber filter.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The committee index is missing a required field.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const scoped = input.topic === 'clubs' || input.topic === 'committees';
    if (!scoped && (input.period !== undefined || input.chamber !== undefined))
      throw ctx.fail(
        'invalid_filter',
        'Only clubs and committees accept period or chamber filters.',
      );
    const period = scoped ? periodCode(input.period ?? CURRENT_PERIOD) : null;
    const base = {
      topic: input.topic,
      period,
      chamber: input.chamber ?? null,
      source: ORIGIN + '/recherchieren/open-data/daten-und-lizenz/index.html',
      credit: 'Parlament Österreich, CC BY 4.0',
    };
    switch (input.topic) {
      case 'periods':
        return {
          ...base,
          entries: periods.map((row) => ({
            code: row.code ?? (row.end_date ? 'BR1' : 'BR2'),
            label: row.member_label,
            member_label: row.member_label,
            chamber: row.member_chamber,
            start_date: row.start_date,
            end_date: row.end_date,
            item_period: row.listed_item_period,
          })),
        };
      case 'topics':
        return { ...base, entries: topics.map((label) => ({ code: label, label })) };
      case 'speech_kinds':
        return { ...base, entries: speechKinds };
      case 'status_and_phases':
        return {
          ...base,
          entries: [
            ...statusesAndPhases.statuses.map((row) => ({
              code: String(row.code),
              label: row.label,
              family: 'status',
            })),
            ...statusesAndPhases.legislative_phases.map((row) => ({
              ...row,
              family: 'legislative_phase',
            })),
          ],
        };
      case 'item_types':
        return {
          ...base,
          entries: [
            ...itemTypes.flatMap((group) =>
              group.subtypes.map((sub) => ({
                code: sub.doktyp,
                label: sub.label,
                chamber: group.chamber,
                family: groupNames.get(group.vhg),
                vhg: group.vhg,
                path_type: sub.sample.ityp,
                citation_suffix: sub.sample.citation_suffix,
              })),
            ),
            {
              code: 'ME',
              label: 'Ministerialentwurf',
              family: 'reference_only',
              path_type: 'ME',
              citation_suffix: 'ME',
            },
          ],
        };
      case 'clubs': {
        const table = Object.entries(clubs).find(([key]) => key === period)?.[1];
        const entries: Entry[] = [];
        if (table)
          for (const ch of ['NR', 'BR'] as const) {
            if (input.chamber && input.chamber !== ch) continue;
            for (const row of table[ch])
              entries.push({
                code: row.short_name,
                label: row.short_name,
                letter: row.code,
                chamber: ch,
              });
          }
        return {
          ...base,
          entries,
          member_filters: Object.entries(memberDimensions).map(([dimension, values]) => ({
            dimension,
            values: values.map((option) => option.value),
          })),
        };
      }
      case 'committees': {
        const source = getSource();
        const policy = await source.delistings(ctx.signal);
        const scope = periods.find((row) => row.code === period);
        const chambers = input.chamber ? [input.chamber] : (['NR', 'BR'] as const);
        const entries: Entry[] = [];
        let dataAsOf: string | undefined;
        for (const ch of chambers) {
          const dimensions: Record<string, string[]> = {
            GREMIUM: [ch],
            AUS_ART: ['AUS', 'UA', 'USA'],
          };
          if (ch === 'NR' && period) dimensions.GP_CODE = [period];
          if (ch === 'BR') dimensions.AKTIV = ['J', 'N'];
          const result = await source.filter(2008, dimensions, { showAll: true }, ctx.signal);
          dataAsOf = viennaTimestamp(result.lastSync);
          for (const raw of result.rows) {
            const parsed = committeeRow.safeParse(raw);
            if (!parsed.success)
              throw serializationError('Parliament returned an incomplete committee record.', {
                reason: 'upstream_contract',
              });
            const r = parsed.data;
            if (policy.blocked(r.LINK)) continue;
            const start = r.AUS_VON ? isoDate(r.AUS_VON) : null;
            const end = r.AUS_BIS ? isoDate(r.AUS_BIS) : null;
            if (
              ch === 'BR' &&
              scope &&
              ((end && end < scope.start_date) ||
                (start && scope.end_date && start > scope.end_date))
            )
              continue;
            entries.push({
              code: r.LINK,
              label: r.TITLE,
              chamber: r.GREMIUM,
              ...(r.GP_CODE ? { period: r.GP_CODE } : {}),
              committee_type: r.AUS_ART,
              status: r.AKTIV_TEXT,
              start_date: start,
              end_date: end,
              url: absoluteUrl(r.LINK),
              overview_url:
                r.SITZUNGEN_LINK && !policy.blocked(r.SITZUNGEN_LINK)
                  ? absoluteUrl(r.SITZUNGEN_LINK)
                  : null,
              agenda_links: linksOf(r.RECENTAGENDA ?? '', policy),
            });
          }
        }
        return {
          ...base,
          entries,
          ...(dataAsOf ? { data_as_of: dataAsOf } : {}),
          source: `${ORIGIN}/recherchieren/open-data/daten-und-lizenz/datensatz-ausschuesse/index.html`,
        };
      }
    }
  },
  format: formatRecord,
});
