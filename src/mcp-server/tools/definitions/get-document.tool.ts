/** src/mcp-server/tools/definitions/get-document.tool.ts — read eligible parliamentary free works. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import { formatRecord } from '../../../services/parliament/common.js';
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
    'Read eligible Austrian parliamentary HTML documents as Markdown or confirm that a PDF exists. For long documents, choose a section from the returned outline or use a Randnummer (RN), speech (#RU_ / #R_), or stage protocol (#TEXTOBJ_ / #Seite_) anchor to read a plenary protocol section.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    url: z
      .string()
      .describe(
        'Official Parliament document URL or /dokument/ path from another tool. An HTML plenary protocol may include an RN anchor (such as #130), a speech anchor (such as #RU_315527 or #R_315541_3), or a stage protocol anchor (such as #TEXTOBJ_305488 or #Seite_0071.html).',
      ),
    section: blankAsUnset(z.string()).describe(
      'Section ID from outline or next_section (such as rn-130, ru-315527, textobj-305488, seite-0071, or section-1). If url has a protocol anchor, the supplied section must match it.',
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
      .describe('Ordered section selectors for a body over 40,000 bytes.'),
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
    const selected = input.section ?? anchorSection;
    if (!selected && size_bytes <= DOCUMENT_MAX_BYTES)
      return { url, source: markdownSource, found: true, markdown, size_bytes };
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
    ctx.enrich.notice(
      `The Markdown body exceeds ${DOCUMENT_MAX_BYTES} UTF-8 bytes. Use a section ID from the outline to read it in parts.`,
    );
    return {
      url,
      source,
      found: true,
      size_bytes,
      outline: sections.map(({ markdown: _, ...entry }) => entry),
    };
  },
  format: formatRecord,
});
