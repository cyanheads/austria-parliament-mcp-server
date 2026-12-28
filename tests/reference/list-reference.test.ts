/** @fileoverview Bundled reference vocabularies and live committee projection contracts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { listReference } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { contentText, filterEnvelope, origin, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['keywords', 'Bundesverfassung'],
  ['eurovoc', 'Föderalismus'],
] as const)('provides the unscoped %s vocabulary offline', async (topic, value) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected network request');
  });
  const result = await runToolContract(listReference, { topic });
  expect(result.structuredContent).toMatchObject({
    period: null,
    chamber: null,
    entries: expect.arrayContaining([{ code: value, label: value }]),
    source: expect.stringContaining('FP_001'),
  });
  expect(contentText(result)).toContain(value);
  for (const scope of [{ period: 28 }, { chamber: 'NR' as const }]) {
    const invalid = await runToolContract(listReference, { topic, ...scope });
    expect(invalid.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_filter' } },
    });
    expect(contentText(invalid)).toContain('Only clubs and committees');
  }
  expect(request).not.toHaveBeenCalled();
});

it('retains the scope of the current chamber club vocabulary', async () => {
  const result = await runToolContract(listReference, {
    topic: 'clubs',
    chamber: 'BR',
    period: 'XXVIII',
  });
  expect(result.structuredContent).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ code: 'OF', letter: 'A', chamber: 'BR' }),
    ]),
  });
  expect(contentText(result)).toContain('OF');
});

it('rejects an unrecognized reference selector', async () => {
  const input = { topic: 'topics' as const, chambers: 'NR' };
  const result = await runToolContract(listReference, input);
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_arguments' } },
  });
  expect(contentText(result)).toContain('chambers');
});

it('lists historical club tags by chamber and explains an empty vocabulary', async () => {
  const nr = await runToolContract(listReference, { topic: 'clubs', chamber: 'NR', period: 'XIX' });
  const br = await runToolContract(listReference, { topic: 'clubs', chamber: 'BR', period: 'XIX' });
  expect(nr.structuredContent).toMatchObject({
    entries: ['F', 'GRÜNE', 'L', 'OK', 'SPÖ', 'ÖVP'].map((code) => ({ code, chamber: 'NR' })),
  });
  expect(br.structuredContent).toMatchObject({
    entries: ['F', 'OF', 'SPÖ', 'ÖVP'].map((code) => ({ code, chamber: 'BR' })),
  });
  expect(contentText(nr)).toContain('GRÜNE');
  expect(contentText(br)).toContain('OF');
  const empty = await runToolContract(listReference, { topic: 'clubs', period: 'I' });
  expect(empty.structuredContent).toMatchObject({
    entries: [],
    notice: expect.stringContaining('period I'),
    member_filters: expect.any(Array),
  });
  expect(contentText(empty)).toContain('period I');
});

it('advertises the additional Nationalrat resolution subtypes with their verified paths', async () => {
  const result = await runToolContract(listReference, { topic: 'item_types' });
  expect(result.structuredContent).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({
        code: 'BSESMP',
        label: 'Beschluss ESM',
        family: 'resolution',
        chamber: 'NR',
        path_type: 'BSESM',
        citation_suffix: 'BSESM',
      }),
      expect.objectContaining({
        code: 'BSI',
        label: 'Beschluss Immunität',
        family: 'resolution',
        chamber: 'NR',
        path_type: 'BS',
        citation_suffix: 'BS',
      }),
      expect.objectContaining({
        code: 'BSW',
        label: 'Beschluss Wahlen',
        family: 'resolution',
        chamber: 'NR',
        path_type: 'BS',
        citation_suffix: 'BS',
      }),
    ]),
  });
  expect(contentText(result)).toContain('BSESMP');
  expect(contentText(result)).toContain('Beschluss Immunität');
  expect(contentText(result)).toContain('Beschluss Wahlen');
});

it('advertises treaty and initiative routes with separate treaty credit', async () => {
  const result = await runToolContract(listReference, { topic: 'item_types' });
  const { entries } = listReference.output.parse(result.structuredContent);
  expect(entries.find(({ code }) => code === 'RVS')).toMatchObject({
    family: 'treaty',
    vhg: 'RVS',
    path_type: 'I',
    citation_suffix: 'd.B.',
    source: { attribution: 'Parlament Österreich, website terms' },
  });
  expect(entries.find(({ code }) => code === 'BI')).toMatchObject({
    family: 'citizens_initiative',
    vhg: 'BI',
    path_type: 'BI',
    citation_suffix: 'BI',
  });
  expect(contentText(result)).toContain('Staatsvertrag');
  expect(contentText(result)).toContain('Bürgerinitiative');
});

it('advertises the report subtypes for the chamber-specific filter and history routes', async () => {
  const result = await runToolContract(listReference, { topic: 'item_types' });
  const entries = listReference.output
    .parse(result.structuredContent)
    .entries.filter(({ family }) => family === 'report');
  expect(
    entries.map(({ code, chamber, vhg, path_type, citation_suffix }) => [
      code,
      chamber,
      vhg,
      path_type,
      citation_suffix,
    ]),
  ).toEqual([
    ...['BENQ', 'BEU', 'BRA', 'BRG', 'BRH', 'BV'].map((code) => [code, 'NR', 'III', 'III', 'III']),
    ...['BEU-BR', 'BRG-BR', 'BV-BR'].map((code) => [code, 'BR', 'III-BR', 'III-BR', 'III-BR']),
  ]);
  for (const entry of entries)
    expect(entry.source).toEqual({
      attribution: 'Parlament Österreich, website terms',
      license_url: `${origin}/services/hilfe/nutzungsbedingungen/index.html`,
    });
  expect(contentText(result)).toContain('Bericht des Rechnungshofes');
  expect(contentText(result)).toContain('BRG-BR');
  expect(contentText(result)).toContain('website terms');
});

it('returns bundled source labels, selectors and unknown speech kinds without network access', async () => {
  const request = stubParliament(() => {
    throw new Error('Unexpected network request');
  });
  const periods = await runToolContract(listReference, { topic: 'periods' });
  expect(periods.structuredContent).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ code: 'BR1', end_date: '1934-05-02' }),
      expect.objectContaining({ code: 'XIX', item_period: true }),
      expect.objectContaining({ code: 'V', item_period: true }),
      expect.objectContaining({ code: 'IV', item_period: false }),
      expect.objectContaining({ code: 'BR2', end_date: null }),
      expect.objectContaining({ code: 'PN', start_date: '1918-10-21' }),
    ]),
  });
  expect(contentText(periods)).toContain('Bundesrat in der Ersten Republik');
  const clubs = await runToolContract(listReference, { topic: 'clubs', period: 28, chamber: 'NR' });
  expect(clubs.structuredContent).toMatchObject({
    period: 'XXVIII',
    chamber: 'NR',
    entries: expect.arrayContaining([expect.objectContaining({ code: 'SPÖ', chamber: 'NR' })]),
    member_filters: expect.arrayContaining([
      expect.objectContaining({
        dimension: 'ATTR_JSON.mandate_detail.wahlkreis_bundesland',
        values: expect.arrayContaining(['Wien']),
      }),
    ]),
  });
  expect(contentText(clubs)).toContain('SPÖ');
  expect(contentText(clubs)).toContain('Wien');
  const speechKinds = await runToolContract(listReference, { topic: 'speech_kinds' });
  expect(speechKinds.structuredContent).toMatchObject({
    entries: [
      {
        code: 'bg',
        label:
          'Begründung eines Dringlichen Antrages, einer Dringlichen Anfrage oder einer kurzen Debatte in einer Plenarsitzung',
      },
      { code: 'c', label: 'Contra' },
      { code: 'p', label: 'Pro' },
      { code: 'rb', label: 'Wortmeldung eines Regierungsmitglieds' },
      {
        code: 'sr',
        label:
          'Stellungnahme eines Regierungsmitglieds in einer Aktuellen Stunde, Aktuellen Europastunde oder bei einer Dringlichen Anfrage bzw. einem Dringlichen Antrag',
      },
      { code: 'tb', label: 'Tatsächliche Berichtigung in einer Plenarsitzung' },
      {
        code: 'un',
        label:
          'Wortmeldung einer Unterzeichnerin bzw. eines Unterzeichners einer Aktuellen Stunde bzw. einer Aktuellen Europastunde',
      },
      { code: 'wm', label: 'Wortmeldung in einer Plenarsitzung' },
    ],
  });
  expect(contentText(speechKinds)).toContain('Wortmeldung in einer Plenarsitzung');
  expect(contentText(speechKinds)).toContain('Wortmeldung eines Regierungsmitglieds');
  expect(contentText(speechKinds)).not.toContain('label: null');
  const itemTypes = await runToolContract(listReference, { topic: 'item_types' });
  expect(itemTypes.structuredContent).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ code: 'ME', family: 'reference_only', path_type: 'ME' }),
    ]),
  });
  expect(contentText(itemTypes)).toContain('Ministerialentwurf');
  const topics = await runToolContract(listReference, { topic: 'topics' });
  expect(topics.structuredContent).toMatchObject({
    entries: Array.from({ length: 20 }, () =>
      expect.objectContaining({ label: expect.any(String) }),
    ),
  });
  expect(contentText(topics)).toContain('Umwelt');
  const phases = await runToolContract(listReference, { topic: 'status_and_phases' });
  expect(phases.structuredContent).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ family: 'status', code: expect.stringMatching(/^\d+$/) }),
      expect.objectContaining({ family: 'legislative_phase' }),
    ]),
  });
  expect(contentText(phases)).toContain('legislative');
  expect(request).not.toHaveBeenCalled();
});

it('filters both committee routes and projects only permitted nested agenda links', async () => {
  const path = '/ausschuss/fixture';
  const fields = [
    'TITLE',
    'LINK',
    'GREMIUM',
    'GP_CODE',
    'SITZUNGEN_LINK',
    'RECENTAGENDA',
    'AKTIV_TEXT',
    'AUS_ART',
    'AUS_VON',
    'AUS_BIS',
  ];
  const agenda =
    '<a href="/agenda/1.pdf">PDF</a><a href="/agenda/2.html">HTML</a><a href="/agenda/excluded.pdf">Excluded PDF</a><a href="javascript:void(0)">Invalid</a>';
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt')
      return robots(`${path}/blocked`, '/agenda/excluded.pdf', `${path}/nr/sitzungen`);
    expect(url.pathname + url.search).toBe('/Filter/api/filter/data/2008?js=eval&showAll=true');
    const body = JSON.parse(String(init?.body));
    if (body.GREMIUM[0] === 'NR') {
      expect(body).toEqual({ GREMIUM: ['NR'], GP_CODE: ['XXVIII'], AUS_ART: ['AUS', 'UA', 'USA'] });
      return Response.json(
        filterEnvelope(fields, [
          [
            'Finanzausschuss',
            `${path}/nr`,
            'NR',
            'XXVIII',
            `${path}/nr/sitzungen`,
            agenda,
            'aktiv',
            'AUS',
            '1.1.2025',
            null,
          ],
          [
            'Blocked committee',
            `${path}/blocked`,
            'NR',
            'XXVIII',
            null,
            null,
            'aktiv',
            'AUS',
            null,
            null,
          ],
        ]),
      );
    }
    expect(body).toEqual({ GREMIUM: ['BR'], AKTIV: ['J', 'N'], AUS_ART: ['AUS', 'UA', 'USA'] });
    return Response.json(
      filterEnvelope(fields, [
        [
          'Boundary committee',
          `${path}/br`,
          'BR',
          null,
          null,
          null,
          'inaktiv',
          'UA',
          '1.1.2023',
          '24.10.2024',
        ],
        [
          'Expired committee',
          `${path}/expired`,
          'BR',
          null,
          null,
          null,
          'inaktiv',
          'UA',
          '1.1.2023',
          '23.10.2024',
        ],
      ]),
    );
  });
  const result = await runToolContract(listReference, { topic: 'committees' });
  expect(result.structuredContent).toMatchObject({
    period: 'XXVIII',
    chamber: null,
    data_as_of: '2026-06-17T10:00:00+02:00',
    entries: [
      {
        label: 'Finanzausschuss',
        chamber: 'NR',
        period: 'XXVIII',
        overview_url: null,
        agenda_links: [
          { label: 'PDF', url: `${origin}/agenda/1.pdf` },
          { label: 'HTML', url: `${origin}/agenda/2.html` },
        ],
      },
      { label: 'Boundary committee', chamber: 'BR', end_date: '2024-10-24', agenda_links: [] },
    ],
  });
  expect(contentText(result)).toContain('](<https://www.parlament.gv.at/agenda/1.pdf>)');
  expect(contentText(result)).toContain('](<https://www.parlament.gv.at/agenda/2.html>)');
  expect(contentText(result)).toContain('2024');
  expect(JSON.stringify(result)).not.toMatch(
    /Excluded PDF|Expired committee|Blocked committee|javascript:/,
  );
  expect(request).toHaveBeenCalledTimes(3);
});

it('returns declared recovery for incompatible selectors and committee rows', async () => {
  const request = stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json(filterEnvelope(['TITLE'], [['Only the title']])),
  );
  const invalid = await runToolContract(listReference, { topic: 'periods', chamber: 'BR' });
  expect(invalid.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: {
        reason: 'invalid_filter',
        recovery: { hint: 'Select clubs or committees to use a period or chamber filter.' },
      },
    },
  });
  expect(contentText(invalid)).toContain(
    'Select clubs or committees to use a period or chamber filter.',
  );
  for (const badPeriod of [
    { topic: 'committees' as const, period: 'BR2' },
    { topic: 'clubs' as const, period: 'BR2' },
    { topic: 'committees' as const, period: 'NOPE' },
  ]) {
    const unknown = await runToolContract(listReference, badPeriod);
    expect(unknown.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_filter',
          recovery: { hint: expect.stringMatching(/atparl_list_reference.*periods/i) },
        },
      },
    });
    expect(contentText(unknown)).toMatch(/atparl_list_reference.*periods/i);
    expect(contentText(unknown)).not.toContain('Select clubs or committees');
  }
  expect(request).not.toHaveBeenCalled();
  const malformed = await runToolContract(listReference, {
    topic: 'committees',
    period: 27,
    chamber: 'NR',
  });
  expect(malformed.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.SerializationError, data: { reason: 'upstream_contract' } },
  });
  expect(contentText(malformed)).toContain('retain the request ID');
});
