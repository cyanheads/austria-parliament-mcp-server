/** src/services/parliament/proceedings/sitting-record.ts — licensed projections of sitting history blocks. */
import { z } from '@cyanheads/mcp-ts-core';
import { absoluteUrl, fold, isoDate, textOf, upstreamContract } from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { speechKinds } from '../reference-data.js';
import {
  containsRestrictedLabel,
  restrictedCitation,
  restrictedFamily,
  restrictedTarget,
} from '../restricted-record.js';
import type { Delistings } from '../source.js';
import { isLicensedDocumentPath } from './document-path.js';
import type { sittingPath } from './sitting-path.js';

const linkSchema = z.object({ link: z.string(), type: z.string() });
const groupSchema = z.object({ title: z.string().nullish(), documents: z.array(linkSchema) });
const recordSchema = z.object({
  title: z.string(),
  zitation: z.string(),
  inr: z.number(),
  ityp: z.string(),
  gp_code: z.string(),
  nr_gp_code: z.string(),
  einlangen: z.string(),
  agenda: z.array(groupSchema).nullish(),
  documents: z.array(groupSchema).nullish(),
  stdocuments: z.array(groupSchema).nullish(),
  correspondence: z
    .array(z.object({ title: z.string(), url: z.string(), date: z.string().nullish() }))
    .nullish(),
});
const tupleSchema = z.tuple(
  [
    z.number(),
    z.unknown(),
    z.string(),
    z.union([z.number(), z.string()]).nullable(),
    z.unknown(),
    z.string().nullable(),
    z.string().nullable(),
    z.string().nullable(),
    z.number().nullable(),
  ],
  z.unknown(),
);
const relationSchema = z.object({
  text: z.string(),
  zitation: z.string().nullish(),
  ityp: z.string(),
  url: z.string().nullish(),
});
const debateSchema = z.object({
  id: z.number(),
  part: z.number(),
  type: z.string(),
  typetext: z.string().nullish(),
  text: z.string().nullish(),
  top: z.string().nullish(),
  starttime: z.string().nullish(),
  endtime: z.string().nullish(),
  limit: z.number().nullish(),
  agenda: z.array(relationSchema).nullish(),
  speeches: z.array(tupleSchema).nullish(),
});
const progressSchema = z.object({
  text: z.string(),
  video: z.string().nullish(),
  speeches: z
    .array(
      z.object({
        texta: z.string(),
        video: z.string().nullish(),
        protocol: z
          .object({
            data: z.object({ links: z.array(z.object({ documents: z.array(linkSchema) })) }),
          })
          .nullish(),
      }),
    )
    .nullish(),
});
const pageSchema = z.object({
  content: z.tuple(
    [
      recordSchema,
      z.object({ past_debates: z.array(debateSchema).nullish() }).nullish(),
      z.object({ progress: z.array(progressSchema).nullish() }).nullish(),
    ],
    z.unknown(),
  ),
});

function restrictedLabel(value: string | null | undefined) {
  return !!value && (containsRestrictedLabel(value) || containsRestrictedLabel(textOf(value)));
}

function eligibleUrl(value: string | null | undefined, pathname: RegExp) {
  const url = value && absoluteUrl(value);
  if (!url) return null;
  const parsed = new URL(url);
  return parsed.origin === ORIGIN && pathname.test(parsed.pathname) ? url : null;
}

function surname(displayName: string): string {
  return (
    fold(displayName.split(',')[0]?.replace(/(?:\s*\([^)]*\))+\s*$/u, '') ?? '')
      .trim()
      .split(/\s+/u)
      .at(-1) ?? ''
  );
}

function durationSeconds(value: string | null) {
  if (!value || !/^\d+(?::[0-5]\d){1,2}$/u.test(value)) return null;
  return value.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

function debateKey(id: number, part: number) {
  return `${id}:${part}`;
}

function videoKey(value: string | null | undefined, videoPath: RegExp) {
  const url = value && absoluteUrl(value);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.origin !== ORIGIN || !videoPath.test(parsed.pathname)) return null;
  const id = parsed.searchParams.get('DEBATTE');
  const part = parsed.searchParams.get('DEBATTE_TEIL') ?? '1';
  return id && /^\d+$/u.test(id) && /^[1-9]\d*$/u.test(part)
    ? { id: Number(id), part: Number(part) }
    : null;
}

