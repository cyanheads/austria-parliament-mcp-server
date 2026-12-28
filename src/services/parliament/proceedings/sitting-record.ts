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
        time: z.string().nullish(),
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

/** Normalized surname and given-name tokens parsed from a Parliament speaker label. */
export interface ParsedSpeakerName {
  given: string[];
  surname: string;
}

const speakerTitleOrPrefix = new Set([
  'bk',
  'bm',
  'vk',
  'sts',
  'lh',
  'va',
  'prrh',
  'mep',
  'bundesrat',
  'bundesratin',
  'berichterstatter',
  'berichterstatterin',
  'abgeordneter',
  'abgeordnete',
]);

const whitespaceChar = /\s/u;

function stripHtmlTags(value: string): string {
  let open = value.indexOf('<');
  if (open < 0) return value;
  let out = '';
  let emitFrom = 0;
  let close = -1;
  while (open >= 0) {
    if (close <= open) {
      close = value.indexOf('>', open + 1);
      if (close < 0) break;
    }
    const nextOpen = value.indexOf('<', open + 1);
    if (nextOpen >= 0 && nextOpen < close) {
      open = nextOpen;
      continue;
    }
    if (close > open + 1) {
      out += value.slice(emitFrom, open);
      emitFrom = close + 1;
    }
    open = nextOpen;
  }
  return emitFrom === 0 ? value : out + value.slice(emitFrom);
}

function stripTrailingParentheticals(value: string): string {
  let end = value.length;
  while (end > 0) {
    let cursor = end;
    while (cursor > 0 && whitespaceChar.test(value[cursor - 1] ?? '')) cursor--;
    if (cursor < 2 || value[cursor - 1] !== ')') break;
    const open = value.lastIndexOf('(', cursor - 2);
    if (open < 0 || value.indexOf(')', open + 1) !== cursor - 1) break;
    end = open;
  }
  return value.slice(0, end);
}

function isParenthesizedToken(token: string): boolean {
  return (
    token.length >= 2 &&
    token.startsWith('(') &&
    token.endsWith(')') &&
    token.indexOf(')', 1) === token.length - 1 &&
    token.indexOf('(', 1) < 0
  );
}

function sameTokens(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((token, index) => token === b[index]);
}

/** Office-first labels put the name after the portfolio's final clause, before degrees. */
function personalName(label: string): string {
  if (
    !/^(?:(?:Bundesminister|Staatssekretär)(?:in)?|Landeshauptmann|Landeshauptfrau)(?:\s|$)/iu.test(
      label,
    )
  ) {
    const comma = label.indexOf(',');
    return comma < 0 ? label : label.slice(0, comma);
  }
  const clauses = label.split(',');
  for (let i = clauses.length - 1; i >= 0; i--) {
    const words = clauses[i]?.trim().split(/\s+/u);
    if (!words || words.length < 2 || (i === 0 && words.length < 3)) continue;
    const first = words.at(-2);
    const last = words.at(-1);
    if (first && last && /^\p{Lu}\p{Ll}/u.test(first) && /^\p{Lu}\p{Ll}/u.test(last)) {
      return `${first} ${last}`;
    }
  }
  return '';
}

/** Parse normalized surname and given-name tokens from a Parliament speaker display label. */
export function parseSpeakerName(displayName: string): ParsedSpeakerName {
  const plain = stripHtmlTags(displayName).trim();
  const withoutTrailingParens = stripTrailingParentheticals(plain);
  const stripped = stripTrailingParentheticals(personalName(withoutTrailingParens));
  const tokens = fold(stripped).trim().split(/\s+/u).filter(Boolean);
  const surname = tokens.at(-1) ?? '';
  const given = tokens
    .slice(0, -1)
    .filter(
      (token) =>
        !token.includes('.') && !isParenthesizedToken(token) && !speakerTitleOrPrefix.has(token),
    )
    .flatMap((token) => token.split('-').filter(Boolean));
  return { surname, given };
}

