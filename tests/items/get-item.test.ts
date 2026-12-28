/** @fileoverview Licensed histories, references, and citation resolution through MCP. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseRollCallTally } from '@/services/parliament/items/roll-call.js';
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

it('admits committee votes without outcome words across NR and BR reports', async () => {
  const brConsent = 'Dafür: ÖVP, SPÖ, FPÖ, dagegen: - (Zustimmung gemäß Art. 50 Abs. 2 Z. 4 B-VG)';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/gegenstand/XXVIII/I/768')
      return history({
        gp_code: 'XXVIII',
        nr_gp_code: 'XXVIII',
        ityp: 'I',
        inr: 768,
        doktyp: 'AUB',
        zitation: '768 d.B.',
        stages: [
          {
            date: '26.11.2026',
            text: '<a href="/ausschuss/XXVIII/A-WH/1/00940">Ausschuss für Wirtschaft, Industrie und Energie</a>: Antrag auf Annahme des unveränderten Gesetzesvorschlags<br>Dafür: ÖVP, SPÖ, NEOS, dagegen: FPÖ, GRÜNE',
          },
          { date: '26.11.2026', text: 'Ausschuss für Wirtschaft, Industrie und Energie: Bericht ' },
          { date: '26.11.2026', text: 'Einlangen im Nationalrat' },
          {
            date: '02.12.2026',
            text: 'Auf der <a href="/dokument/XXVIII/NRSITZ/110/TO_16770208.html">Tagesordnung</a> der <a href="/gegenstand/XXVIII/NRSITZ/110">110. Sitzung des Nationalrates</a>',
          },
        ],
      });
    if (url.pathname === '/gegenstand/XXVII/I/2420')
      return history({
        gp_code: 'XXVII',
        nr_gp_code: 'XXVII',
        ityp: 'I',
        inr: 2420,
        doktyp: 'AUB',
        zitation: '2420 d.B.',
        stages: [
          {
            date: '22.01.2024',
            text: '<a href="/ausschuss/XXVII/A-VF/1/00900">Verfassungsausschuss</a>: Abänderungsantrag <b>angenommen</b><br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ, NEOS',
          },
          {
            date: '22.01.2024',
            text: 'Verfassungsausschuss: Antrag auf Annahme des veränderten Gesetzesvorschlags - Verfassungsbestimmungen<br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ, NEOS',
          },
          { date: '22.01.2024', text: 'Verfassungsausschuss: Bericht ' },
          { date: '22.01.2024', text: 'Einlangen im Nationalrat' },
          { date: '31.01.2024', text: 'Wortmeldungen in der Debatte' },
        ],
      });
    if (url.pathname === '/gegenstand/XXVIII/I/164')
      return history({
        gp_code: 'XXVIII',
        nr_gp_code: 'XXVIII',
        ityp: 'I',
        inr: 164,
        doktyp: 'AUB',
        zitation: '164 d.B.',
        stages: [
          {
            date: '02.07.2025',
            text: '<a href="/ausschuss/XXVIII/A-IA/1/00924">Ausschuss für innere Angelegenheiten</a>: Abänderungsantrag <b>angenommen</b><br>Dafür: ÖVP, SPÖ, NEOS, dagegen: FPÖ, GRÜNE',
          },
          {
            date: '02.07.2025',
            text: 'Ausschuss für innere Angelegenheiten: Antrag auf Annahme des veränderten Gesetzesvorschlags<br>Dafür: ÖVP, SPÖ, NEOS, dagegen: FPÖ, GRÜNE',
          },
          { date: '02.07.2025', text: 'Ausschuss für innere Angelegenheiten: Bericht ' },
        ],
      });
    if (url.pathname === '/gegenstand/BR/I-BR/11895')
      return history({
        gp_code: 'BR',
        nr_gp_code: 'XXVIII',
        ityp: 'I-BR',
        inr: 11895,
        doktyp: 'AUB-BR',
        zitation: '11895/BR d.B.',
        stages: [
          {
            date: '01.12.2026',
            text: '<a href="/ausschuss/BR/A-TK-BR/1/00864">Ausschuss für Tourismus, Kunst und Kultur des Bundesrates</a>: Bericht ',
          },
          { date: '01.12.2026', text: 'Einlangen im Bundesrat' },
          {
            date: '01.12.2026',
            text: 'Ausschuss für Tourismus, Kunst und Kultur des Bundesrates: Antrag, keinen Einspruch zu erheben<br>Dafür: ÖVP, SPÖ, dagegen: FPÖ',
          },
          {
            date: '01.12.2026',
            text: 'Antrag, Zustimmung zu erteilen<br>Dafür: ÖVP, SPÖ, dagegen: FPÖ (Zustimmung gemäß Art. 50 Abs. 2 B-VG iVm Art. 50 Abs. 2 Z. 4 B-VG)',
          },
        ],
      });
    expect(url.pathname).toBe('/gegenstand/BR/I-BR/11896');
    return history({
      gp_code: 'BR',
      nr_gp_code: 'XXVIII',
      ityp: 'I-BR',
      inr: 11896,
      doktyp: 'AUB-BR',
      zitation: '11896/BR d.B.',
      stages: [
        {
          date: '01.12.2026',
          text: '<a href="/ausschuss/BR/A-VE-BR/1/00386">Ausschuss für Verkehr des Bundesrates</a>: Bericht ',
        },
        {
          date: '01.12.2026',
          text: 'Ausschuss für Verkehr des Bundesrates: Antrag, keinen Einspruch zu erheben<br>Dafür: ÖVP, SPÖ, FPÖ, dagegen: -',
        },
        {
          date: '01.12.2026',
          text: `Antrag, Zustimmung zu erteilen<br>${brConsent}`,
        },
      ],
    });
  });

  const nr768 = await runToolContract(getItem, { id: 'XXVIII/I/768', fields: ['stages', 'votes'] });
  expect(nr768.structuredContent).toMatchObject({
    votes: [
      {
        phase: null,
        chamber: 'NR',
        reading: null,
        decision:
          'Ausschuss für Wirtschaft, Industrie und Energie: Antrag auf Annahme des unveränderten Gesetzesvorschlags',
        outcome: null,
        text: 'Dafür: ÖVP, SPÖ, NEOS, dagegen: FPÖ, GRÜNE',
        clubs: [
          { name: 'ÖVP', code: 'V', seats: null, in_favor: true },
          { name: 'SPÖ', code: 'S', seats: null, in_favor: true },
          { name: 'NEOS', code: 'N', seats: null, in_favor: true },
          { name: 'FPÖ', code: 'F', seats: null, in_favor: false },
          { name: 'GRÜNE', code: 'G', seats: null, in_favor: false },
        ],
      },
    ],
  });
  expect(contentText(nr768)).toContain('outcome: null');
  expect(contentText(nr768)).toContain('Dafür: ÖVP, SPÖ, NEOS, dagegen: FPÖ, GRÜNE');

  const nr2420 = await runToolContract(getItem, { id: 'XXVII/I/2420', fields: ['votes'] });
  expect(nr2420.structuredContent).toMatchObject({
    votes: [
      { outcome: 'angenommen', reading: null },
      {
        phase: null,
        chamber: 'NR',
        reading: null,
        decision:
          'Verfassungsausschuss: Antrag auf Annahme des veränderten Gesetzesvorschlags - Verfassungsbestimmungen',
        outcome: null,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'GRÜNE', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: false },
          { name: 'NEOS', seats: null, in_favor: false },
        ],
      },
    ],
  });
  expect(contentText(nr2420)).toContain('Verfassungsbestimmungen');

  const nr164 = await runToolContract(getItem, { id: 'XXVIII/I/164', fields: ['votes'] });
  expect(nr164.structuredContent).toMatchObject({
    votes: [
      { outcome: 'angenommen', reading: null },
      {
        phase: null,
        chamber: 'NR',
        reading: null,
        decision:
          'Ausschuss für innere Angelegenheiten: Antrag auf Annahme des veränderten Gesetzesvorschlags',
        outcome: null,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'NEOS', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: false },
          { name: 'GRÜNE', seats: null, in_favor: false },
        ],
      },
    ],
  });

  const br11895 = await runToolContract(getItem, { id: 'BR/I-BR/11895', fields: ['votes'] });
  expect(br11895.structuredContent).toMatchObject({
    votes: [
      {
        phase: null,
        chamber: 'BR',
        reading: null,
        decision:
          'Ausschuss für Tourismus, Kunst und Kultur des Bundesrates: Antrag, keinen Einspruch zu erheben',
        outcome: null,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: false },
        ],
      },
      {
        phase: null,
        chamber: 'BR',
        reading: null,
        decision: 'Antrag, Zustimmung zu erteilen',
        outcome: null,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: false },
        ],
      },
    ],
  });
  expect(contentText(br11895)).toContain('Antrag, Zustimmung zu erteilen');
  expect(contentText(br11895)).not.toContain('name: FPÖ (Zustimmung');

  const br11896 = await runToolContract(getItem, { id: 'BR/I-BR/11896', fields: ['votes'] });
  expect(br11896.structuredContent).toMatchObject({
    votes: [
      {
        chamber: 'BR',
        reading: null,
        outcome: null,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: true },
        ],
      },
      {
        chamber: 'BR',
        reading: null,
        decision: 'Antrag, Zustimmung zu erteilen',
        outcome: null,
        text: brConsent,
        clubs: [
          { name: 'ÖVP', seats: null, in_favor: true },
          { name: 'SPÖ', seats: null, in_favor: true },
          { name: 'FPÖ', seats: null, in_favor: true },
        ],
      },
    ],
  });
  expect(contentText(br11896)).toContain(brConsent);
});

it('admits split and standalone committee votes without fabricating a parenthetical outcome', async () => {
  const split26 =
    'Getrennte Abstimmung (mit wechselnden Mehrheiten (dafür: V, S, F, N dagegen: J, bzw. dafür: V, S, F, J dagegen N, bzw. dafür: V, F, N dagegen: S, J, bzw. einstimmig))';
  const split23 =
    'Getrennte Abstimmung (teils einstimmig, teils mit Stimmenmehrheit (dafür: S, V, F bzw. S, V, G, F))';
  const rollCallText =
    'Namentliche Abstimmung (abgegebene Stimmen: 176; davon Ja-Stimmen: 105, Nein-Stimmen: 71)';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/gegenstand/XXVI/I/687')
      return history({
        gp_code: 'XXVI',
        nr_gp_code: 'XXVI',
        ityp: 'I',
        inr: 687,
        doktyp: 'AUB',
        zitation: '687 d.B.',
        stages: [
          {
            date: '02.07.2019',
            text: `Budgetausschuss: Antrag auf Annahme des veränderten Gesetzesvorschlags<br>${split26}`,
          },
          {
            date: '02.07.2019',
            text: `Budgetausschuss: Abänderungsantrag <b>angenommen</b><br>${split26}`,
          },
          { date: '02.07.2019', text: 'Beschluss im Nationalrat' },
          {
            date: '02.07.2019',
            text: 'Mehrheit von zwei Dritteln der abgegebenen Stimmen erforderlich',
          },
          { date: '02.07.2019', text: 'Zweite und dritte Lesung' },
          { date: '02.07.2019', text: 'Ausschussbericht (Änderungen wie angenommen)' },
        ],
      });
    if (url.pathname === '/gegenstand/XXIII/I/683')
      return history({
        gp_code: 'XXIII',
        nr_gp_code: 'XXIII',
        ityp: 'I',
        inr: 683,
        doktyp: 'AUB',
        zitation: '683 d.B.',
        stages: [
          {
            date: '22.09.2008',
            text: `Finanzausschuss: Antrag auf Annahme des veränderten Gesetzesvorschlags<br>${split23}`,
          },
        ],
      });
    expect(url.pathname).toBe('/gegenstand/XXVIII/I/203');
    return history({
      ...bill,
      stages: [
        {
          date: '15.07.2025',
          text: 'Verfassungsausschuss: Antrag auf Annahme des Gesetzesvorschlags<br>mehrstimmig (dafür: V, S, teilweise N)',
        },
        {
          date: '15.07.2025',
          text: 'Verfassungsausschuss: Antrag auf Annahme<br>Einstimmig',
        },
        {
          date: '15.07.2025',
          text: `Verfassungsausschuss: Antrag auf Annahme<br>${rollCallText}`,
        },
      ],
    });
  });

  const nr687 = await runToolContract(getItem, { id: 'XXVI/I/687', fields: ['votes'] });
  expect(nr687.structuredContent).toMatchObject({
    votes: [
      {
        phase: null,
        chamber: 'NR',
        reading: null,
        decision: 'Budgetausschuss: Antrag auf Annahme des veränderten Gesetzesvorschlags',
        outcome: null,
        text: split26,
        clubs: [],
      },
      {
        phase: null,
        chamber: 'NR',
        reading: null,
        decision: 'Budgetausschuss: Abänderungsantrag angenommen',
        outcome: 'angenommen',
        text: split26,
        clubs: [],
      },
    ],
  });
  expect(contentText(nr687)).toContain('outcome: null');
  expect(contentText(nr687)).toContain(split26);
  expect(contentText(nr687)).not.toContain('Beschluss im Nationalrat');
  expect(contentText(nr687)).not.toContain('Änderungen wie angenommen');

  const nr683 = await runToolContract(getItem, { id: 'XXIII/I/683', fields: ['votes'] });
  expect(nr683.structuredContent).toMatchObject({
    votes: [
      {
        phase: null,
        chamber: 'NR',
        reading: null,
        decision: 'Finanzausschuss: Antrag auf Annahme des veränderten Gesetzesvorschlags',
        outcome: null,
        text: split23,
        clubs: [],
      },
    ],
  });
  expect(contentText(nr683)).toContain('outcome: null');
  expect(contentText(nr683)).toContain(split23);

  const standalone = await runToolContract(getItem, { id: 'XXVIII/I/203', fields: ['votes'] });
  expect(standalone.structuredContent).toMatchObject({
    votes: [
      {
        reading: null,
        outcome: null,
        text: 'mehrstimmig (dafür: V, S, teilweise N)',
        clubs: [],
      },
      {
        reading: null,
        outcome: 'einstimmig',
        text: 'Einstimmig',
        clubs: [],
      },
      {
        reading: null,
        outcome: null,
        text: rollCallText,
        clubs: [],
        roll_call: { cast: 176, yes: 105, no: 71 },
      },
    ],
  });
  expect(contentText(standalone)).toContain('mehrstimmig (dafür: V, S, teilweise N)');
  expect(contentText(standalone)).toContain('outcome: einstimmig');
  expect(contentText(standalone)).toContain('cast: 176');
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

it('parses mixed-case and historical Bundesrat speaker club suffixes', async () => {
  const header = [
    { label: 'Name und Fraktion', class: 'his-col-namefraktion' },
    { label: 'Wortmeldungsart', class: 'his-col-wortmeldungsart' },
    { label: 'Protokoll', class: 'his-col-protokoll' },
    { label: 'Video', class: 'his-col-video' },
  ];
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/gegenstand/XXVII/I/2238')
      return history({
        gp_code: 'XXVII',
        nr_gp_code: 'XXVII',
        ityp: 'I',
        inr: 2238,
        doktyp: 'RV',
        zitation: '2238 d.B.',
        progress: [{ id: 7, name: 'Plenarberatungen BR', empty: false }],
        phase: [
          {
            id: 7,
            name: 'Plenarberatungen BR',
            stages: [
              {
                date: '15.02.2024',
                text: 'Wortmeldungen in der Debatte',
                reden: {
                  data: {
                    header,
                    rows: [
                      [
                        '<a href="/person/24111" target="_blank">Mag. Isabella Theuermann (F/K)</a>',
                        'Contra',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/25214" target="_blank">Bernadette Geieregger, BA MSc (V/N)</a>',
                        'Pro',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/14839" target="_blank">Mag. Elisabeth Grossmann (S/St)</a>',
                        'Pro',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/67939" target="_blank">Marco Schreuder (G/W)</a>',
                        'Pro',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/2979" target="_blank">BM Mag. Karoline Edtstadler (V)</a>',
                        'Regierungsbank',
                        null,
                        null,
                      ],
                    ],
                  },
                },
              },
            ],
          },
        ],
      });
    if (url.pathname === '/gegenstand/XXVIII/I/136')
      return history({
        gp_code: 'XXVIII',
        nr_gp_code: 'XXVIII',
        ityp: 'I',
        inr: 136,
        doktyp: 'RV',
        zitation: '136 d.B.',
        progress: [{ id: 7, name: 'Plenarberatungen BR', empty: false }],
        phase: [
          {
            id: 7,
            name: 'Plenarberatungen BR',
            stages: [
              {
                date: '17.07.2025',
                text: 'Wortmeldungen in der Debatte',
                reden: {
                  data: {
                    header,
                    rows: [
                      [
                        '<a href="/person/31964" target="_blank">Werner Gradwohl (F/St)</a>',
                        'Contra',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/4986" target="_blank">Ernest Schwindsackl (V/St)</a>',
                        'Pro',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/22061" target="_blank">Dipl.-Ing. Dr. Maria Huber (G/St)</a>',
                        'Pro',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/18446" target="_blank">Ferdinand Tiefnig (V/O)</a>',
                        'Pro',
                        null,
                        null,
                      ],
                      [
                        '<a href="/person/3727" target="_blank">Marlies Steiner-Wieser</a>',
                        'Pro',
                        null,
                        null,
                      ],
                    ],
                  },
                },
              },
            ],
          },
        ],
      });
    expect(url.pathname).toBe('/gegenstand/XX/I/1997');
    return history({
      gp_code: 'XX',
      nr_gp_code: 'XX',
      ityp: 'I',
      inr: 1997,
      doktyp: 'RV',
      zitation: '1997 d.B.',
      progress: [{ id: 7, name: 'Plenarberatungen BR', empty: false }],
      phase: [
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [
            {
              date: '22.07.1999',
              text: 'Wortmeldungen in der Debatte',
              reden: {
                data: {
                  header,
                  rows: [
                    [
                      '<a href="/person/3631" target="_blank">Dr. Michael Ludwig (S/-)</a>',
                      null,
                      null,
                      null,
                    ],
                    [
                      '<a href="/person/6817" target="_blank">Mag. Melitta Trunk</a>',
                      null,
                      null,
                      null,
                    ],
                  ],
                },
              },
            },
          ],
        },
      ],
    });
  });

  const nr2238 = await runToolContract(getItem, {
    id: 'XXVII/I/2238',
    fields: ['stages'],
    include_speeches: true,
  });
  expect(nr2238.structuredContent).toMatchObject({
    stages: [
      {
        phase: 7,
        speeches: [
          {
            name: 'Mag. Isabella Theuermann',
            club_letter: 'F/K',
            club: { name: 'FPÖ', code: 'F' },
            pad: '24111',
          },
          {
            name: 'Bernadette Geieregger, BA MSc',
            club_letter: 'V/N',
            club: { name: 'ÖVP', code: 'V' },
            pad: '25214',
          },
          {
            name: 'Mag. Elisabeth Grossmann',
            club_letter: 'S/St',
            club: { name: 'SPÖ', code: 'S' },
            pad: '14839',
          },
          {
            name: 'Marco Schreuder',
            club_letter: 'G/W',
            club: { name: 'GRÜNE', code: 'G' },
            pad: '67939',
          },
          {
            name: 'BM Mag. Karoline Edtstadler',
            club_letter: 'V',
            club: { name: 'ÖVP', code: 'V' },
            pad: '2979',
          },
        ],
      },
    ],
  });
  expect(contentText(nr2238)).toContain('club_letter: S/St');
  expect(contentText(nr2238)).not.toContain('name: Mag. Elisabeth Grossmann (S/St)');

  const nr136 = await runToolContract(getItem, {
    id: 'XXVIII/I/136',
    fields: ['stages'],
    include_speeches: true,
  });
  expect(nr136.structuredContent).toMatchObject({
    stages: [
      {
        phase: 7,
        speeches: [
          {
            name: 'Werner Gradwohl',
            club_letter: 'F/St',
            club: { name: 'FPÖ', code: 'F' },
            pad: '31964',
          },
          {
            name: 'Ernest Schwindsackl',
            club_letter: 'V/St',
            club: { name: 'ÖVP', code: 'V' },
            pad: '4986',
          },
          {
            name: 'Dipl.-Ing. Dr. Maria Huber',
            club_letter: 'G/St',
            club: { name: 'GRÜNE', code: 'G' },
            pad: '22061',
          },
          {
            name: 'Ferdinand Tiefnig',
            club_letter: 'V/O',
            club: { name: 'ÖVP', code: 'V' },
            pad: '18446',
          },
          {
            name: 'Marlies Steiner-Wieser',
            club_letter: null,
            club: null,
            pad: '3727',
          },
        ],
      },
    ],
  });
  for (const snippet of ['club_letter: F/St', 'club_letter: V/St', 'club_letter: G/St'])
    expect(contentText(nr136)).toContain(snippet);
  expect(contentText(nr136)).not.toContain('name: Werner Gradwohl (F/St)');

  const nr1997 = await runToolContract(getItem, {
    id: 'XX/I/1997',
    fields: ['stages'],
    include_speeches: true,
  });
  expect(nr1997.structuredContent).toMatchObject({
    stages: [
      {
        phase: 7,
        speeches: [
          {
            name: 'Dr. Michael Ludwig',
            club_letter: 'S/-',
            club: { name: 'SPÖ', code: 'S' },
            pad: '3631',
          },
          {
            name: 'Mag. Melitta Trunk',
            club_letter: null,
            club: null,
            pad: '6817',
          },
        ],
      },
    ],
  });
  expect(contentText(nr1997)).toContain('club_letter: S/-');
  expect(contentText(nr1997)).not.toContain('name: Dr. Michael Ludwig (S/-)');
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

it('retains answer-only selection and attribution when ministries answer separately', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe('/gegenstand/XXVIII/J/394');
    return history({
      ...bill,
      ityp: 'J',
      doktyp: 'J',
      inr: 394,
      zitation: '394/J',
      stages: [405, 410].map((number) => ({
        date: '10.04.2025',
        text: `Schriftliche Beantwortung (<a href="/gegenstand/XXVIII/AB/${number}">${number}/AB</a>)`,
      })),
    });
  });
  const id = 'XXVIII/J/394';
  const first = await runToolContract(getItem, { id, fields: ['answer'] });
  expect(first.structuredContent).toMatchObject({
    id,
    source: { attribution: 'Parlament Österreich, CC BY 4.0' },
    answer: { citation: '405/AB', date: '2025-04-10' },
  });
  expect(JSON.stringify(first)).not.toMatch(/410\/AB|stages|answers/);
  expect(contentText(first)).toContain('405/AB');
  const all = await runToolContract(getItem, { id, fields: ['answers'] });
  expect(all.structuredContent).toMatchObject({
    id,
    source: { attribution: 'Parlament Österreich, CC BY 4.0' },
    answers: [
      { citation: '405/AB', date: '2025-04-10', url: `${origin}/gegenstand/XXVIII/AB/405` },
      { citation: '410/AB', date: '2025-04-10', url: `${origin}/gegenstand/XXVIII/AB/410` },
    ],
  });
  expect(all.structuredContent).not.toHaveProperty('answer');
  expect(contentText(all)).toContain('410/AB');
  expect(contentText(all)).not.toContain('answer:');
});

it('preserves the fixed withdrawal label without the linked supplement', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : history({
          ...bill,
          ityp: 'J',
          doktyp: 'J',
          inr: 6964,
          zitation: '6964/J',
          stages: [
            {
              date: '21.10.2026',
              text: 'Zurückziehung der Vorlage <a href="/gegenstand/XXVIII/J/6964/U1">Private</a>',
            },
          ],
        }),
  );
  const result = await runToolContract(getItem, { id: 'XXVIII/J/6964' });
  expect(result.structuredContent).toMatchObject({
    stages: [{ text: 'Zurückziehung der Vorlage', date: '2026-10-21', links: [] }],
    answer: null,
    answers: [],
  });
  expect(contentText(result)).toContain('Zurückziehung der Vorlage');
  expect(JSON.stringify(result)).not.toMatch(/Private|\/U1/);
});

it('keeps procedural labels and safe protocol links in urgent Bundesrat phases', async () => {
  const sitting = '/gegenstand/BR/BRSITZ/968';
  const protocol = '/dokument/BR/BRSITZ/968/fnameorig_1672958.html#RU_327338';
  const labels = [
    'Dringliche Behandlung verlangt',
    'Aufruf der dringlichen Anfrage',
    'Mündliche Begründung der dringlichen Anfrage',
    'Mündliche Beantwortung',
    'Debatte',
    'Wortmeldungen in der Debatte',
    'Dringliche Anfrage',
    'Unselbständiger Entschließungsantrag',
    'Misstrauensantrag',
  ];
  const documents = [
    {
      title: 'Private',
      documents: [{ type: 'PDF', link: '/dokument/BR/J-BR/4203/imfname_1.pdf' }],
    },
  ];
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots('/gegenstand/BR/BRSITZ/969');
    return history({
      gp_code: 'BR',
      nr_gp_code: 'XXVII',
      ityp: 'J-BR',
      doktyp: 'J-BR',
      inr: 4203,
      zitation: '4203/J-BR/2024',
      progress: [{ id: 5 }, { id: 7 }],
      phase: [
        {
          id: 7,
          name: 'Private',
          documents,
          stages: labels.map((label) => ({
            text: `<a href="${sitting}">968. Sitzung</a>: ${label} Private <a href="/gegenstand/BR/BRSITZ/969">969. Sitzung</a>`,
            reden: { data: { header: [], rows: [['Private']] } },
            fsth: [{ url: protocol, text: 'Private' }],
            documents,
          })),
        },
        { id: 5, stages: [{ text: 'Einlangen im Bundesrat (Frist: 27.08.2024)' }] },
      ],
      stages: [
        { text: 'Private <a href="https://example.com/gegenstand/BR/BRSITZ/1">Private</a>' },
      ],
    });
  });
  const id = 'BR/J-BR/4203';
  const result = await runToolContract(getItem, { id, include_speeches: true });
  expect(result.structuredContent).toMatchObject({
    deadline: '2024-08-27',
    stages: [
      { phase: 5, kind: 'filing' },
      ...labels.map((text) => ({
        phase: 7,
        kind: text === 'Mündliche Beantwortung' ? 'answer' : 'proceeding',
        text,
        links: [{ kind: 'sitting', url: origin + sitting }],
        protocol: [{ url: origin + protocol }],
        documents: [],
        speeches: [],
      })),
      { phase: null, text: null, links: [] },
    ],
    answer: null,
    answers: [],
  });
  expect(contentText(result)).toContain('Mündliche Beantwortung');
  expect(contentText(result)).toContain('2024-08-27');
  expect(JSON.stringify(result)).not.toMatch(/Private|969|example\.com|speaker_count/);
});

it('deduplicates written answers across phases and references before redacting links', async () => {
  const path = '/gegenstand/XXVII/AB/10671';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(path);
    expect(url.pathname).toBe('/gegenstand/XXVII/J/11286');
    return history({
      gp_code: 'XXVII',
      ityp: 'J',
      doktyp: 'J',
      inr: 11286,
      zitation: '11286/J',
      phase: [
        {
          id: 1,
          stages: [
            { text: 'Einlangen im Nationalrat (Frist: 15.08.2022)' },
            {
              date: '08.07.2022',
              text: `Schriftliche Beantwortung (<a href="${path}">10671/AB</a>)`,
            },
          ],
        },
        {
          id: 4,
          stages: [
            { text: '162. Sitzung des Nationalrates: Mündliche Beantwortung durch Private' },
          ],
        },
      ],
      reference: [
        { text: 'Beantwortung', url: origin + path, zitation: '10671/AB', subject: 'Private' },
        { text: 'Beantwortung', url: '/gegenstand/XXVII/AB/777', zitation: '999/AB' },
        { text: 'Beantwortung', url: '/gegenstand/XXVII/AB/888', zitation: '888/AB Private' },
      ],
    });
  });
  const result = await runToolContract(getItem, { id: 'XXVII/J/11286' });
  const answer = { citation: '10671/AB', date: '2022-07-08', url: null };
  expect(result.structuredContent).toMatchObject({
    deadline: '2022-08-15',
    answer,
    answers: [answer],
    stages: [{ phase: 1 }, { phase: 1 }, { phase: 4, kind: 'answer' }],
  });
  expect(contentText(result)).toContain('10671/AB');
  expect(contentText(result)).toContain('2022-07-08');
  expect(JSON.stringify(result)).not.toMatch(/Private|999|888|\/AB\/10671/);
  expect(request).toHaveBeenCalledTimes(2);
});

it('retains only explicit matching standalone Bundesrat answer references', async () => {
  const path = '/gegenstand/BR/AB-BR/3442';
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : history({
          gp_code: 'BR',
          ityp: 'J-BR',
          doktyp: 'J-BR',
          inr: 3713,
          zitation: '3713/J-BR/2020',
          reference: [
            { text: 'Beantwortung', url: path, zitation: '3442/AB-BR/2020', subject: 'Private' },
            { url: '/gegenstand/BR/AB-BR/77', zitation: '77/AB-BR/2020' },
            { text: 'Beantwortung', url: '/gegenstand/BR/SN/78', zitation: '78/SN' },
            { text: 'Beantwortung', url: '/gegenstand/BR/ABM-BR/79', zitation: '79/ABM-BR/2020' },
            { text: 'Beantwortung', url: '/gegenstand/BR/AB-BR/80', zitation: '80/ABPR-BR/2020' },
          ],
        }),
  );
  const result = await runToolContract(getItem, { id: 'BR/J-BR/3713' });
  const answer = { citation: '3442/AB-BR/2020', date: null, url: origin + path };
  expect(result.structuredContent).toMatchObject({ answer, answers: [answer] });
  expect(contentText(result)).toContain('3442/AB-BR/2020');
  expect(JSON.stringify(result)).not.toMatch(/Private|77\/AB|78\/SN/);
});

it.each([
  ['1358/JPR-BR/98', '1254/ABPR-BR/98', '1254', 'JPR-BR'],
  ['4233/JPR-BR/2024', '3897/ABPR-BR/2024', '3897', 'JPR-BR'],
  ['2362/J-BR/2005', '2166/AB-BR/2005 und Zu 2166/AB-BR/2005', '2166', 'J-BR'],
])('matches BR reply routes for %s', async (zitation, citation, number, doktyp) => {
  const path = `/gegenstand/BR/AB-BR/${number}`;
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : history({
          gp_code: 'BR',
          ityp: 'J-BR',
          doktyp,
          inr: zitation.split('/')[0],
          zitation,
          stages: [{ text: `Schriftliche Beantwortung (<a href="${path}">${citation}</a>)` }],
        }),
  );
  const result = await runToolContract(getItem, { citation: zitation });
  expect(result.structuredContent).toMatchObject({
    answers: [{ citation, url: origin + path }],
  });
  expect(contentText(result)).toContain(citation);
});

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

it.each([
  ['XXVII', 960],
  ['XXV', 1500],
] as const)('resolves the shared treaty route in %s', async (gp, number) => {
  const id = `${gp}/I/${number}`;
  const citation = `${number} d.B.`;
  const link = `/dokument/${id}/fname_985737.pdf`;
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(`/gegenstand/${id}`);
    return history({
      gp_code: gp,
      ityp: 'I',
      inr: number,
      doktyp: 'RVS',
      zitation: citation,
      shortinfo: { teil1: 'Private narrative' },
      documents: [{ documents: [{ type: 'PDF', link }] }],
      status: {
        bgbllinks: [
          {
            link: 'https://www.ris.bka.gv.at/Dokument.wxe?Abfrage=BgblAuth&Dokumentnummer=BGBLA_2023_III_6',
          },
        ],
      },
      phase: [
        {
          id: 4,
          name: 'Plenarberatungen NR',
          stages: [{ text: 'Genehmigung<br>Dafür: SPÖ, dagegen: -' }],
        },
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [{ text: 'Antrag, keinen Einspruch zu erheben, angenommen' }],
        },
      ],
    });
  });
  for (const selector of [{ id }, { citation, period: gp }, { url: `/gegenstand/${id}` }]) {
    const result = await runToolContract(getItem, selector);
    expect(result.structuredContent).toMatchObject({
      found: true,
      id,
      type: 'treaty',
      votes: [{ chamber: 'NR' }, { chamber: 'BR' }],
      documents: [{ alternatives: [{ url: origin + link }] }],
      gazette: [{ citation: 'BGBl. III Nr. 6/2023' }],
      source: { attribution: 'Parlament Österreich, website terms' },
    });
    expect(contentText(result)).toContain('website terms');
    expect(contentText(result)).toContain('BGBl. III Nr. 6/2023');
    expect(JSON.stringify(result)).not.toContain('Private narrative');
  }
});

it('projects initiative documents without unlinked first signatories or statements', async () => {
  const link = '/dokument/XXVIII/BI/13/imfname_1657953.pdf';
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots('/person/502')
      : history({
          gp_code: 'XXVIII',
          ityp: 'BI',
          inr: 13,
          doktyp: 'BI',
          zitation: '13/BI',
          names: [
            { name: 'Private Citizen' },
            { name: 'Private Other', url: 'https://example.com/person/1' },
            { name: 'Private Delisted', url: '/person/502' },
            { name: 'Public Member', url: '/person/501' },
          ],
          documents: [
            { documents: [{ type: 'PDF', link }] },
            {
              title: 'Private statement',
              documents: [{ type: 'PDF', link: '/dokument/XXVIII/SN/1/imfname_1.pdf' }],
            },
          ],
        }),
  );
  const id = 'XXVIII/BI/13';
  for (const selector of [
    { id },
    { citation: '13/BI', period: 28 },
    { url: `/gegenstand/${id}` },
  ]) {
    const result = await runToolContract(getItem, selector);
    expect(result.structuredContent).toMatchObject({
      id,
      type: 'citizens_initiative',
      people: [{ name: 'Public Member', pad: '501' }],
      documents: [{ alternatives: [{ url: origin + link }] }],
      source: { attribution: 'Parlament Österreich, CC BY 4.0' },
    });
    expect(contentText(result)).toContain(link);
    expect(JSON.stringify(result)).not.toMatch(/Private|\/SN\//);
  }
});

it.each([
  {
    id: 'BR/I-BR/11414',
    gp_code: 'BR',
    nr_gp_code: 'XXVII',
    ityp: 'I-BR',
    inr: 11414,
    doktyp: 'APNR-BR',
    citation: '11414/BR d.B.',
  },
  {
    id: 'XXIII/I/680',
    gp_code: 'XXIII',
    nr_gp_code: 'XXIII',
    ityp: 'I',
    inr: 680,
    doktyp: 'EBR',
    citation: '680 d.B.',
  },
  {
    id: 'XXVII/I/772',
    gp_code: 'XXVII',
    nr_gp_code: 'XXVII',
    ityp: 'I',
    inr: 772,
    doktyp: 'VOLKBG',
    citation: '772 d.B.',
  },
  {
    id: 'XXV/I/869',
    gp_code: 'XXV',
    nr_gp_code: 'XXV',
    ityp: 'I',
    inr: 869,
    doktyp: 'GABR',
    citation: '869 d.B.',
  },
  {
    id: 'XX/I/1356',
    gp_code: 'XX',
    nr_gp_code: 'XX',
    ityp: 'I',
    inr: 1356,
    doktyp: 'GABR13',
    citation: '1356 d.B.',
  },
  {
    id: 'XXVI/I/384',
    gp_code: 'XXVI',
    nr_gp_code: 'XXVI',
    ityp: 'I',
    inr: 384,
    doktyp: 'RVEU',
    citation: '384 d.B.',
  },
  {
    id: 'XXIV/I/1909',
    gp_code: 'XXIV',
    nr_gp_code: 'XXIV',
    ityp: 'I',
    inr: 1909,
    doktyp: 'RVVB',
    citation: '1909 d.B.',
  },
  {
    id: 'XXVII/I/1298',
    gp_code: 'XXVII',
    nr_gp_code: 'XXVII',
    ityp: 'I',
    inr: 1298,
    doktyp: 'RVESM',
    citation: '1298 d.B.',
  },
])(
  'classifies verified out-of-scope shared-path subtype ($doktyp) as unsupported_family',
  async ({ id, gp_code, nr_gp_code, ityp, inr, doktyp, citation }) => {
    const path = `/gegenstand/${id}`;
    const request = stubParliament((url) => {
      if (url.pathname === '/robots.txt') return robots();
      expect(url.pathname).toBe(path);
      return history({
        gp_code,
        nr_gp_code,
        ityp,
        inr,
        doktyp,
        zitation: citation,
        deleted: false,
      });
    });
    const expected = {
      found: false,
      reason: 'unsupported_family',
      family: doktyp,
      citation,
      url: origin + path,
    };
    const byId = await runToolContract(getItem, { id, fields: ['votes'] });
    expect(byId.structuredContent).toEqual(expected);
    for (const token of ['unsupported_family', doktyp, citation, origin + path])
      expect(contentText(byId)).toContain(token);

    const selector = gp_code === 'BR' ? { citation } : { citation, period: gp_code };
    const byCitation = await runToolContract(getItem, { ...selector, fields: ['title'] });
    expect(byCitation.structuredContent).toEqual(expected);
    expect(contentText(byCitation)).toContain(doktyp);
    // Robots + one cached history fetch (0 additional upstream requests).
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it('preserves delisting precedence, contract checks, and supported subtypes on shared paths', async () => {
  const robotsBlocked = '/gegenstand/BR/I-BR/11414';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(robotsBlocked);
    if (url.pathname === '/gegenstand/XXV/I/1500')
      return history({
        gp_code: 'XXV',
        nr_gp_code: 'XXV',
        ityp: 'I',
        inr: 1500,
        doktyp: 'RVS',
        zitation: '1500 d.B.',
        deleted: true,
      });
    if (url.pathname === '/gegenstand/XXV/I/1501')
      return history({
        gp_code: 'XXV',
        nr_gp_code: 'XXV',
        ityp: 'I',
        inr: 1501,
        doktyp: 'RVS',
        zitation: '1500 d.B.',
        deleted: false,
      });
    if (url.pathname === '/gegenstand/XXV/I/1502')
      return history({
        gp_code: 'XXV',
        nr_gp_code: 'XXV',
        ityp: 'I',
        inr: 1502,
        doktyp: 'UNKNOWN',
        zitation: '1502 d.B.',
      });
    if (url.pathname === '/gegenstand/XXV/I/1503')
      return history({
        gp_code: 'XXV',
        nr_gp_code: 'XXV',
        ityp: 'I',
        inr: 1503,
        doktyp: 'APNR-BR',
        zitation: '1503 d.B.',
      });
    if (url.pathname === '/gegenstand/BR/I-BR/11415')
      return history({
        gp_code: 'BR',
        nr_gp_code: 'XXVII',
        ityp: 'I-BR',
        inr: 11415,
        doktyp: 'RVS',
        zitation: '11415/BR d.B.',
      });
    if (url.pathname === '/gegenstand/BR/I-BR/11417')
      return history({
        gp_code: 'BR',
        nr_gp_code: 'XXVII',
        ityp: 'I-BR',
        inr: 99999,
        doktyp: 'APNR-BR',
        zitation: '11417/BR d.B.',
      });
    if (url.pathname === '/gegenstand/BR/I-BR/11418')
      return history({
        gp_code: 'BR',
        nr_gp_code: 'XXVII',
        ityp: 'I-BR',
        inr: 11418,
        doktyp: 'RVESM',
        zitation: '11418/BR d.B.',
      });
    expect(url.pathname).toBe('/gegenstand/BR/I-BR/11416');
    return history({
      gp_code: 'BR',
      nr_gp_code: 'XXVII',
      ityp: 'I-BR',
      inr: 11416,
      doktyp: 'AUB-BR',
      zitation: '11416/BR d.B.',
      title: 'Ausschussbericht',
    });
  });

  const viaRobots = await runToolContract(getItem, { id: 'BR/I-BR/11414' });
  expect(viaRobots.structuredContent).toEqual({
    found: false,
    reason: 'delisted',
    url: null,
    citation: null,
  });
  expect(contentText(viaRobots)).not.toContain('11414');

  const viaDeleted = await runToolContract(getItem, { citation: '1500 d.B.', period: 25 });
  expect(viaDeleted.structuredContent).toEqual({
    found: false,
    reason: 'delisted',
    url: null,
    citation: '1500 d.B.',
  });

  const wrongCitation = await runToolContract(getItem, { citation: '1501 d.B.', period: 25 });
  expect(wrongCitation.structuredContent).toEqual({
    found: false,
    reason: 'not_found',
    url: `${origin}/gegenstand/XXV/I/1501`,
    citation: '1501 d.B.',
  });

  for (const id of [
    'XXV/I/1502',
    'XXV/I/1503',
    'BR/I-BR/11415',
    'BR/I-BR/11417',
    'BR/I-BR/11418',
  ]) {
    const failed = await runToolContract(getItem, { id });
    expect(failed.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.SerializationError,
        data: { reason: 'upstream_contract' },
      },
    });
    expect(contentText(failed)).toContain('upstream_contract');
  }

  const supported = await runToolContract(getItem, { id: 'BR/I-BR/11416' });
  expect(supported.structuredContent).toMatchObject({
    found: true,
    id: 'BR/I-BR/11416',
    type: 'committee_report',
    subtype: 'AUB-BR',
    citation: '11416/BR d.B.',
  });
  expect(request.mock.calls.some(([url]) => String(url).includes(robotsBlocked))).toBe(false);
});

it('resolves plenary ESM resolutions (BSESMP) on the BSESM path by ID, citation, and URL', async () => {
  const path = '/gegenstand/XXV/BSESM/1';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(path);
    return history({
      gp_code: 'XXV',
      nr_gp_code: 'XXV',
      ityp: 'BSESM',
      inr: 1,
      doktyp: 'BSESMP',
      type: 'Beschluss ESM',
      zitation: '1/BSESM',
      title: 'Ermächtigung der österreichischen Vertreterin im ESM',
      einlangen: '2014-10-23T00:00:00',
      stages: [{ date: '23.10.2014', text: 'Beschluss ESM ', priority: 1 }],
      documents: [
        {
          title: 'Beschlussformel NR',
          documents: [{ link: '/dokument/XXV/BSESM/1/fnameorig_370673.html', type: 'HTML' }],
        },
      ],
      reference: [
        {
          text: 'Hauptgegenstand des Berichts',
          subject: 'Antrag auf Ermächtigung im ESM',
          zitation: '264 d.B.',
          url: '/gegenstand/XXV/I/264',
        },
      ],
    });
  });

  const byId = await runToolContract(getItem, { id: 'XXV/BSESM/1' });
  expect(byId.structuredContent).toMatchObject({
    found: true,
    id: 'XXV/BSESM/1',
    citation: '1/BSESM',
    chamber: 'NR',
    period: 'XXV',
    type: 'resolution',
    subtype: 'BSESMP',
    subtype_label: 'Beschluss ESM',
    entry_date: '2014-10-23',
    documents: [
      {
        title: 'Beschlussformel NR',
        alternatives: [
          { format: 'HTML', url: `${origin}/dokument/XXV/BSESM/1/fnameorig_370673.html` },
        ],
      },
    ],
    related_items: [{ id: 'XXV/I/264', citation: '264 d.B.' }],
  });
  for (const token of ['XXV/BSESM/1', '1/BSESM', 'BSESMP', 'Beschlussformel NR', 'XXV/I/264'])
    expect(contentText(byId)).toContain(token);

  const byCitation = await runToolContract(getItem, {
    citation: '1/BSESM',
    period: 25,
    fields: ['documents'],
  });
  expect(byCitation.structuredContent).toMatchObject({
    found: true,
    id: 'XXV/BSESM/1',
    subtype: 'BSESMP',
  });
  expect(contentText(byCitation)).toContain('BSESMP');

  const byUrl = await runToolContract(getItem, { url: origin + path, fields: ['stages'] });
  expect(byUrl.structuredContent).toMatchObject({
    found: true,
    id: 'XXV/BSESM/1',
    subtype: 'BSESMP',
  });
  expect(request).toHaveBeenCalledTimes(2);
});

it('includes stage dates on votes across phases, top-level stages, and undated stages', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe('/gegenstand/XXVII/I/2238');
    return history({
      gp_code: 'XXVII',
      nr_gp_code: 'XXVII',
      ityp: 'I',
      inr: 2238,
      doktyp: 'RV',
      zitation: '2238 d.B.',
      einlangen: '2023-10-06T00:00:00',
      progress: [
        { id: 3, name: 'Ausschussberatungen NR', empty: false },
        { id: 4, name: 'Plenarberatungen NR', empty: false },
        { id: 7, name: 'Plenarberatungen BR', empty: false },
      ],
      phase: [
        {
          id: 3,
          name: 'Ausschussberatungen NR',
          stages: [
            {
              date: '22.01.2024',
              text: 'Verfassungsausschuss: Antrag auf Annahme<br><b>angenommen</b><br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ, NEOS',
            },
          ],
        },
        {
          id: 4,
          name: 'Plenarberatungen NR',
          vote: {
            result: [
              { text: 'ÖVP', code: 'V', fraction: 71, infavor: true },
              { text: 'SPÖ', code: 'S', fraction: 40, infavor: true },
              { text: 'FPÖ', code: 'F', fraction: 30, infavor: false },
              { text: 'GRÜNE', code: 'G', fraction: 26, infavor: true },
              { text: 'NEOS', code: 'N', fraction: 15, infavor: false },
            ],
          },
          stages: [
            {
              date: '31.01.2024',
              text: '249. Sitzung des Nationalrates: Gesetzesvorschlag in zweiter Lesung <b>angenommen</b><br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ, NEOS',
            },
            {
              date: '31.01.2024',
              text: '249. Sitzung des Nationalrates: Gesetzesvorschlag in dritter Lesung <b>angenommen</b><br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ, NEOS',
            },
          ],
        },
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [
            {
              date: '15.02.2024',
              text: '963. Sitzung: Antrag, keinen Einspruch zu erheben, <b>angenommen</b><br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ',
            },
            {
              date: '15.02.2024',
              text: '963. Sitzung: Antrag, Zustimmung zu Verfassungsgesetzen, <b>angenommen</b><br>Dafür: ÖVP, SPÖ, GRÜNE, dagegen: FPÖ',
            },
          ],
        },
      ],
      stages: [
        {
          date: '16.02.2024',
          text: 'Nachträgliche Abstimmung <b>angenommen</b><br>Einstimmig',
        },
        {
          text: 'Undatierter Beschluss <b>angenommen</b><br>Einstimmig',
        },
      ],
    });
  });

  const result = await runToolContract(getItem, { id: 'XXVII/I/2238', fields: ['votes'] });
  expect(result.structuredContent).toMatchObject({
    found: true,
    votes: [
      { phase: 3, chamber: 'NR', date: '2024-01-22', reading: null, outcome: 'angenommen' },
      { phase: 4, chamber: 'NR', date: '2024-01-31', reading: 2, outcome: 'angenommen' },
      {
        phase: 4,
        chamber: 'NR',
        date: '2024-01-31',
        reading: 3,
        outcome: 'angenommen',
        clubs: [
          { name: 'ÖVP', seats: 71, in_favor: true },
          { name: 'SPÖ', seats: 40, in_favor: true },
          { name: 'FPÖ', seats: 30, in_favor: false },
          { name: 'GRÜNE', seats: 26, in_favor: true },
          { name: 'NEOS', seats: 15, in_favor: false },
        ],
      },
      { phase: 7, chamber: 'BR', date: '2024-02-15', reading: null, outcome: 'angenommen' },
      { phase: 7, chamber: 'BR', date: '2024-02-15', reading: null, outcome: 'angenommen' },
      { phase: null, chamber: 'NR', date: '2024-02-16', reading: null, outcome: 'angenommen' },
      { phase: null, chamber: 'NR', date: null, reading: null, outcome: 'angenommen' },
    ],
  });
  expect(result.structuredContent).not.toHaveProperty('stages');
  for (const snippet of [
    'date: 2024-01-22',
    'date: 2024-01-31',
    'date: 2024-02-15',
    'date: 2024-02-16',
    'date: null',
    'seats: 71',
  ])
    expect(contentText(result)).toContain(snippet);
});

it('parses roll-call tallies with commas, omitted davon, and trailing explanations while rejecting unmodeled suffixes', async () => {
  const secondReading =
    'Namentliche Abstimmung (abgegebene Stimmen: 166, davon Ja-Stimmen: 107, Nein-Stimmen: 59; mangels erforderlicher 2/3-Mehrheit abgelehnt, somit kein Gesetzesbeschluss des NR im Sinne § 82 Abs. 2 Z 1 GOG-NR)';
  const brExplained =
    'Namentliche Abstimmung (abgegebene Stimmen: 59, 40 Ja-Stimmen, 19 Nein-Stimmen; mangels erforderlicher Mehrheit abgelehnt)';
  const invalidCsv =
    'Namentliche Abstimmung (abgegebene Stimmen: 167; davon Ja-Stimmen: 123, Nein-Stimmen: 43, ungültig: 1)';
  const invalidParen =
    'Namentliche Abstimmung (abgegebene Stimmen: 145, davon Ja-Stimmen: 89, Nein-Stimmen: 56 (davon 1 ungültig))';
  const bareSemicolon =
    'Namentliche Abstimmung (abgegebene Stimmen: 166, davon Ja-Stimmen: 107, Nein-Stimmen: 59; )';

  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe('/gegenstand/XXVII/I/1929');
    return history({
      gp_code: 'XXVII',
      nr_gp_code: 'XXVII',
      ityp: 'I',
      inr: 1929,
      doktyp: 'RV',
      zitation: '1929 d.B.',
      progress: [
        { id: 4, name: 'Plenarberatungen NR', empty: false },
        { id: 7, name: 'Plenarberatungen BR', empty: false },
      ],
      phase: [
        {
          id: 4,
          name: 'Plenarberatungen NR',
          stages: [
            {
              date: '24.05.2023',
              text: `213. Sitzung des Nationalrates: Gesetzesvorschlag in zweiter Lesung <b>abgelehnt</b><br>${secondReading}`,
            },
            {
              date: '24.05.2023',
              text: `Abstimmung A<br>${invalidCsv}`,
            },
            {
              date: '24.05.2023',
              text: `Abstimmung B<br>${invalidParen}`,
            },
            {
              date: '24.05.2023',
              text: `Abstimmung C<br>${bareSemicolon}`,
            },
          ],
        },
        {
          id: 7,
          name: 'Plenarberatungen BR',
          stages: [
            {
              date: '25.05.2023',
              text: `Einspruch zu erheben, <b>abgelehnt</b><br>${brExplained}`,
            },
          ],
        },
      ],
    });
  });

  const result = await runToolContract(getItem, { id: 'XXVII/I/1929', fields: ['votes'] });
  expect(result.structuredContent).toMatchObject({
    found: true,
    votes: [
      {
        phase: 4,
        chamber: 'NR',
        date: '2023-05-24',
        reading: 2,
        outcome: 'abgelehnt',
        text: secondReading,
        clubs: [],
        roll_call: { cast: 166, yes: 107, no: 59 },
      },
      { phase: 4, chamber: 'NR', date: '2023-05-24', text: invalidCsv, clubs: [] },
      { phase: 4, chamber: 'NR', date: '2023-05-24', text: invalidParen, clubs: [] },
      { phase: 4, chamber: 'NR', date: '2023-05-24', text: bareSemicolon, clubs: [] },
      {
        phase: 7,
        chamber: 'BR',
        date: '2023-05-25',
        reading: null,
        outcome: 'abgelehnt',
        text: brExplained,
        clubs: [],
        roll_call: { cast: 59, yes: 40, no: 19 },
      },
    ],
  });
  expect(result.structuredContent).not.toHaveProperty('votes.1.roll_call');
  expect(result.structuredContent).not.toHaveProperty('votes.2.roll_call');
  expect(result.structuredContent).not.toHaveProperty('votes.3.roll_call');
  expect(contentText(result)).toContain('cast: 166');
  expect(contentText(result)).toContain('yes: 107');
  expect(contentText(result)).toContain('no: 59');
  expect(contentText(result)).toContain(secondReading);
  expect(contentText(result).match(/roll_call:/gu)).toHaveLength(2);

  // Direct unit assertions across all published and rejected tally variants.
  for (const [input, expected] of [
    [
      'abgegebene Stimmen: 176; davon Ja-Stimmen: 105, Nein-Stimmen: 71',
      { cast: 176, yes: 105, no: 71 },
    ],
    [
      'abgegebene Stimmen: 165, davon Ja-Stimmen: 95, Nein-Stimmen: 70',
      { cast: 165, yes: 95, no: 70 },
    ],
    ['abgegebene Stimmen: 160; Ja-Stimmen: 95, Nein-Stimmen: 65', { cast: 160, yes: 95, no: 65 }],
    ['abgegebene Stimmen: 179, Ja-Stimmen: 100, Nein-Stimmen: 79', { cast: 179, yes: 100, no: 79 }],
    [
      'abgegebene Stimmen: 176; davon Ja-Stimmen: 105, Nein-Stimmen: 71; 2/3-Mehrheit erreicht',
      { cast: 176, yes: 105, no: 71 },
    ],
    ['abgegebene Stimmen: 59; 40 Ja-Stimmen, 19 Nein-Stimmen', { cast: 59, yes: 40, no: 19 }],
    [
      'abgegebene Stimmen: 59, 40 Ja-Stimmen, 19 Nein-Stimmen; Erläuterung',
      { cast: 59, yes: 40, no: 19 },
    ],
    [
      '  abgegebene   Stimmen: 166,\n\tdavon Ja-Stimmen: 107,\r\nNein-Stimmen: 59;\n2/3-Mehrheit  ',
      { cast: 166, yes: 107, no: 59 },
    ],
  ] as const) {
    expect(parseRollCallTally(input)).toEqual(expected);
  }

  for (const rejected of [
    'abgegebene Stimmen: 10',
    'abgegebene Stimmen: 166, davon Ja-Stimmen: 107, Nein-Stimmen: 59;',
    'abgegebene Stimmen: 166, davon Ja-Stimmen: 107, Nein-Stimmen: 59;   ',
    'abgegebene Stimmen: 59; 40 Ja-Stimmen, 19 Nein-Stimmen;',
    'abgegebene Stimmen: 167; davon Ja-Stimmen: 123, Nein-Stimmen: 43, ungültig: 1',
    'abgegebene Stimmen: 167; davon Ja-Stimmen: 123, Nein-Stimmen: 43; ungültig: 1',
    'abgegebene Stimmen: 60, 40 Ja-Stimmen, 19 Nein-Stimmen; 1 Stimme ungültig',
    'abgegebene Stimmen: 145, davon Ja-Stimmen: 89, Nein-Stimmen: 56 (davon 1 ungültig)',
    'abgegene Stimmen: 165, davon Ja-Stimmen: 98, Nein-Stimmen: 67',
    'abgebene Stimmen: 167, davon Ja-Stimmen: 95, Nein-Stimmen: 72',
    '51 abgegebenen Stimmen; 42 Ja-Stimmen, 9 Nein-Stimmen',
    `abgegebene Stimmen: ${'9'.repeat(30)}, davon Ja-Stimmen: 1, Nein-Stimmen: 1`,
  ]) {
    expect(parseRollCallTally(rejected)).toBeUndefined();
  }
});

it('keeps parseRollCallTally strictly linear in CPU time across a 64x span', { timeout: 0 }, () => {
  const cpuUs = (input: string, iterations: number) => {
    const start = process.threadCpuUsage();
    for (let i = 0; i < iterations; i++) parseRollCallTally(input);
    const delta = process.threadCpuUsage(start);
    return delta.user + delta.system;
  };
  const base = 1000;
  const factors = [2, 4, 8, 16, 32, 64] as const;
  const shapes: Array<{ name: string; build: (n: number) => string; expectMatch: boolean }> = [
    {
      name: 'long digit run',
      build: (n) => `abgegebene Stimmen: ${'9'.repeat(n)}!`,
      expectMatch: false,
    },
    {
      name: 'long third digit run',
      build: (n) =>
        `abgegebene Stimmen: 166; davon Ja-Stimmen: 107, Nein-Stimmen: ${'9'.repeat(n)}!`,
      expectMatch: false,
    },
    {
      name: 'line-break non-match',
      build: (n) => `${'§1 x'.repeat(n)}\ny`,
      expectMatch: false,
    },
    {
      name: 'line-break explanation suffix',
      build: (n) =>
        `abgegebene Stimmen: 166, davon Ja-Stimmen: 107, Nein-Stimmen: 59; ${'§1 x'.repeat(n)}\ny`,
      expectMatch: true,
    },
    {
      name: 'crlf whitespace run',
      build: (n) => '  \r\n'.repeat(n),
      expectMatch: false,
    },
  ];

  for (const { name, build, expectMatch } of shapes) {
    const baseInput = build(base);
    expect(Boolean(parseRollCallTally(baseInput))).toBe(expectMatch);
    // Warm up JIT on both base and scaled shapes before measuring.
    cpuUs(baseInput, 10);
    cpuUs(build(base * 4), 4);

    const baseReps = 200;
    for (const factor of factors) {
      const scaledInput = build(base * factor);
      const scaledReps = Math.max(4, Math.floor(baseReps / factor));
      const basePerCall = Math.max(cpuUs(baseInput, baseReps) / baseReps, 1);
      const scaledPerCall = cpuUs(scaledInput, scaledReps) / scaledReps;
      // Quadratic scaling would hit ~factor^2 (4096x at 64x); linear stays well below 8*factor.
      expect(scaledPerCall, `${name} at ${factor}x`).toBeLessThan(basePerCall * factor * 8 + 500);
    }
  }
});

it('classifies /sitzunghis/ sitting stage links as sitting across item modes', async () => {
  const nrSitting = '/sitzunghis/XXVIII/NRSITZ/81';
  const brSitting = '/sitzunghis/BR/BRSITZ/982';
  const otherPath = '/sitzunghis/XXVIII/OTHER/1';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/gegenstand/XXVIII/III/109')
      return history({
        gp_code: 'XXVIII',
        ityp: 'III',
        inr: 109,
        doktyp: 'BRH',
        zitation: 'III-109 d.B.',
        title: 'Bericht',
        stages: [
          {
            date: '10.06.2026',
            text: `<a href="${nrSitting}">81. Sitzung</a> und <a href="${otherPath}">Sonstiges</a>`,
          },
        ],
      });
    expect(url.pathname).toBe('/gegenstand/XXVIII/I/203');
    return history({
      ...bill,
      stages: [
        {
          date: '10.06.2026',
          text: `Behandelt in <a href="${nrSitting}">81. Sitzung NR</a>, <a href="${brSitting}">982. Sitzung BR</a> und <a href="${otherPath}">Sonstiges</a>`,
        },
      ],
    });
  });

  const ordinary = await runToolContract(getItem, { id: 'XXVIII/I/203', fields: ['stages'] });
  expect(ordinary.structuredContent).toMatchObject({
    stages: [
      {
        links: [
          { kind: 'sitting', url: origin + nrSitting, label: '81. Sitzung NR' },
          { kind: 'sitting', url: origin + brSitting, label: '982. Sitzung BR' },
          { kind: 'other', url: origin + otherPath, label: 'Sonstiges' },
        ],
      },
    ],
  });
  expect(contentText(ordinary)).toContain(origin + nrSitting);
  expect(contentText(ordinary)).toContain('kind: sitting');

  const report = await runToolContract(getItem, { id: 'XXVIII/III/109', fields: ['stages'] });
  expect(report.structuredContent).toMatchObject({
    stages: [
      {
        links: [{ kind: 'sitting', url: origin + nrSitting, label: 'Plenary sitting' }],
      },
    ],
  });
  expect(contentText(report)).toContain('Plenary sitting');
  expect(contentText(report)).not.toContain(otherPath);
});