type Debate = z.infer<typeof debateSchema>;
type Progress = z.infer<typeof progressSchema>;

const presidingOfficerPattern =
  /,\s*(?:(?:(?:Zweite|Dritte)r?\s+)?Präsident(?:in)?\s+des\s+Nationalrates|(?:Vize)?Präsident(?:in)?\s+des\s+Bundesrates)$/iu;

function speakingTurns(entries: Progress[], speakers: z.infer<typeof tupleSchema>[]) {
  const surnames = new Set(speakers.map((speaker) => surname(speaker[2])));
  const turns: NonNullable<Progress['speeches']> = [];
  for (const entry of entries) {
    for (const turn of entry.speeches ?? []) {
      const name = turn.texta.trim();
      if (
        /^(?:Präsidium|Abstimmung|Zuweisung|Ordnungsruf|Ruf zur Sache|Sitzungsunterbrechung|Fortsetzung der Abstimmung, Ergebnis der namentlichen Abstimmung|Wortmeldung zur Geschäftsbehandlung)$/iu.test(
          name,
        ) ||
        presidingOfficerPattern.test(name)
      )
        continue;
      const last = turns.at(-1);
      const nameKey = surname(name);
      if (last && /\(fortsetzend\)$/iu.test(name) && surname(last.texta) === nameKey) continue;
      if (
        (/^Berichterstatter(?:in)?\s/iu.test(name) ||
          /\(zur Geschäftsbehandlung\)$/iu.test(name)) &&
        !surnames.has(nameKey)
      )
        continue;
      turns.push(turn);
    }
  }
  return turns;
}

function assignProgress(debates: Debate[], progress: Progress[], videoPath: RegExp) {
  const assigned = new Map<string, Progress[]>();
  const assignedLastPart = new Map<string, number>();
  const unassigned = new Set<string>();
  const debateIds = new Set(debates.map(({ id, part }) => debateKey(id, part)));
  for (const entry of progress) {
    if (!entry.speeches?.length) continue;
    const explicit = videoKey(entry.video, videoPath);
    const continuation = /^Fortsetzung der Tagesordnung (TOP \d+(?:-\d+)?)$/iu.exec(
      entry.text.trim(),
    )?.[1];
    const siblingKeys = new Map(
      entry.speeches.flatMap(({ video }) => {
        const key = videoKey(video, videoPath);
        return key ? [[debateKey(key.id, key.part), key] as const] : [];
      }),
    );
    const childKey = siblingKeys.size === 1 ? siblingKeys.values().next().value : undefined;
    const key = explicit ?? childKey;
    const top = /^[Tt][Oo][Pp] \d+(?:-\d+)?/u.exec(entry.text)?.[0] ?? continuation;
    const candidates = debates.filter((debate) =>
      key ? debate.id === key.id : continuation && debate.top === continuation,
    );
    const exact =
      key && debateIds.has(debateKey(key.id, key.part))
        ? candidates.find(({ part }) => part === key.part)
        : undefined;
    // The record sometimes aggregates all protocol parts into its only agenda entry for that TOP.
    const sole = candidates.length === 1 ? candidates[0] : undefined;
    const soleContinuation = Boolean(key && sole && key.part > sole.part);
    const unmatched =
      !key && continuation
        ? candidates.filter(({ id, part }) => !assigned.has(debateKey(id, part)))
        : [];
    const ordered = unmatched[0];
    const previous =
      ordered && candidates.find(({ id, part }) => id === ordered.id && part === ordered.part - 1);
    const speakers = ordered?.speeches ?? [];
    const turns = ordered ? speakingTurns([entry], speakers) : [];
    const matchesOrdered =
      previous &&
      assigned.has(debateKey(previous.id, previous.part)) &&
      turns.length === speakers.length &&
      speakers.every(
        (speaker, index) => surname(speaker[2]) === surname(turns[index]?.texta ?? ''),
      );
    const debate =
      exact ??
      (soleContinuation
        ? sole
        : continuation && sole?.top === continuation
          ? sole
          : matchesOrdered
            ? ordered
            : undefined);
    const keyMismatch =
      explicit &&
      childKey &&
      (explicit.id !== childKey.id ||
        (sole ? childKey.part < explicit.part : explicit.part !== childKey.part));
    if (
      !debate ||
      (top && debate.top && top !== debate.top) ||
      siblingKeys.size > 1 ||
      keyMismatch
    ) {
      for (const candidate of candidates) unassigned.add(debateKey(candidate.id, candidate.part));
      continue;
    }
    const id = debateKey(debate.id, debate.part);
    const existing = assigned.get(id) ?? [];
    const lastPart = assignedLastPart.get(id);
    if (
      !soleContinuation &&
      key?.part !== debate.part &&
      existing.length === 0 &&
      !matchesOrdered
    ) {
      unassigned.add(id);
      continue;
    }
    if (existing.length) {
      if (key) {
        if (lastPart === undefined || key.part <= lastPart) {
          unassigned.add(id);
          continue;
        }
      } else if (!continuation) {
        unassigned.add(id);
        continue;
      }
    }
    existing.push(entry);
    assigned.set(id, existing);
    if (key) assignedLastPart.set(id, key.part);
  }
  return { assigned, unassigned };
}

