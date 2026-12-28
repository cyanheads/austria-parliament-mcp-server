/** @fileoverview Procedural suffixes on otherwise withheld written-question index rows. */
import { z } from '@cyanheads/mcp-ts-core';
import { isoDate } from '../common.js';
import type { Chamber } from './item-identity.js';
import { writtenAnswerCitation } from './written-answer-citation.js';

const calendarDate = z.iso.date();
export const indexedQuestion = z
  .object({
    outcome: z
      .enum(['open', 'answered', 'answered_orally', 'urgent', 'withdrawn', 'not_answered'])
      .describe('Index marker only. Open indicates a published deadline, even after a reply.'),
    deadline: calendarDate.nullable().describe('Austrian deadline when present in the index.'),
    answers: z
      .array(z.string().describe('Published written answer citation.'))
      .describe('Written citations in index order. Check atparl_get_item for answer dates.'),
  })
  .nullable()
  .optional()
  .describe(
    'Written-question index only. Check passed deadlines and answer dates with atparl_get_item. Null for unknown endings.',
  );

/** Extract only a complete terminal marker followed by a club attribution. */
export function questionIndex(
  path: string | null | undefined,
  chamber: Chamber,
): Exclude<z.infer<typeof indexedQuestion>, undefined> {
  if (!path) return null;
  const value = path.trimEnd();
  const club = value.lastIndexOf(' (');
  if (club < 0 || !/^ \([\p{L}-]+(?:, [\p{L}-]+)*\)$/u.test(value.slice(club))) return null;
  const body = value.slice(0, club);
  const empty = { deadline: null, answers: [] };
  if (body.endsWith(' (zurückgezogen)')) return { outcome: 'withdrawn', ...empty };
  const separator = body.lastIndexOf(' - ');
  if (separator < 0) return null;
  const marker = body.slice(separator + 3);
  if (marker === 'Dringliche Anfrage') return { outcome: 'urgent', ...empty };
  if (marker === 'Anfrage wurde nicht beantwortet') return { outcome: 'not_answered', ...empty };
  if (marker === 'mündlich beantwortet') return { outcome: 'answered_orally', ...empty };
  const date = /^Frist für die Beantwortung (\d{2}\.\d{2}\.\d{4})$/u.exec(marker)?.[1];
  if (date) {
    const deadline = calendarDate.safeParse(isoDate(date));
    return deadline.success ? { outcome: 'open', deadline: deadline.data, answers: [] } : null;
  }
  const prefix = 'beantwortet durch ';
  if (!marker.startsWith(prefix)) return null;
  const answers = marker.slice(prefix.length).split(', ');
  for (const [index, answer] of answers.entries()) {
    const token = index > 0 && answer.startsWith('Zu ') ? answer.slice(3) : answer;
    if (!writtenAnswerCitation(token, chamber)) return null;
  }
  return { outcome: 'answered', answers, deadline: null };
}