function matchesParsedSpeaker(a: ParsedSpeakerName, b: ParsedSpeakerName): boolean {
  if (!a.surname || !b.surname) return false;
  if (a.surname === b.surname) return true;
  const aHyphenated = a.surname.includes('-');
  if (aHyphenated === b.surname.includes('-')) return false;
  const [plain, hyphenated] = aHyphenated ? [b.surname, a.surname] : [a.surname, b.surname];
  const segments = hyphenated.split('-').filter(Boolean);
  if (segments.length <= 1 || !segments.includes(plain)) return false;
  return a.given.length > 0 && sameTokens(a.given, b.given);
}

function sameFullSpeakerName(a: ParsedSpeakerName, b: ParsedSpeakerName): boolean {
  return (
    a.surname !== '' &&
    a.surname === b.surname &&
    a.given.length > 0 &&
    sameTokens(a.given, b.given)
  );
}

function sameSpeakerIdentity(a: ParsedSpeakerName, b: ParsedSpeakerName): boolean {
  if (!matchesParsedSpeaker(a, b)) return false;
  return a.given.length === 0 || b.given.length === 0 || sameTokens(a.given, b.given);
}

/** Match two Parliament speaker labels by exact surname or corroborated hyphenated surname segment. */
export function matchesSpeaker(a: string, b: string): boolean {
  return matchesParsedSpeaker(parseSpeakerName(a), parseSpeakerName(b));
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
  const match = videoPath.exec(parsed.pathname);
  if (parsed.origin !== ORIGIN || !match) return null;
  const id = parsed.searchParams.get('DEBATTE');
  const part = parsed.searchParams.get('DEBATTE_TEIL') ?? '1';
  return id && /^\d+$/u.test(id) && /^[1-9]\d*$/u.test(part)
    ? { id: Number(id), part: Number(part), day: match[1] ? Number(match[1]) : null }
    : null;
}

type Debate = z.infer<typeof debateSchema>;
type Progress = z.infer<typeof progressSchema>;
type Turn = NonNullable<Progress['speeches']>[number];
type Speaker = z.infer<typeof tupleSchema>;

function startSeconds(value: string | null | undefined): number | null {
  if (!value || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u.test(value)) return null;
  return durationSeconds(value.length === 5 ? `${value}:00` : value);
}

// Parliament rounds the two clocks independently. A speech can straddle midnight.
function distanceSeconds(a: number, b: number) {
  const difference = Math.abs(a - b);
  return Math.min(difference, 86_400 - difference);
}

const maxStartDifferenceSeconds = 150;

const presidingOfficerPattern =
  /,\s*(?:(?:(?:Zweite|Dritte)r?\s+)?Präsident(?:in)?\s+des\s+Nationalrates|(?:Vize)?Präsident(?:in)?\s+des\s+Bundesrates)$/iu;

const interruptionTurnPattern =
  /^(?:Präsidium|Ordnungsrufe?|Ruf zur Sache|Sitzungsunterbrechung|Wortmeldung(?:en)? zur Geschäfts(?:behandlung|ordnung))$/iu;

const proceduralTurnPattern =
  /^(?:Abstimmung(?: über einen Antrag zur Geschäftsbehandlung)?|Zuweisung|Fortsetzung der Abstimmung(?:, Ergebnis der namentlichen Abstimmung)?|Fortsetzung der Debatte)$/iu;

function interruption(name: string) {
  return interruptionTurnPattern.test(name) || presidingOfficerPattern.test(name);
}

function hasConsecutiveSpeaker(
  speakers: readonly ParsedSpeakerName[],
  candidate: ParsedSpeakerName,
): boolean {
  for (let index = 1; index < speakers.length; index++) {
    const previous = speakers[index - 1];
    const current = speakers[index];
    if (
      previous &&
      current &&
      sameSpeakerIdentity(previous, candidate) &&
      sameSpeakerIdentity(current, candidate)
    ) {
      return true;
    }
  }
  return false;
}

interface TimedSpeaker {
  name: ParsedSpeakerName;
  start: number | null;
}

