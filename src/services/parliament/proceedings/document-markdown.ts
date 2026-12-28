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
const copyIntroduction =
  /^Die (?:(?:dringliche|schriftliche|schriftlich eingebrachte) )?(?:Anfrage(?:n|beantwortung(?:en)?)?|Beantwortung(?:en)?)(?:, ?\d+\/[A-Z]+(?:-BR)?(?:\/\d+)?,)? (?:hat|haben) folgenden (?:Gesamt)?wortlaut:$/iu;
const ruAnchorPattern = /^RU_(\d+)$/u;
const rAnchorPattern = /^R_(\d+)_\d+$/u;
const stageAnchorPattern = /^(TEXTOBJ|TOP)_(\d+)$/iu;
const seiteAnchorPattern = /^Seite_(\d+)(?:\.html?)?$/iu;
const secondarySelectorPattern = /^(?:textobj|top|seite)-\d+$/u;
const inlineAnchorTag = /^(?:a|span|b|em|i|strong|small|sub|sup|u|mark|abbr|cite|code|s)$/u;

function secondaryAnchorId(name: string): string | null {
  const stage = stageAnchorPattern.exec(name);
  if (stage?.[1]) return `${stage[1].toLowerCase()}-${stage[2]}`;
  const seite = seiteAnchorPattern.exec(name);
  if (seite?.[1]) return `seite-${seite[1]}`;
  return null;
}

function secondaryAnchorMeta(url: string, id: string): { label: string; url: string } {
  if (!id.startsWith('seite-')) {
    const label = id.toUpperCase().replaceAll('-', '_');
    return { label, url: `${url}#${label}` };
  }
  const digits = id.slice(6);
  return { label: `Seite_${digits}`, url: `${url}#Seite_${digits}.html` };
}

type InlineMode = 'block' | 'cell' | 'heading';

