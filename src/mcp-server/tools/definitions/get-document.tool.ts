/** src/mcp-server/tools/definitions/get-document.tool.ts — read eligible parliamentary free works. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import { fold, formatRecord } from '../../../services/parliament/common.js';
import { PAGE_LIMITS, resolvePageLimit } from '../../../services/parliament/page-limit.js';
import { ORIGIN } from '../../../services/parliament/parliament-origin.js';
import {
  DOCUMENT_MAX_BYTES,
  documentSections,
  markdownSize,
  readDocument,
  selectDocumentSection,
} from '../../../services/parliament/proceedings/document-markdown.js';
import { documentPath } from '../../../services/parliament/proceedings/document-path.js';
import { getSource } from '../../../services/parliament/source.js';

const sectionSchema = z
  .object({
    id: z.string().describe('Section selector for atparl_get_document.'),
    label: z.string().describe('Heading, RN, speech, stage protocol anchor, or positional label.'),
    rn: z
      .string()
      .nullable()
      .describe(
        'Randnummer identifier when the section begins at an RN protocol anchor, or null otherwise.',
      ),
    url: z
      .string()
      .describe('Document URL, including the source anchor for an anchored protocol section.'),
    size_bytes: z
      .number()
      .int()
      .nonnegative()
      .describe('Markdown size of this section in UTF-8 bytes.'),
  })
  .describe('Navigable document section.');

/** Read an eligible document, or return navigable section selectors for a long body. */
export const getDocument = tool('atparl_get_document', {
  description:
    'Read eligible Austrian parliamentary HTML documents as Markdown or confirm that a PDF exists. For long documents, filter and page the outline, then read a section by ID. Plenary protocols also accept Randnummer (RN), speech (#RU_ / #R_), and stage (#TOP_ / #TEXTOBJ_ / #Seite_) anchors.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    url: z
      .string()
      .describe(
        'Official Parliament document URL or /dokument/ path from another tool. An HTML plenary protocol may include an RN anchor (such as #130), a speech anchor (such as #RU_315527 or #R_315541_3), or a stage protocol anchor (such as #TEXTOBJ_305488 or #Seite_0071.html).',
      ),
    section: blankAsUnset(z.string()).describe(
      'Section ID from outline or next_section (such as rn-130, ru-315527, top-327316, textobj-305488, seite-0071, or section-1). If url has a protocol anchor, the supplied section must match it. Omit all outline options when reading a section.',
    ),
    outline_contains: blankAsUnset(z.string().trim().min(1)).describe(
      'Literal substring of the displayed outline label, ignoring case and accents. Use only without section or a protocol anchor.',
    ),
    outline_page: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('One-based page of matching outline entries, default 1.'),
    outline_limit: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Outline entries per page, default and maximum 100. Larger requests are reduced with a notice by default.',
      ),
  }),
  output: z.object({
    url: z.string().describe('Canonical document URL without a selector.'),
    found: z
      .boolean()
      .describe('Whether the document exists and is eligible, including PDF-only documents.'),
    reason: z
      .enum(['not_found', 'delisted', 'format_unavailable'])
      .optional()
      .describe('Why Markdown is unavailable. format_unavailable means the source is PDF-only.'),
    source: z
      .object({
        url: z.string().describe('Official source of the parliamentary document.'),
        credit: z.string().describe('Source credit and applicable reuse terms.'),
      })
      .describe('Parliament source attribution.'),
    size_bytes: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Full converted body size in UTF-8 bytes.'),
    markdown: z.string().optional().describe('Complete Markdown body or selected section.'),
    outline: z
      .array(sectionSchema)
      .optional()
      .describe('Page of ordered section selectors for a body over 40,000 bytes.'),
    outline_count: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Number of matching outline entries before paging.'),
    outline_next_page: z
      .number()
      .int()
      .positive()
      .nullable()
      .optional()
      .describe('Next outline_page with the same filter and limit, or null at the end.'),
    has_more: z
      .boolean()
      .optional()
      .describe('Whether another page of matching outline entries follows.'),
    section: sectionSchema.optional().describe('Details of the selected section.'),
    next_section: z
      .string()
      .nullable()
      .optional()
      .describe('Selector for the following section, or null at the end.'),
  }),
  enrichment: { notice: z.string().optional().describe('How to read an outlined document.') },
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The outline filter has no searchable text or the strict outline limit was exceeded.',
      recovery: 'Supply a nonempty label fragment and use outline_limit of 100 or less.',
    },
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The URL is malformed or selectors disagree.',
      recovery: 'Use an official document URL and at most one selector.',
    },
    {
      reason: 'not_licensed',
      code: JsonRpcErrorCode.Forbidden,
      when: 'The requested document family or variant is excluded, including committee agendas available on Parliament’s website.',
      recovery: 'Use item metadata or choose an eligible parliamentary document.',
      thrownBy: 'service',
    },
    {
      reason: 'unknown_section',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The section or protocol anchor selector is absent.',
      recovery: 'Call without a selector and use an ID from the outline.',
    },
    {
      reason: 'upstream_contract',
      code: JsonRpcErrorCode.SerializationError,
      when: 'The Parliament document returned an incompatible response.',
      recovery: 'Retry once and retain the request ID if the error persists.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { path, anchorSection } = documentPath(input.url);
    if (anchorSection && input.section !== undefined && input.section !== anchorSection) {
      throw ctx.fail(
        'invalid_identifier',
        'The protocol anchor and section ID must select the same section.',
      );
    }
    const selected = input.section ?? anchorSection;
    const outlineRequested =
      input.outline_contains !== undefined ||
      input.outline_page !== undefined ||
      input.outline_limit !== undefined;
    if (selected && outlineRequested)
      throw ctx.fail(
        'invalid_identifier',
        'Omit outline options when reading a section or protocol anchor.',
      );
    const term = input.outline_contains === undefined ? undefined : fold(input.outline_contains);
    if (term === '') throw ctx.fail('invalid_filter', 'The outline filter has no searchable text.');
    const { limit, notice } = resolvePageLimit(
      'atparl_get_document',
      input.outline_limit ?? PAGE_LIMITS.atparl_get_document,
      ctx.log,
    );
    const url = ORIGIN + path;
    const source = {
      url,
      credit: 'Parlament Österreich, parliamentary free work',
    };
    const parliament = getSource();
    const policy = await parliament.delistings(ctx.signal);
    if (policy.blocked(url)) return { url, source, found: false, reason: 'delisted' as const };
    const raw = await parliament.document(path, ctx.signal).catch((error: unknown) => {
      if (
        error instanceof McpError &&
        error.code === JsonRpcErrorCode.Forbidden &&
        error.data?.reason === 'delisted'
      )
        return 'delisted' as const;
      throw error;
    });
    if (raw === 'delisted') return { url, source, found: false, reason: 'delisted' as const };
    if (!raw) return { url, source, found: false, reason: 'not_found' as const };
    if (raw.kind === 'pdf')
      return { url, source, found: true, reason: 'format_unavailable' as const };

    const blocks = readDocument(raw.html, url, policy);
    const markdown = blocks.map(({ text }) => text).join('\n\n');
    const size_bytes = markdownSize(markdown);
    const markdownSource = { url, credit: `${source.credit} (converted to Markdown)` };
    if (!selected && size_bytes <= DOCUMENT_MAX_BYTES) {
      if (outlineRequested)
        ctx.enrich.notice(
          'Outline options were ignored because the full document fits in this response.',
        );
      return { url, source: markdownSource, found: true, markdown, size_bytes };
    }
    if (selected) {
      const match = selectDocumentSection(blocks, url, selected);
      if (!match) throw ctx.fail('unknown_section');
      const { markdown: sectionMarkdown, ...entry } = match.section;
      return {
        url,
        source: markdownSource,
        found: true,
        size_bytes,
        markdown: sectionMarkdown,
        section: entry,
        next_section: match.next_section,
      };
    }
    const sections = documentSections(blocks, url);
    const matches = term ? sections.filter(({ label }) => fold(label).includes(term)) : sections;
    const page = input.outline_page ?? 1;
    const offset = (page - 1) * limit;
    const next = offset + limit < matches.length ? page + 1 : null;
    const guidance = !matches.length
      ? 'No outline labels match. Omit outline_contains to browse the full outline.'
      : offset >= matches.length
        ? 'This outline page is beyond the end of the matches. Start at outline_page 1.'
        : `The Markdown body exceeds ${DOCUMENT_MAX_BYTES} UTF-8 bytes. Use a section ID from the outline to read it in parts. Omit outline options for that read.`;
    const continuation = next
      ? ` To continue the outline, set outline_page to ${next} and outline_limit to ${limit} with the same filter.`
      : '';
    ctx.enrich.notice(`${notice ? `${notice} ` : ''}${guidance}${continuation}`);
    return {
      url,
      source,
      found: true,
      size_bytes,
      outline_count: matches.length,
      outline_next_page: next,
      has_more: next !== null,
      outline: matches.slice(offset, offset + limit).map(({ markdown: _, ...entry }) => entry),
    };
  },
  format: formatRecord,
});
