/** Item families, canonical routes and citation resolution. */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { absoluteUrl, uppercaseIdentifier } from '../common.js';
import { itemTypes, periodCode } from '../reference-data.js';
import { restrictedFamily } from '../restricted-record.js';
import type { Delistings } from '../source.js';

const families = {
  RV: 'government_bill',
  RVS: 'treaty',
  ANTR: 'motion',
  'ANTR-BR': 'motion',
  AUB: 'committee_report',
  'AUB-BR': 'committee_report',
  III: 'report',
  'III-BR': 'report',
  BNR: 'resolution',
  PET: 'petition',
  BI: 'citizens_initiative',
  J_JPR_M: 'written_question',
  'J_JPR_M-BR': 'written_question',
} as const;

const reportCitation = /^III-(?<number>[1-9]\d*)(?:-BR\/(?<year>\d{2}|\d{4}))? d\.B\.$/;
const reportAddendum =
  /^(III-[1-9]\d*)( d\.B\.)? und [Zz]u \1(-BR\/(?:\d{2}|\d{4}))? d\.B\.(?: \[(?:1 u\. 2|1-3)\])?$/;
const replacedReport = /^\(Zu (III-[1-9]\d* d\.B\.)\)-\(Ersetzt \1\)$/;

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

function invalidIdentifier(): never {
  throw validationError(
    'Supply one canonical item ID, Parliament /gegenstand/ URL, or recognized citation. Nationalrat citations such as 2238 d.B., 1/A(E), 3000/J and III-100 d.B. require a period. Only numbered Beilagen citations accept an inline period, as in 2238 BlgNR 27. GP. Omit period for Bundesrat citations such as 11416/BR d.B.',
    { reason: 'invalid_identifier' },
  );
}

export function itemPath(url: string): string | null {
  const match =
    /^(?:https:\/\/www\.parlament\.gv\.at)?(\/gegenstand\/(?:[IVX]+|BR)\/[A-Z][A-Z0-9-]*\/[1-9]\d*)\/?$/.exec(
      url,
    );
  return match?.[1] ?? null;
}

export function safeUrl(value: string | null | undefined, policy: Delistings): string | null {
  const url = value && absoluteUrl(value);
  return url && !policy.blocked(url) ? url : null;
}

/** Canonical selector for published addenda that identify the same item. */
export function primaryCitation(value: string): string {
  const replacement = replacedReport.exec(value);
  if (replacement?.[1]) return replacement[1];
  const report = reportAddendum.exec(value);
  if (report && !(report[2] && report[3])) return `${report[1]}${report[3] ?? ''} d.B.`;
  const parts = value.split(/ und [Zz]u /).map((part, index) => {
    const citation = index ? part.replace(/ \[1 u\. 2\]$/, '') : part;
    return citation.replace(/ d\.B$/, ' d.B.');
  });
  const first = parts[0] ?? value;
  if (parts.length === 2 && /^[1-9]\d*(?:\/BR)?$/.test(first) && parts[1] === `${first} d.B.`) {
    return parts[1];
  }
  return parts.every((part) => part === first) ? first : value;
}

export function safeCitation(value: string): boolean {
  const primary = primaryCitation(value);
  return (
    reportCitation.test(primary) ||
    /^(?:[1-9]\d*(?: d\.B\.|\/[A-Z][A-Z0-9]*(?:\(E\))?(?:-BR)?(?:\/\d{2,4})?|\/BR d\.B\.)|[A-Z]+(?:-BR)?-[1-9]\d*(?:\/\d{2,4})?)(?: und [Zz]u [1-9]\d*\/[A-Z][A-Z0-9]*(?:\(E\))?(?:-BR)?(?:\/\d{2,4})?)*$/.test(
      primary,
    )
  );
}

/** Verify a published report citation names the report on its associated route. */
export function reportCitationMatchesPath(citation: string, path: string): boolean {
  const parts = reportCitation.exec(primaryCitation(citation))?.groups;
  if (!parts) return false;
  const [, , gp, type, number] = path.split('/');
  return (
    parts.number === number &&
    (parts.year ? gp === 'BR' && type === 'III-BR' : gp !== 'BR' && type === 'III')
  );
}

export type ResolvedItem = {
  path: string;
  citation: string | null;
  mode: 'history' | 'reference' | 'excluded' | 'unsupported';
  period: string | null;
};

