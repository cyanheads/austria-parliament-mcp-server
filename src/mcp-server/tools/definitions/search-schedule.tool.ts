/**
 * @fileoverview Search the parliamentary calendar independently of published sitting histories.
 * @module mcp-server/tools/definitions/search-schedule
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import {
  beyondEndNotice,
  formatRecord,
  viennaTimestamp,
  viennaToday,
} from '../../../services/parliament/common.js';
import { resolvePageLimit } from '../../../services/parliament/page-limit.js';
import { ORIGIN } from '../../../services/parliament/parliament-origin.js';
import { readSchedule } from '../../../services/parliament/proceedings/schedule.js';

const chamber = z.enum(['NR', 'BR']);
const kind = z.enum(['plenary', 'committee']);

/** Dates are inclusive local days even when the host runs outside Austria. */
export const searchSchedule = tool('atparl_search_schedule', {
  title: 'Search the Austrian parliamentary calendar',
  description:
    'Find scheduled Nationalrat and Bundesrat plenary and committee sittings in date order, including reservations. Defaults to today onward in Vienna. For published proceedings use atparl_search_sittings.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    chamber: blankAsUnset(chamber).describe(
      'NR for Nationalrat or BR for Bundesrat. Omit for both.',
    ),
    kind: blankAsUnset(kind).describe('Restrict to plenary or committee sittings. Omit for both.'),
    date_from: blankAsUnset(z.iso.date()).describe(
      'First calendar day, YYYY-MM-DD. Defaults to today in Vienna.',
    ),
    date_to: blankAsUnset(z.iso.date()).describe(
      'Last calendar day, YYYY-MM-DD. Omit for no upper bound.',
    ),
    page: z.number().int().positive().default(1).describe('One-based candidate page.'),
    limit: z
      .number()
      .int()
      .positive()
      .default(25)
      .describe(
        'Entries per page, up to 2,300. Larger requests are reduced with a notice by default.',
      ),
  }),
  output: z.strictObject({
    items: z
      .array(
        z
          .strictObject({
            date: z.iso.date().describe('Austrian calendar day.'),
            start_time: z
              .string()
              .nullable()
              .describe('Local start in Vienna, HH:mm, or null when unknown.'),
            kind: kind.describe('Meeting type.'),
            chamber: chamber.describe('Parliamentary chamber.'),
            title: z.string().describe('Calendar title with HTML entities decoded.'),
            reserved: z
              .boolean()
              .describe('Whether the calendar explicitly marks this slot as reserved.'),
            url: z
              .string()
              .nullable()
              .describe('Official sitting or committee link when published.'),
          })
          .describe('One calendar entry.'),
      )
      .describe('Entries on this page after delistings.'),
    filters: z
      .strictObject({
        chamber: chamber.nullable().describe('Effective chamber, null for both.'),
        kind: kind.nullable().describe('Effective kind, null for both.'),
        date_from: z.iso.date().describe('Inclusive start date.'),
        date_to: z.iso.date().nullable().describe('Inclusive end date or null if unbounded.'),
      })
      .describe('Effective calendar filters.'),
    count: z.number().int().nonnegative().describe('Matching entries before delistings.'),
    page: z.number().int().positive().describe('Requested page.'),
    limit: z.number().int().positive().describe('Effective page size.'),
    next_page: z
      .number()
      .int()
      .positive()
      .nullable()
      .describe('Next candidate page or null at the end.'),
    has_more: z.boolean().describe('Whether another page follows.'),
    withheld: z.number().int().nonnegative().describe('Entries removed from this page.'),
    withheld_reason: z.literal('delisted').optional().describe('Reason for withholding records.'),
    data_as_of: z
      .string()
      .optional()
      .describe('Calendar synchronization timestamp with Austrian offset when supplied.'),
    notices: z
      .array(z.string().describe('Limit or result notice.'))
      .describe('Notes on this page.'),
    source: z
      .object({
        url: z.string().describe('Calendar source URL.'),
        credit: z.string().describe('Attribution and reuse terms.'),
      })
      .describe('Parliament calendar source.'),
  }),
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The date range is reversed or a strict page limit is exceeded.',
      recovery: 'Set date_from on or before date_to and use a limit of 2,300 or less.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The calendar returned incompatible data.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { page } = input;
    const filters = {
      chamber: input.chamber ?? null,
      kind: input.kind ?? null,
      date_from: input.date_from ?? viennaToday(),
      date_to: input.date_to ?? null,
    };
    if (filters.date_to && filters.date_from > filters.date_to)
      throw ctx.fail('invalid_filter', 'date_from must be on or before date_to.');
    const { limit, notice } = resolvePageLimit('atparl_search_schedule', input.limit, ctx.log);
    const { count, items, lastSync, withheld } = await readSchedule(
      filters,
      page,
      limit,
      ctx.signal,
    );
    const has_more = page * limit < count;
    const notices = notice ? [notice] : [];
    if (!count) notices.push('No calendar entries match the effective filters.');
    else if (!items.length && !withheld) notices.push(beyondEndNotice);
    return {
      filters,
      items,
      count,
      page,
      limit,
      has_more,
      next_page: has_more ? page + 1 : null,
      withheld,
      ...(withheld ? { withheld_reason: 'delisted' as const } : {}),
      ...(lastSync ? { data_as_of: viennaTimestamp(lastSync) } : {}),
      notices,
      source: {
        url: `${ORIGIN}/Filter/api/filter/data/600`,
        credit: 'Parlament Österreich, CC BY 4.0 (normalized)',
      },
    };
  },
  format: formatRecord,
});
