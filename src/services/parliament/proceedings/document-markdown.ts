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

interface MarkdownBlock {
  label?: string | undefined;
  plainText?: string | undefined;
  rn?: string | undefined;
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
    .remove();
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

  function inline(node: AnyNode, inCell = false): string {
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
    if (name === 'br') return inCell ? '<br>' : '  \n';
    if (inCell && name === 'table') return renderDocumentTable($, element, cellText, true);
    const children = renderInline(element.contents().toArray(), inCell);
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
      return markdownLink(element.text().replace(/\s+/gu, ' ').trim() || link, link);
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

  function renderInline(nodes: AnyNode[], inCell = false): string {
    return nodes.map((node) => inline(node, inCell)).join('');
  }

  function cellText(cell: Cheerio<AnyNode>) {
    return renderInline(cell.contents().toArray(), true)
      .trim()
      .replace(/ *\n */gu, '<br>');
  }

  const blocks: MarkdownBlock[] = [];
  function add(text: string, navigation?: { label: string; rn?: string }) {
    if (text.trim()) blocks.push({ text: text.trim(), ...navigation });
  }

  function addInline(nodes: AnyNode[]) {
    if (nodes.every((node) => node.type === 'text')) {
      const plainText = nodes
        .map((node) => node.data)
        .join('')
        .replace(/\s+/gu, ' ')
        .trim();
      if (plainText && !containsRestrictedLabel(plainText))
        blocks.push({ text: escapeMarkdownInline(plainText), plainText });
      return;
    }
    if (!containsRestrictedLabel(nodes.map((node) => $(node).text()).join(''))) {
      add(renderInline(nodes));
    }
  }

  function walk(parent: Cheerio<AnyNode>) {
    let pending: AnyNode[] = [];
    for (const node of parent.contents()) {
      const element = $(node);
      const name = element.prop('tagName')?.toLowerCase();
      if (
        !name ||
        /^(?:a|span|b|em|i|strong|small|sub|sup|br|u|mark|abbr|cite|code|s)$/u.test(name)
      ) {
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
        if (label)
          add(`${'#'.repeat(level)} ${renderInline(element.contents().toArray()).trim()}`, {
            label,
          });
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
      id: head.rn ? `rn-${head.rn}` : `section-${sections.length + 1}`,
      label: head.label || `Section ${sections.length + 1}`,
      rn: head.rn ?? null,
      url: head.rn ? `${url}#${head.rn}` : url,
      size_bytes: markdownSize(markdown),
      markdown,
    });
    section = [];
    sectionBytes = 0;
  }
  for (const block of blocks) {
    const size = markdownSize(block.text);
    if (block.label || sectionBytes + 2 + size > DOCUMENT_MAX_BYTES) flush();
    if (size <= DOCUMENT_MAX_BYTES || block.plainText === undefined) {
      sectionBytes += (section.length ? 2 : 0) + size;
      section.push(block);
      continue;
    }
    // Re-escape the original text at each new Markdown paragraph boundary.
    let plain = '';
    let bytes = 0;
    function appendPlain() {
      for (const text of escapedChunks(plain)) {
        flush();
        section.push({ text });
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
