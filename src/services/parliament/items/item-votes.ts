/** Club votes as recorded within each chamber's proceedings. */
import type { z } from '@cyanheads/mcp-ts-core';
import { clubAlias } from '../reference-data.js';
import type { ItemDetail, ItemStage, sourceVote } from './item-history-schema.js';
import type { Chamber } from './item-identity.js';
import { parseRollCallTally } from './roll-call.js';

type Vote = ItemDetail['votes'][number];
type StructuredVote = z.infer<typeof sourceVote>;

const readingOrDecision =
  /(?:\b(?:in\s+)?(erster|zweiter|dritter|[123]\.)\s+Lesung\b)|(\b(?:angenommen|abgelehnt|beschlossen|kein Einspruch|keinen Einspruch|Einspruch zu erheben|Zustimmung erteilt)\b)/i;
const positionHead = /\b(Dafür|Dagegen)\s*:/giu;
const standaloneVoteWording =
  /^(mehrstimmig|wechselnde Mehrheiten|einstimmig|namentliche Abstimmung)(?:[ \t]+\(([^\r\n]*)\))?$/im;

/** Hide parenthetical positions and separators without changing source offsets. */
function topLevelText(text: string): string {
  let depth = 0;
  return text.replace(/[\s\S]/g, (char) => {
    if (char === '(') depth++;
    const visible = depth === 0 ? char : ' ';
    if (char === ')' && depth > 0) depth--;
    return visible;
  });
}

function topLevelPositions(topLevel: string) {
  const headers = [...topLevel.matchAll(positionHead)];
  return headers.map((header, index) => {
    const start = header.index + header[0].length;
    const nextStart = headers[index + 1]?.index ?? topLevel.length;
    const segment = topLevel.slice(start, nextStart);
    const lineEnd = segment.indexOf('\n');
    return {
      index: header.index,
      inFavor: header[1]?.toLocaleLowerCase('de-AT') === 'dafür',
      names: lineEnd === -1 ? segment : segment.slice(0, lineEnd),
    };
  });
}

function matchesResult(vote: Vote, result: NonNullable<StructuredVote['result']>): boolean {
  return (
    vote.clubs.length === result.length &&
    result.every(({ text, code, infavor }) =>
      vote.clubs.some(
        (club) => club.in_favor === infavor && (club.name === text || (code && club.code === code)),
      ),
    )
  );
}

/** A phase vote can supply seat counts only to a stage it actually describes. */
export function stageVotes(
  stages: ItemStage[],
  phase: number | null,
  chamber: Chamber,
  period: string,
  structured?: StructuredVote | null,
): Vote[] {
  const votes: Vote[] = [];
  for (const stage of stages) {
    const text = stage.text;
    if (!text) continue;
    const topLevel = topLevelText(text);
    const split = /\bGetrennte Abstimmung\b/i.exec(topLevel);
    const positions = split ? [] : topLevelPositions(topLevel);
    const voteMarker = split ?? positions[0];
    const standalone = voteMarker ? null : standaloneVoteWording.exec(text);
    const match = readingOrDecision.exec(topLevel);
    if (!match && !voteMarker && !standalone) continue;
    const outcome =
      /\b(angenommen|abgelehnt|beschlossen|mehrheitlich|einstimmig)\b/i
        .exec(topLevel)?.[1]
        ?.toLowerCase() ?? null;
    const reading = match?.[1]
      ? /^e|^1/i.test(match[1])
        ? 1
        : /^z|^2/i.test(match[1])
          ? 2
          : 3
      : null;
    if (reading === null && !voteMarker && !standalone && /^Beschluss im /i.test(text)) continue;
    const clubs = positions.flatMap(({ names, inFavor }) =>
      names.split(/[,;]/u).flatMap((name) => {
        const value = name.trim();
        return value && value !== '-'
          ? [
              {
                ...clubAlias(value, chamber, period, /^[A-Z]$/.test(value)),
                seats: null,
                in_favor: inFavor,
              },
            ]
          : [];
      }),
    );
    const rollCall =
      standalone?.[1]?.toLowerCase() === 'namentliche abstimmung' && standalone[2]
        ? parseRollCallTally(standalone[2])
        : undefined;
    votes.push({
      phase,
      chamber,
      date: stage.date,
      reading,
      decision: reading === null ? (text.split('\n').at(0) ?? null) : null,
      outcome,
      text: voteMarker ? text.slice(voteMarker.index) : (standalone?.[0] ?? null),
      clubs,
      ...(rollCall ? { roll_call: rollCall } : {}),
    });
  }
  const result = structured?.result;
  if (!result?.length) return votes;
  const matches = votes.filter((vote) => matchesResult(vote, result));
  // A Nationalrat phase vote summarizes the final reading when its result matches that stage.
  const linked =
    matches.find((vote) => vote.reading === 3) ?? (matches.length === 1 ? matches[0] : undefined);
  if (linked) {
    linked.clubs = result.flatMap(({ text, code, fraction, infavor }) => {
      const name = text ?? (code ? clubAlias(code, chamber, period, true).name : null);
      return name
        ? [
            {
              name,
              code: code ?? clubAlias(name, chamber, period, false).code,
              seats: fraction ?? null,
              in_favor: infavor ?? null,
            },
          ]
        : [];
    });
  }
  return votes;
}
