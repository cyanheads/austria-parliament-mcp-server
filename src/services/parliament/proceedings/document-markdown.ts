/** src/services/parliament/proceedings/document-markdown.ts — convert and index licensed document blocks. */
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { type Cheerio, load } from 'cheerio';
import { upstreamContract } from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { containsRestrictedLabel, restrictedTarget } from '../restricted-record.js';
import type { Delistings } from '../source.js';
import { isLicensedDocumentPath } from './document-path.js';
import { renderDocumentTable } from './document-table.js';

/** UTF-8 threshold for an outline and target for sections. An indivisible formatted block may exceed it. */
export const DOCUMENT_MAX_BYTES = 40_000;
const encoder = new TextEncoder();

/** Measure Markdown using the same encoding as the wire response. */
export function markdownSize(value: string): number {
  return encoder.encode(value).length;
}

function safeHref(href: string, url: string, policy: Delistings) {
  const target = URL.parse(href, url);
  if (
    !target ||
    (target.protocol !== 'http:' && target.protocol !== 'https:') ||
    target.username ||
    target.password ||
    policy.blocked(target.href)
  )
    return null;
  if (
    target.origin === ORIGIN &&
    target.pathname.startsWith('/dokument/') &&
    !isLicensedDocumentPath(target.pathname)
  ) {
    return null;
  }
  return target.href;
}

const headingSelector = 'h1,h2,h3,h4,h5,h6,p[class*="Überschrift"]';
const restrictedBlock = 'p,li,tr,dt,dd,h1,h2,h3,h4,h5,h6,caption,figcaption,pre';
const ruAnchorPattern = /^RU_(\d+)$/u;
const rAnchorPattern = /^R_(\d+)_\d+$/u;
const inlineAnchorTag = /^(?:a|span|b|em|i|strong|small|sub|sup|u|mark|abbr|cite|code|s)$/u;

type InlineMode = 'block' | 'cell' | 'heading';

interface MarkdownBlock {
  label?: string | undefined;
  plainText?: string | undefined;
  rn?: string | undefined;
  ru?: string | undefined;
  text: string;
}

type AnyNode = ReturnType<Cheerio<never>['contents']>[number];

