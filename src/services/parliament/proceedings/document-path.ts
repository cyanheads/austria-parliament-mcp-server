/** src/services/parliament/proceedings/document-path.ts — allowlist for parliamentary free works. */
import { forbidden, validationError } from '@cyanheads/mcp-ts-core/errors';
import { itemTypes } from '../reference-data.js';
import { officialPath } from './sitting-path.js';

const nrFamilies = new Set(['NRSITZ', 'AUB']);
const brFamilies = new Set(['BRSITZ', 'AUB-BR']);
for (const family of itemTypes) {
  if (!['RV', 'ANTR', 'AUB', 'BNR', 'PET', 'ANTR-BR', 'AUB-BR'].includes(family.vhg)) continue;
  const paths = family.chamber === 'NR' ? nrFamilies : brFamilies;
  for (const { sample } of family.subtypes) paths.add(sample.ityp);
}

const documentPattern =
  /^\/dokument\/([IVX]+|BR|BR1RP)\/([A-Z0-9-]+)\/([1-9]\d*)\/([A-Za-z0-9_-]+\.(?:html?|pdf))$/iu;
const committeeAgendaPattern =
  /^\/dokument\/(?:[IVX]+\/A-[A-Z0-9]+|BR\/A-[A-Z0-9]+-BR)\/[1-9]\d*\/\d+\/TO_\d+\.(?:html|pdf)$/u;
const standardFile = /^(?:fname(?:orig)?|imfname)_\d+\.(?:html?|pdf)$/iu;
const sittingFile = /^(?:(?:A_-_\d{2}_\d{2}_\d{2}_|TO_)\d+\.(?:html?|pdf)|Antragsliste\.pdf)$/iu;

/** Permit only known family and filename combinations before fetching or following redirects. */
export function isLicensedDocumentPath(path: string): boolean {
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

/** Normalize a full-protocol RN fragment or RN path suffix without sending it upstream. */
export function documentPath(value: string) {
  const supplied = officialPath(value);
  const rn = /(?:#(?:RN\/)?|\/RN\/)(\d+(?:\.\d+)?)$/u.exec(supplied);
  const path = rn ? supplied.slice(0, rn.index) : supplied;
  if (!rn && committeeAgendaPattern.test(path)) {
    throw forbidden(
      'Open the committee agenda on Parliament’s website. The agenda is outside the document allowlist.',
      {
        reason: 'not_licensed',
      },
    );
  }
  if (!documentPattern.test(path)) {
    throw validationError(
      'Use an official /dokument/ URL with an HTML or PDF filename and optional RN anchor.',
      { reason: 'invalid_identifier' },
    );
  }
  if (!isLicensedDocumentPath(path)) {
    throw forbidden(
      'Select a licensed parliamentary document. Written questions, answers, and statements are excluded.',
      { reason: 'not_licensed' },
    );
  }
  if (rn && !/\/(?:NRSITZ|BRSITZ)\/.*\.html?$/iu.test(path)) {
    throw validationError('RN selectors require an HTML plenary protocol.', {
      reason: 'invalid_identifier',
    });
  }
  return { path, rn: rn?.[1] ?? null };
}
