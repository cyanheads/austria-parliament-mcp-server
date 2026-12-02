/** Club votes as recorded within each chamber's proceedings. */
import type { z } from '@cyanheads/mcp-ts-core';
import { clubAlias } from '../reference-data.js';
import type { ItemDetail, ItemStage, sourceVote } from './item-history-schema.js';
import type { Chamber } from './item-identity.js';

type Vote = ItemDetail['votes'][number];
type StructuredVote = z.infer<typeof sourceVote>;

const readingOrDecision =
  /(?:\b(?:in\s+)?(erster|zweiter|dritter|[123]\.)\s+Lesung\b)|(\b(?:angenommen|abgelehnt|beschlossen|kein Einspruch|keinen Einspruch|Einspruch zu erheben|Zustimmung erteilt)\b)/i;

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
    if (!stage.text) continue;
    const match = readingOrDecision.exec(stage.text);
    if (!match) continue;
    const outcome =
      /\b(angenommen|abgelehnt|beschlossen|mehrheitlich|einstimmig)\b/i
        .exec(stage.text)?.[1]
        ?.toLowerCase() ?? null;
    const reading = match[1]
      ? /^e|^1/i.test(match[1])
        ? 1
        : /^z|^2/i.test(match[1])
          ? 2
          : 3
      : null;
    const positions = [
      ...stage.text.matchAll(
        /\b(Dafür|Dagegen)\s*:\s*(.*?)(?=(?:[,\s]+Dafür|[,\s]+Dagegen)\s*:|$)/giu,
      ),
    ];
    if (
      !positions.length &&
      !outcome &&
      reading === null &&
      !/Einspruch|Zustimmung/i.test(stage.text)
    )
      continue;
    if (reading === null && !positions.length && /^Beschluss im /i.test(stage.text)) continue;
    const clubs = positions.flatMap(([, position, names]) =>
      (names ?? '')
        .split(/[,;]\s*/)
        .map((value) => value.trim())
        .filter(Boolean)
        .map((value) => ({
          ...clubAlias(value, chamber, period, /^[A-Z]$/.test(value)),
          seats: null,
          in_favor: position?.toLocaleLowerCase('de-AT') === 'dafür',
        })),
    );
    const [sourceVoteText] = positions;
    votes.push({
      phase,
      chamber,
      reading,
      decision: reading === null ? (stage.text.split('\n').at(0) ?? null) : null,
      outcome,
      text: sourceVoteText ? stage.text.slice(sourceVoteText.index) : null,
      clubs,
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
