/** @fileoverview Written reply identifiers shared by the question index and histories. */
import type { Chamber } from './item-identity.js';

const nr = /^([1-9]\d*\/AB(?:PR)?)(?: und Zu \1)?$/u;
const br = /^(([1-9]\d*\/AB(?:PR)?-BR)(?:\/(?:\d{2}|\d{4}))?)(?: und Zu \1)?$/u;

/** Match the entire published citation, returning the route token without the year or addendum. */
export function writtenAnswerCitation(value: string, chamber: Chamber) {
  return chamber === 'BR' ? br.exec(value)?.[2] : nr.exec(value)?.[1];
}
