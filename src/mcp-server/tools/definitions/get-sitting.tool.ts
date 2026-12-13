/** src/mcp-server/tools/definitions/get-sitting.tool.ts — read a sitting's agenda and speeches. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import { formatRecord } from '../../../services/parliament/common.js';
import { ORIGIN } from '../../../services/parliament/parliament-origin.js';
import {
  sittingPath,
  sittingPeriod,
} from '../../../services/parliament/proceedings/sitting-path.js';
import { projectSitting } from '../../../services/parliament/proceedings/sitting-record.js';
import { getSource } from '../../../services/parliament/source.js';

const chamberSchema = z.enum(['NR', 'BR']);
const nullableText = z.string().nullable();
const nullableNumber = z.number().nullable();
const agendaSchema = z
  .object({
    id: z.string().describe('Agenda selector comprising debate ID and part.'),
    debate_id: z.number().describe('Debate number in this sitting.'),
    part: z.number().describe('Debate part number in the sitting record.'),
    order: z.number().describe('One-based position in the published debate order.'),
    top: nullableText.describe('Official agenda item (Tagesordnungspunkt) label or range.'),
    kind: z.string().describe('Source debate type code.'),
    kind_label: nullableText.describe('Published debate type label.'),
    title: nullableText.describe('Licensed debate title, when available.'),
    start_local: nullableText.describe('Published local start time or timestamp.'),
    end_local: nullableText.describe('Published local end time.'),
    limit_minutes: nullableNumber.describe('Scheduled debate time limit in minutes, if set.'),
    relations: z
      .array(
        z
          .object({
            citation: nullableText.describe('Published citation, when available.'),
            label: z.string().describe('Licensed item label or safe citation.'),
            url: nullableText.describe('Official item URL if available and permitted.'),
          })
          .describe('Item considered in this debate.'),
      )
      .describe('Items considered together in this debate.'),
    speaker_count: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Number of published speaker turns in an agenda outline, when known.'),
    speakers: z
      .array(
        z
          .object({
            order: z.number().describe('Published speaker order within the debate.'),
            name: z.string().describe('Published speaker name and club abbreviation.'),
            club: nullableText.describe('Club abbreviation as published for this speaker.'),
            pad: nullableText.describe('Parliament person ID when supplied.'),
            kind: nullableText.describe('Published speech kind code.'),
            kind_label: nullableText.describe('Verified speech kind label.'),
            start_local: nullableText.describe('Published local time for the speech start.'),
            duration_seconds: nullableNumber.describe('Published speech duration in seconds.'),
            limit_minutes: nullableNumber.describe('Speaker’s allotted time in minutes, if set.'),
            protocol_url: nullableText.describe(
              'Matched HTML protocol for the speech, if available.',
            ),
            video_url: nullableText.describe(
              'Matched Mediathek link for the speech, if available.',
            ),
          })
          .describe('Speaker turn within the agenda item.'),
      )
      .optional()
      .describe('Speakers for the whole debate, including joint TOP ranges, in detail mode.'),
  })
  .describe('Debate in the sitting agenda.');

/** Read the history for a plenary sitting or an individual agenda item. */
export const getSitting = tool('atparl_get_sitting', {
  description:
    'Read an Austrian plenary sitting’s agenda and protocol links. Use an agenda item ID to get one debate with speakers, or set include_speakers to true for all speakers.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    url: blankAsUnset(z.string()).describe(
      'Official Parliament sitting URL or path from atparl_search_sittings. Omit chamber, number and period when using this.',
    ),
    chamber: blankAsUnset(chamberSchema).describe(
      'NR for Nationalrat or BR for Bundesrat when supplying a sitting number.',
    ),
    number: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Official sitting number. Requires chamber.'),
    period: blankAsUnset(
      z.union([
        z.string().describe('Roman legislative period code.'),
        z.number().int().describe('Arabic legislative period number.'),
      ]),
    ).describe('Legislative period, required with NR number lookup. Omit for BR number lookup.'),
    agenda_item: blankAsUnset(z.string()).describe(
      'Debate and part ID from this tool’s agenda, for example 6:1.',
    ),
    include_speakers: z
      .boolean()
      .optional()
      .describe('Include speaker turns. Defaults to true with agenda_item and false otherwise.'),
  }),
  output: z.object({
    id: z.string().describe('Canonical sitting identity.'),
    url: z.string().describe('Official sitting history URL.'),
    found: z.boolean().describe('Whether the sitting history was available.'),
    reason: z
      .enum(['not_found', 'delisted'])
      .optional()
      .describe('Reason the sitting history was unavailable.'),
    number: z
      .number()
      .optional()
      .describe('Official sitting number within its chamber and period.'),
    chamber: chamberSchema.optional().describe('Chamber that held the sitting.'),
    period: z.string().optional().describe('Concurrent legislative period.'),
    date: z.iso.date().optional().describe('Austrian calendar date the sitting began.'),
    citation: z.string().optional().describe('Official sitting citation.'),
    title: z.string().optional().describe('Official sitting title.'),
    documents: z
      .array(
        z
          .object({
            title: nullableText.describe('Published document group title, if available.'),
            links: z
              .array(
                z
                  .object({
                    url: z.string().describe('Licensed parliamentary document URL.'),
                    format: z.string().describe('File format as published.'),
                  })
                  .describe('One published document format.'),
              )
              .describe('Available formats for this document.'),
          })
          .describe('Agenda, protocol, or another published sitting document group.'),
      )
      .optional()
      .describe('Published document groups, without duplicate URLs.'),
    agenda: z
      .array(agendaSchema)
      .optional()
      .describe('Ordered debates, or the selected agenda item.'),
    press: z
      .array(
        z
          .object({
            title: nullableText.describe('Licensed press label when available.'),
            date: z.iso.date().nullable().describe('Publication date, if supplied.'),
            url: z.string().describe('Official parliamentary press link.'),
          })
          .describe('Press item linked to the sitting.'),
      )
      .optional()
      .describe('Related parliamentary press coverage.'),
    notices: z
      .array(z.string().describe('Speech protocol availability, alignment, or delisting notice.'))
      .optional()
      .describe('Known gaps or withheld links in the sitting history.'),
    withheld: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Delisted links withheld from this response under Parliament’s robots policy.'),
    withheld_reason: z
      .literal('delisted')
      .optional()
      .describe('Reason links were withheld from this response.'),
    source: z
      .object({
        url: z.string().describe('Official data source URL.'),
        credit: z.string().describe('Source credit and applicable reuse terms.'),
      })
      .describe('Parliament source attribution.'),
  }),
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The supplied URL or combination of identifiers is invalid.',
      recovery: 'Use a URL from atparl_search_sittings or supply chamber and number.',
    },
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The legislative period is unknown.',
      recovery: 'Use a period from atparl_list_reference and retry.',
      thrownBy: 'service',
    },
    {
      reason: 'unknown_agenda_item',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The agenda item is absent from the sitting.',
      recovery: 'Call without an agenda selector and use an agenda ID from the outline.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The Parliament history returned an incompatible response.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const {
      url: suppliedUrl,
      chamber,
      number,
      period,
      agenda_item,
      include_speakers = agenda_item !== undefined,
    } = input;
    if (
      suppliedUrl !== undefined
        ? chamber !== undefined || number !== undefined || period !== undefined
        : !chamber || !number || (chamber === 'NR') !== (period !== undefined)
    ) {
      throw ctx.fail(
        'invalid_identifier',
        'Use a sitting URL or a chamber and number. For Nationalrat number lookups, include the legislative period.',
      );
    }
    const identity = sittingPath(
      suppliedUrl ??
        (period === undefined
          ? `/gegenstand/BR/BRSITZ/${number}`
          : `/gegenstand/${sittingPeriod(period)}/NRSITZ/${number}`),
    );
    if (identity.chamber === 'NR') sittingPeriod(identity.period);
    const url = ORIGIN + identity.path;
    const source = { url, credit: 'Parlament Österreich, CC BY 4.0 (normalized)' };
    const parliament = getSource();
    const policy = await parliament.delistings(ctx.signal);
    if (policy.blocked(url))
      return { id: identity.id, url, source, found: false, reason: 'delisted' as const };
    const raw = await parliament.page(identity.path, ctx.signal);
    if (raw === null)
      return { id: identity.id, url, source, found: false, reason: 'not_found' as const };
    const sitting = projectSitting(raw, identity, policy, include_speakers, agenda_item);
    if (agenda_item !== undefined) {
      const selected = sitting.agenda.find(({ id }) => id === agenda_item);
      if (!selected) throw ctx.fail('unknown_agenda_item');
      return { ...sitting, url, source, found: true, agenda: [selected] };
    }
    return { ...sitting, url, source, found: true };
  },
  format: formatRecord,
});
