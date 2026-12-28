/** Licensed projection of a public Parliament person record. */
import { z } from '@cyanheads/mcp-ts-core';
import { isoDate, textOf, upstreamContract } from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { getSource } from '../source.js';
import { committeeMemberships, committeeSource } from './committee-memberships.js';
import { chamberSchema, memberCredit } from './member-schemas.js';
import { memberSpeeches } from './member-speeches.js';

const string = z.string().nullish();
const functionRow = z.object({
  bez: string,
  mandat: string,
  funktion_text: string,
  gremium: string,
  gp_code: string,
  mandatVon: string,
  mandatBis: string,
  funktion_von: string,
  funktion_bis: string,
  aktiv: z.boolean().nullish(),
  klub: string,
  wahlpartei_text: string,
  wahlpartei: string,
  wahlkreis: string,
});
const rawPerson = z.object({
  content: z.object({
    headingbox: z.object({ title_plain: string, title: string }),
    personInfo: z.object({
      pad_intern: z.union([z.string(), z.number()]),
      aktiv: z.boolean().nullish(),
    }),
    biografie: z
      .object({
        mandatefunktionen: z.object({ mandate: z.array(functionRow).nullish() }).nullish(),
        kurzbiografie: z
          .object({
            gebtext: string,
            beruflicheTaetigkeit: string,
            beruflicherWerdegang: z.array(z.string()).nullish(),
            bildungsweg: z.array(z.string()).nullish(),
          })
          .nullish(),
      })
      .nullish(),
  }),
});

function plain(value: string | null | undefined): string | null {
  return value ? textOf(value) || null : null;
}

function dateOf(value: string | null | undefined): string | null {
  return value ? isoDate(textOf(value)) : null;
}

function projectBiography(
  raw: NonNullable<NonNullable<z.infer<typeof rawPerson>['content']['biografie']>['kurzbiografie']>,
) {
  const birth = plain(raw.gebtext);
  const birthParts = birth?.match(
    /^(?:Geb\.?\s*:\s*)?(\d{1,2}\.\d{1,2}\.\d{4})(?:\s*,\s*|\s+in\s+)?(.*)$/iu,
  );
  const birthDate = dateOf(birthParts?.[1]);
  const birthPlace = birthParts?.[2]?.trim();
  const occupation = plain(raw.beruflicheTaetigkeit);
  return {
    ...(birthDate ? { birth_date: birthDate } : {}),
    ...(birthPlace ? { birth_place: birthPlace } : {}),
    ...(occupation ? { occupation } : {}),
    ...(raw.beruflicherWerdegang
      ? { career: raw.beruflicherWerdegang.map(textOf).filter(Boolean) }
      : {}),
    ...(raw.bildungsweg ? { education: raw.bildungsweg.map(textOf).filter(Boolean) } : {}),
  };
}

/** Get a public person page and optionally a page of plenary speech references. */
export async function getMemberRecord(
  pad: string,
  speechPage: { page: number; limit: number; period?: string } | null,
  includeCommittees: boolean,
  signal: AbortSignal,
) {
  const path = `/person/${pad}`;
  const url = ORIGIN + path;
  const source = getSource();
  const policy = await source.delistings(signal);
  if (policy.blocked(path)) return { found: false as const, reason: 'delisted' as const, pad };
  const response = await source.page(path, signal);
  if (response === null) return { found: false as const, reason: 'not_found' as const, pad };
  const parsed = rawPerson.safeParse(response);
  if (!parsed.success || String(parsed.data.content.personInfo.pad_intern) !== pad) {
    upstreamContract('Parliament returned an invalid or mismatched person record.');
  }
  const { headingbox, personInfo, biografie } = parsed.data.content;
  const name = plain(headingbox.title_plain) ?? plain(headingbox.title);
  if (!name) upstreamContract('Parliament did not provide a name for the person record.');
  const mandates = (biografie?.mandatefunktionen?.mandate ?? []).map((entry) => {
    const mandate = plain(entry.mandat);
    const functionName = plain(entry.funktion_text);
    const label = plain(entry.bez) ?? functionName ?? mandate;
    if (!label) upstreamContract('Parliament returned an unnamed mandate or function.');
    const chamber = chamberSchema.safeParse(entry.gremium?.toUpperCase());
    const period =
      plain(entry.gp_code) ??
      /\b([IVXLCDM]+\.?(?:\s*[-–]\s*[IVXLCDM]+\.?)?)\s*(?:GP\b|Gesetzgebungsperiode\b)/u.exec(
        label,
      )?.[1] ??
      null;
    return {
      label,
      mandate,
      function: functionName,
      chamber: chamber.success ? chamber.data : null,
      period,
      from: dateOf(entry.mandatVon),
      to: dateOf(entry.mandatBis),
      function_from: dateOf(entry.funktion_von),
      function_to: dateOf(entry.funktion_bis),
      active: entry.aktiv ?? null,
      club: plain(entry.klub),
      electoral_party: plain(entry.wahlpartei_text) ?? plain(entry.wahlpartei),
      constituency: plain(entry.wahlkreis),
    };
  });
  const biography = biografie?.kurzbiografie
    ? projectBiography(biografie.kurzbiografie)
    : undefined;
  const [speeches, history] = await Promise.all([
    speechPage ? memberSpeeches(source, policy, pad, speechPage, signal) : undefined,
    includeCommittees ? committeeMemberships({ pad }, policy, signal) : undefined,
  ]);
  return {
    found: true as const,
    pad,
    url,
    name,
    active: personInfo.aktiv ?? null,
    mandates,
    ...(biography ? { biography } : {}),
    ...(speeches ? { speeches, has_more: speeches.next_page !== null } : {}),
    ...(history && {
      committees: history.byPad.get(pad) ?? [],
      committee_source: committeeSource,
      committee_notices: [...history.notices],
    }),
    source: memberCredit(url),
  };
}
