/** @fileoverview Local substring matching for item titles and member names. */
import { fold } from './common.js';

function normalize(text: string) {
  // Acute accents used as apostrophes decompose into a space and a combining mark.
  return fold(
    text
      .replaceAll('\u00ad', '')
      .replace(/[\p{Pd}−]/gu, '-')
      .replace(/[„“”‟«»″]/gu, '"')
      .replace(/[‘’‚‛‹›´`′ʼ]/gu, "'"),
  )
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Compile one query per search. Blank folded input has no matcher. */
export function searchMatcher(value: string, kind: 'name' | 'title') {
  const query = normalize(value);
  if (!query) return;
  if (!/[\p{L}\p{N}]/u.test(query)) {
    const literal = value.replaceAll('\u00ad', '').replace(/\p{M}/gu, '').trim();
    return (text: string) => text.includes(literal);
  }
  const parts = kind === 'name' ? query.split(/[ ,]+/u).filter(Boolean) : [];
  return (text: string) => {
    const subject = normalize(text);
    if (subject.includes(query)) return true;
    if (parts.length < 2) return false;
    // Filter 409 can append several dated former names to one display or former-name field.
    return subject.split(/\(bis \d{1,2}\.\d{1,2}\.\d{4}: /u).some((name, index) => {
      const words = (index ? name.trimEnd().replace(/\)$/u, '') : name).split(/[ ,]+/u);
      if (parts.length > words.length) return false;
      const counts = new Map<string, number>();
      for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
      for (const part of parts) {
        const remaining = counts.get(part);
        if (!remaining) return false;
        counts.set(part, remaining - 1);
      }
      return true;
    });
  };
}
