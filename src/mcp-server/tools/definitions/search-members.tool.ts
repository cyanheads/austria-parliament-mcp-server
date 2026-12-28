/** Search the Austrian Parliament member register by name or mandate. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { formatRecord } from '../../../services/parliament/common.js';
import {
  chamberSchema,
  memberPaginationInput,
  memberSourceSchema,
  memberSummarySchema,
  paginationOutput,
} from '../../../services/parliament/members/member-schemas.js';
import {
  memberFilters,
  searchMemberRecords,
} from '../../../services/parliament/members/search-member-records.js';

/** Find Austrian Nationalrat, Bundesrat and historical assembly members. */
export const searchMembers = tool('atparl_search_members', {
  description:
    'Find Austrian parliamentary members by name, mandate or committee. Use sitting_on for a dated roster or period all with a name for the full Nationalrat or Bundesrat register. Pass a returned PAD to atparl_get_member for biography, committee history or plenary speech links.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({ ...memberFilters, ...memberPaginationInput }),
  output: z.object({
    ...paginationOutput,
    has_more: z.boolean().describe('Whether another candidate page is available'),
    items: z.array(memberSummarySchema).describe('Matching parliamentary members'),
    filters: z
      .object({
        ...memberFilters,
        chamber: chamberSchema,
        period: z.string().describe('Effective period code, Bundesrat era code, or all'),
      })
      .describe('Effective roster filters'),
    source: memberSourceSchema.describe('Member index source and licence'),
    committee_source: memberSourceSchema
      .optional()
      .describe('Committee membership register and licence for committee searches'),
  }),
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An unsupported or incompatible member filter was provided.',
      recovery: 'Use exact member values and compatible periods from atparl_list_reference.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The member or committee index returned an incompatible response.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  handler: (input, ctx) =>
    searchMemberRecords(
      input,
      input.committee ? AbortSignal.any([ctx.signal, AbortSignal.timeout(50_000)]) : ctx.signal,
      ctx.log,
    ),
  format: formatRecord,
});