/** Reader spellings apply to the shared Beilagen series only, never to upstream identifiers. */
const nrBeilagen =
  /^(?:(?:RV|ErläutRV|ErlRV|AB) )?([1-9]\d*) (?:d\.? ?B\.?|der Beilagen|BlgNR)(?: (\()?([IVX]+|[1-9]\d*)\.? ?GP\.?(\))?)?$/iu;

export function resolveItem(selector: ItemSelector): ResolvedItem {
  const { id, url, citation, period: suppliedPeriod } = selector;
  if (
    Number(Boolean(id)) + Number(Boolean(url)) + Number(Boolean(citation)) !== 1 ||
    (suppliedPeriod !== undefined && !citation)
  )
    invalidIdentifier();
  if (citation) {
    const normalized = citation.trim().replace(/\s+/g, ' ');
    const alias = nrBeilagen.exec(normalized);
    if (Boolean(alias?.[2]) !== Boolean(alias?.[4])) invalidIdentifier();
    const inline = alias?.[3];
    if (inline && suppliedPeriod !== undefined && periodCode(inline) !== periodCode(suppliedPeriod))
      invalidIdentifier();
    const period = inline ?? suppliedPeriod;
    const canonical = alias
      ? `${alias[1]} d.B.`
      : normalized.replace(/^([1-9]\d*) BlgBR$/iu, '$1/BR d.B.');
    const value = primaryCitation(
      uppercaseIdentifier(canonical)
        .replace(/\bD\.B\b/g, 'd.B')
        .replace(/\bUND ZU\b/g, 'und Zu')
        .replace(/\bZU\b/g, 'Zu')
        .replace(/\bERSETZT\b/g, 'Ersetzt')
        .replace(/\bU\.(?= \d)/g, 'u.'),
    );
    const report = reportCitation.exec(value)?.groups;
    if (report) {
      const br = report.year !== undefined;
      if (br === (period !== undefined)) invalidIdentifier();
      const gp = br ? 'BR' : periodCode(period ?? '');
      if (!br && !/^[IVX]+$/.test(gp)) invalidIdentifier();
      return {
        path: `/gegenstand/${gp}/${br ? 'III-BR' : 'III'}/${report.number}`,
        citation: value,
        mode: 'history',
        period: br ? null : gp,
      };
    }
    const parts =
      /^(?<number>[1-9]\d*)(?: (?<db>d\.B\.)|\/(?<suffix>[A-Z][A-Z0-9]*(?:\(E\))?(?:-BR)?|BR d\.B\.)(?:\/(?<year>\d{2,4}))?)$/.exec(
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
          subtype.sample.citation_suffix === suffix && subtype.sample.citation_form === form,
      )?.sample.ityp;
    const special =
      (suffix === 'ME' && form === 'slash') ||
      (suffix &&
        restrictedFamily(suffix) === 'answer' &&
        (form === 'slash' || form === 'slash_year'));
    if (!ityp && !special) invalidIdentifier();
    return {
      path: `/gegenstand/${gp}/${ityp ?? suffix}/${parts.number}`,
      citation: value,
      mode: suffix === 'ME' ? 'reference' : special ? 'excluded' : 'history',
      period: br ? null : gp,
    };
  }
  const idPath = id ? `/gegenstand/${uppercaseIdentifier(id)}` : undefined;
  const path = itemPath(idPath ?? url ?? '');
  if (!path || (idPath && path !== idPath)) invalidIdentifier();
  const [, , gp, ityp] = path.split('/');
  if (!gp || !ityp) invalidIdentifier();
  if (gp !== 'BR' && periodCode(gp) !== gp) invalidIdentifier();
  const groups = itemTypes.filter((type) =>
    type.subtypes.some((subtype) => subtype.sample.ityp === ityp),
  );
  const matching = groups.some((type) => type.chamber === (gp === 'BR' ? 'BR' : 'NR'));
  const restricted = restrictedFamily(ityp);
  if ((!matching && groups.length) || restricted === 'statement') invalidIdentifier();
  if (ityp === 'ME' && gp === 'BR') invalidIdentifier();
  const mode =
    ityp === 'ME'
      ? 'reference'
      : restricted === 'answer'
        ? 'excluded'
        : matching
          ? 'history'
          : 'unsupported';
  if (mode === 'unsupported' && id && path !== `/gegenstand/${id}`) invalidIdentifier();
  return {
    path,
    citation: null,
    mode,
    period: gp === 'BR' ? null : gp,
  };
}