interface MarkdownBlock {
  anchors?: string[] | undefined;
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
  // A TOP or stage marker can sit inside an excluded question heading. Keep only
  // its navigation target, attached to the next eligible block in the protocol.
  function removeRestricted(block: Cheerio<AnyNode>) {
    const markers = block
      .find('a[name]')
      .toArray()
      .flatMap((node) => {
        const name = $(node).attr('name');
        return name && secondaryAnchorId(name) ? [`<a name="${name}"></a>`] : [];
      });
    block.replaceWith(markers.join(''));
  }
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
      const preserved = [
        ...new Set(
          anchors.filter((name): name is string =>
            Boolean(
              name &&
                (ruAnchorPattern.test(name) ||
                  stageAnchorPattern.test(name) ||
                  seiteAnchorPattern.test(name)),
            ),
          ),
        ),
      ];
      if (preserved.length) {
        element.replaceWith(preserved.map((name) => `<a name="${name}"></a>`).join(''));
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
  if (/\/(?:NR|BR)SITZ\//iu.test(url)) {
    /** Older protocols close copies with stars. Newer ones can resume directly with the chair. */
    let inCopy = false;
    $(restrictedBlock).each((_, node) => {
      const block = $(node);
      const text = block.text().replaceAll('\u00ad', '').replace(/\s+/gu, ' ').trim();
      if (!inCopy) {
        if (!copyIntroduction.test(text)) return;
        inCopy = true;
      } else if (
        /^(?:\* *){3,}$/u.test(text) ||
        block.is('p.randnummer[id], p.RB') ||
        block.find('a[name^="RU_"],a[name^="R_"],a[name^="TOP_"]').length ||
        (/^(?:(?:Zweite|Dritte)r? |Vize)?Präsident(?:in)?\b/iu.test(text) &&
          block.find('b,strong').length)
      ) {
        inCopy = false;
        return;
      }
      removeRestricted(block);
    });
  }
  $('a[href]').each((_index, node) => {
    const anchor = $(node);
    const href = anchor.attr('href') ?? '';
    if (!restrictedTarget(href, url)) return;
    // These blocks can repeat the hidden subject in prose outside the link itself.
    const block = anchor.closest(restrictedBlock);
    if (block.length) removeRestricted(block);
    else {
      const container = anchor.closest('div,section,article');
      if (container.length) removeRestricted(container);
      else anchor.remove();
    }
  });
  $(restrictedBlock)
    .filter((_, node) => containsRestrictedLabel($(node).text()))
    .each((_, node) => removeRestricted($(node)));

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
  const seenSecondary = new Set<string>();
  let pendingRu: { id: string; label: string } | null = null;
  let pendingAnchors: string[] = [];

  function queueAnchor(id: string) {
    if (seenSecondary.has(id)) return;
    seenSecondary.add(id);
    pendingAnchors.push(id);
  }

  function takePendingAnchors(): string[] | undefined {
    if (!pendingAnchors.length) return undefined;
    const anchors = pendingAnchors;
    pendingAnchors = [];
    return anchors;
  }

  function collectSecondaryAnchors(nodes: AnyNode[]): { before: string[]; after: string[] } {
    const events: Array<{ kind: 'text' } | { kind: 'anchor'; id: string }> = [];
    function visit(node: AnyNode) {
      if (node.type === 'text') {
        if (node.data.trim()) events.push({ kind: 'text' });
        return;
      }
      const element = $(node);
      const tag = element.prop('tagName')?.toLowerCase();
      if (!tag) return;
      if (tag === 'a') {
        const name = element.attr('name');
        const id = name ? secondaryAnchorId(name) : null;
        if (id) events.push({ kind: 'anchor', id });
      }
      for (const child of element.contents()) visit(child);
    }
    for (const node of nodes) visit(node);
    const lastText = events.findLastIndex((event) => event.kind === 'text');
    const before: string[] = [];
    const after: string[] = [];
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event?.kind !== 'anchor') continue;
      if (i < lastText) before.push(event.id);
      else after.push(event.id);
    }
    return { before, after };
  }

  function withSecondaryAnchors(nodes: AnyNode[], emit: () => void) {
    const { before, after } = collectSecondaryAnchors(nodes);
    for (const id of before) queueAnchor(id);
    emit();
    for (const id of after) queueAnchor(id);
  }

  function flushPendingRu() {
    if (!pendingRu) return;
    const { id, label } = pendingRu;
    pendingRu = null;
    const anchors = takePendingAnchors();
    blocks.push({ text: escapeMarkdownInline(label), label, ru: id, ...(anchors && { anchors }) });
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
      const anchors = takePendingAnchors();
      blocks.push({ text: trimmed, ...navigation, ...(anchors && { anchors }) });
      return;
    }
    const anchors = takePendingAnchors();
    if (pendingRu) {
      const { id, label } = pendingRu;
      pendingRu = null;
      blocks.push({
        text: trimmed,
        plainText: navigation?.plainText,
        label,
        ru: id,
        ...(anchors && { anchors }),
      });
      return;
    }
    blocks.push({ text: trimmed, ...navigation, ...(anchors && { anchors }) });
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
    withSecondaryAnchors(segment, () => add(renderInline(segment)));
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
        withSecondaryAnchors(element.contents().toArray(), () => {
          const title = element.attr('title')?.trim();
          const label = title && !containsRestrictedLabel(title) ? `RN/${rn} ${title}` : `RN/${rn}`;
          add(`### ${escapeMarkdownInline(label)}`, { label, rn });
        });
      } else if (element.is(headingSelector)) {
        const children = element.contents().toArray();
        withSecondaryAnchors(children, () => {
          const heading = element.clone();
          heading.find('br').replaceWith(' ');
          const label = heading.text().replace(/\s+/gu, ' ').trim();
          const level = /^h[1-6]$/u.test(name) ? Number(name[1]) : 2;
          const rendered = renderInline(children, 'heading').replace(/\s+/gu, ' ').trim();
          if (label && rendered) add(`${'#'.repeat(level)} ${rendered}`, { label });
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
        withSecondaryAnchors(children, () => {
          const own = renderInline(children).trim();
          add(own ? `${element.parent().is('ol') ? '1.' : '-'} ${own}` : '');
        });
        element.children('ul,ol').each((_, list) => walk($(list)));
      } else if (name === 'table') {
        withSecondaryAnchors(element.contents().toArray(), () => {
          add(renderDocumentTable($, element, cellText, false));
        });
      } else if (name === 'pre') {
        withSecondaryAnchors(element.contents().toArray(), () => {
          const plain = element.text();
          const fence = '`'.repeat(
            Math.max(3, ...(plain.match(/`+/gu) ?? []).map((ticks) => ticks.length + 1)),
          );
          add(`${fence}\n${plain}\n${fence}`);
        });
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

interface BuiltSection {
  anchored: boolean;
  blocks: MarkdownBlock[];
  section: Section;
}

function buildSections(blocks: MarkdownBlock[], url: string): BuiltSection[] {
  const sections: BuiltSection[] = [];
  let section: MarkdownBlock[] = [];
  let sectionBytes = 0;
  function flush() {
    const head = section[0];
    if (!head) return;
    const markdown = section.map(({ text }) => text).join('\n\n');
    sections.push({
      anchored: Boolean(head.rn || head.ru),
      blocks: section,
      section: {
        id: head.rn
          ? `rn-${head.rn}`
          : head.ru
            ? `ru-${head.ru}`
            : `section-${sections.length + 1}`,
        label: head.label || `Section ${sections.length + 1}`,
        rn: head.rn ?? null,
        url: head.rn ? `${url}#${head.rn}` : head.ru ? `${url}#RU_${head.ru}` : url,
        size_bytes: markdownSize(markdown),
        markdown,
      },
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
    let firstChunkMeta: Pick<MarkdownBlock, 'anchors' | 'label' | 'rn' | 'ru'> | undefined =
      block.label || block.rn || block.ru || block.anchors
        ? { anchors: block.anchors, label: block.label, rn: block.rn, ru: block.ru }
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

/** Build navigable sections. Split only source text, leaving Markdown syntax and anchors intact. */
export function documentSections(blocks: MarkdownBlock[], url: string): Section[] {
  return buildSections(blocks, url).map(({ section }) => section);
}

/** Resolve an outline section or a secondary stage protocol anchor (#TOP_, #TEXTOBJ_, #Seite_). */
export function selectDocumentSection(
  blocks: MarkdownBlock[],
  url: string,
  selected: string,
): { section: Section; next_section: string | null } | null {
  const built = buildSections(blocks, url);
  const index = built.findIndex(({ section }) => section.id === selected);
  if (index >= 0) {
    const found = built[index];
    if (!found) return null;
    return {
      section: found.section,
      next_section: built[index + 1]?.section.id ?? null,
    };
  }
  if (!secondarySelectorPattern.test(selected)) return null;
  let sectionIndex = -1;
  let blockIndex = -1;
  for (let i = 0; i < built.length; i++) {
    const idx = built[i]?.blocks.findIndex((block) => block.anchors?.includes(selected)) ?? -1;
    if (idx >= 0) {
      sectionIndex = i;
      blockIndex = idx;
      break;
    }
  }
  if (sectionIndex < 0) return null;
  const startSection = built[sectionIndex];
  if (!startSection) return null;
  const sliceBlocks = startSection.blocks.slice(blockIndex);
  let sliceBytes = markdownSize(sliceBlocks.map(({ text }) => text).join('\n\n'));
  let endIndex = sectionIndex;
  while (endIndex + 1 < built.length) {
    const next = built[endIndex + 1];
    if (!next || next.anchored || sliceBytes + 2 + next.section.size_bytes > DOCUMENT_MAX_BYTES) {
      break;
    }
    sliceBlocks.push(...next.blocks);
    sliceBytes += 2 + next.section.size_bytes;
    endIndex++;
  }
  const markdown = sliceBlocks.map(({ text }) => text).join('\n\n');
  const meta = secondaryAnchorMeta(url, selected);
  return {
    section: {
      id: selected,
      label: sliceBlocks[0]?.label || meta.label,
      rn: null,
      url: meta.url,
      size_bytes: markdownSize(markdown),
      markdown,
    },
    next_section: built[endIndex + 1]?.section.id ?? null,
  };
}
