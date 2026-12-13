/** @fileoverview Published Austrian Parliament roll-call tally formats. */
import { z } from '@cyanheads/mcp-ts-core';

/** The complete ballot counts when the published wording can be parsed. */
export const rollCallTally = z
  .object({
    cast: z.number().int().nonnegative().describe('Published number of ballots cast.'),
    yes: z.number().int().nonnegative().describe('Published number of yes votes.'),
    no: z.number().int().nonnegative().describe('Published number of no votes.'),
  })
  .describe('Published roll-call tally, when all three counts are available.');

/** Read the tally in either chamber's observed form after normalizing whitespace. */
export function parseRollCallTally(comment: string): z.infer<typeof rollCallTally> | undefined {
  const normalized = comment.replace(/\s+/gu, ' ').trim();
  const match =
    /^abgegebene Stimmen: (\d+)[;,] (?:davon )?Ja-Stimmen: (\d+), Nein-Stimmen: (\d+)(?:; .+)?$/i.exec(
      normalized,
    ) ??
    /^abgegebene Stimmen: (\d+)[;,] (\d+) Ja-Stimmen, (\d+) Nein-Stimmen(?:; .+)?$/i.exec(
      normalized,
    );
  if (!match) return undefined;
  const [, cast, yes, no] = match;
  const parsed = rollCallTally.safeParse({ cast: Number(cast), yes: Number(yes), no: Number(no) });
  if (!parsed.success || parsed.data.yes + parsed.data.no !== parsed.data.cast) return undefined;
  return parsed.data;
}
