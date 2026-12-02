/** src/mcp-server/tools/definitions/search-sittings.tool.ts — find plenary sittings and published protocols. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import {
  formatRecord,
  isoDate,
  linksOf,
  ORIGIN,
  viennaTimestamp,
} from '../../../services/parliament/common.js';
import { isLicensedDocumentPath } from '../../../services/parliament/proceedings/document-path.js';
import {
  sittingPath,
  sittingPeriod,
} from '../../../services/parliament/proceedings/sitting-path.js';
import { CURRENT_PERIOD, periods } from '../../../services/parliament/reference-data.js';
import { getSource } from '../../../services/parliament/source.js';

const chamberSchema = z.enum(['NR', 'BR']);
function indexIdentity(uri: string) {
  try {
    return sittingPath(uri);
  } catch (cause) {
    if (!(cause instanceof McpError) || cause.code !== JsonRpcErrorCode.ValidationError)
      throw cause;
    throw serializationError(
      'Parliament returned an invalid sitting path.',
      { reason: 'upstream_contract' },
      { cause },
    );
  }
}
const rowSchema = z.object({
  NBVS: z.enum(['NRSITZ', 'BRSITZ']),
  GP_CODE: z.string(),
  uri: z.string(),
  inr: z.number().int().positive(),
  Zitation: z.string().min(1),
  DATUM: z.string(),
  Gesamtprotokoll: z.string().nullish(),
});
const filterSchema = z
  .strictObject({
    chamber: chamberSchema.nullable().describe('Chamber restriction. Null means both.'),
    period: z.string().nullable().describe('Concurrent legislative period restriction, if any.'),
    date_from: z.iso.date().nullable().describe('Inclusive lower date bound, when supplied.'),
    date_to: z.iso.date().nullable().describe('Inclusive upper date bound, when supplied.'),
  })
  .describe('Effective sitting search filters.');

/** Search the official sitting index within one legislative period or date window. */
export const searchSittings = tool('atparl_search_sittings', {
  description:
    'Find Austrian Nationalrat and Bundesrat plenary sittings by period or date and get their published protocols.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    chamber: blankAsUnset(chamberSchema).describe(
      'NR for Nationalrat or BR for Bundesrat. Omit for both.',
    ),
    period: blankAsUnset(
      z.union([
        z.string().describe('Roman legislative period code.'),
        z.number().int().describe('Arabic legislative period number.'),
      ]),
    ).describe(
      'Concurrent legislative period, as a Roman code or Arabic number. Defaults to the current period when both dates are omitted.',
    ),
    date_from: blankAsUnset(z.iso.date()).describe(
      'Earliest local sitting date, inclusive, YYYY-MM-DD.',
    ),
    date_to: blankAsUnset(z.iso.date()).describe(
      'Latest local sitting date, inclusive, YYYY-MM-DD.',
    ),
    page: z.number().int().positive().default(1).describe('One-based page number.'),
    limit: z
      .number()
      .int()
      .positive()
      .default(25)
      .describe(
        'Candidate sittings per page. Maximum effective size is 100, with a notice when reduced.',
      ),
  }),
  output: z.strictObject({
    items: z
      .array(
        z
          .strictObject({
            id: z.string().describe('Canonical sitting identity.'),
            number: z
              .number()
              .int()
              .positive()
              .describe('Official sitting number within its chamber and period.'),
            citation: z.string().describe('Official sitting citation.'),
            chamber: chamberSchema.describe('Chamber that held the sitting.'),
            period: z.string().describe('Concurrent legislative period.'),
            date: z.iso.date().describe('Austrian calendar date of the sitting.'),
            url: z.string().describe('Official sitting history URL.'),
            protocol_html_url: z
              .string()
              .nullable()
              .describe('Complete published HTML protocol, when available.'),
            protocol_pdf_url: z
              .string()
              .nullable()
              .describe('Complete published PDF protocol, when available.'),
          })
          .describe('Published plenary sitting.'),
      )
      .describe('Sittings on the requested candidate page after exclusions.'),
    count: z.number().int().nonnegative().describe('Number of matched sittings before exclusions.'),
    page: z.number().int().positive().describe('Requested page number.'),
    limit: z.number().int().positive().describe('Effective maximum number of candidates per page.'),
    next_page: z
      .number()
      .int()
      .positive()
      .nullable()
      .describe('Next candidate page, or null at the end.'),
    has_more: z.boolean().describe('Whether another candidate page is available.'),
    filters: filterSchema,
    data_as_of: z
      .string()
      .optional()
      .describe(
        'Last synchronization time of the sitting index, with Austrian offset. Present when supplied by Parliament.',
      ),
    withheld: z
      .number()
      .int()
      .nonnegative()
      .describe('Number of delisted records removed from this page.'),
    withheld_reason: z
      .literal('delisted')
      .optional()
      .describe('Why records were removed from this page.'),
    coverage_start: z.iso
      .date()
      .optional()
      .describe(
        'First covered calendar date if the window extends earlier than the sitting index.',
      ),
    notices: z
      .array(z.string().describe('A scope, limit, or empty-result notice.'))
      .describe('Notices for the effective search.'),
    source: z
      .object({
        url: z.string().describe('Official data source URL.'),
        credit: z.string().describe('Source credit and applicable reuse terms.'),
      })
      .describe('Parliament source attribution.'),
  }),
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An invalid period or date range was provided.',
      recovery: 'Check the periods and supply an ordered date range.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The Parliament index returned an incompatible response.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { chamber, date_from, date_to, page } = input;
    if (date_from && date_to && date_from > date_to)
      throw ctx.fail('invalid_filter', 'date_from must be on or before date_to.');
    const period =
      input.period === undefined
        ? date_from || date_to
          ? null
          : CURRENT_PERIOD
        : sittingPeriod(input.period);
    const limit = Math.min(input.limit, 100);
    const dimensions: Record<string, string[]> = {
      NBVS: chamber ? [chamber === 'NR' ? 'NRSITZ' : 'BRSITZ'] : ['NRSITZ', 'BRSITZ'],
    };
    if (period) dimensions.GP_CODE = [period];
    // The upstream expects a pair. Open-ended ranges are verified locally.
    if (date_from && date_to) dimensions.DATUM = [date_from, date_to];
    const source = getSource();
    const policy = await source.delistings(ctx.signal);
    const result = await source.filter(211, dimensions, { showAll: true }, ctx.signal);
    const rows = result.rows
      .map((raw) => {
        const parsed = rowSchema.safeParse(raw);
        if (!parsed.success)
          throw serializationError('Parliament returned an incompatible sitting row.', {
            reason: 'upstream_contract',
          });
        const row = parsed.data;
        const identity = indexIdentity(row.uri);
        const date = isoDate(row.DATUM);
        if (!date || identity.number !== row.inr || !identity.id.includes(`/${row.NBVS}/`)) {
          throw serializationError(
            'Parliament returned an inconsistent sitting identity or date.',
            { reason: 'upstream_contract' },
          );
        }
        const protocols = linksOf(row.Gesamtprotokoll ?? '', policy).filter(
          ({ url }) =>
            url.startsWith(`${ORIGIN}/dokument/${identity.id}/`) &&
            isLicensedDocumentPath(new URL(url).pathname),
        );
        return {
          id: identity.id,
          number: identity.number,
          citation: row.Zitation,
          chamber: identity.chamber,
          period: row.GP_CODE,
          date,
          url: ORIGIN + identity.path,
          protocol_html_url: protocols.find(({ url }) => /\.html?$/iu.test(url))?.url ?? null,
          protocol_pdf_url: protocols.find(({ url }) => /\.pdf$/iu.test(url))?.url ?? null,
        };
      })
      .filter(
        (row) =>
          (!chamber || row.chamber === chamber) &&
          (!period || row.period === period) &&
          (!date_from || row.date >= date_from) &&
          (!date_to || row.date <= date_to),
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          a.chamber.localeCompare(b.chamber) ||
          a.period.localeCompare(b.period) ||
          a.number - b.number,
      );
    const offset = (page - 1) * limit;
    const candidates = rows.slice(offset, offset + limit);
    const items = candidates.filter(({ url }) => !policy.blocked(url));
    const withheld = candidates.length - items.length;
    const coverageStart = periods.find(({ code }) => code === 'XX')?.start_date;
    const beforeCoverage =
      coverageStart && ((date_from && date_from < coverageStart) || (!date_from && date_to));
    const notices: string[] = [];
    if (input.limit > limit) notices.push('The requested limit was clamped to 100.');
    if (!rows.length)
      notices.push('No published sittings match the effective period and date window.');
    const has_more = offset + limit < rows.length;
    return {
      items,
      count: rows.length,
      page,
      limit,
      has_more,
      next_page: has_more ? page + 1 : null,
      filters: {
        chamber: chamber ?? null,
        period,
        date_from: date_from ?? null,
        date_to: date_to ?? null,
      },
      ...(result.lastSync ? { data_as_of: viennaTimestamp(result.lastSync) } : {}),
      withheld,
      ...(withheld ? { withheld_reason: 'delisted' as const } : {}),
      ...(beforeCoverage ? { coverage_start: coverageStart } : {}),
      notices,
      source: {
        url: `${ORIGIN}/Filter/api/filter/data/211`,
        credit: 'Parlament Österreich, CC BY 4.0 (normalized)',
      },
    };
  },
  format: formatRecord,
});
