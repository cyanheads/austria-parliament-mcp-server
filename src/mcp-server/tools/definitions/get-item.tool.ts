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
    'Read Austrian item stages, club votes, debates, documents and gazette references. Stages show speech counts where available. Set include_speeches: true for full turns. Reports and treaties carry factual metadata under website terms. Written questions expose procedural metadata only. Use answers for all written replies and stages for oral replies. Official item links outside coverage return unsupported_family.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    id: blankAsUnset(z.string().trim().min(1)).describe(
      'Item ID from atparl_search_items, such as XXVIII/I/203. Recognized families accept case variants. Supply exactly one of id, url or citation.',
    ),
    url: blankAsUnset(z.string().trim().min(1)).describe(
      'Official item URL from atparl_search_items or a /gegenstand/ path.',
    ),
    citation: blankAsUnset(z.string().trim().min(1)).describe(
      'Case-insensitive citation such as 203 d.B., 438/A(E)-BR/2026, III-100 d.B. or III-928-BR/2026 d.B. Also accepts dB, d. B., der Beilagen, ErläutRV 2238 BlgNR 27. GP and 11416 BlgBR.',
    ),
    period: blankAsUnset(
      z.union([
        z.string().trim().min(1).describe('Roman period code or digit string.'),
        z.number().int().positive().describe('Arabic legislative period number.'),
      ]),
    ).describe(
      'Required for Nationalrat citations. Only numbered Beilagen citations can supply the period inline, as in 2238 d.B. (XXVII. GP). If you supply both, they must match. Omit for Bundesrat citations, item IDs and URLs.',
    ),
    fields: z
      .array(itemHistoryField)
      .min(1)
      .optional()
      .describe(
        'Return only these history fields alongside item identity and attribution, such as ["gazette", "votes"]. Omit to return all history sections.',
      ),
    include_speeches: z
      .boolean()
      .optional()
      .describe(
        'Include the full speaker turns and links instead of counts when returning stages.',
      ),
  }),
  output: itemHistoryOutput,
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The item selector is malformed or ambiguous',
      recovery:
        'Supply one item ID, Parliament URL or recognized citation. For 3000/J, 13/BI or III-100 d.B., pass period separately.',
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
      when: 'The requested item is a written answer',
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
  async handler({ fields, include_speeches = false, ...selector }, ctx) {
    const result = await getItemHistory(selector, include_speeches, ctx.signal);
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
