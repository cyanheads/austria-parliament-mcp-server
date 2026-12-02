/** Read the licensed fields of an Austrian Parliament person record by PAD. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { formatRecord } from '../../../services/parliament/common.js';
import { getMemberRecord } from '../../../services/parliament/members/get-member-record.js';
import {
  biographySchema,
  memberFunctionSchema,
  memberSourceSchema,
  padSchema,
  paginationInput,
  speechesSchema,
} from '../../../services/parliament/members/member-schemas.js';

/** Look up a member, including optional paginated plenary speech references. */
export const getMember = tool('atparl_get_member', {
  description:
    'Read an Austrian parliamentary member’s public mandate and function history and biography by PAD, with optional paginated plenary speech links.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    pad: padSchema,
    include_speeches: z
      .boolean()
      .default(false)
      .describe('Include the Parliament website’s plenary speech index for this member'),
    page: paginationInput.page
      .removeDefault()
      .optional()
      .describe('One-based speech page, defaults to 1 when speeches are included'),
    limit: paginationInput.limit
      .removeDefault()
      .optional()
      .describe(
        'Candidate speech entries per page when include_speeches is true. Defaults to 25, with a maximum effective size of 100 and a notice when reduced.',
      ),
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
      when: 'Speech pagination was supplied without requesting speeches.',
      recovery: 'Set include_speeches to true or omit page and limit.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The person record or speech index returned an incompatible response.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  handler(input, ctx) {
    if (!input.include_speeches && (input.page !== undefined || input.limit !== undefined)) {
      throw ctx.fail('invalid_filter', 'page and limit require include_speeches to be true.');
    }
    return getMemberRecord(
      input.pad,
      input.include_speeches ? { page: input.page ?? 1, limit: input.limit ?? 25 } : null,
      ctx.signal,
    );
  },
  format: (result) => formatRecord(result),
});
