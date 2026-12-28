/** @fileoverview Attribution and search scope for factual metadata outside the open-data set. */
import { ORIGIN } from '../parliament-origin.js';
import type { Family } from './item-identity.js';

/** Keep these families opt-in so ordinary searches retain CC BY attribution. */
export function usesWebsiteTerms(family: Family | undefined) {
  return family === 'report' || family === 'treaty';
}

export const websiteAttribution = {
  attribution: 'Parlament Österreich, website terms',
  license_url: `${ORIGIN}/services/hilfe/nutzungsbedingungen/index.html`,
};