function speakingTurns(entries: Progress[], speakers: Speaker[]) {
  const people = speakers.map((speaker) => ({
    name: parseSpeakerName(speaker[2]),
    start: startSeconds(speaker[6]),
  }));
  const parsedSpeakers = people.map(({ name }) => name);
  const sources: (TimedSpeaker & { turn: Turn })[] = [];
  let lastParsed: ParsedSpeakerName | null = null;
  let lastWasRapporteur = false;
  let interrupted = false;
  for (const entry of entries) {
    for (const turn of entry.speeches ?? []) {
      const name = turn.texta.trim();
      if (interruption(name)) {
        if (sources.length > 0) interrupted = true;
        continue;
      }
      if (proceduralTurnPattern.test(name) || /^(?:TOP \d+|Aktuelle Stunde)(?:\s|$)/iu.test(name)) {
        interrupted = false;
        continue;
      }
      const parsed = parseSpeakerName(name);
      const start = startSeconds(turn.time);
      if (
        lastParsed &&
        /\(fortsetzend\)$/iu.test(name) &&
        matchesParsedSpeaker(lastParsed, parsed)
      ) {
        interrupted = false;
        continue;
      }
      const isRapporteur = /^Berichterstatter(?:in)?\s/iu.test(name);
      const isProcedurePoint = /\(zur Geschäftsbehandlung\)$/iu.test(name);
      if (isRapporteur || isProcedurePoint) {
        const listed = people.some((speaker) => {
          if (!sameSpeakerIdentity(speaker.name, parsed)) return false;
          return (
            speaker.start === null ||
            start === null ||
            distanceSeconds(start, speaker.start) <= maxStartDifferenceSeconds
          );
        });
        if (!listed) {
          if (isProcedurePoint && sources.length > 0) interrupted = true;
          continue;
        }
      } else if (
        lastParsed &&
        !lastWasRapporteur &&
        interrupted &&
        sameFullSpeakerName(lastParsed, parsed) &&
        parsedSpeakers.some((speaker) => sameSpeakerIdentity(speaker, parsed)) &&
        !hasConsecutiveSpeaker(parsedSpeakers, parsed)
      ) {
        interrupted = false;
        continue;
      }
      interrupted = false;
      lastParsed = parsed;
      lastWasRapporteur = isRapporteur;
      sources.push({ name: parsed, start, turn });
    }
  }
  return { people, sources };
}

function corroboratedSequence(entry: Progress, debate: Debate) {
  const { people, sources } = speakingTurns([entry], debate.speeches ?? []);
  return (
    people.length === sources.length &&
    people.every(({ name }, index) => {
      const source = sources[index];
      return source && sameSpeakerIdentity(name, source.name);
    })
  );
}

