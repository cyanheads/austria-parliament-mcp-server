/** @fileoverview Resolve open filter 101 vocabularies without guessing unknown or ambiguous terms. */
import { fold } from '../common.js';
import { itemVocabularies } from '../reference-data.js';

type Vocabulary = keyof typeof itemVocabularies;

/** Exact spellings take precedence even if a new term introduces a folded collision. */
export function resolveTerm(value: string, terms: readonly string[]) {
  if (terms.includes(value)) return value;
  const key = fold(value);
  const matches = terms.filter((term) => fold(term) === key);
  const [match] = matches;
  return match && matches.length === 1 ? match : value;
}

/** Only a zero-hit search needs alternatives. Never switch fields in the actual request. */
export function termNotice(value: string, topic: Vocabulary) {
  const key = fold(value);
  const hint = `Parliament uses exact, case-sensitive terms. See atparl_list_reference topic ${topic}.`;
  if (itemVocabularies[topic].includes(value))
    return `${hint} The term is listed but may not apply in this scope.`;
  const suggestions: string[] = [];
  if (key.trim()) {
    for (const [name, terms] of Object.entries(itemVocabularies)) {
      const related = terms.filter((term) => {
        const candidate = fold(term);
        return candidate.includes(key) || key.includes(candidate);
      });
      if (related.length) suggestions.push(`${name}: ${related.join('; ')}.`);
    }
  }
  return `${hint} The term is absent from this bundled list, which may omit new terms. ${suggestions.join(' ')}`.trimEnd();
}
