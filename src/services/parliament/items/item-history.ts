/** Licensed projections of parliamentary histories, procedural and legislative. */
import { z } from '@cyanheads/mcp-ts-core';
import { forbidden } from '@cyanheads/mcp-ts-core/errors';
import { load } from 'cheerio';
import { absoluteUrl, isoDate, textOf, upstreamContract } from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { clubAlias, itemTypes } from '../reference-data.js';
import {
  containsRestrictedLabel,
  restrictedCitation,
  restrictedTarget,
} from '../restricted-record.js';
import { type Delistings, getSource } from '../source.js';
import {
  type History,
  historyEnvelope,
  type ItemDetail,
  type ItemStage,
  type itemHistoryOutput,
  type RawStage,
  sourceAnchor,
} from './item-history-schema.js';
import {
  type Chamber,
  familyOf,
  type ItemSelector,
  itemPath,
  primaryCitation,
  type ResolvedItem,
  reportCitationMatchesPath,
  resolveItem,
  safeCitation,
  safeUrl,
} from './item-identity.js';
import { stageVotes } from './item-votes.js';
import { reportAttribution } from './report-attribution.js';

type Projection = { policy: Delistings; chamber: Chamber; period: string; excluded: Set<string> };
type Related = ItemDetail['related_items'][number];
const freeWork = 'Parlament Österreich, parliamentary free work' as const;
const source = (url: string) => ({
  url,
  attribution: 'Parlament Österreich, CC BY 4.0',
  changes: 'Normalized history fields with licensed excerpts only.',
});

function rawLinks(html: string): { href: string; label: string }[] {
  const $ = load(html, {}, false);
  $('script,style,template,[hidden],[aria-hidden="true"]').remove();
  return $('a[href]')
    .toArray()
    .flatMap((element) => {
      const href = $(element).attr('href');
      return href ? [{ href, label: textOf($(element).html() ?? '') }] : [];
    });
}

