/** @fileoverview Classification of Parliament references subject to projection exclusions. */

import { ORIGIN } from './parliament-origin.js';

const familyCode = '(?:J(?:PRPR|MIN|PR)?|M|AB(?:PR|M)?|SN[A-Z0-9-]*?)(?:-BR)?';
const familyPattern = new RegExp(`^${familyCode}$`, 'iu');
const referencePath = new RegExp(
  `^/(gegenstand|dokument)/(?:[IVX]+|BR)/(${familyCode})/([1-9]\\d*)(/.*)?$`,
  'iu',
);
const citationPattern = new RegExp(`^([1-9]\\d*)/(${familyCode})(?:/\\d{2,4})?$`, 'iu');
const embeddedCitation = new RegExp(
  `(?:^|[^\\p{L}\\p{N}/-])[1-9]\\d*/${familyCode}(?:/\\d{2,4})?(?![\\p{L}\\p{N}/-])`,
  'iu',
);
const embeddedPath = new RegExp(
  `(?:^|[^\\p{L}\\p{N}/.-]|https?://www\\.parlament\\.gv\\.at)/(?:gegenstand|dokument)/(?:[IVX]+|BR)/${familyCode}/[1-9]\\d*(?![\\p{L}\\p{N}-])`,
  'iu',
);
const copiedLabel =
  /(?<![\p{L}\p{N}])(?:schriftlich\p{L}*\s+(?:anfragen?|beantwortungen?|stellungnahmen?)|(?:dringlich\p{L}*|mündlich\p{L}*)\s+anfragen?|anfragebeantwortungen?|fragestunden?|written\s+(?:questions?|answers?|statements?))(?![\p{L}\p{N}])/iu;

/** Classify a structured route or citation family code. */
export function restrictedFamily(code: string): 'question' | 'answer' | 'statement' | null {
  if (!familyPattern.test(code)) return null;
  const family = code.toUpperCase();
  return family.startsWith('AB') ? 'answer' : family.startsWith('SN') ? 'statement' : 'question';
}

/** Classify an official item or file link and derive plain citation credit for canonical items. */
export function restrictedTarget(href: string, base = ORIGIN) {
  const url = URL.parse(href, base);
  if (!url || url.origin !== ORIGIN) return null;
  const match = referencePath.exec(url.pathname);
  if (!match?.[2] || !match[3]) return null;
  const [, route, code, number, tail] = match;
  const family = restrictedFamily(code);
  if (!family) return null;
  return {
    family,
    citation:
      route?.toLowerCase() === 'gegenstand' && (!tail || tail === '/')
        ? `${number}/${code.toUpperCase()}`
        : null,
  };
}

/** Parse a whole source citation so a copied subject can never become citation credit. */
export function restrictedCitation(value: string) {
  const match = citationPattern.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const family = restrictedFamily(match[2]);
  return family ? { family, canonical: `${match[1]}/${match[2].toUpperCase()}` } : null;
}

/** Detect source labels that identify excluded content by phrase, citation or route. */
export function containsRestrictedLabel(value: string): boolean {
  return copiedLabel.test(value) || embeddedCitation.test(value) || embeddedPath.test(value);
}
