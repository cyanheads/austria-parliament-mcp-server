/** Read a licensed parliamentary history or identify a reference-only item. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import { formatRecord } from '../../../services/parliament/common.js';
import { getItemHistory } from '../../../services/parliament/items/item-history.js';
import {
  itemHistoryField,
  itemHistoryOutput,
} from '../../../services/parliament/items/item-history-schema.js';

export const getItem = tool('atparl_get_item', {
  description:
    'Read an Austrian parliamentary history with stages, club votes, debates, documents and gazette references. Written questions expose procedural metadata.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    id: blankAsUnset(z.string().trim().min(1)).describe(
      'Item ID from atparl_search_items, such as XXVIII/I/203. Supply exactly one of id, url or citation.',
    ),
    url: blankAsUnset(z.string().trim().min(1)).describe(
      'Official item URL from atparl_search_items or a /gegenstand/ path.',
    ),
    citation: blankAsUnset(z.string().trim().min(1)).describe(
      'Official citation such as 203 d.B., 438/A(E)-BR/2026 or 11711/BR d.B.',
    ),
    period: blankAsUnset(
      z.union([
        z.string().trim().min(1).describe('Roman period code or digit string.'),
        z.number().int().positive().describe('Arabic legislative period number.'),
      ]),
    ).describe(
      'Required with a Nationalrat citation. Omit for Bundesrat citations, item IDs and URLs.',
    ),
    fields: z
      .array(itemHistoryField)
      .min(1)
      .optional()
      .describe(
        'Return only these history fields alongside item identity and attribution, such as ["gazette", "votes"]. Omit for the full history.',
      ),
  }),
  output: itemHistoryOutput,
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The item selector is malformed or ambiguous',
      recovery: 'Supply one item ID, Parliament URL or recognized citation.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The citation period is unknown',
      recovery: 'Check atparl_list_reference for the Nationalrat period.',
      thrownBy: 'service',
    },
    {
      reason: 'not_licensed',
      code: JsonRpcErrorCode.Forbidden,
      when: 'The requested family is outside licensed item content',
      recovery: 'Read the written question history for procedural answer metadata.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'Parliament returned an incompatible history',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler({ fields, ...selector }, ctx) {
    const result = await getItemHistory(selector, ctx.signal);
    if (fields) {
      const selected = new Set(fields);
      for (const field of itemHistoryField.options) {
        if (!selected.has(field)) delete result[field];
      }
    }
    return result;
  },
  format: formatRecord,
});