function legalText(value: string | null | undefined, projection: Projection): string | null {
  if (!value) return null;
  const $ = load(value, {}, false);
  $('script,style,template,[hidden],[aria-hidden="true"]').remove();
  for (const anchor of $('a[href]').toArray()) {
    const href = absoluteUrl($(anchor).attr('href') ?? '');
    if (!href) continue;
    const path = new URL(href).pathname;
    if (restrictedTarget(href) || /\/gegenstand\/[^/]+\/ME\//.test(path)) return null;
  }
  $('br').replaceWith('\n');
  $('li,p,tr,div').append('\n');
  const text = $.root()
    .text()
    .split('\n')
    .map((line) => line.replace(/[\t\r ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  if (!text || containsRestrictedLabel(text) || /\bStellungnahme\b/iu.test(text)) return null;
  // Excluded subjects come from textOf, which folds line breaks into single spaces.
  const folded = text.replace(/\s+/gu, ' ').toLocaleLowerCase('de-AT');
  for (const blocked of projection.excluded) if (folded.includes(blocked)) return null;
  return (
    text
      .replace(/https?:\/\/[^\s<>"']+/g, (url) => (projection.policy.blocked(url) ? '' : url))
      .trim() || null
  );
}

type DocumentGroup = NonNullable<History['documents']>[number];
function documents(
  groups: DocumentGroup[] | null | undefined,
  projection: Projection,
): ItemDetail['documents'] {
  return (groups ?? []).flatMap((group) => {
    const alternatives = (group.documents ?? []).flatMap<
      ItemDetail['documents'][number]['alternatives'][number]
    >((document) => {
      const url = safeUrl(document.link, projection.policy);
      if (!url) return [];
      const parsed = new URL(url);
      const format = document.type?.toUpperCase();
      if (
        parsed.origin !== ORIGIN ||
        !/^\/dokument\/(?:[IVX]+|BR)\/(?:I|A|AUB|BNR|PET|NRSITZ|BRSITZ|I-BR|A-BR|AA(?:-BR)?|AAA|AEA(?:-BR)?|EAA|GAA|UEA(?:-BR)?|URH2|ZA|BS|BSE|BSESM)\/[1-9]\d*\/[^/]+\.(?:html|pdf)$/i.test(
          parsed.pathname,
        ) ||
        (format !== 'HTML' && format !== 'PDF')
      )
        return [];
      return [{ format, url, attribution: freeWork }];
    });
    return alternatives.length ? [{ title: legalText(group.title, projection), alternatives }] : [];
  });
}

function protocol(raw: RawStage['fsth'], projection: Projection): ItemStage['protocol'] {
  return (raw ?? []).flatMap((anchor) => {
    const url = safeUrl(anchor.url, projection.policy);
    if (!url) return [];
    const { pathname, hash } = new URL(url);
    if (!/^\/dokument\/[^/]+\/(?:NRSITZ|BRSITZ)\//.test(pathname)) return [];
    const fragment = hash.slice(1);
    const rn = /^\d+(?:\.\d+)*$/.test(fragment)
      ? fragment
      : (/^RN\/(\d+(?:\.\d+)*)$/.exec(anchor.text ?? '')?.[1] ?? null);
    return [{ url, rn, label: rn ? `RN/${rn}` : null }];
  });
}

function personHref(value: string | null | undefined): { url: string; pad: string } | null {
  const url = value && absoluteUrl(value);
  if (!url || new URL(url).origin !== ORIGIN) return null;
  const pad = /^\/person\/([1-9]\d*)\/?$/.exec(new URL(url).pathname)?.[1];
  return pad ? { url, pad } : null;
}

const speechAnchors = z.array(sourceAnchor).nullish();
const speechVideo = z.object({ url: z.string().nullish() }).nullish();
function speeches(
  raw: NonNullable<RawStage['reden']>,
  projection: Projection,
): NonNullable<ItemStage['speeches']> {
  const { header, rows } = raw.data;
  if (!rows.length) return [];
  const column = (label: string, className: string) =>
    header.findIndex((entry) => entry.label === label || entry.class === className);
  const nameIndex = header.findIndex(
    (entry) =>
      entry.label === 'Name und Klub' ||
      entry.label === 'Name und Fraktion' ||
      entry.class === 'his-col-namefraktion',
  );
  const kindIndex = column('Wortmeldungsart', 'his-col-wortmeldungsart');
  const protocolIndex = column('Protokoll', 'his-col-protokoll');
  const videoIndex = column('Video', 'his-col-video');
  if (nameIndex < 0 || kindIndex < 0 || protocolIndex < 0 || videoIndex < 0)
    upstreamContract('The history omitted a speech column.');
  return rows.flatMap((row) => {
    const value = row[nameIndex];
    if (typeof value !== 'string')
      upstreamContract('The history returned a malformed speaker name.');
    const name = legalText(value, projection);
    if (!name) return [];
    const parts = /^(.*) \(([A-Z](?:\/(?:[A-Z][A-Za-z]*|-))?)\)$/.exec(name);
    const clubLetter = parts?.[2] ?? null;
    const person = personHref(rawLinks(value)[0]?.href);
    const anchors = speechAnchors.safeParse(row[protocolIndex]);
    const video = speechVideo.safeParse(row[videoIndex]);
    if (!anchors.success || !video.success)
      upstreamContract('The history returned malformed speech links.');
    const kind = row[kindIndex];
    return [
      {
        name: parts?.[1] ?? name,
        club_letter: clubLetter,
        club: clubLetter
          ? clubAlias(clubLetter.charAt(0), projection.chamber, projection.period, true)
          : null,
        pad: person?.pad ?? null,
        person_url: safeUrl(person?.url, projection.policy),
        kind: typeof kind === 'string' ? legalText(kind, projection) : null,
        protocol: protocol(anchors.data, projection),
        video_url: safeUrl(video.data?.url, projection.policy),
      },
    ];
  });
}

const unsupportedSharedSubtypes: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['BR/I-BR', new Set(['APNR-BR'])],
  ['NR/I', new Set(['RVS', 'EBR', 'VOLKBG', 'GABR', 'GABR13', 'RVEU', 'RVVB', 'RVESM'])],
]);

function linkKind(path: string): ItemStage['links'][number]['kind'] {
  if (/^\/(?:gegenstand|sitzung|sitzunghis)\/[^/]+\/(?:NRSITZ|BRSITZ)\//.test(path))
    return 'sitting';
  if (path.startsWith('/ausschuss/')) return 'committee';
  if (path.startsWith('/person/')) return 'person';
  if (path.startsWith('/dokument/')) return 'document';
  if (itemPath(path)) return 'item';
  return 'other';
}

function stages(
  raw: RawStage[] | null | undefined,
  projection: Projection,
  phase: number | null,
  includeSpeeches: boolean,
  mode: 'general' | 'question' | 'report' = 'general',
): ItemDetail['stages'] {
  const question = mode === 'question';
  const report = mode === 'report';
  return (raw ?? []).map((stage) => {
    const original = stage.text ?? '';
    const plain = textOf(original);
    const kind: ItemStage['kind'] = /^Einlangen im (?:Nationalrat|Bundesrat)\b/i.test(plain)
      ? 'filing'
      : /^Übermittlung an\b/i.test(plain)
        ? 'transmission'
        : /^Schriftliche Beantwortung\b/i.test(plain)
          ? 'answer'
          : /Mitteilung des Einlangens/i.test(plain)
            ? 'notice'
            : 'proceeding';
    const links = rawLinks(original).flatMap(({ href, label }) => {
      const url = safeUrl(href, projection.policy);
      if (!url) return [];
      const parsed = new URL(url);
      const type = linkKind(parsed.pathname);
      const restricted = restrictedTarget(url);
      if (report) {
        if (parsed.origin !== ORIGIN || restricted) return [];
        if (type === 'sitting') return [{ label: 'Plenary sitting', url, kind: type }];
        if (type === 'committee') return [{ label: 'Committee', url, kind: type }];
        if (type === 'item' && safeCitation(label)) return [{ label, url, kind: type }];
        return [];
      }
      if (restricted?.family === 'statement') return [];
      if (question && type !== 'sitting' && !(type === 'item' && restricted?.family === 'answer'))
        return [];
      if (restricted && !restricted.citation) return [];
      const title = restricted
        ? restrictedCitation(label)?.canonical === restricted.citation
          ? label
          : restricted.citation
        : /\/ME\//.test(parsed.pathname)
          ? safeCitation(label)
            ? label
            : 'Parliamentary reference'
          : legalText(label, projection);
      return [{ label: title ?? url, url, kind: type }];
    });
    let text = report ? null : legalText(original, projection);
    if (question) {
      if (kind === 'filing')
        text =
          /^Einlangen im (?:Nationalrat|Bundesrat)(?: \(Frist:\s*\d{1,2}\.\d{1,2}\.\d{4}\))?/i.exec(
            plain,
          )?.[0] ?? null;
      else if (kind === 'answer') text = 'Schriftliche Beantwortung';
      else if (kind === 'notice') text = 'Mitteilung des Einlangens';
      else if (kind === 'transmission') text = 'Übermittlung an die zuständige Stelle';
      else text = null;
    }
    const turns =
      mode !== 'general' || !stage.reden ? undefined : speeches(stage.reden, projection);
    const speechFields = includeSpeeches
      ? { speeches: turns ?? [] }
      : turns && { speaker_count: turns.length };
    return {
      phase,
      date: isoDate(stage.date),
      text,
      kind,
      priority: stage.priority ?? null,
      links,
      protocol: protocol(stage.fsth, projection),
      documents: mode === 'general' ? documents(stage.documents, projection) : [],
      ...speechFields,
    };
  });
}

function relatedItems(history: History, projection: Projection, report: boolean): Related[] {
  const related = new Map<string, Related>();
  const put = (
    href: string,
    citation: string | null | undefined,
    subject: string | null | undefined,
    relationship: string | null | undefined,
  ) => {
    const full = absoluteUrl(href);
    if (!full || new URL(full).origin !== ORIGIN) return;
    const path = itemPath(new URL(full).pathname);
    if (!path || /\/(?:NR|BR)SITZ\//.test(path)) return;
    const target = restrictedTarget(path);
    if (target?.family === 'statement') return;
    const relatesToReport = /^\/gegenstand\/(?:[IVX]+\/III|BR\/III-BR)\//.test(path);
    const restricted = target || report || /\/ME\//.test(path);
    const existing = related.get(path);
    const safeRelationship =
      target?.family === 'answer'
        ? 'Beantwortung'
        : report
          ? relationship && /^(?:Bezug zu|Hauptgegenstand des Berichts|Bericht)$/.test(relationship)
            ? relationship
            : null
          : legalText(relationship, projection);
    const relationships = [
      ...new Set([
        ...(existing?.relationships ?? []),
        ...(safeRelationship ? [safeRelationship] : []),
      ]),
    ];
    related.set(path, {
      id: path.slice('/gegenstand/'.length),
      url: safeUrl(ORIGIN + path, projection.policy),
      citation: target
        ? citation && restrictedCitation(citation)?.canonical === target.citation
          ? citation
          : (existing?.citation ?? target.citation)
        : citation &&
            (relatesToReport ? reportCitationMatchesPath(citation, path) : safeCitation(citation))
          ? citation
          : (existing?.citation ?? null),
      title: restricted ? null : (legalText(subject, projection) ?? existing?.title ?? null),
      ...(relatesToReport && { source: reportAttribution }),
      relationships,
    });
  };
  for (const ref of history.reference ?? [])
    if (ref.url) put(ref.url, ref.zitation, ref.subject, ref.text);
  const stageTexts = [
    history.status?.description,
    ...(history.stages ?? []).map((stage) => stage.text),
    ...(history.phase ?? []).flatMap((phase) => (phase.stages ?? []).map((stage) => stage.text)),
  ];
  for (const html of stageTexts) {
    if (!html) continue;
    const text = textOf(html);
    const relation =
      /(?:Beschluss im (?:Nationalrat|Bundesrat)|Bericht|Schriftliche Beantwortung)/i.exec(
        text,
      )?.[0];
    for (const { href, label } of rawLinks(html)) put(href, label, null, relation);
  }
  return [...related.values()];
}

function answer(history: History, projection: Projection): ItemDetail['answer'] {
  for (const stage of history.stages ?? []) {
    if (!stage.text || !/^Schriftliche Beantwortung\b/i.test(textOf(stage.text))) continue;
    for (const { href, label } of rawLinks(stage.text)) {
      const path = itemPath(href);
      const target = path ? restrictedTarget(path) : null;
      if (!path || target?.family !== 'answer') continue;
      const reference = history.reference?.find(
        (entry) =>
          entry.url &&
          itemPath(entry.url) === path &&
          entry.zitation &&
          restrictedCitation(entry.zitation)?.canonical === target.citation,
      );
      const citation =
        restrictedCitation(label)?.canonical === target.citation ? label : reference?.zitation;
      if (!citation) continue;
      return {
        citation,
        date: isoDate(stage.date),
        url: safeUrl(ORIGIN + path, projection.policy),
      };
    }
  }
  return null;
}

function legalReferences(
  history: History,
  projection: Projection,
): Pick<ItemDetail, 'gazette' | 'legal_references'> {
  const gazette: ItemDetail['gazette'] = [];
  const legal_references: ItemDetail['legal_references'] = [];
  for (const entry of history.status?.bgbllinks ?? []) {
    const url = safeUrl(entry.link, projection.policy);
    if (!url) continue;
    const parsed = new URL(url);
    const documentNumber = parsed.searchParams.get('Dokumentnummer');
    const match = documentNumber && /^BGBLA_(\d{4})_(I{1,3})_(\d+)$/.exec(documentNumber);
    if (
      match &&
      documentNumber &&
      parsed.searchParams.get('Abfrage')?.toLowerCase() === 'bgblauth' &&
      /^(?:www\.)?ris\.bka\.gv\.at$/.test(parsed.hostname)
    ) {
      gazette.push({
        citation: `BGBl. ${match[2]} Nr. ${match[3]}/${match[1]}`,
        url,
        document_number: documentNumber,
      });
    } else {
      legal_references.push({ label: legalText(entry.title, projection) ?? url, url });
    }
  }
  return { gazette, legal_references };
}

function historyPhases(history: History) {
  const sourceBlocks = history.phase ?? [];
  const blocks = new Map(sourceBlocks.map((phase) => [phase.id, phase]));
  const available = history.progress ?? [];
  const availableIds = new Set(available.map(({ id }) => id));
  const ordered = [
    ...available,
    ...sourceBlocks
      .filter((block) => !availableIds.has(block.id))
      .map((block) => ({ id: block.id, name: block.name, empty: null })),
  ];
  return ordered.map((phase) => ({ phase, block: blocks.get(phase.id) }));
}

function historyDetail(
  history: History,
  resolved: ResolvedItem,
  policy: Delistings,
  includeSpeeches: boolean,
): Partial<ItemDetail> {
  const chamber = history.gp_code === 'BR' ? 'BR' : 'NR';
  const period = history.nr_gp_code ?? (chamber === 'NR' ? history.gp_code : null);
  const group = itemTypes.find(
    (entry) =>
      entry.chamber === chamber &&
      entry.subtypes.some(
        (subtype) => subtype.doktyp === history.doktyp && subtype.sample.ityp === history.ityp,
      ),
  );
  const subtype = group?.subtypes.find((option) => option.doktyp === history.doktyp);
  const type = group && familyOf(group.vhg);
  if (!type || !subtype) upstreamContract('Parliament returned an unsupported item history type.');
  const question = type === 'written_question';
  const excluded = new Set<string>();
  function exclude(value: string | null | undefined) {
    if (value) excluded.add(textOf(value).toLocaleLowerCase('de-AT'));
  }
  if (question) {
    exclude(history.title);
    exclude(history.description);
  }
  for (const ref of history.reference ?? []) {
    if (
      (ref.url && restrictedTarget(ref.url)) ||
      (ref.zitation && restrictedCitation(ref.zitation))
    )
      exclude(ref.subject);
  }
  excluded.delete('');
  const projection: Projection = { policy, chamber, period: period ?? '', excluded };
  const identity = {
    id: resolved.path.slice('/gegenstand/'.length),
    citation: history.zitation,
    chamber,
    period,
    type,
    subtype: history.doktyp,
  } as const;
  if (type === 'report') {
    const phases = historyPhases(history);
    return {
      ...identity,
      subtype_label: subtype.label,
      title: legalText(history.title, projection),
      entry_date: isoDate(history.einlangen),
      status: history.status ? { code: history.status.number ?? null, text: null } : null,
      phases: phases.map(({ phase, block }) => ({
        id: phase.id,
        name: legalText(phase.name ?? block?.name, projection),
        empty: phase.empty ?? null,
        documents: [],
      })),
      stages: [
        ...phases.flatMap(({ phase, block }) =>
          stages(block?.stages, projection, phase.id, false, 'report'),
        ),
        ...stages(history.stages, projection, null, false, 'report'),
      ],
      related_items: relatedItems(history, projection, true),
    };
  }
  const phases: ItemDetail['phases'] = [];
  const orderedStages: ItemStage[] = [];
  const votes: ItemDetail['votes'] = [];
  if (!question) {
    for (const { phase, block } of historyPhases(history)) {
      const name = legalText(phase.name ?? block?.name, projection);
      const phaseChamber: Chamber = /(?:^|\s)BR\b/.test(name ?? '')
        ? 'BR'
        : /(?:^|\s)NR\b/.test(name ?? '')
          ? 'NR'
          : chamber;
      const phaseProjection = { ...projection, chamber: phaseChamber };
      const phaseStages = stages(block?.stages, phaseProjection, phase.id, includeSpeeches);
      phases.push({
        id: phase.id,
        name,
        empty: phase.empty ?? null,
        documents: documents(block?.documents, phaseProjection),
      });
      orderedStages.push(...phaseStages);
      votes.push(
        ...stageVotes(phaseStages, phase.id, phaseChamber, projection.period, block?.vote),
      );
    }
  }
  const topStages = stages(
    history.stages,
    projection,
    null,
    includeSpeeches,
    question ? 'question' : 'general',
  );
  orderedStages.push(...topStages);
  if (!question) votes.push(...stageVotes(topStages, null, chamber, projection.period));
  const filing = topStages.find((stage) => stage.kind === 'filing')?.text ?? '';
  const deadline = /\bFrist:\s*(\d{1,2}\.\d{1,2}\.\d{4})/.exec(filing)?.[1];
  const terms = (field: History['topics']) =>
    (field?.data?.bubbles ?? []).flatMap(({ label }) => legalText(label, projection) ?? []);
  return {
    ...identity,
    subtype_label: question
      ? subtype.label
      : (legalText(history.type, projection) ?? subtype.label),
    title: question ? null : legalText(history.title, projection),
    description: question ? null : legalText(history.description, projection),
    entry_date: isoDate(history.einlangen),
    deadline: question ? isoDate(deadline) : null,
    status:
      question || !history.status
        ? null
        : {
            code: history.status.number ?? null,
            text: legalText(history.status.description, projection),
          },
    short_information:
      question || !history.shortinfo
        ? null
        : {
            title: legalText(history.shortinfo.titel, projection),
            part_one: legalText(history.shortinfo.teil1, projection),
            part_two: legalText(history.shortinfo.teil2, projection),
            date: isoDate(history.shortinfo.stand),
          },
    phases,
    stages: orderedStages,
    documents: question ? [] : documents(history.documents, projection),
    ...(question ? { gazette: [], legal_references: [] } : legalReferences(history, projection)),
    related_items: question ? [] : relatedItems(history, projection, false),
    people: (history.names ?? []).flatMap((entry) => {
      const person = personHref(entry.url);
      const name = legalText(entry.name, projection);
      return name
        ? [
            {
              name,
              role: legalText(entry.funktext, projection),
              pad: person?.pad ?? null,
              url: safeUrl(person?.url, policy),
              club: entry.frak_code
                ? clubAlias(
                    entry.frak_code,
                    chamber,
                    projection.period,
                    /^[A-Z]$/.test(entry.frak_code),
                  )
                : null,
              ministry: legalText(entry.ltext, projection),
            },
          ]
        : [];
    }),
    topics: terms(history.topics),
    keywords: question ? [] : terms(history.headwords),
    eurovoc: question ? [] : terms(history.eurovoc),
    press: question
      ? []
      : (history.correspondence ?? []).flatMap((entry) => {
          const url = safeUrl(entry.url, policy);
          const title = legalText(entry.title, projection);
          return url &&
            title &&
            new URL(url).origin === ORIGIN &&
            /^\/aktuelles\/pk\//.test(new URL(url).pathname)
            ? [{ url, title, date: isoDate(entry.date) }]
            : [];
        }),
    votes,
    answer: question ? answer(history, projection) : null,
  };
}

/** Resolve a parliamentary item without fetching excluded document families. */
export async function getItemHistory(
  input: ItemSelector,
  includeSpeeches: boolean,
  signal: AbortSignal,
): Promise<z.infer<typeof itemHistoryOutput>> {
  const selected = resolveItem(input);
  if (selected.mode === 'excluded')
    throw forbidden('Written answer records are outside the licensed item surface.', {
      reason: 'not_licensed',
    });
  const request = getSource();
  const policy = await request.delistings(signal);
  const url = ORIGIN + selected.path;
  if (policy.blocked(url))
    return { found: false, reason: 'delisted', url: null, citation: selected.citation };
  if (selected.mode === 'reference') {
    const citation = selected.citation ?? `${selected.path.split('/').at(-1)}/ME`;
    return { found: false, reason: 'reference_only', url, citation, source: source(url) };
  }
  const [, , gp, ityp, number] = selected.path.split('/');
  if (selected.mode === 'unsupported')
    return { found: false, reason: 'unsupported_family', url, citation: null, family: ityp };
  const page = await request.page(selected.path, signal);
  if (!page) return { found: false, reason: 'not_found', url, citation: selected.citation };
  const parsed = historyEnvelope.safeParse(page);
  if (!parsed.success) upstreamContract('Parliament did not return a recognizable item history.');
  const { content } = parsed.data;
  const report = ityp === 'III' || ityp === 'III-BR';
  if (content.deleted)
    return { found: false, reason: 'delisted', url: null, citation: selected.citation };
  if (
    content.gp_code !== gp ||
    content.ityp !== ityp ||
    String(content.inr) !== number ||
    !(report
      ? reportCitationMatchesPath(content.zitation, selected.path)
      : safeCitation(content.zitation))
  )
    upstreamContract('Parliament returned a different record from the requested item path.');
  if (
    selected.citation &&
    primaryCitation(content.zitation) !== selected.citation &&
    !content.zitation.startsWith(`${selected.citation} und Zu `)
  )
    return { found: false, reason: 'not_found', url, citation: selected.citation };
  const chamber: Chamber = content.gp_code === 'BR' ? 'BR' : 'NR';
  if (unsupportedSharedSubtypes.get(`${chamber}/${content.ityp}`)?.has(content.doktyp))
    return {
      found: false,
      reason: 'unsupported_family',
      family: content.doktyp,
      citation: content.zitation,
      url,
    };
  return {
    found: true,
    url,
    ...historyDetail(content, selected, policy, includeSpeeches),
    source: report
      ? { url, ...reportAttribution, changes: 'Normalized factual report metadata.' }
      : source(url),
  };
}
