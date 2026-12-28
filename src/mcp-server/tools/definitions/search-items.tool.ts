/** Search Austria's parliamentary item index. */
import { tool } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { formatRecord } from '../../../services/parliament/common.js';
import {
  itemSearchInput,
  itemSearchOutput,
  searchItemIndex,
} from '../../../services/parliament/items/item-search.js';

export const searchItems = tool('atparl_search_items', {
  description:
    'Find Austrian parliamentary items in either chamber, newest entered first, by family, filing date, procedural status, topic, title, person or club. Select report or treaty explicitly to search under website terms. Use citizens_initiative for Bürgerinitiativen. Written questions expose procedural metadata only. Outcomes reflect the index alone. Pass a returned ID to atparl_get_item for history, passed deadlines and answer dates.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: itemSearchInput,
  output: itemSearchOutput,
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A filter or combination is unsupported',
      recovery: 'Use atparl_list_reference to find valid filters and values.',
      thrownBy: 'service',
    },
    {
      reason: 'scope_too_broad',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Title matching exceeds 7,000 candidates',
      recovery: 'Narrow the search by type, date or topic and retry.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'Parliament returned an incompatible item index',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  handler: (input, ctx) => searchItemIndex(input, ctx.signal, ctx.log),
  format: formatRecord,
});
