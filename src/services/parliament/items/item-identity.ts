/** Item families, canonical routes and citation resolution. */
import { JsonRpcErrorCode, McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { absoluteUrl } from '../common.js';
import { itemTypes, periodCode } from '../reference-data.js';
import type { Delistings } from '../source.js';

export const families = {
  RV: 'government_bill',
  ANTR: 'motion',
  'ANTR-BR': 'motion',
  AUB: 'committee_report',
  'AUB-BR': 'committee_report',
  BNR: 'resolution',
  PET: 'petition',
  J_JPR_M: 'written_question',
  'J_JPR_M-BR': 'written_question',
} as const;

export type Chamber = 'NR' | 'BR';
export type Family = (typeof families)[keyof typeof families];
export type ItemSelector = {
  id?: string | undefined;
  url?: string | undefined;
  citation?: string | undefined;
  period?: string | number | undefined;
};

export function familyOf(vhg: string): Family | undefined {
  return Object.hasOwn(families, vhg) ? families[vhg as keyof typeof families] : undefined;
}

export function invalidIdentifier(): never {
  throw validationError(
    'Supply one canonical item ID, Parliament /gegenstand/ URL, or recognized citation. Nationalrat citations require a legislative period.',
    { reason: 'invalid_identifier' },
  );
}

export function upstreamContract(message: string): never {
  throw new McpError(JsonRpcErrorCode.SerializationError, message, { reason: 'upstream_contract' });
}

export function itemPath(url: string): string | null {
  const match =
    /^(?:https:\/\/www\.parlament\.gv\.at)?(\/gegenstand\/(?:[IVX]+|BR)\/[A-Z][A-Z0-9-]*\/[1-9]\d*)\/?$/.exec(
      url,
    );
  return match?.[1] ?? null;
}

export function isQuestionOrAnswer(value: string): boolean {
  return (
    /\/(?:J(?:PR|MIN|PRPR)?(?:-BR)?|M(?:-BR)?|AB[A-Z]*(?:-BR)?)(?:\/|\b)/i.test(value) ||
    /\/(?:gegenstand|dokument)\/[^/]+\/(?:J(?:PR|MIN|PRPR)?(?:-BR)?|M(?:-BR)?|AB[A-Z]*(?:-BR)?)(?:\/|$)/i.test(
      value,
    )
  );
}

export function isAnswer(value: string): boolean {
  return /\/(?:AB|ABPR|ABM)(?:-BR)?(?:\/|$)/.test(value);
}

export function safeUrl(value: string | undefined, policy: Delistings): string | null {
  const url = value && absoluteUrl(value);
  return url && !policy.blocked(url) ? url : null;
}

/** Parliament prints one suffix after the repeated number for a bill with an addendum. */
export function primaryCitation(value: string): string {
  const parts = value.split(' und Zu ');
  const first = parts[0] ?? value;
  if (parts.length === 2 && /^[1-9]\d*$/.test(first) && parts[1] === first + ' d.B.') {
    return parts[1];
  }
  return parts.every((part) => part === first) ? first : value;
}

export function safeCitation(value: string): boolean {
  return /^(?:[1-9]\d*(?: d\.B\.|\/[A-Z]+(?:\(E\))?(?:-BR)?(?:\/\d{2,4})?|\/BR d\.B\.)|[A-Z]+(?:-BR)?-[1-9]\d*(?:\/\d{2,4})?)(?: und Zu [1-9]\d*\/[A-Z]+(?:\(E\))?(?:-BR)?(?:\/\d{2,4})?)*$/.test(
    primaryCitation(value),
  );
}

export type ResolvedItem = {
  path: string;
  citation: string | null;
  mode: 'history' | 'reference' | 'excluded';
  period: string | null;
};

export function resolveItem(selector: ItemSelector): ResolvedItem {
  const { id, url, citation, period } = selector;
  if (
    Number(Boolean(id)) + Number(Boolean(url)) + Number(Boolean(citation)) !== 1 ||
    (period !== undefined && !citation)
  )
    invalidIdentifier();
  if (citation) {
    const value = primaryCitation(citation.trim().replace(/\s+/g, ' '));
    const parts =
      /^(?<number>[1-9]\d*)(?: (?<db>d\.B\.)|\/(?<suffix>[A-Z]+(?:\(E\))?(?:-BR)?|BR d\.B\.)(?:\/(?<year>\d{2,4}))?)$/.exec(
        value,
      )?.groups ??
      /^(?<suffix>[A-Z]+(?:-BR)?)-(?<number>[1-9]\d*)(?:\/(?<year>\d{2,4}))?$/.exec(value)?.groups;
    if (!parts) invalidIdentifier();
    const suffix = parts.db ?? parts.suffix;
    const br = suffix?.endsWith('-BR') || suffix === 'BR d.B.';
    if ((br && period !== undefined) || (!br && period === undefined)) invalidIdentifier();
    const gp = br ? 'BR' : periodCode(period ?? '');
    if (!br && !/^[IVX]+$/.test(gp)) invalidIdentifier();
    const form = parts.db
      ? 'number_space_suffix'
      : /^\d/.test(value)
        ? parts.year
          ? 'slash_year'
          : 'slash'
        : parts.year
          ? 'hyphen_year'
          : 'hyphen';
    const ityp = itemTypes
      .filter((entry) => entry.chamber === (br ? 'BR' : 'NR'))
      .flatMap((entry) => entry.subtypes)
      .find(
        (subtype) =>
          subtype.sample?.citation_suffix === suffix && subtype.sample?.citation_form === form,
      )?.sample?.ityp;
    const special =
      (suffix === 'ME' && form === 'slash') ||
      (isAnswer(`/${suffix}`) && (form === 'slash' || form === 'slash_year'));
    if (!ityp && !special) invalidIdentifier();
    return {
      path: `/gegenstand/${gp}/${ityp ?? suffix}/${parts.number}`,
      citation: value,
      mode: suffix === 'ME' ? 'reference' : special ? 'excluded' : 'history',
      period: br ? null : gp,
    };
  }
  const path = itemPath(id ? `/gegenstand/${id}` : (url ?? ''));
  if (!path || (id && path !== `/gegenstand/${id}`)) invalidIdentifier();
  const [, , gp, ityp] = path.split('/');
  if (!gp || !ityp) invalidIdentifier();
  if (gp !== 'BR' && periodCode(gp) !== gp) invalidIdentifier();
  const matching = itemTypes.some(
    (type) =>
      type.chamber === (gp === 'BR' ? 'BR' : 'NR') &&
      type.subtypes.some((subtype) => subtype.sample?.ityp === ityp),
  );
  if (!matching && ityp !== 'ME' && !isAnswer(`/${ityp}`)) invalidIdentifier();
  if (ityp === 'ME' && gp === 'BR') invalidIdentifier();
  return {
    path,
    citation: null,
    mode: ityp === 'ME' ? 'reference' : isAnswer(`/${ityp}`) ? 'excluded' : 'history',
    period: gp === 'BR' ? null : gp,
  };
}
