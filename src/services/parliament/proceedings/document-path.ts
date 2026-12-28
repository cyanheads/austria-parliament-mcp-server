/** src/services/parliament/proceedings/document-path.ts — allowlist for parliamentary free works. */
import { forbidden, validationError } from '@cyanheads/mcp-ts-core/errors';
import { itemTypes } from '../reference-data.js';
import { officialPath } from './sitting-path.js';

const nrFamilies = new Set(['NRSITZ', 'AUB']);
const brFamilies = new Set(['BRSITZ', 'AUB-BR']);
for (const family of itemTypes) {
  if (!['RV', 'RVS', 'ANTR', 'AUB', 'BNR', 'PET', 'BI', 'ANTR-BR', 'AUB-BR'].includes(family.vhg))
    continue;
  const paths = family.chamber === 'NR' ? nrFamilies : brFamilies;
  for (const { sample } of family.subtypes) paths.add(sample.ityp);
}

const documentPattern =
  /^\/dokument\/([IVX]+|BR|BR1RP)\/([A-Z0-9-]+)\/([1-9]\d*)\/([A-Za-z0-9_-]+\.(?:html?|pdf))$/iu;
const committeeAgendaPattern =
  /^\/dokument\/([IVX]+|BR)\/([A-Z0-9-]+)\/[1-9]\d*\/\d+\/(TO_\d+\.(?:html|pdf))$/iu;
const anchorPatterns = [
  { prefix: 'rn', pattern: /(?:#(?:RN\/)?|\/RN\/)(\d+(?:\.\d+)?)$/u },
  { prefix: 'ru', pattern: /#(?:RU_(\d+)|R_(\d+)_\d+)$/u },
  { prefix: 'textobj', pattern: /#TEXTOBJ_(\d+)$/iu },
  { prefix: 'top', pattern: /#TOP_(\d+)$/iu },
  { prefix: 'seite', pattern: /#Seite_(\d+)(?:\.html?)?$/iu },
] as const;
const standardFile = /^(?:fname(?:orig)?|imfname)_\d+\.(?:html?|pdf)$/iu;
const sittingFile =
  /^(?:(?:[ABC]_-_\d{2}_\d{2}_\d{2}_|TO_)\d+\.(?:html?|pdf)|SEITE_\d+\.html?|Antragsliste\.pdf)$/iu;

function matchProtocolAnchor(supplied: string): { index: number; section: string } | null {
  for (const { prefix, pattern } of anchorPatterns) {
    const match = pattern.exec(supplied);
    const id = match?.[1] ?? match?.[2];
    if (match && id) return { index: match.index, section: `${prefix}-${id}` };
  }
  return null;
}

function isCommitteeAgendaPath(path: string): boolean {
  const match = committeeAgendaPattern.exec(path);
  if (!match) return false;
  const [, rawPeriod, rawFamily, filename] = match;
  if (!rawPeriod || !rawFamily || !filename) return false;
  if (!/^TO_\d+\.(?:html|pdf)$/u.test(filename)) return false;
  const period = rawPeriod.toUpperCase();
  const family = rawFamily.toUpperCase();
  return period === 'BR' ? /^A-[A-Z0-9]+-BR$/u.test(family) : /^A-[A-Z0-9]+$/u.test(family);
}

/** Permit only known family and filename combinations before fetching or following redirects. */
export function isLicensedDocumentPath(path: string): boolean {
  if (!path.startsWith('/dokument/')) return false;
  const match = documentPattern.exec(path);
  if (!match) return false;
  const [, period, family, , filename] = match;
  if (!period || !family || !filename) return false;
  if (period === 'BR1RP') return family === 'BRSITZ' && standardFile.test(filename);
  if (period !== 'BR' && !/^[IVX]+$/u.test(period)) return false;
  const families = period === 'BR' ? brFamilies : nrFamilies;
  return (
    families.has(family) &&
    (standardFile.test(filename) ||
      ((family === 'NRSITZ' || family === 'BRSITZ') && sittingFile.test(filename)))
  );
}

/** Normalize a document path and optional plenary protocol anchor without sending the anchor upstream. */
export function documentPath(value: string) {
  const supplied = officialPath(value);
  const anchor = matchProtocolAnchor(supplied);
  const rawPath = anchor ? supplied.slice(0, anchor.index) : supplied;
  if (!anchor && isCommitteeAgendaPath(rawPath)) {
    throw forbidden(
      'Open the committee agenda on Parliament’s website. The agenda is outside the document allowlist.',
      {
        reason: 'not_licensed',
      },
    );
  }
  const match = documentPattern.exec(rawPath);
  const [, rawPeriod, rawFamily, number, filename] = match ?? [];
  if (!rawPeriod || !rawFamily || !number || !filename) {
    throw validationError(
      'Use an official /dokument/ URL with an HTML or PDF filename and optional protocol anchor.',
      { reason: 'invalid_identifier' },
    );
  }
  const path = `/dokument/${rawPeriod.toUpperCase()}/${rawFamily.toUpperCase()}/${number}/${filename}`;
  if (!isLicensedDocumentPath(path)) {
    throw forbidden(
      'Select a licensed parliamentary document. Written questions, answers, and statements are excluded.',
      { reason: 'not_licensed' },
    );
  }
  if (anchor && !/\/(?:NRSITZ|BRSITZ)\/.*\.html?$/iu.test(path)) {
    throw validationError('Protocol anchors require an HTML plenary protocol.', {
      reason: 'invalid_identifier',
    });
  }
  return { path, anchorSection: anchor?.section ?? null };
}
