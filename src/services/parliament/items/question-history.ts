/** @fileoverview Procedural labels and corroborated written answers on question histories. */
import { ORIGIN } from '../parliament-origin.js';
import { restrictedTarget } from '../restricted-record.js';
import type { Delistings } from '../source.js';
import type { History, ItemDetail, ItemStage } from './item-history-schema.js';
import { itemPath, safeUrl } from './item-identity.js';
import { writtenAnswerCitation } from './written-answer-citation.js';

const labels = [
  'Zurückziehung der Vorlage',
  'Aufruf der dringlichen Anfrage',
  'Mündliche Begründung der dringlichen Anfrage',
  'Dringliche Anfrage',
  'Wortmeldungen in der Debatte',
  'Dringliche Behandlung verlangt',
  'Debatte',
  'Unselbständiger Entschließungsantrag',
  'Misstrauensantrag',
];

/** Withhold all stage prose except the filing deadline and fixed procedural labels. */
export function questionStage(plain: string): Pick<ItemStage, 'kind' | 'text'> {
  const text = plain.replace(/^\d+\. Sitzung(?: des (?:Nationalrates|Bundesrates))?:\s*/iu, '');
  const filing =
    /^Einlangen im (?:Nationalrat|Bundesrat)\b(?: \(Frist:\s*\d{1,2}\.\d{1,2}\.\d{4}\))?/iu.exec(
      text,
    );
  if (filing) return { kind: 'filing', text: filing[0] };
  if (/^Übermittlung an\b/iu.test(text))
    return { kind: 'transmission', text: 'Übermittlung an die zuständige Stelle' };
  if (/^Schriftliche Beantwortung\b/iu.test(text))
    return { kind: 'answer', text: 'Schriftliche Beantwortung' };
  if (/^Mündliche Beantwortung\b/iu.test(text))
    return { kind: 'answer', text: 'Mündliche Beantwortung' };
  if (/^Mitteilung des Einlangens\b/iu.test(text))
    return { kind: 'notice', text: 'Mitteilung des Einlangens' };
  const label = labels.find((value) => text === value || text.startsWith(`${value} `));
  return { kind: 'proceeding', text: label ?? null };
}

function matches(path: string, label: string, history: History) {
  const target = restrictedTarget(path);
  if (target?.family !== 'answer' || !path.startsWith(`/gegenstand/${history.gp_code}/`))
    return false;
  const citation = writtenAnswerCitation(label, history.gp_code === 'BR' ? 'BR' : 'NR');
  if (citation === target.citation) return true;
  // Presidential Bundesrat replies share the ordinary AB-BR route.
  return history.doktyp === 'JPR-BR' && citation?.replace('/ABPR-BR', '/AB-BR') === target.citation;
}

/** Collect stage evidence before redacting delisted links or appending undated references. */
export function questionAnswers(history: History, policy: Delistings) {
  const references = new Map<string, string>();
  const explicit = new Map<string, string>();
  const answers = new Map<string, ItemDetail['answers'][number]>();
  for (const { url, text, zitation } of history.reference ?? []) {
    const path = url && itemPath(url);
    if (!path || !zitation || !matches(path, zitation, history)) continue;
    references.set(path, zitation);
    if (text === 'Beantwortung') explicit.set(path, zitation);
  }
  function add(path: string, citation: string, date: string | null) {
    if (!answers.has(path))
      answers.set(path, { citation, date, url: safeUrl(ORIGIN + path, policy) });
  }
  return {
    stageLink(href: string, label: string, date: string | null) {
      const path = itemPath(href);
      if (!path) return null;
      const citation = matches(path, label, history) ? label : references.get(path);
      if (!citation) return null;
      add(path, citation, date);
      return citation;
    },
    collect() {
      for (const [path, citation] of explicit) add(path, citation, null);
      return [...answers.values()];
    },
  };
}
