/** src/services/parliament/proceedings/sitting-path.ts — canonical plenary sitting identifiers. */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { ORIGIN } from '../parliament-origin.js';
import { periodCode, periods } from '../reference-data.js';

/** Accept only literal paths and the canonical Parliament origin. */
export function officialPath(value: string): string {
  const path = literalPath(value);
  if (!path) {
    throw validationError('Use an official Parliament URL or path without a query.', {
      reason: 'invalid_identifier',
    });
  }
  return path;
}

function literalPath(value: string): string | undefined {
  const path = value.startsWith(`${ORIGIN}/`) ? value.slice(ORIGIN.length) : value;
  return /^\/(?!\/)[A-Za-z0-9/_.#-]+$/u.test(path) && !/(?:^|\/)\.{1,2}(?=\/|$)/u.test(path)
    ? path
    : undefined;
}

/** Resolve a concurrent legislative period for the sitting index. */
export function sittingPeriod(value: string | number): string {
  const code = periodCode(value);
  if (!periods.some((period) => period.code === code && period.member_chamber === 'NR')) {
    throw validationError('Use an NR legislative period from atparl_list_reference.', {
      reason: 'invalid_filter',
    });
  }
  return code;
}

/** Read an official sitting identity, including historical Bundesrat and the documented alias. */
export function trySittingPath(value: string) {
  const path = literalPath(value);
  if (!path) return;
  const match =
    /^\/(?:gegenstand|sitzung|sitzunghis)\/([IVX]+|BR|BR1RP)\/(NRSITZ|BRSITZ)\/([1-9]\d*)\/?$/u.exec(
      path,
    );
  const period = match?.[1];
  const family = match?.[2];
  const number = Number(match?.[3]);
  const isBundesrat = period === 'BR' || period === 'BR1RP';
  if (!period || (family === 'BRSITZ') !== isBundesrat || !Number.isSafeInteger(number)) return;
  const chamber: 'NR' | 'BR' = isBundesrat ? 'BR' : 'NR';
  const id = `${period}/${family}/${number}`;
  return { path: `/gegenstand/${id}`, id, number, chamber, period };
}

/** Validate caller-supplied sitting identifiers. */
export function sittingPath(value: string) {
  const identity = trySittingPath(value);
  if (!identity) {
    throw validationError(
      'Use a sitting URL from atparl_search_sittings, such as /gegenstand/XXVIII/NRSITZ/44, /gegenstand/BR/BRSITZ/982 or /gegenstand/BR1RP/BRSITZ/91.',
      { reason: 'invalid_identifier' },
    );
  }
  return identity;
}
