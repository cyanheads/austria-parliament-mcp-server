/** @fileoverview Licensed histories, references, and citation resolution through MCP. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { contentText, origin, robots, stubParliament } from '../source/fixtures.js';

let getItem: typeof import('@/mcp-server/tools/definitions/get-item.tool.js').getItem;
beforeEach(async () => {
  vi.resetModules();
  ({ getItem } = await import('@/mcp-server/tools/definitions/get-item.tool.js'));
});
afterEach(() => vi.unstubAllGlobals());

function history(content: object) {
  return Response.json({ pagetype: 'geschichtsseite', content });
}

const bill = { gp_code: 'XXVIII', ityp: 'I', inr: 203, doktyp: 'RV', zitation: '203 d.B.' };
const answerPath = '/gegenstand/XXVIII/AB/2521';

it('preserves delisting priority and existing reference-only behavior', async () => {
  const blocked = '/gegenstand/XXVIII/I/203';
  const request = stubParliament((url) => {
    expect(url.pathname).toBe('/robots.txt');
    return robots(blocked);
  });
  const denied = await runToolContract(getItem, { url: origin + blocked, fields: ['title'] });
  expect(denied.structuredContent).toEqual({
    found: false,
    reason: 'delisted',
    url: null,
    citation: null,
  });
  expect(contentText(denied)).toContain('delisted');
  const draft = await runToolContract(getItem, { citation: '28/ME', period: 'XXVIII' });
  expect(draft.structuredContent).toMatchObject({
    found: false,
    reason: 'reference_only',
    url: `${origin}/gegenstand/XXVIII/ME/28`,
  });
  expect(contentText(draft)).toContain('reference_only');
  expect(request).toHaveBeenCalledTimes(1);
});

it('distinguishes unsupported item IDs and URLs without requesting their histories', async () => {
  const blocked = '/gegenstand/XXVIII/GO/111';
  const request = stubParliament((url) => {
    expect(url.pathname).toBe('/robots.txt');
    return robots(blocked);
  });
  for (const [selector, family, url] of [
    [{ url: `${origin}/gegenstand/XXVIII/AS/28/` }, 'AS', '/gegenstand/XXVIII/AS/28'],
    [{ id: 'XXVIII/GO/109' }, 'GO', '/gegenstand/XXVIII/GO/109'],
  ] as const) {
    const result = await runToolContract(getItem, { ...selector, fields: ['title'] });
    expect(result.structuredContent).toEqual({
      found: false,
      reason: 'unsupported_family',
      family,
      url: origin + url,
      citation: null,
    });
    expect(contentText(result)).toContain('unsupported_family');
    expect(contentText(result)).toContain(origin + url);
  }
  const delisted = await runToolContract(getItem, { url: blocked });
  expect(delisted.structuredContent).toMatchObject({ reason: 'delisted', url: null });
  expect(contentText(delisted)).not.toContain(blocked);
  expect(request).toHaveBeenCalledTimes(1);
});

it('follows the committee report to an attributable metadata-only report history', async () => {
  const report = '/gegenstand/XXVIII/III/109';
  const subsidiary = '/gegenstand/XXVIII/III/110';
  const sitting = '/gegenstand/XXVIII/NRSITZ/81';
  const agenda = '/dokument/XXVIII/A-RH/1/00933/TO_16767228.html';
  const attachment = '/dokument/XXVIII/III/109/imfname_1667829.pdf';
  const citation = 'III-109 und Zu III-109 d.B.';
  const leak = 'Report narrative to withhold';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(subsidiary);
    if (url.pathname === '/gegenstand/XXVIII/I/790')
      return history({
        ...bill,
        inr: 790,
        doktyp: 'AUB',
        zitation: '790 d.B.',
        reference: [
          {
            url: report,
            zitation: citation,
            subject: 'Prüfbericht',
            text: 'Hauptgegenstand des Berichts',
          },
        ],
      });
    expect(url.pathname).toBe(report);
    return history({
      gp_code: 'XXVIII',
      ityp: 'III',
      inr: 109,
      doktyp: 'BRH',
      zitation: citation,
      title: 'Prüfbericht',
      einlangen: '05.06.2026',
      description: leak,
      shortinfo: { teil1: leak },
      status: { number: 3, description: leak },
      documents: [{ title: leak, documents: [{ type: 'PDF', link: attachment }] }],
      progress: [{ id: 3, name: 'Ausschussberatungen NR' }],
      phase: [
        {
          id: 3,
          stages: [
            { date: '10.06.2026', text: `<a href="${sitting}">81. Sitzung</a>: ${leak}` },
            { date: '30.06.2026', text: `<a href="${agenda}">Tagesordnung</a>: ${leak}` },
          ],
        },
      ],
      reference: [
        { url: '/gegenstand/XXVIII/I/790', zitation: '790 d.B.', subject: leak },
        { url: subsidiary, zitation: 'III-110 d.B.', subject: leak },
      ],
    });
  });
  const parent = await runToolContract(getItem, { id: 'XXVIII/I/790', fields: ['related_items'] });
  expect(parent.structuredContent).toMatchObject({
    source: { attribution: 'Parlament Österreich, CC BY 4.0' },
    related_items: [
      {
        id: 'XXVIII/III/109',
        title: 'Prüfbericht',
        citation,
        source: {
          attribution: 'Parlament Österreich, website terms',
          license_url: `${origin}/services/hilfe/nutzungsbedingungen/index.html`,
        },
      },
    ],
  });
  expect(contentText(parent)).toContain(citation);
  expect(contentText(parent)).toContain('website terms');
  for (const selector of [
    { id: 'XXVIII/III/109' },
    { url: report },
    { period: 'XXVIII', citation },
    { period: 'XXVIII', citation: 'III-109 d.B.' },
  ]) {
    const result = await runToolContract(getItem, selector);
    expect(result.structuredContent).toMatchObject({
      found: true,
      type: 'report',
      title: 'Prüfbericht',
      subtype: 'BRH',
      entry_date: '2026-06-05',
      citation,
      url: origin + report,
      status: { code: 3, text: null },
      stages: [
        { date: '2026-06-10', phase: 3, text: null, links: [{ url: origin + sitting }] },
        { date: '2026-06-30', phase: 3, text: null, links: [] },
      ],
      related_items: [
        { id: 'XXVIII/I/790', citation: '790 d.B.', title: null },
        { id: 'XXVIII/III/110', citation: 'III-110 d.B.', title: null, url: null },
      ],
      source: { attribution: 'Parlament Österreich, website terms' },
    });
    for (const forbidden of [leak, attachment, agenda, subsidiary]) {
      expect(JSON.stringify(result.structuredContent)).not.toContain(
        forbidden.startsWith('/gegenstand/') ? origin + forbidden : forbidden,
      );
      expect(contentText(result)).not.toContain(
        forbidden.startsWith('/gegenstand/') ? origin + forbidden : forbidden,
      );
    }
    expect(contentText(result)).toContain('Prüfbericht');
    expect(contentText(result)).toContain('website terms');
  }
});

it('resolves Bundesrat reports by their published year and detects a mismatched year', async () => {
  const report = '/gegenstand/BR/III-BR/928';
  const citation = 'III-928-BR/2026 d.B.';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(report);
    return history({
      gp_code: 'BR',
      nr_gp_code: 'XXVIII',
      ityp: 'III-BR',
      inr: 928,
      doktyp: 'BRG-BR',
      zitation: citation,
    });
  });
  const result = await runToolContract(getItem, { citation });
  expect(result.structuredContent).toMatchObject({
    found: true,
    type: 'report',
    period: 'XXVIII',
    chamber: 'BR',
    citation,
  });
  expect(contentText(result)).toContain(citation);
  const mismatch = await runToolContract(getItem, { citation: 'III-928-BR/2025 d.B.' });
  expect(mismatch.structuredContent).toMatchObject({
    found: false,
    reason: 'not_found',
    url: origin + report,
  });
  expect(contentText(mismatch)).toContain('not_found');
});

it('projects legislative history with nested stages, votes, speeches, and related records', async () => {
  const rn = '/dokument/XXVIII/NRSITZ/33/protokoll.html#130';
  const video = 'https://www.parlament.gv.at/mediathek/33';
  const report = '/gegenstand/XXVIII/I/250';
  const question = '/gegenstand/XXVIII/J/3000';
  const attachment = '/dokument/XXVIII/I/203/entwurf.pdf';
  const ris = 'https://www.ris.bka.gv.at/eli?Abfrage=BgblAuth&Dokumentnummer=BGBLA_2025_I_66';
  const docs = (title: string, stem: string) => ({
    title,
    documents: ['html', 'pdf'].map((type) => ({
      type,
      link: `/dokument/XXVIII/I/203/${stem}.${type}`,
    })),
  });
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(report, attachment, '/person/8123');
    expect(url.pathname).toBe('/gegenstand/XXVIII/I/203');
    expect(url.searchParams.get('json')).toBe('TRUE');
    return history({
      ...bill,
      title: '<strong>Ausbildung</strong>',
      description: '<p>Änderung</p><p>Überblick</p>',
      einlangen: '15.07.2025',
      shortinfo: { titel: 'Kurzinfo', teil1: 'Erster Teil', stand: '16.07.2025' },
      status: {
        number: '5',
        description: '<p>Beschlossen</p>',
        bgbllinks: [
          { link: ris },
          { title: 'Rechtsinformation', link: 'https://www.ris.bka.gv.at/' },
        ],
      },
      progress: [
        { id: 1, name: 'Plenum NR', empty: false },
        { id: 2, name: 'Plenum BR', empty: false },
        { id: 3, name: 'Kundmachung', empty: true },
      ],
      documents: [docs('Regierungsvorlage', 'entwurf')],
      phase: [
        {
          id: 2,
          stages: [{ text: 'Kein Einspruch, Dafür: V, Dagegen: F', date: '25.07.2025' }],
        },
        {
          id: 1,
          documents: [docs('Ausschussentwurf', 'ausschuss')],
          vote: {
            result: [
              { text: 'ÖVP', code: 'V', fraction: 51, infavor: true },
              { text: 'FPÖ', code: 'F', fraction: 57, infavor: false },
            ],
          },
          stages: [
            {
              date: '18.07.2025',
              text: `Bericht <a href="${report}">250 d.B.</a>`,
            },
            {
              date: '22.07.2025',
              text: 'In zweiter Lesung angenommen Dafür: V, Dagegen: F',
              fsth: [{ url: rn, text: 'RN/130' }],
              documents: [docs('Beschlusstext', 'beschluss')],
              reden: {
                data: {
                  header: [
                    { label: 'Video' },
                    { label: 'Name und Klub' },
                    { label: 'Protokoll' },
                    { label: 'Wortmeldungsart' },
                  ],
                  rows: [
                    [
                      { url: video },
                      '<a href="/person/8123">Anna Beispiel</a> (V)',
                      [{ url: rn, text: 'RN/130' }],
                      'Rede',
                    ],
                  ],
                },
              },
            },
            {
              date: '22.07.2025',
              text: 'In dritter Lesung angenommen Dafür: ÖVP, Dagegen: FPÖ',
            },
          ],
        },
      ],
      reference: [
        { url: report, zitation: '250 d.B.', text: 'Ausschussbericht', subject: 'Berichtstitel' },
        { url: question, zitation: '3000/J', text: 'Bezug', subject: 'Vertraulicher Inhalt' },
      ],
      topics: { data: { bubbles: [{ label: 'Bildung' }] } },
      headwords: { data: { bubbles: [{ label: 'Ausbildung' }] } },
      eurovoc: { data: { bubbles: [{ label: 'Berufsausbildung' }] } },
      correspondence: [
        { date: '22.07.2025', title: 'Parlamentskorrespondenz', url: '/aktuelles/pk/2025/PK0000' },
      ],
    });
  });
  const result = await runToolContract(getItem, {
    citation: '203 d.B.',
    period: '28',
    include_speeches: true,
  });
  expect(result.structuredContent).toMatchObject({
    stages: [
      { speeches: [] },
      { speeches: [{ name: 'Anna Beispiel' }] },
      { speeches: [] },
      { speeches: [] },
    ],
  });
  expect(result.structuredContent).toMatchObject({
    found: true,
    id: 'XXVIII/I/203',
    title: 'Ausbildung',
    description: 'Änderung\nÜberblick',
    chamber: 'NR',
    type: 'government_bill',
    entry_date: '2025-07-15',
    status: { code: 5, text: 'Beschlossen' },
    short_information: { title: 'Kurzinfo', part_one: 'Erster Teil', date: '2025-07-16' },
    phases: [
      {
        id: 1,
        empty: false,
        documents: [
          { title: 'Ausschussentwurf', alternatives: [{ format: 'HTML' }, { format: 'PDF' }] },
        ],
      },
      { id: 2, empty: false },
      { id: 3, empty: true },
    ],
    stages: [
      { phase: 1, date: '2025-07-18', text: 'Bericht 250 d.B.', links: [] },
      {
        phase: 1,
        date: '2025-07-22',
        protocol: [{ rn: '130', url: origin + rn }],
        documents: [{ title: 'Beschlusstext' }],
        speeches: [
          {
            name: 'Anna Beispiel',
            pad: '8123',
            person_url: null,
            kind: 'Rede',
            club: { code: 'V', name: 'ÖVP' },
            protocol: [{ label: 'RN/130' }],
            video_url: video,
          },
        ],
      },
      { phase: 1, date: '2025-07-22' },
      { phase: 2, date: '2025-07-25' },
    ],
    documents: [
      {
        title: 'Regierungsvorlage',
        alternatives: [
          { format: 'HTML', attribution: 'Parlament Österreich, parliamentary free work' },
        ],
      },
    ],
    votes: [
      { phase: 1, reading: 2, chamber: 'NR', clubs: [{ seats: null }, { seats: null }] },
      {
        phase: 1,
        reading: 3,
        chamber: 'NR',
        clubs: [
          { name: 'ÖVP', seats: 51, in_favor: true },
          { name: 'FPÖ', seats: 57, in_favor: false },
        ],
      },
      { phase: 2, reading: null, chamber: 'BR', clubs: [{ seats: null }, { seats: null }] },
    ],
    gazette: [{ citation: 'BGBl. I Nr. 66/2025', document_number: 'BGBLA_2025_I_66', url: ris }],
    legal_references: [{ label: 'Rechtsinformation', url: 'https://www.ris.bka.gv.at/' }],
    related_items: [
      {
        id: 'XXVIII/I/250',
        citation: '250 d.B.',
        title: 'Berichtstitel',
        url: null,
        relationships: ['Ausschussbericht', 'Bericht'],
      },
      { id: 'XXVIII/J/3000', citation: '3000/J', title: null },
    ],
    topics: ['Bildung'],
    keywords: ['Ausbildung'],
    eurovoc: ['Berufsausbildung'],
    press: [{ title: 'Parlamentskorrespondenz', date: '2025-07-22' }],
  });
  for (const value of [
    'Kurzinfo',
    'Beschlusstext',
    'Anna Beispiel',
    'RN/130',
    origin + rn,
    video,
    'Dagegen: FPÖ',
    'BGBl. I Nr. 66/2025',
    '51',
    'Berichtstitel',
    '3000/J',
    'Parlamentskorrespondenz',
  ])
    expect(contentText(result)).toContain(value);
  for (const unavailable of ['Vertraulicher Inhalt', origin + report, attachment, '/person/8123'])
    expect(JSON.stringify(result)).not.toContain(unavailable);

  const selected = await runToolContract(getItem, {
    citation: '203 d.B.',
    period: '28',
    fields: ['gazette', 'votes'],
  });
  expect(selected.isError).not.toBe(true);
  expect(Object.keys(selected.structuredContent ?? {}).sort()).toEqual([
    'chamber',
    'citation',
    'found',
    'gazette',
    'id',
    'period',
    'source',
    'subtype',
    'subtype_label',
    'type',
    'url',
    'votes',
  ]);
  expect(selected.structuredContent).toMatchObject({
    found: true,
    id: 'XXVIII/I/203',
    citation: '203 d.B.',
    source: { attribution: 'Parlament Österreich, CC BY 4.0' },
    gazette: [{ url: ris, document_number: 'BGBLA_2025_I_66' }],
    votes: [
      { reading: 2, clubs: [{ seats: null }, { seats: null }] },
      {
        reading: 3,
        clubs: [
          { seats: 51, in_favor: true },
          { seats: 57, in_favor: false },
        ],
      },
      { chamber: 'BR', clubs: [{ seats: null }, { seats: null }] },
    ],
  });
  for (const value of [
    '203 d.B.',
    'CC BY 4.0',
    'BGBLA_2025_I_66',
    'https://www.ris.bka.gv.at/',
    'Dagegen: FPÖ',
    '51',
    '57',
  ])
    expect(contentText(selected)).toContain(value);
  for (const value of [
    'Anna Beispiel',
    'Vertraulicher Inhalt',
    'Beschlusstext',
    'Ausbildung',
    'RN/130',
  ])
    expect(contentText(selected)).not.toContain(value);
});

it('keeps top-level club positions and confines phase seats to the matching reading', async () => {
  const split = 'Getrennte Abstimmung (teils einstimmig (dafür: V, S))';
  const decision = 'Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ (dafür: V, S, A, G; dagegen: F)';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      phase: [
        {
          id: 4,
          name: 'Plenarberatungen NR',
          vote: { result: [{ text: 'ÖVP', code: 'V', fraction: 51, infavor: true }] },
          stages: [
            { text: `In zweiter Lesung angenommen<br>${split}` },
            { text: 'In dritter Lesung angenommen<br>Dafür: ÖVP, dagegen: -' },
          ],
        },
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [{ text: `Kein Einspruch, angenommen<br>${decision}` }],
        },
      ],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXVIII/I/203', fields: ['votes'] });
  expect(result.structuredContent).toMatchObject({
    votes: [
      { chamber: 'NR', reading: 2, text: split, clubs: [] },
      { chamber: 'NR', reading: 3, clubs: [{ name: 'ÖVP', seats: 51, in_favor: true }] },
      {
        chamber: 'BR',
        text: decision,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'GRÜNE', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: false },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain(split);
  expect(contentText(result)).toContain(decision);
  expect(contentText(result)).toContain('seats: 51');
  expect(contentText(result)).not.toContain('name: FPÖ (dafür: V');
});

it('leaves the vote wording empty on a stage with only a procedural outcome', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      phase: [
        {
          id: 4,
          name: 'Plenarberatungen NR',
          stages: [{ text: 'Gesetzesvorschlag in zweiter Lesung <b>angenommen</b>' }],
        },
      ],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXVIII/I/203', fields: ['votes'] });
  expect(result.structuredContent).toMatchObject({
    votes: [{ reading: 2, outcome: 'angenommen', text: null, clubs: [] }],
  });
  expect(contentText(result)).toContain('text: null');
  expect(contentText(result)).not.toContain('roll_call');
});

it('keeps parenthetical breakdowns and unanimity without inventing club positions', async () => {
  const majority = 'mehrstimmig (dafür: S, tlw. V)';
  const changing = 'wechselnde Mehrheiten (dafür: S, V, T bzw. S, V, B, T)';
  const positions = 'Dafür: SPÖ, dagegen: STRONACH ( V teilweise dafür )';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      gp_code: 'XXIV',
      phase: [
        {
          id: 4,
          name: 'Plenarberatungen NR',
          stages: [
            { text: `Abänderungsantrag angenommen<br>${positions}` },
            { text: `In zweiter Lesung angenommen<br>${changing}` },
            { text: `In dritter Lesung angenommen<br>${majority}` },
          ],
        },
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [{ text: 'Keinen Einspruch zu erheben, <b>angenommen</b><br>Einstimmig' }],
        },
      ],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXIV/I/203', fields: ['votes'] });
  expect(result.structuredContent).toMatchObject({
    votes: [
      {
        reading: null,
        text: positions,
        clubs: [
          { name: 'SPÖ', code: 'S', in_favor: true, seats: null },
          { name: 'STRONACH', code: 'T', in_favor: false, seats: null },
        ],
      },
      { reading: 2, text: changing, clubs: [] },
      { reading: 3, text: majority, clubs: [] },
      { chamber: 'BR', text: 'Einstimmig', clubs: [] },
    ],
  });
  for (const snippet of [changing, majority, positions, 'text: Einstimmig', 'name: STRONACH'])
    expect(contentText(result)).toContain(snippet);
  expect(contentText(result)).not.toContain('name: STRONACH (');
});

it('keeps complete roll-call tallies on their own stages and retains incomplete wording', async () => {
  const nr =
    'Namentliche Abstimmung (abgegebene Stimmen: 176; davon Ja-Stimmen: 105, Nein-Stimmen: 71)';
  const br = 'Namentliche Abstimmung (abgegebene Stimmen: 59; 40 Ja-Stimmen, 19 Nein-Stimmen)';
  const incomplete = 'Namentliche Abstimmung (abgegebene Stimmen: 10)';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      phase: [
        {
          id: 4,
          name: 'Plenarberatungen NR',
          vote: {
            code: '_namen',
            comment: 'abgegebene Stimmen: 176; davon Ja-Stimmen: 105, Nein-Stimmen: 71',
          },
          stages: [
            { text: `In zweiter Lesung angenommen<br>${incomplete}` },
            { text: `In dritter Lesung angenommen<br>${nr}` },
          ],
        },
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [{ text: `Keinen Einspruch zu erheben, angenommen<br>${br}` }],
        },
      ],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXVIII/I/203', fields: ['votes'] });
  expect(result.structuredContent).toMatchObject({
    votes: [
      { reading: 2, text: incomplete, clubs: [] },
      { reading: 3, text: nr, clubs: [], roll_call: { cast: 176, yes: 105, no: 71 } },
      { chamber: 'BR', text: br, clubs: [], roll_call: { cast: 59, yes: 40, no: 19 } },
    ],
  });
  expect(result.structuredContent).not.toHaveProperty('votes.0.roll_call');
  for (const snippet of [
    nr,
    br,
    incomplete,
    'cast: 176',
    'yes: 105',
    'no: 71',
    'cast: 59',
    'yes: 40',
    'no: 19',
  ])
    expect(contentText(result)).toContain(snippet);
  expect(contentText(result).match(/roll_call:/gu)).toHaveLength(2);
});

it('outlines phase and top-level stages by counting eligible speech turns', async () => {
  const header = ['Name und Klub', 'Wortmeldungsart', 'Protokoll', 'Video'].map((label) => ({
    label,
  }));
  const speech = ['Anna Beispiel (V)', 'Rede', null, null];
  const hidden = ['<span hidden>Ausgeschlossen</span>', 'Rede', null, null];
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      phase: [
        {
          id: 4,
          stages: [
            { text: 'Debatte', reden: { data: { header, rows: [speech, hidden, speech] } } },
          ],
        },
      ],
      stages: [
        { text: 'Leere Debatte', reden: { data: { header: [], rows: [] } } },
        { text: 'Ohne Debatte' },
      ],
    });
  });
  for (const option of [{}, { include_speeches: false }]) {
    const outline = await runToolContract(getItem, {
      id: 'XXVIII/I/203',
      fields: ['stages'],
      ...option,
    });
    expect(outline.structuredContent).toMatchObject({
      id: 'XXVIII/I/203',
      source: { attribution: 'Parlament Österreich, CC BY 4.0' },
      stages: [
        { phase: 4, text: 'Debatte', speaker_count: 2 },
        { phase: null, text: 'Leere Debatte', speaker_count: 0 },
        { phase: null, text: 'Ohne Debatte' },
      ],
    });
    expect(outline.structuredContent).not.toHaveProperty('stages.2.speaker_count');
    expect(JSON.stringify(outline)).not.toContain('speeches');
    expect(contentText(outline)).toContain('speaker_count: 2');
    expect(contentText(outline)).toContain('speaker_count: 0');
  }
  const detail = await runToolContract(getItem, { id: 'XXVIII/I/203', include_speeches: true });
  expect(detail.structuredContent).toMatchObject({
    stages: [
      { speeches: [{ name: 'Anna Beispiel' }, { name: 'Anna Beispiel' }] },
      { speeches: [] },
      { speeches: [] },
    ],
  });
  expect(contentText(detail)).toContain('Anna Beispiel');
  expect(contentText(detail)).not.toContain('Ausgeschlossen');
  for (const include_speeches of [false, true]) {
    const selected = await runToolContract(getItem, {
      id: 'XXVIII/I/203',
      fields: ['votes'],
      include_speeches,
    });
    expect(selected.structuredContent).toMatchObject({ found: true, votes: [] });
    expect(selected.structuredContent).not.toHaveProperty('stages');
    expect(contentText(selected)).not.toContain('speeches');
  }
});

it('withholds a restricted subject copied across a line break', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      einlangen: '15.07.2025',
      stages: [{ date: '15.07.2025', text: '<p>Debatte über Vertraulicher<br>Inhalt</p>' }],
      reference: [
        { url: '/gegenstand/XXVIII/J/3000', zitation: '3000/J', subject: 'Vertraulicher Inhalt' },
      ],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXVIII/I/203' });
  expect(result.structuredContent).toMatchObject({ found: true, stages: [{ text: null }] });
  expect(JSON.stringify(result)).not.toContain('Vertraulicher');
});

it('preserves an empty requested section and a missing history outcome', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/gegenstand/XXVIII/I/204') return new Response(null, { status: 404 });
    expect(url.pathname).toBe('/gegenstand/XXVIII/I/203');
    return history(bill);
  });
  const sparse = await runToolContract(getItem, { id: 'XXVIII/I/203', fields: ['gazette'] });
  expect(sparse.structuredContent).toMatchObject({ found: true, gazette: [] });
  expect(sparse.structuredContent).not.toHaveProperty('votes');
  expect(contentText(sparse)).toContain('gazette: []');
  expect(contentText(sparse)).not.toContain('votes');

  const missing = await runToolContract(getItem, { id: 'XXVIII/I/204', fields: ['gazette'] });
  expect(missing.structuredContent).toEqual({
    found: false,
    reason: 'not_found',
    citation: null,
    url: `${origin}/gegenstand/XXVIII/I/204`,
  });
  expect(contentText(missing)).toContain('not_found');
  expect(contentText(missing)).not.toContain('gazette');
});

it.each([{ fields: [] }, { fields: ['unknown'] }, { include_speeches: 'sometimes' }])(
  'rejects invalid history options (%j) at the schema boundary',
  async (option) => {
    const request = stubParliament(() => {
      throw new Error('Unexpected request');
    });
    const result = await runToolContract<Parameters<typeof runToolContract>[0]>(getItem, {
      id: 'XXVIII/I/203',
      ...option,
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(contentText(result)).toContain(Object.keys(option)[0]);
    expect(request).not.toHaveBeenCalled();
  },
);

it.each([{ blocked: false }, { blocked: true }])(
  'links only procedural written-answer metadata (%j)',
  async ({ blocked }) => {
    const request = stubParliament((url) => {
      if (url.pathname === '/robots.txt') return blocked ? robots(answerPath) : robots();
      expect(url.pathname).toBe('/gegenstand/XXVIII/J/3000');
      return history({
        ...bill,
        ityp: 'J',
        doktyp: 'J',
        inr: 3000,
        zitation: '3000/J',
        title: 'Private question title',
        description: 'Private description',
        stages: [
          {
            date: '15.07.2025',
            text: 'Einlangen im Nationalrat (Frist: 15.09.2025)',
            reden: {
              data: {
                header: ['Name und Klub', 'Wortmeldungsart', 'Protokoll', 'Video'].map((label) => ({
                  label,
                })),
                rows: [['Private speaker', 'Rede', null, null]],
              },
            },
          },
          { date: '15.07.2025', text: 'Übermittlung an das Bundesministerium' },
          {
            date: '15.09.2025',
            text: `Schriftliche Beantwortung (<a href="${answerPath}">Antworttext</a>)`,
          },
          {
            date: '24.09.2025',
            text: '<a href="/gegenstand/XXVIII/NRSITZ/41">41. Sitzung</a>: Mitteilung des Einlangens',
          },
        ],
        reference: [{ url: answerPath, zitation: '2521/AB', subject: 'Private answer subject' }],
        names: [
          {
            name: 'Anna Beispiel',
            funktext: 'Eingebracht an',
            url: '/person/8123',
            frak_code: 'V',
            ltext: 'Bundesministerium',
            portrait: { src: 'private-portrait.jpg' },
          },
        ],
        topics: { data: { bubbles: [{ label: 'Bildung' }] } },
        headwords: { data: { bubbles: [{ label: 'Private keyword' }] } },
      });
    });
    const result = await runToolContract(getItem, { url: `${origin}/gegenstand/XXVIII/J/3000/` });
    expect(result.structuredContent).toMatchObject({
      found: true,
      title: null,
      description: null,
      deadline: '2025-09-15',
      stages: [
        { kind: 'filing', text: 'Einlangen im Nationalrat (Frist: 15.09.2025)' },
        { kind: 'transmission', text: 'Übermittlung an die zuständige Stelle' },
        { kind: 'answer', text: 'Schriftliche Beantwortung' },
        { kind: 'notice', links: [{ kind: 'sitting', label: '41. Sitzung' }] },
      ],
      answer: {
        citation: '2521/AB',
        date: '2025-09-15',
        url: blocked ? null : origin + answerPath,
      },
      people: [
        {
          name: 'Anna Beispiel',
          role: 'Eingebracht an',
          ministry: 'Bundesministerium',
          pad: '8123',
          club: { name: 'ÖVP', code: 'V' },
        },
      ],
      topics: ['Bildung'],
      keywords: [],
      related_items: [],
      documents: [],
    });
    expect(contentText(result)).toContain('2521/AB');
    expect(contentText(result)).toContain('2025-09-15');
    expect(contentText(result)).toContain('Bundesministerium');
    expect(JSON.stringify(result)).not.toMatch(/speaker_count|speeches/);
    const detail = await runToolContract(getItem, {
      url: `${origin}/gegenstand/XXVIII/J/3000/`,
      include_speeches: true,
    });
    expect(detail.structuredContent).toMatchObject({
      stages: [{ speeches: [] }, { speeches: [] }, { speeches: [] }, { speeches: [] }],
    });
    expect(contentText(detail)).not.toContain('speaker_count');
    expect(JSON.stringify(detail)).not.toContain('Private speaker');
    expect(JSON.stringify(result)).not.toMatch(/Private|portrait|Antworttext/);
    if (blocked) expect(JSON.stringify(result)).not.toContain(answerPath);
    else expect(contentText(result)).toContain(answerPath);
    expect(request.mock.calls.some(([url]) => String(url).includes(answerPath))).toBe(false);
  },
);

it('keeps a pending question unanswered without an explicit answer stage', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return history({
      ...bill,
      ityp: 'J',
      doktyp: 'J',
      inr: 7569,
      zitation: '7569/J',
      stages: [{ date: '24.11.2026', text: 'Einlangen im Nationalrat (Frist: 24.01.2027)' }],
      reference: [{ url: answerPath, zitation: '2521/AB' }],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXVIII/J/7569' });
  expect(result.structuredContent).toMatchObject({
    found: true,
    deadline: '2027-01-24',
    answer: null,
  });
  expect(contentText(result)).toContain('2027-01-24');
  expect(contentText(result)).not.toContain('2521/AB');
});

it.each([
  { citation: '438/A(E)-BR/2026', ityp: 'A-BR', doktyp: 'A(E)-BR', number: 438, type: 'motion' },
  {
    citation: '11711/BR d.B.',
    ityp: 'I-BR',
    doktyp: 'AUB-BR',
    number: 11711,
    type: 'committee_report',
  },
  { citation: 'AA-BR-3/2017', ityp: 'AA-BR', doktyp: 'AA-BR', number: 3, type: 'motion' },
])(
  'resolves the published Bundesrat citation grammar (%j)',
  async ({ citation, ityp, doktyp, number, type }) => {
    const id = `BR/${ityp}/${number}`;
    stubParliament((url) => {
      if (url.pathname === '/robots.txt') return robots();
      expect(url.pathname).toBe(`/gegenstand/${id}`);
      return history({
        gp_code: 'BR',
        nr_gp_code: 'XXVIII',
        ityp,
        inr: number,
        doktyp,
        zitation: citation,
      });
    });
    const matched = await runToolContract(getItem, { citation });
    expect(matched.structuredContent).toMatchObject({
      found: true,
      id,
      chamber: 'BR',
      period: 'XXVIII',
      type,
      citation,
    });
    expect(contentText(matched)).toContain(citation);
    if (ityp === 'A-BR') {
      const wrongYear = await runToolContract(getItem, { citation: '438/A(E)-BR/2025' });
      expect(wrongYear.structuredContent).toMatchObject({ found: false, reason: 'not_found' });
      expect(contentText(wrongYear)).toContain('not_found');
    }
  },
);

it.each([
  {
    path: 'XXVIII/A/1200',
    citation: '1200/A(E) und Zu 1200/A(E)',
    subtype: 'A(E)',
    family: 'motion',
  },
  { path: 'XXVIII/PET/97', citation: '97/PET', subtype: 'PET', family: 'petition' },
  { path: 'XXVIII/BS/338', citation: '338/BS', subtype: 'BS', family: 'resolution' },
  {
    path: 'BR/J-BR/4233',
    citation: '4233/JPR-BR/2024',
    subtype: 'JPR-BR',
    family: 'written_question',
  },
])(
  'resolves licensed subtype routes and similarly named families (%j)',
  async ({ path, citation, subtype, family }) => {
    const [gp_code, ityp, inr] = path.split('/');
    const restricted = family === 'written_question';
    stubParliament((url) => {
      if (url.pathname === '/robots.txt') return robots();
      expect(url.pathname).toBe(`/gegenstand/${path}`);
      return history({
        gp_code,
        nr_gp_code: 'XXVIII',
        ityp,
        inr,
        doktyp: subtype,
        zitation: citation,
        title: 'Beispiel',
      });
    });
    const result = await runToolContract(
      getItem,
      gp_code === 'BR' ? { citation } : { citation, period: 'XXVIII' },
    );
    expect(result.structuredContent).toMatchObject({
      id: path,
      found: true,
      citation,
      subtype,
      type: family,
      title: restricted ? null : 'Beispiel',
    });
    expect(contentText(result)).toContain(citation);
    expect(contentText(result).includes('Beispiel')).toBe(!restricted);
  },
);

it('distinguishes a reference-only citation, a delisted path, a 404, and malformed history', async () => {
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots('/gegenstand/XXVIII/I/204');
    if (url.pathname === '/gegenstand/XXVIII/I/205') return new Response(null, { status: 404 });
    expect(url.pathname).toBe('/gegenstand/XXVIII/I/206');
    return history({ ...bill, inr: 999 });
  });
  for (const example of [
    {
      input: { citation: '28/ME', period: 'XXVIII' },
      reason: 'reference_only',
      url: `${origin}/gegenstand/XXVIII/ME/28`,
    },
    { input: { id: 'XXVIII/I/204' }, reason: 'delisted', url: null },
    {
      input: { id: 'XXVIII/I/205' },
      reason: 'not_found',
      url: `${origin}/gegenstand/XXVIII/I/205`,
    },
  ]) {
    const result = await runToolContract(getItem, example.input);
    expect(result.structuredContent).toMatchObject({
      found: false,
      reason: example.reason,
      url: example.url,
    });
    expect(contentText(result)).toContain(example.reason);
  }
  const invalid = await runToolContract(getItem, { id: 'XXVIII/I/206' });
  expect(invalid.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(invalid)).toContain('retain the request ID');
  expect(request.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/robots.txt',
    '/gegenstand/XXVIII/I/205',
    '/gegenstand/XXVIII/I/206',
  ]);
});

it.each([
  { input: {}, reason: 'invalid_identifier' },
  { input: { id: 'XXVIII/I/203', citation: '203 d.B.' }, reason: 'invalid_identifier' },
  { input: { citation: '203 d.B.' }, reason: 'invalid_identifier' },
  { input: { citation: '438/A(E)-BR/2026', period: 28 }, reason: 'invalid_identifier' },
  { input: { url: 'https://example.org/gegenstand/XXVIII/I/203' }, reason: 'invalid_identifier' },
  { input: { citation: '203 d.B.', period: 'XXXIX' }, reason: 'invalid_filter' },
  { input: { id: 'XXVIII/AB/2521' }, reason: 'not_licensed' },
])(
  'returns the declared recovery without fetching for invalid or excluded selectors (%j)',
  async ({ input, reason }) => {
    const request = stubParliament(() => {
      throw new Error('Unexpected request');
    });
    const result = await runToolContract(getItem, input);
    const recovery = {
      invalid_identifier: 'Supply one item ID',
      invalid_filter: 'Check atparl_list_reference',
      not_licensed: 'Read the written question history',
    };
    expect(result.structuredContent).toMatchObject({
      error: {
        code:
          reason === 'not_licensed' ? JsonRpcErrorCode.Forbidden : JsonRpcErrorCode.ValidationError,
        data: { reason },
      },
    });
    expect(contentText(result)).toContain(recovery[reason as keyof typeof recovery]);
    expect(request).not.toHaveBeenCalled();
  },
);