/** Decode each history block and correlate only corroborated speech links. */
export function projectSitting(
  payload: unknown,
  identity: ReturnType<typeof sittingPath>,
  policy: Delistings,
  includeSpeakers: boolean,
  agendaItem?: string,
) {
  const parsed = pageSchema.safeParse(payload);
  if (!parsed.success) upstreamContract('Parliament returned incompatible sitting blocks.');
  const [record, debateBlock, protocolBlock] = parsed.data.content;
  const date = isoDate(record.einlangen);
  if (
    !date ||
    record.inr !== identity.number ||
    record.gp_code !== identity.period ||
    !identity.id.includes(`/${record.ityp}/`)
  ) {
    upstreamContract('Parliament returned an inconsistent sitting identity or date.');
  }
  const documentPath = new RegExp(
    `^/dokument/${identity.id}/[A-Za-z0-9_.-]+(?:/RN/[0-9.]+)?$`,
    'u',
  );
  const videoPath = new RegExp(`^/aktuelles/mediathek/${identity.id}/?$`, 'u');
  const seen = new Set<string>();
  let withheld = 0;
  function checkUrl(value: string | null | undefined, pathname: RegExp, countIfBlocked: boolean) {
    const candidate = eligibleUrl(value, pathname);
    if (candidate !== null && policy.blocked(candidate)) {
      if (countIfBlocked) withheld++;
      return null;
    }
    return candidate;
  }
  const documents = [
    ...(record.agenda ?? []),
    ...(record.stdocuments ?? []),
    ...(record.documents ?? []),
  ].flatMap((group) => {
    if (restrictedLabel(group.title) || group.documents.some(({ link }) => restrictedTarget(link)))
      return [];
    const links = group.documents.flatMap((document) => {
      const url = eligibleUrl(document.link, documentPath);
      if (!url || !isLicensedDocumentPath(new URL(url).pathname) || seen.has(url)) return [];
      seen.add(url);
      if (policy.blocked(url)) {
        withheld++;
        return [];
      }
      return [{ url, format: document.type }];
    });
    return links.length ? [{ title: group.title ? textOf(group.title) : null, links }] : [];
  });
  const debates = debateBlock?.past_debates ?? [];
  const progress = protocolBlock?.progress ?? [];
  const alignmentByDebate = includeSpeakers ? assignProgress(debates, progress, videoPath) : null;
  const notices: string[] = [];
  if (!progress.length)
    notices.push(
      'Structured speech protocols are unavailable for this sitting. Use the published full protocol.',
    );
  const agenda = debates.map((debate, index) => {
    const id = debateKey(debate.id, debate.part);
    const inScope = agendaItem === undefined || agendaItem === id;
    let restricted = restrictedLabel(debate.text) || restrictedLabel(debate.typetext);
    const relations = (debate.agenda ?? []).flatMap((relation) => {
      const target = relation.url ? restrictedTarget(relation.url) : null;
      const rawCitation = relation.zitation?.trim() ?? null;
      const parsedCitation = rawCitation ? restrictedCitation(rawCitation) : null;
      const family = restrictedFamily(relation.ityp);
      const hasRestrictedReference =
        family || target || parsedCitation || restrictedLabel(relation.text);
      if (hasRestrictedReference) restricted = true;
      if ([family, target?.family, parsedCitation?.family].includes('statement')) return [];
      const citation = hasRestrictedReference
        ? parsedCitation && (!target || parsedCitation.canonical === target.citation)
          ? rawCitation
          : (target?.citation ?? null)
        : rawCitation;
      const url =
        hasRestrictedReference && !target?.citation
          ? null
          : checkUrl(relation.url, /^\/gegenstand\//u, inScope);
      return [
        {
          citation,
          label: hasRestrictedReference
            ? (citation ?? 'Anfrage / Beantwortung')
            : textOf(relation.text),
          url,
        },
      ];
    });
    const entry = {
      id,
      debate_id: debate.id,
      part: debate.part,
      order: index + 1,
      top: debate.top ?? null,
      kind: debate.type,
      kind_label:
        debate.typetext && !restrictedLabel(debate.typetext) ? textOf(debate.typetext) : null,
      title: restricted || !debate.text ? null : textOf(debate.text),
      start_local: debate.starttime ?? null,
      end_local: debate.endtime ?? null,
      limit_minutes: debate.limit ?? null,
      relations,
    };
    if (!alignmentByDebate) {
      return debate.speeches == null ? entry : { ...entry, speaker_count: debate.speeches.length };
    }
    const speakers = debate.speeches ?? [];
    const rawSources = speakingTurns(alignmentByDebate.assigned.get(id) ?? [], speakers);
    const mismatchAt = (turns: typeof rawSources) =>
      speakers.findIndex((speaker, speakerIndex) => {
        const source = turns[speakerIndex];
        const speakerSurname = surname(speaker[2]);
        return !source || !speakerSurname || speakerSurname !== surname(source.texta);
      });
    const unassigned = alignmentByDebate.unassigned.has(id);
    const initialMismatch = mismatchAt(rawSources);
    const shifted = rawSources.slice(1);
    const stripOpeningRapporteur =
      !unassigned &&
      identity.chamber === 'BR' &&
      entry.top !== null &&
      rawSources.length === speakers.length + 1 &&
      (speakers.length === 0 || (initialMismatch >= 0 && mismatchAt(shifted) < 0));
    const sources = stripOpeningRapporteur ? shifted : rawSources;
    const firstMismatch = stripOpeningRapporteur ? -1 : initialMismatch;
    const hasMismatch = unassigned || sources.length !== speakers.length || firstMismatch >= 0;
    if (progress.length && hasMismatch && inScope)
      notices.push(`Some speech links could not be matched in agenda item ${id}.`);
    return {
      ...entry,
      speakers: speakers.map((speaker, speakerIndex) => {
        const [order, , name, rawPad, , kind, start, duration, limit] = speaker;
        const source =
          !unassigned && (firstMismatch < 0 || speakerIndex < firstMismatch)
            ? sources[speakerIndex]
            : undefined;
        const html = source?.protocol?.data.links
          .flatMap(({ documents: links }) => links)
          .find(({ type }) => type === 'HTML');
        const pad = String(rawPad);
        return {
          order,
          name: textOf(name),
          club: /\(([^()]+)\)\s*$/u.exec(name)?.[1] ?? null,
          pad: /^[1-9]\d*$/u.test(pad) ? pad : null,
          kind,
          kind_label: speechKinds.find(({ code }) => code === kind)?.label ?? null,
          start_local: start,
          duration_seconds: durationSeconds(duration),
          limit_minutes: limit,
          protocol_url: checkUrl(html?.link, documentPath, inScope),
          video_url: checkUrl(source?.video, videoPath, inScope),
        };
      }),
    };
  });
  const press = (record.correspondence ?? []).flatMap(({ title, url: href, date: published }) => {
    const url = checkUrl(href, /^\/aktuelles\/pk\//u, true);
    if (!url) return [];
    return [
      {
        title: restrictedLabel(title) ? null : textOf(title),
        date: isoDate(published),
        url,
      },
    ];
  });
  if (withheld > 0) {
    notices.push(
      `${withheld} delisted ${withheld === 1 ? 'link was' : 'links were'} withheld under Parliament’s robots policy.`,
    );
  }
  return {
    id: identity.id,
    number: identity.number,
    citation: record.zitation,
    chamber: identity.chamber,
    period: record.nr_gp_code,
    title: textOf(record.title),
    date,
    documents,
    agenda,
    press,
    notices,
    withheld,
    ...(withheld > 0 ? { withheld_reason: 'delisted' as const } : {}),
  };
}