function assignProgress(debates: Debate[], progress: Progress[], videoPath: RegExp) {
  const assigned = new Map<string, Progress[]>();
  const assignedLastPart = new Map<string, number>();
  const unassigned = new Set<string>();
  for (const entry of progress) {
    if (!entry.speeches?.length) continue;
    const explicit = videoKey(entry.video, videoPath);
    const continuation = /^Fortsetzung der Tagesordnung (TOP \d+(?:-\d+)?)$/iu.exec(
      entry.text.trim(),
    )?.[1];
    const siblingKeys = new Map(
      entry.speeches.flatMap(({ video, texta }) => {
        if (interruption(texta.trim())) return [];
        const key = videoKey(video, videoPath);
        return key ? [[`${key.id}:${key.day}:${key.part}`, key] as const] : [];
      }),
    );
    const childKey = siblingKeys.size === 1 ? siblingKeys.values().next().value : undefined;
    const key = explicit ?? childKey;
    const top = /^[Tt][Oo][Pp] \d+(?:-\d+)?/u.exec(entry.text)?.[0] ?? continuation;
    const candidates = debates.filter((debate) =>
      key ? debate.id === key.id : continuation && debate.top === continuation,
    );
    // A day in the path selects the agenda part. DEBATTE_TEIL still orders its continuations.
    const agendaPart = key?.day ?? key?.part;
    const exact = candidates.find(({ part }) => part === agendaPart);
    // The record sometimes aggregates all protocol parts into its only agenda entry for that TOP.
    const sole = candidates.length === 1 ? candidates[0] : undefined;
    const soleContinuation = Boolean(key && !key.day && sole && key.part > sole.part);
    const unmatched =
      !key && continuation
        ? candidates.filter(({ id, part }) => !assigned.has(debateKey(id, part)))
        : [];
    const ordered = unmatched[0];
    const previous =
      ordered && candidates.find(({ id, part }) => id === ordered.id && part === ordered.part - 1);
    const matchesOrdered =
      previous &&
      assigned.has(debateKey(previous.id, previous.part)) &&
      ordered &&
      corroboratedSequence(entry, ordered);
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
        explicit.day !== childKey.day ||
        (sole ? childKey.part < explicit.part : explicit.part !== childKey.part));
    // Multi-day budget groups can keep the first day's TOP label despite a new agenda range.
    const conflictingTop =
      top &&
      debate?.top &&
      top !== debate.top &&
      !(explicit?.day && childKey && exact && corroboratedSequence(entry, exact));
    if (!debate || (key?.day && !exact) || conflictingTop || siblingKeys.size > 1 || keyMismatch) {
      for (const candidate of candidates) unassigned.add(debateKey(candidate.id, candidate.part));
      continue;
    }
    const id = debateKey(debate.id, debate.part);
    const existing = assigned.get(id) ?? [];
    const lastPart = assignedLastPart.get(id);
    if (
      !soleContinuation &&
      agendaPart !== debate.part &&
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

function nearest(person: TimedSpeaker, candidates: TimedSpeaker[], from = 0) {
  if (person.start === null) return -1;
  let best = -1;
  let distance = maxStartDifferenceSeconds + 1;
  for (let i = from; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (!candidate || candidate.start === null) continue;
    const delta = distanceSeconds(person.start, candidate.start);
    if (delta > distance || !sameSpeakerIdentity(person.name, candidate.name)) continue;
    best = delta === distance ? -1 : i;
    distance = delta;
  }
  return best;
}

/** Keep verified order when clocks are absent. After a gap require mutual nearest matches. */
function alignTurns({ people, sources }: ReturnType<typeof speakingTurns>, brTop: boolean) {
  function ordered(offset: number) {
    return people.every(({ name }, index) => {
      const source = sources[index + offset];
      return source && matchesParsedSpeaker(name, source.name);
    });
  }
  // Some older Bundesrat TOPs start with an unlabeled committee report.
  if (
    brTop &&
    sources.length === people.length + 1 &&
    (!people.length || !ordered(0)) &&
    ordered(1)
  ) {
    sources.shift();
  }

  let cursor = 0;
  let inSequence = true;
  const matches = people.map((person, index) => {
    const { name, start } = person;
    const next = sources[cursor];
    if (inSequence && next && matchesParsedSpeaker(name, next.name)) {
      if (
        start === null ||
        next.start === null ||
        (people.length === sources.length && sameSpeakerIdentity(name, next.name))
      ) {
        cursor++;
        return next.turn;
      }
    }
    inSequence = false;
    const best = nearest(person, sources, cursor);
    const source = sources[best];
    if (!source || nearest(source, people) !== index) return null;
    cursor = best + 1;
    return source.turn;
  });
  return { matches, mismatch: matches.includes(null) || sources.length !== people.length };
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
  const videoPath = new RegExp(`^/aktuelles/mediathek/${identity.id}(?:/([1-9][0-9]*))?/?$`, 'u');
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
    const unassigned = alignmentByDebate.unassigned.has(id);
    const alignment = unassigned
      ? null
      : alignTurns(
          speakingTurns(alignmentByDebate.assigned.get(id) ?? [], speakers),
          identity.chamber === 'BR' && entry.top !== null,
        );
    if (progress.length && (!alignment || alignment.mismatch) && inScope)
      notices.push(`Some speech links could not be matched in agenda item ${id}.`);
    return {
      ...entry,
      speakers: speakers.map((speaker, speakerIndex) => {
        const [order, , name, rawPad, , kind, start, duration, limit] = speaker;
        const source = alignment?.matches[speakerIndex];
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
