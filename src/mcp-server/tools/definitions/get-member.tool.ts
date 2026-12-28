/** Read the licensed fields of an Austrian Parliament person record by PAD. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import { formatRecord } from '../../../services/parliament/common.js';
import { getMemberRecord } from '../../../services/parliament/members/get-member-record.js';
import {
  biographySchema,
  committeeRole,
  memberFunctionSchema,
  memberSourceSchema,
  padSchema,
  speechesSchema,
  speechPaginationInput,
} from '../../../services/parliament/members/member-schemas.js';
import { resolvePageLimit } from '../../../services/parliament/page-limit.js';
import { sittingPeriod } from '../../../services/parliament/proceedings/sitting-path.js';

/** Look up a member, including optional paginated plenary speech references. */
export const getMember = tool('atparl_get_member', {
  description:
    'Read an Austrian parliamentary member’s public mandate and function history and biography by PAD. Optionally include committee roles or paginated plenary speech links filterable by legislative period.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    pad: padSchema,
    include_committees: z
      .boolean()
      .default(false)
      .describe(
        'Include all recorded committee roles since the XX. GP, independent of speech filters.',
      ),
    include_speeches: z
      .boolean()
      .default(false)
      .describe('Include the Parliament website’s plenary speech index for this member'),
    period: blankAsUnset(
      z.union([
        z.string().describe('Roman legislative period code.'),
        z.number().int().positive().describe('Arabic legislative period number.'),
      ]),
    ).describe(
      'Concurrent Nationalrat legislative period (Roman code or Arabic number) to filter plenary speeches when include_speeches is true. Matches both Nationalrat and Bundesrat speeches from that period.',
    ),
    ...speechPaginationInput,
  }),
  output: z.object({
    found: z.boolean().describe('Whether the public person record is available'),
    pad: padSchema,
    reason: z
      .enum(['not_found', 'delisted'])
      .optional()
      .describe('Why an unavailable person record was withheld'),
    url: z.string().optional().describe('Official person record URL'),
    name: z.string().optional().describe('Official member name'),
    active: z
      .boolean()
      .nullable()
      .optional()
      .describe('Whether Parliament marks the member active'),
    mandates: z
      .array(memberFunctionSchema)
      .optional()
      .describe('Public mandate and function history'),
    biography: biographySchema
      .optional()
      .describe('Published birth, occupation, career and education details'),
    committees: z
      .array(committeeRole)
      .optional()
      .describe('Committee history when requested for an available member'),
    committee_source: memberSourceSchema
      .optional()
      .describe('Committee membership register and licence'),
    committee_notices: z
      .array(z.string().describe('Coverage notice'))
      .optional()
      .describe('Limitations of the committee history'),
    speeches: speechesSchema
      .optional()
      .describe(
        'Page from the Parliament website’s speech index, present when requested for an available member.',
      ),
    has_more: z.boolean().optional().describe('Whether another speech page is available'),
    source: memberSourceSchema.optional().describe('Person record source and licence'),
  }),
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Speech options were supplied without requesting speeches, or the period is invalid.',
      recovery:
        'Call atparl_list_reference with topic periods to list valid Nationalrat legislative period codes.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The person record, committee register or speech index returned an incompatible response.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    if (
      !input.include_speeches &&
      (input.page !== undefined || input.limit !== undefined || input.period !== undefined)
    ) {
      throw ctx.fail(
        'invalid_filter',
        'page, limit, and period require include_speeches to be true.',
        {
          recovery: {
            hint: 'Set include_speeches to true or omit page, limit, and period.',
          },
        },
      );
    }
    const period = input.period !== undefined ? sittingPeriod(input.period) : undefined;
    const resolvedLimit = input.include_speeches
      ? resolvePageLimit('atparl_get_member', input.limit ?? 25, ctx.log)
      : undefined;
    const result = await getMemberRecord(
      input.pad,
      resolvedLimit
        ? {
            page: input.page ?? 1,
            limit: resolvedLimit.limit,
            ...(period !== undefined ? { period } : {}),
          }
        : null,
      input.include_committees,
      input.include_committees
        ? AbortSignal.any([ctx.signal, AbortSignal.timeout(50_000)])
        : ctx.signal,
    );
    if (result.found && result.speeches && resolvedLimit?.notice) {
      result.speeches.notices.unshift(resolvedLimit.notice);
    }
    return result;
  },
  format: formatRecord,
});
