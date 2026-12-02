/** src/services/parliament/proceedings/sitting-path.ts — canonical plenary sitting identifiers. */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { ORIGIN } from '../common.js';
import { periodCode, periods } from '../reference-data.js';

/** Accept only literal paths and the canonical Parliament origin. */
export function officialPath(value: string): string {
  const path = value.startsWith(`${ORIGIN}/`) ? value.slice(ORIGIN.length) : value;
  if (!/^\/(?!\/)[A-Za-z0-9/_.#-]+$/u.test(path) || /(?:^|\/)\.{1,2}(?=\/|$)/u.test(path)) {
    throw validationError('Use an official Parliament URL or path without a query.', {
      reason: 'invalid_identifier',
    });
  }
  return path;
}

/** Resolve a concurrent legislative period for the sitting index. */
export function sittingPeriod(value: string | number): string {
  const code = periodCode(value);
  if (!periods.some((period) => period.code === code && period.listed_item_period)) {
    throw validationError('Use an NR legislative period from atparl_list_reference.', {
      reason: 'invalid_filter',
    });
  }
  return code;
}

/** Read the identity from a sitting URL and normalize the documented alias. */
export function sittingPath(value: string) {
  const path = officialPath(value);
  const match = /^\/(?:gegenstand|sitzung)\/([IVX]+|BR)\/(NRSITZ|BRSITZ)\/([1-9]\d*)\/?$/u.exec(
    path,
  );
  const period = match?.[1];
  const family = match?.[2];
  const number = Number(match?.[3]);
  if (!period || (family === 'BRSITZ') !== (period === 'BR') || !Number.isSafeInteger(number)) {
    throw validationError(
      'Use a sitting URL in the form /gegenstand/XXVIII/NRSITZ/44 or /gegenstand/BR/BRSITZ/982.',
      { reason: 'invalid_identifier' },
    );
  }
  const chamber: 'NR' | 'BR' = period === 'BR' ? 'BR' : 'NR';
  const id = `${period}/${family}/${number}`;
  return { path: `/gegenstand/${id}`, id, number, chamber, period };
}