/** Convert document HTML and yield safe, ordered Markdown blocks and navigation boundaries. */
export function readDocument(html: string, url: string, policy: Delistings): MarkdownBlock[] {
  const $ = load(html);
  $(
    'script,style,template,noscript,iframe,object,embed,form,button,input,select,textarea,nav,header,footer,aside,[role="navigation"],[hidden],[aria-hidden="true"],.impressum,.impressum_layout,.page-break,.inhaltsverzeichnis-verweis',
  ).remove();
  $('[style]')
    .filter((_, node) =>
      /(?:display\s*:\s*none|visibility\s*:\s*hidden)/iu.test($(node).attr('style') ?? ''),
    )
    .each((_, node) => {
      const element = $(node);
      const anchors = element.is('a[name]')
        ? [element.attr('name')]
        : element
            .find('a[name]')
            .toArray()
            .map((child) => $(child).attr('name'));
      const speeches = [
        ...new Set(
          anchors.filter((name): name is string => Boolean(name && ruAnchorPattern.test(name))),
        ),
      ];
      if (speeches.length) {
        element.replaceWith(speeches.map((name) => `<a name="${name}"></a>`).join(''));
      } else {
        element.remove();
      }
    });
  $('[id],[class]')
    .filter((_, node) => {
      const values = [$(node).attr('id'), $(node).attr('class')].join(' ');
      return /\b(?:written[-_ ]?(?:question|answer)|question[-_ ](?:document|subject|title|text|body)|anfrage[-_ ]?(?:text|dokument|beilage)|attached[-_ ]question)\b/iu.test(
        values,
      );
    })
    .remove();
  $('a[href]').each((_index, node) => {
    const anchor = $(node);
    const href = anchor.attr('href') ?? '';
    if (!restrictedTarget(href, url)) return;
    // These blocks can repeat the hidden subject in prose outside the link itself.
    const block = anchor.closest(restrictedBlock);
    if (block.length) block.remove();
    else {
      const container = anchor.closest('div,section,article');
      if (container.length) container.remove();
      else anchor.remove();
    }
  });
  $(restrictedBlock)
    .filter((_, node) => containsRestrictedLabel($(node).text()))
    .remove();

  const ruLabels = new Map<string, string>();
  const speechAnchorNodes = new Map<AnyNode, string>();
  $('a[name]').each((_, node) => {
    const name = $(node).attr('name') ?? '';
    const ruMatch = ruAnchorPattern.exec(name);
    const rMatch = ruMatch ? null : rAnchorPattern.exec(name);
    const id = ruMatch?.[1] ?? rMatch?.[1];
    if (!id) return;
    if (rMatch?.[1] && !ruLabels.has(id)) {
      const text = $(node).parent().text().replace(/\s+/gu, ' ').trim();
      const colon = text.indexOf(':');
      if (colon > 0 && colon <= 250) {
        const candidate = text.slice(0, colon).trim();
        if (candidate && !containsRestrictedLabel(candidate)) ruLabels.set(id, candidate);
      }
    }
    let current = $(node);
    while (current.length) {
      const tag = current.prop('tagName')?.toLowerCase();
      if (!tag || !inlineAnchorTag.test(tag)) break;
      const raw = current[0];
      if (raw && !speechAnchorNodes.has(raw)) speechAnchorNodes.set(raw, id);
      current = current.parent();
    }
  });

  function inline(node: AnyNode, mode: InlineMode = 'block'): string {
    if (node.type === 'text') {
      const text = node.data.replace(/\s+/gu, ' ');
      const trimmed = text.trim();
      if (!trimmed) return text;
      return (
        (text.startsWith(' ') ? ' ' : '') +
        escapeMarkdownInline(trimmed) +
        (text.endsWith(' ') ? ' ' : '')
      );
    }
    const element = $(node);
    const name = element.prop('tagName')?.toLowerCase();
    if (!name) return '';
    if (name === 'br') return mode === 'cell' ? '<br>' : mode === 'heading' ? ' ' : '  \n';
    const inCell = mode === 'cell';
    if (inCell && name === 'table') return renderDocumentTable($, element, cellText, true);
    const children = renderInline(element.contents().toArray(), mode);
    if (name === 'a') {
      const href = element.attr('href');
      const link = href ? safeHref(href, url, policy) : null;
      if (!link) return children;
      if (inCell) {
        const label = children.trim() || escapeMarkdownInline(link);
        return markdownLink('', link)
          .replaceAll('|', '\\|')
          .replace(/^\[\]/u, () => `[${label}]`);
      }
      let linkText: string;
      if (mode === 'heading' && element.find('br').length) {
        const copy = element.clone();
        copy.find('br').replaceWith(' ');
        linkText = copy.text();
      } else {
        linkText = element.text();
      }
      return markdownLink(linkText.replace(/\s+/gu, ' ').trim() || link, link);
    }
    const trimmed = children.trim();
    if (!trimmed) return children;
    const formatted =
      name === 'strong' || name === 'b'
        ? `**${trimmed}**`
        : name === 'em' || name === 'i'
          ? `*${trimmed}*`
          : null;
    if (inCell && /^(?:p|div|li|pre|dt|dd|h[1-6])$/u.test(name)) return `${trimmed}\n`;
    return formatted ? children.replace(trimmed, () => formatted) : children;
  }

  function renderInline(nodes: AnyNode[], mode: InlineMode = 'block'): string {
    return nodes.map((node) => inline(node, mode)).join('');
  }

  function cellText(cell: Cheerio<AnyNode>) {
    return renderInline(cell.contents().toArray(), 'cell')
      .trim()
      .replace(/ *\n */gu, '<br>');
  }

  const blocks: MarkdownBlock[] = [];
  const seenRu = new Set<string>();
  let pendingRu: { id: string; label: string } | null = null;

  function flushPendingRu() {
    if (!pendingRu) return;
    const { id, label } = pendingRu;
    pendingRu = null;
    blocks.push({ text: escapeMarkdownInline(label), label, ru: id });
  }

  function markRu(id: string) {
    if (seenRu.has(id)) return;
    flushPendingRu();
    seenRu.add(id);
    pendingRu = { id, label: ruLabels.get(id) ?? `RU_${id}` };
  }

  function add(text: string, navigation?: { label?: string; plainText?: string; rn?: string }) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (navigation?.rn) {
      flushPendingRu();
      blocks.push({ text: trimmed, ...navigation });
      return;
    }
    if (pendingRu) {
      const { id, label } = pendingRu;
      pendingRu = null;
      blocks.push({
        text: trimmed,
        plainText: navigation?.plainText,
        label,
        ru: id,
      });
      return;
    }
    blocks.push({ text: trimmed, ...navigation });
  }

  function emitInlineSegment(segment: AnyNode[]) {
    if (!segment.length) return;
    if (segment.every((node) => node.type === 'text')) {
      const plainText = segment
        .map((node) => node.data)
        .join('')
        .replace(/\s+/gu, ' ')
        .trim();
      if (plainText && !containsRestrictedLabel(plainText))
        add(escapeMarkdownInline(plainText), { plainText });
      return;
    }
    add(renderInline(segment));
  }

  function addInline(nodes: AnyNode[]) {
    if (!nodes.length) return;
    if (containsRestrictedLabel(nodes.map((node) => $(node).text()).join(''))) return;
    let segment: AnyNode[] = [];
    for (const node of nodes) {
      const anchorId = speechAnchorNodes.get(node);
      if (anchorId && !seenRu.has(anchorId)) {
        emitInlineSegment(segment);
        segment = [];
        markRu(anchorId);
      }
      segment.push(node);
    }
    emitInlineSegment(segment);
  }

  function walk(parent: Cheerio<AnyNode>) {
    let pending: AnyNode[] = [];
    for (const node of parent.contents()) {
      const element = $(node);
      const name = element.prop('tagName')?.toLowerCase();
      if (!name || name === 'br' || inlineAnchorTag.test(name)) {
        pending.push(node);
        continue;
      }
      addInline(pending);
      pending = [];
      const id = element.attr('id');
      const rn = element.is('p.randnummer') && id && /^\d+(?:\.\d+)?$/u.test(id) ? id : undefined;
      if (rn) {
        const title = element.attr('title')?.trim();
        const label = title && !containsRestrictedLabel(title) ? `RN/${rn} ${title}` : `RN/${rn}`;
        add(`### ${escapeMarkdownInline(label)}`, { label, rn });
      } else if (element.is(headingSelector)) {
        const heading = element.clone();
        heading.find('br').replaceWith(' ');
        const label = heading.text().replace(/\s+/gu, ' ').trim();
        const level = /^h[1-6]$/u.test(name) ? Number(name[1]) : 2;
        const rendered = renderInline(element.contents().toArray(), 'heading')
          .replace(/\s+/gu, ' ')
          .trim();
        if (label && rendered) add(`${'#'.repeat(level)} ${rendered}`, { label });
      } else if (name === 'hr') {
        add('---');
      } else if (name === 'p' || name === 'dt' || name === 'dd' || name === 'figcaption') {
        addInline(element.contents().toArray());
      } else if (name === 'li') {
        const children = element
          .contents()
          .toArray()
          .filter((child) => !$(child).is('ul,ol'));
        const own = renderInline(children).trim();
        add(own ? `${element.parent().is('ol') ? '1.' : '-'} ${own}` : '');
        element.children('ul,ol').each((_, list) => walk($(list)));
      } else if (name === 'table') {
        add(renderDocumentTable($, element, cellText, false));
      } else if (name === 'pre') {
        const plain = element.text();
        const fence = '`'.repeat(
          Math.max(3, ...(plain.match(/`+/gu) ?? []).map((ticks) => ticks.length + 1)),
        );
        add(`${fence}\n${plain}\n${fence}`);
      } else {
        walk(element);
      }
    }
    addInline(pending);
  }
  walk($('body'));
  flushPendingRu();
  if (!blocks.length) upstreamContract('Parliament returned no readable document body.');
  return blocks;
}

interface Section {
  id: string;
  label: string;
  markdown: string;
  rn: string | null;
  size_bytes: number;
  url: string;
}

function* escapedChunks(plainText: string): Generator<string> {
  const escaped = escapeMarkdownInline(plainText);
  if (markdownSize(escaped) <= DOCUMENT_MAX_BYTES) {
    yield escaped;
    return;
  }
  const characters = Array.from(plainText);
  const middle = Math.floor(characters.length / 2);
  yield* escapedChunks(characters.slice(0, middle).join(''));
  yield* escapedChunks(characters.slice(middle).join(''));
}

/** Build navigable sections. Split only source text, leaving Markdown syntax and anchors intact. */
export function documentSections(blocks: MarkdownBlock[], url: string): Section[] {
  const sections: Section[] = [];
  let section: MarkdownBlock[] = [];
  let sectionBytes = 0;
  function flush() {
    const head = section[0];
    if (!head) return;
    const markdown = section.map(({ text }) => text).join('\n\n');
    sections.push({
      id: head.rn ? `rn-${head.rn}` : head.ru ? `ru-${head.ru}` : `section-${sections.length + 1}`,
      label: head.label || `Section ${sections.length + 1}`,
      rn: head.rn ?? null,
      url: head.rn ? `${url}#${head.rn}` : head.ru ? `${url}#RU_${head.ru}` : url,
      size_bytes: markdownSize(markdown),
      markdown,
    });
    section = [];
    sectionBytes = 0;
  }
  for (const block of blocks) {
    const size = markdownSize(block.text);
    const isAnchored = Boolean(block.rn || block.ru);
    const inAnchoredSection = Boolean(section[0]?.rn || section[0]?.ru);
    const startsSection = isAnchored || (Boolean(block.label) && !inAnchoredSection);
    if (startsSection || sectionBytes + 2 + size > DOCUMENT_MAX_BYTES) flush();
    if (size <= DOCUMENT_MAX_BYTES || block.plainText === undefined) {
      sectionBytes += (section.length ? 2 : 0) + size;
      section.push(block);
      continue;
    }
    // Re-escape the original text at each new Markdown paragraph boundary.
    let plain = '';
    let bytes = 0;
    let firstChunkMeta: Pick<MarkdownBlock, 'label' | 'rn' | 'ru'> | undefined =
      block.label || block.rn || block.ru
        ? { label: block.label, rn: block.rn, ru: block.ru }
        : undefined;
    function appendPlain() {
      for (const text of escapedChunks(plain)) {
        flush();
        section.push(firstChunkMeta ? { text, ...firstChunkMeta } : { text });
        firstChunkMeta = undefined;
        sectionBytes = markdownSize(text);
      }
    }
    for (const character of block.plainText) {
      const characterBytes = markdownSize(character);
      if (bytes + characterBytes > DOCUMENT_MAX_BYTES) {
        appendPlain();
        bytes = 0;
        plain = '';
      }
      plain += character;
      bytes += characterBytes;
    }
    if (plain) appendPlain();
  }
  flush();
  return sections;
}
