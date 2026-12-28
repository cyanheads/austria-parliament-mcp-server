/** @fileoverview Filter 101 scopes, pagination, and licensed index projections. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveTerm } from '@/services/parliament/items/item-terms.js';
import { expectStrictLimitRejection } from '../helpers/page-limit.js';
import { contentText, filterEnvelope, origin, robots, stubParliament } from '../source/fixtures.js';

let searchItems: typeof import('@/mcp-server/tools/definitions/search-items.tool.js').searchItems;
beforeEach(async () => {
  vi.resetModules();
  ({ searchItems } = await import('@/mcp-server/tools/definitions/search-items.tool.js'));
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['–', 1],
  ['-', 1],
  ['Erneuerbaren - Ausbau', 0],
  ['Bundesfinanzgesetz 2027 - BFG 2027', 1],
  ['Bundesfinanzgesetz  2027', 1],
  ['"Let\'s"', 1],
  ['Österreich', 1],
] as const)(
  'matches title phrases without widening standalone punctuation (%s)',
  async (title_contains, count) => {
    stubParliament((url) =>
      url.pathname === '/robots.txt'
        ? robots()
        : index([
            bill(1, 2, 'Bundesfinanzgesetz 2027 – BFG 2027'),
            bill(2, 1, 'Erneuerbaren-Ausbau „Let´s“ Öster\u00adreich'),
          ]),
    );
    const result = await runToolContract(searchItems, { type: 'government_bill', title_contains });
    expect(result.structuredContent).toMatchObject({ count });
    if (count) expect(contentText(result)).toContain('d.B.');
  },
);

it('rejects soft hyphens alone before a title scan', async () => {
  const request = stubParliament(() => robots());
  const result = await runToolContract(searchItems, {
    type: 'government_bill',
    title_contains: '\u00ad',
  });
  expect(result.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_filter' } } });
  expect(request).not.toHaveBeenCalled();
});

const fields = [
  'HIS_URL',
  'ZITATION',
  'NRBR',
  'GP_CODE',
  'VHG',
  'DOKTYP',
  'WENTRY_ID',
  'PFAD',
  'DATUM_VON',
  'STATUS',
  'PHASEN_BIS',
  'THEMEN',
  'SW',
  'EUROVOC',
  'PAD_INTERN',
  'FRAK_CODE',
  'VOTE_YES',
  'VOTE_NO',
  'VOTE_TEXT',
];

const bill = (number: number, order: number, title = '<b>Förderung</b>') => [
  `/gegenstand/XXVIII/I/${number}`,
  `${number} d.B.`,
  'NR',
  'XXVIII',
  'RV',
  'RV',
  order,
  title,
  '17.06.2026',
  '5',
  4,
  ['Bildung'],
  '["Förderung"]',
  ['Berufsausbildung'],
  ['8123', 'no-id'],
  ['ÖVP'],
  ['ÖVP'],
  ['FPÖ'],
  '<b>Dafür:</b> ÖVP',
];

const motion = (number: number, order: number) => [
  `/gegenstand/BR/A-BR/${number}`,
  `${number}/A(E)-BR/2026`,
  'BR',
  'XXVIII',
  'ANTR-BR',
  'A(E)-BR',
  order,
  'Bundesratsantrag',
];

function index(rows: unknown[][], count = rows.length, pages = count ? 1 : 0) {
  return Response.json({
    ...filterEnvelope(
      fields,
      rows.map((row) => fields.map((_, index) => row[index] ?? null)),
    ),
    count,
    pages,
  });
}

it.each([
  ['NR', 'III', 'BRH', 'XXVIII/III/109', 'III-109 und Zu III-109 d.B.'],
  ['BR', 'III-BR', 'BRG-BR', 'BR/III-BR/928', 'III-928-BR/2026 d.B.'],
] as const)(
  'searches only the %s report vocabulary and credits the website terms',
  async (chamber, vhg, subtype, id, citation) => {
    const path = `/gegenstand/${id}`;
    stubParliament((url, init) => {
      if (url.pathname === '/robots.txt') return robots();
      expect(url.pathname).toBe('/Filter/api/filter/data/101');
      expect(JSON.parse(String(init?.body))).toEqual({
        NRBR: [chamber],
        VHG: [vhg],
        GP_CODE: ['XXVIII'],
        DOKTYP: [subtype],
      });
      return index([
        [
          path,
          citation,
          chamber,
          'XXVIII',
          vhg,
          subtype,
          500,
          'Bericht',
          '05.06.2026',
          '3',
          null,
          ['Bildung'],
          null,
          null,
          null,
          null,
          null,
          null,
          'Report narrative to withhold',
        ],
      ]);
    });
    const result = await runToolContract(searchItems, { type: 'report', chamber, subtype });
    expect(result.structuredContent).toMatchObject({
      count: 1,
      filters: { type: 'report', types: ['report'], chambers: [chamber] },
      items: [
        {
          id,
          type: 'report',
          chamber,
          subtype,
          citation,
          title: 'Bericht',
          entry_date: '2026-06-05',
          third_reading_vote: null,
        },
      ],
      source: {
        attribution: 'Parlament Österreich, website terms',
        license_url: `${origin}/services/hilfe/nutzungsbedingungen/index.html`,
      },
    });
    expect(contentText(result)).toContain(citation);
    expect(contentText(result)).toContain('website terms');
    expect(JSON.stringify(result.structuredContent)).not.toContain('Report narrative to withhold');
    expect(contentText(result)).not.toContain('Report narrative to withhold');
  },
);

it.each([
  ['treaty', 'RVS', 'XXVII/I/960', '960 d.B.', 'website terms'],
  ['citizens_initiative', 'BI', 'XXVIII/BI/13', '13/BI', 'CC BY 4.0'],
] as const)('credits NR %s results', async (type, code, id, citation, terms) => {
  const period = id.split('/')[0];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      NRBR: ['NR'],
      GP_CODE: [period],
      VHG: [code],
    });
    return index([[`/gegenstand/${id}`, citation, 'NR', period, code, code, 1, 'Titel']]);
  });
  const wrong = await runToolContract(searchItems, { type, chamber: 'BR' });
  expect(wrong.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_filter' } } });
  expect(request).not.toHaveBeenCalled();
  const result = await runToolContract(searchItems, { type, period });
  expect(result.structuredContent).toMatchObject({
    filters: { type, types: [type], chambers: ['NR'] },
    items: [{ id, citation, subtype: code, type, title: 'Titel' }],
    source: { attribution: `Parlament Österreich, ${terms}` },
  });
  expect(contentText(result)).toContain(terms);
  expect(contentText(result)).toContain(citation);
});

it('requires explicit report scope and keeps CC BY attribution on the default corpus', async () => {
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body)).VHG).not.toEqual(expect.arrayContaining(['III']));
    expect(JSON.parse(String(init?.body)).VHG).not.toContain('RVS');
    return index([]);
  });
  const subsetWithoutType = await runToolContract(searchItems, { subtype: 'BRH' });
  expect(subsetWithoutType.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_filter' } },
  });
  expect(contentText(subsetWithoutType)).toContain('Use atparl_list_reference');
  const treaty = await runToolContract(searchItems, { subtype: 'RVS' });
  expect(treaty.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_filter' } } });
  expect(request).not.toHaveBeenCalled();
  const result = await runToolContract(searchItems, { chamber: 'NR' });
  expect(result.structuredContent).toMatchObject({
    items: [],
    count: 0,
    filters: {
      types: [
        'government_bill',
        'motion',
        'committee_report',
        'resolution',
        'petition',
        'citizens_initiative',
        'written_question',
      ],
    },
    source: { attribution: 'Parlament Österreich, CC BY 4.0' },
  });
  expect(contentText(result)).toContain('CC BY 4.0');
});

it('reports empty report matches, clamped limits, and pages past the last candidate', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.searchParams.get('pagesize')).toBe('900');
    return index([], url.searchParams.get('page') === '2' ? 1 : 0);
  });
  for (const [page, count, notice] of [
    [1, 0, 'No parliamentary items matched'],
    [2, 1, 'This page is beyond the end'],
  ] as const) {
    const result = await runToolContract(searchItems, {
      type: 'report',
      chamber: 'NR',
      page,
      limit: 901,
    });
    expect(result.structuredContent).toMatchObject({
      page,
      count,
      limit: 900,
      items: [],
      has_more: false,
      next_page: null,
      notices: ['Requested limit 901 was clamped to 900.', expect.stringContaining(notice)],
      source: { attribution: 'Parlament Österreich, website terms' },
    });
    expect(contentText(result)).toContain(notice);
    expect(contentText(result)).toContain('clamped to 900');
  }
});

it('pages across both report chambers and withholds a mismatched citation', async () => {
  const nr = (id: number, citation: string, order: number) => [
    `/gegenstand/XXVIII/III/${id}`,
    citation,
    'NR',
    'XXVIII',
    'III',
    'BRH',
    order,
  ];
  const br = (id: number, order: number) => [
    `/gegenstand/BR/III-BR/${id}`,
    `III-${id}-BR/2026 d.B.`,
    'BR',
    'XXVIII',
    'III-BR',
    'BRG-BR',
    order,
  ];
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/gegenstand/BR/III-BR/929');
    const chamber = JSON.parse(String(init?.body)).NRBR[0];
    expect(url.searchParams.get('page')).toBe('1');
    return chamber === 'NR'
      ? index([nr(109, 'III-109 d.B.', 40), nr(110, 'III-111 d.B.', 20)])
      : index([br(929, 30), br(930, 10)]);
  });
  const first = await runToolContract(searchItems, { type: 'report', limit: 2 });
  expect(first.structuredContent).toMatchObject({
    items: [{ id: 'XXVIII/III/109' }],
    count: 4,
    withheld: 1,
    next_page: 2,
  });
  const second = await runToolContract(searchItems, { type: 'report', limit: 2, page: 2 });
  expect(second.structuredContent).toMatchObject({
    items: [{ id: 'BR/III-BR/930' }],
    count: 4,
    notices: ['Withheld 1 candidate with an unrecognized Parliament citation.'],
    next_page: null,
  });
  expect(contentText(first)).toContain('III-109 d.B.');
  expect(contentText(second)).toContain('unrecognized Parliament citation');
  expect(contentText(second)).toContain('III-930-BR/2026 d.B.');
});

it('sends exact index dimensions and projects the bill vote, status, and licensed metadata', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe('/Filter/api/filter/data/101');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      js: 'eval',
      page: '1',
      pagesize: '25',
      sortrnr: '27',
      ascDesc: 'DESC',
    });
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      NRBR: ['NR'],
      VHG: ['RV'],
      DOKTYP: ['RV'],
      GP_CODE: ['XXVIII'],
      DATUM_VON: ['2026-06-01', '2026-07-01'],
      THEMEN: ['Bildung'],
      SW: ['Förderung'],
      EUROVOC: ['Berufsausbildung'],
      FRAK_CODE: ['ÖVP'],
      PAD_INTERN: ['8123'],
      INRNUM: ['700', '735'],
    });
    return index([bill(735, 900)]);
  });
  const result = await runToolContract(searchItems, {
    chamber: 'NR',
    type: 'government_bill',
    subtype: 'RV',
    period: 28,
    date_from: '2026-06-01',
    date_to: '2026-06-30',
    topic: 'Bildung',
    keyword: 'Förderung',
    eurovoc: 'Berufsausbildung',
    club: 'v',
    person: '8123',
    number_from: 700,
    number_to: 735,
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    data_as_of: '2026-06-17T10:00:00+02:00',
    next_page: null,
    filters: { period: 'XXVIII', club_short_name: 'ÖVP', chambers: ['NR'] },
    items: [
      {
        id: 'XXVIII/I/735',
        title: 'Förderung',
        phase: '4',
        entry_date: '2026-06-17',
        status: { code: 5 },
        person_pads: ['8123'],
        clubs: [{ name: 'ÖVP', code: 'V' }],
        third_reading_vote: { in_favor: ['ÖVP'], against: ['FPÖ'], text: 'Dafür: ÖVP' },
      },
    ],
  });
  for (const value of [
    '735 d.B.',
    'Dafür: ÖVP',
    'FPÖ',
    '8123',
    '2026-06-17',
    'Berufsausbildung',
    `${origin}/gegenstand/XXVIII/I/735`,
  ])
    expect(contentText(result)).toContain(value);
});

it('uses the canonical subtype in the request, result and filter echo', async () => {
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toMatchObject({ DOKTYP: ['RV'] });
    return index([bill(203, 900)]);
  });
  for (const subtype of ['RV', 'rV']) {
    const result = await runToolContract(searchItems, { subtype });
    expect(result.structuredContent).toMatchObject({
      filters: { subtype: 'RV' },
      items: [{ id: 'XXVIII/I/203', subtype: 'RV' }],
    });
    expect(contentText(result)).toContain('subtype: RV');
    expect(contentText(result)).toContain('XXVIII/I/203');
  }
  for (const input of [{ subtype: 'made-up' }, { subtype: 'rv', chamber: 'BR' }] as const) {
    const result = await runToolContract(searchItems, input);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_filter' } },
    });
    expect(contentText(result)).toContain('Use atparl_list_reference to find valid filters');
  }
  expect(request).toHaveBeenCalledTimes(2);
});

it('ignores an index vote comment without a roll-call label', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return Response.json(
      filterEnvelope([...fields, 'VOTE_COMMENT'], [[...bill(136, 900), 'Unrelated comment']]),
    );
  });
  const result = await runToolContract(searchItems, { type: 'government_bill', number: 136 });
  expect(result.structuredContent).toMatchObject({
    items: [{ third_reading_vote: { in_favor: ['ÖVP'], against: ['FPÖ'], text: 'Dafür: ÖVP' } }],
  });
  expect(contentText(result)).toContain('Dafür: ÖVP');
  expect(contentText(result)).not.toContain('Unrelated comment');
  expect(contentText(result)).not.toContain('roll_call');
});

it.each([
  [
    'abgegebene Stimmen: 176; davon Ja-Stimmen: 105, Nein-Stimmen: 71',
    { cast: 176, yes: 105, no: 71 },
  ],
  [
    'abgegebene Stimmen: 165, davon Ja-Stimmen: 95, Nein-Stimmen: 70',
    { cast: 165, yes: 95, no: 70 },
  ],
  ['abgegebene Stimmen: 160; Ja-Stimmen: 95, Nein-Stimmen: 65', { cast: 160, yes: 95, no: 65 }],
  [
    'abgegebene Stimmen: 166, davon Ja-Stimmen: 107, Nein-Stimmen: 59; mangels erforderlicher 2/3-Mehrheit abgelehnt',
    { cast: 166, yes: 107, no: 59 },
  ],
  ['abgegebene Stimmen: 167; davon Ja-Stimmen: 123, Nein-Stimmen: 43, ungültig: 1', undefined],
  ['abgegebene Stimmen: 167; davon Ja-Stimmen: 123, Nein-Stimmen: 43; ungültig: 1', undefined],
  ['abgegebene Stimmen: 176; Ja-Stimmen: 105', undefined],
  [null, undefined],
] as const)('preserves the roll-call label and index comment %s', async (comment, tally) => {
  const voteText = comment ? `Namentliche Abstimmung (${comment})` : 'Namentliche Abstimmung';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return Response.json(
      filterEnvelope(
        [...fields, 'VOTE_COMMENT'],
        [[...bill(136, 900).slice(0, -3), null, null, 'Namentliche Abstimmung', comment]],
      ),
    );
  });
  const result = await runToolContract(searchItems, { type: 'government_bill', number: 136 });
  const page = searchItems.output.parse(result.structuredContent);
  expect(page.items[0]?.third_reading_vote).toEqual({
    in_favor: [],
    against: [],
    text: voteText,
    ...(tally ? { roll_call: tally } : {}),
  });
  expect(contentText(result)).toContain(voteText);
  if (tally) {
    for (const field of [`cast: ${tally.cast}`, `yes: ${tally.yes}`, `no: ${tally.no}`])
      expect(contentText(result)).toContain(field);
  } else {
    expect(contentText(result)).not.toContain('roll_call');
  }
});

it('accepts a historical club tag and drops only blank club values', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toMatchObject({ GP_CODE: ['XIX'], FRAK_CODE: ['L'] });
    const row = bill(10, 10);
    row[0] = '/gegenstand/XIX/I/10';
    row[3] = 'XIX';
    row[fields.indexOf('FRAK_CODE')] = [' ', 'L', ''];
    return index([row]);
  });
  const result = await runToolContract(searchItems, {
    chamber: 'NR',
    period: 'XIX',
    type: 'government_bill',
    club: 'L',
  });
  expect(result.structuredContent).toMatchObject({ items: [{ clubs: [{ name: 'L' }] }] });
  expect(contentText(result)).toContain('name: L');
});

it('withholds a full candidate page, then returns the next page and the count past the end', async () => {
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/gegenstand/BR/A-BR/438');
    expect(JSON.parse(String(init?.body))).toEqual({
      NRBR: ['BR'],
      VHG: ['ANTR-BR'],
      DOKTYP: ['A(E)-BR'],
      DATUM_VON: ['2026-01-01', '9999-12-31'],
      INRNUM: ['438', '439'],
    });
    switch (url.searchParams.get('page')) {
      case '1':
        return index([motion(438, 5)], 2, 2);
      case '2':
        return index([motion(439, 4)], 2, 2);
      case '3':
        return index([], 2, 2);
      default:
        throw new Error('Unexpected page');
    }
  });
  const input = {
    chamber: 'BR',
    type: 'motion',
    subtype: 'A(E)-BR',
    date_from: '2026-01-01',
    number_from: 438,
    number_to: 439,
    limit: 1,
  } as const;
  // Both delisting and paging apply to the same candidate stream.
  const first = await runToolContract(searchItems, input);
  expect(first.structuredContent).toMatchObject({
    count: 2,
    items: [],
    withheld: 1,
    withheld_reason: 'delisted',
    next_page: 2,
    has_more: true,
  });
  expect(contentText(first)).toContain('delisted');
  expect(contentText(first)).not.toContain('438/A(E)-BR/2026');
  const second = await runToolContract(searchItems, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    items: [{ id: 'BR/A-BR/439', chamber: 'BR', period: 'XXVIII', citation: '439/A(E)-BR/2026' }],
    next_page: null,
  });
  expect(contentText(second)).toContain('439/A(E)-BR/2026');
  const tail = await runToolContract(searchItems, { ...input, page: 3 });
  expect(tail.structuredContent).toMatchObject({
    count: 2,
    items: [],
    next_page: null,
    has_more: false,
  });
  expect(contentText(tail)).toContain('beyond the end');
  expect(request.mock.calls.filter(([url]) => String(url).includes('/101'))).toHaveLength(3);
});

it('withholds question subjects even when they mention answer citations', async () => {
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return index([
      [
        '/gegenstand/XXVIII/J/394',
        '394/J',
        'NR',
        'XXVIII',
        'J_JPR_M',
        'J',
        1,
        'Private - beantwortet durch 999/AB im Text - beantwortet durch 405/AB, 410/AB (SPÖ)',
      ],
    ]);
  });
  const result = await runToolContract(searchItems, { chamber: 'NR', type: 'written_question' });
  expect(result.structuredContent).toMatchObject({ items: [{ title: null, id: 'XXVIII/J/394' }] });
  expect(JSON.stringify(result)).not.toMatch(/Private|999\/AB/);
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.structuredContent).toMatchObject({
    items: [{ question: { outcome: 'answered', deadline: null, answers: ['405/AB', '410/AB'] } }],
  });
  expect(contentText(result)).toContain('405/AB');
  expect(contentText(result)).toContain('410/AB');
});

it('recognizes only complete written-question index endings', async () => {
  const suffixes = [
    ' - Frist für die Beantwortung 23.02.2027',
    ' - Dringliche Anfrage',
    ' (zurückgezogen)',
    ' - Anfrage wurde nicht beantwortet',
    ' - beantwortet durch 26/ABPR',
    ' - Frist für die Beantwortung 31.02.2027',
    ' - beantwortet durch 100/AB, Private',
    ' - Dringliche Anfrage im Text',
    ' - beantwortet durch 100/J',
    '',
  ];
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return index(
      suffixes.map((suffix, i) => [
        `/gegenstand/XXVIII/J/${i + 1}`,
        `${i + 1}/J`,
        'NR',
        'XXVIII',
        'J_JPR_M',
        'J',
        i + 1,
        `Private${suffix} (SPÖ, ÖVP)`,
      ]),
    );
  });
  const result = await runToolContract(searchItems, { chamber: 'NR', type: 'written_question' });
  expect(result.structuredContent).toMatchObject({
    items: [
      { question: { outcome: 'open', deadline: '2027-02-23', answers: [] } },
      { question: { outcome: 'urgent', deadline: null, answers: [] } },
      { question: { outcome: 'withdrawn', deadline: null, answers: [] } },
      { question: { outcome: 'not_answered', deadline: null, answers: [] } },
      { question: { outcome: 'answered', deadline: null, answers: ['26/ABPR'] } },
      ...Array.from({ length: 5 }, () => ({ question: null })),
    ],
  });
  expect(contentText(result)).toContain('2027-02-23');
  expect(contentText(result)).toContain('question: null');
  expect(JSON.stringify(result)).not.toMatch(/Private|100\/AB/);
});

it('preserves Bundesrat answer years, addenda and oral-only index markers', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return index(
      [
        'beantwortet durch 4010/AB-BR/2024',
        'beantwortet durch 3897/ABPR-BR/2024',
        'beantwortet durch 2691/AB-BR',
        'beantwortet durch 2166/AB-BR/2005 und Zu 2166/AB-BR/2005, Zu 2166/AB-BR/2006',
        'mündlich beantwortet',
      ].map((suffix, i) => [
        `/gegenstand/BR/J-BR/${i + 1}`,
        `${i + 1}/J-BR/2024`,
        'BR',
        'XXVII',
        'J_JPR_M-BR',
        'J-BR',
        i + 1,
        `Private - ${suffix} (SPÖ)`,
      ]),
    );
  });
  const result = await runToolContract(searchItems, { chamber: 'BR', type: 'written_question' });
  expect(result.structuredContent).toMatchObject({
    items: [
      { question: { answers: ['4010/AB-BR/2024'] } },
      { question: { answers: ['3897/ABPR-BR/2024'] } },
      { question: { answers: ['2691/AB-BR'] } },
      { question: { answers: ['2166/AB-BR/2005 und Zu 2166/AB-BR/2005', 'Zu 2166/AB-BR/2006'] } },
      { question: { outcome: 'answered_orally', answers: [] } },
    ],
  });
  expect(contentText(result)).toContain('3897/ABPR-BR/2024');
  expect(JSON.stringify(result)).not.toContain('Private');
});

it('merges disjoint chamber and question scopes across an upstream continuation', async () => {
  const hiddenTitle = 'Unlicensed subject';
  const question = [
    '/gegenstand/XXVIII/J/75',
    '75/J',
    'NR',
    'XXVIII',
    'J_JPR_M',
    'J',
    152,
    hiddenTitle,
    '17.06.2026',
    5,
    4,
    ['Bildung'],
    ['Unlicensed keyword'],
    ['Unlicensed EuroVoc'],
    ['8123'],
    ['ÖVP'],
    ['FPÖ'],
    ['SPÖ'],
    'Unlicensed vote',
  ];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    const scope = JSON.parse(String(init?.body));
    expect(scope.GP_CODE).toEqual(['XXVIII']);
    expect(url.searchParams.get('pagesize')).toBe('100');
    if (scope.VHG.includes('RV')) {
      if (url.searchParams.get('page') === '2')
        return index([bill(501, 150), bill(500, 148)], 102, 2);
      return index(
        Array.from({ length: 100 }, (_, i) => bill(601 - i, 252 - i)),
        102,
        2,
      );
    }
    if (scope.VHG.includes('J_JPR_M')) {
      expect(scope.DOKTYP).toEqual(['J', 'JPR']);
      return index([question]);
    }
    if (scope.VHG.includes('J_JPR_M-BR')) {
      expect(scope.DOKTYP).toEqual(['J-BR', 'JPR-BR']);
      return index([]);
    }
    expect(scope.VHG).toEqual(['ANTR-BR', 'AUB-BR']);
    return index([motion(438, 151)]);
  });
  const result = await runToolContract(searchItems, { limit: 100, page: 2 });
  expect(result.structuredContent).toMatchObject({
    count: 104,
    limit: 100,
    next_page: null,
    items: [
      {
        id: 'XXVIII/J/75',
        title: null,
        topics: ['Bildung'],
        person_pads: ['8123'],
        keywords: [],
        eurovoc: [],
        third_reading_vote: null,
        status: { code: 5 },
      },
      { id: 'BR/A-BR/438' },
      { id: 'XXVIII/I/501' },
      { id: 'XXVIII/I/500' },
    ],
  });
  expect(contentText(result)).not.toContain('clamped to');
  expect(contentText(result)).toContain('75/J');
  expect(contentText(result)).toContain('438/A(E)-BR/2026');
  expect(contentText(result)).not.toContain(hiddenTitle);
  expect(JSON.stringify(result)).not.toContain('Unlicensed');
  expect(request.mock.calls.filter(([url]) => String(url).includes('/101'))).toHaveLength(5);
});

it('probes counts before title matching and folds German text across the complete eligible scope', async () => {
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    const selector = JSON.parse(String(init?.body));
    expect(selector.VHG).toEqual(['RV', 'ANTR', 'AUB', 'BNR', 'PET', 'BI']);
    expect(selector.GP_CODE).toBeUndefined();
    expect(selector.DATUM_VON).toEqual(['', '2026-07-01']);
    expect(selector.STATUS).toEqual(['2', '5']);
    if (url.searchParams.has('showAll'))
      return index([
        bill(1, 8, 'Unrelated'),
        bill(2, 9, 'Erste FÖRDERUNG'),
        bill(3, 13, 'Weitere Förderung'),
      ]);
    expect(url.searchParams.get('pagesize')).toBe('1');
    return index([bill(1, 8, 'Unrelated')], 3, 3);
  });
  const input = {
    chamber: 'NR' as const,
    title_contains: 'FORDERUNG',
    date_to: '2026-06-30',
    status: [2, 5],
    limit: 1,
  };
  const first = await runToolContract(searchItems, input);
  expect(first.structuredContent).toMatchObject({
    count: 2,
    next_page: 2,
    filters: { status: [2, 5] },
    items: [{ id: 'XXVIII/I/3' }],
  });
  expect(contentText(first)).toContain('Weitere Förderung');
  expect(contentText(first)).toMatch(/status/i);
  const second = await runToolContract(searchItems, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    count: 2,
    next_page: null,
    items: [{ id: 'XXVIII/I/2' }],
  });
  expect(contentText(second)).toContain('Erste FÖRDERUNG');
  expect(request.mock.calls.some(([url]) => String(url).includes('showAll=true'))).toBe(true);
});

it('echoes an empty dated scope and explains case-sensitive term selection', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      NRBR: ['NR'],
      VHG: ['PET'],
      DATUM_VON: ['2026-01-01', '9999-12-31'],
      SW: ['EXAKT'],
      EUROVOC: ['Arbeit'],
    });
    return index([]);
  });
  const result = await runToolContract(searchItems, {
    type: 'petition',
    date_from: '2026-01-01',
    keyword: 'EXAKT',
    eurovoc: 'Arbeit',
  });
  expect(result.structuredContent).toMatchObject({
    items: [],
    count: 0,
    next_page: null,
    filters: { date_from: '2026-01-01', chambers: ['NR'] },
    notices: expect.arrayContaining([expect.stringContaining('exact, case-sensitive')]),
  });
  expect(contentText(result)).toContain('exact, case-sensitive');
});

it('prefers exact source spelling and passes ambiguous or spaced forms unchanged', () => {
  const terms = ['Forderung', 'Förderung'];
  expect(resolveTerm('Förderung', terms)).toBe('Förderung');
  expect(resolveTerm('FORDERUNG', terms)).toBe('FORDERUNG');
  expect(resolveTerm(' Forderung ', terms)).toBe(' Forderung ');
});

it('resolves each vocabulary independently before sending and echoing search terms', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toMatchObject({
      SW: ['Bundesverfassung'],
      EUROVOC: ['Föderalismus'],
    });
    return index([bill(1, 1)]);
  });
  for (const page of [1, 2]) {
    const result = await runToolContract(searchItems, {
      type: 'government_bill',
      keyword: 'BUNDESVERFASSUNG',
      eurovoc: 'foderalismus',
      page,
    });
    expect(result.structuredContent).toMatchObject({
      count: 1,
      filters: { keyword: 'Bundesverfassung', eurovoc: 'Föderalismus' },
      notices: page === 1 ? [] : [expect.stringContaining('beyond the end')],
    });
    expect(contentText(result)).toContain('Föderalismus');
  }
});

it('distinguishes unknown values from scoped misses without switching fields', async () => {
  stubParliament((url) => (url.pathname === '/robots.txt' ? robots() : index([])));
  const result = await runToolContract(searchItems, {
    type: 'government_bill',
    keyword: 'Asyl',
    eurovoc: 'Umweltschutz',
  });
  expect(result.structuredContent).toMatchObject({
    filters: { keyword: 'Asyl', eurovoc: 'Umweltschutz' },
    notices: [
      expect.any(String),
      expect.stringContaining('keywords: Asylrecht'),
      expect.stringContaining('eurovoc: Umwelt'),
    ],
  });
  expect(contentText(result)).toContain('keywords: Umweltschutz');
  const listed = await runToolContract(searchItems, {
    type: 'government_bill',
    keyword: 'Asylrecht',
    eurovoc: '\u0301',
  });
  expect(contentText(listed)).toContain('term is listed');
  expect(contentText(listed)).not.toContain('Abfall');
});

it('includes entries on a same-day range and echoes the original date', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    const { DATUM_VON } = JSON.parse(String(init?.body));
    return index(DATUM_VON[1] === '2026-06-18' ? [bill(735, 900)] : []);
  });
  const result = await runToolContract(searchItems, {
    type: 'government_bill',
    date_from: '2026-06-17',
    date_to: '2026-06-17',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ id: 'XXVIII/I/735', entry_date: '2026-06-17' }],
    filters: { date_from: '2026-06-17', date_to: '2026-06-17' },
  });
  expect(contentText(result)).toContain('735 d.B.');
  expect(contentText(result)).not.toContain('2026-06-18');
});

it('keeps the maximum ISO date inside the search window', async () => {
  const lastDay = bill(735, 900);
  lastDay[8] = '9999-12-31';
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    const { DATUM_VON } = JSON.parse(String(init?.body));
    return index(DATUM_VON[1] === '9999-12-31T23:59:59.999' ? [lastDay] : []);
  });
  const result = await runToolContract(searchItems, {
    type: 'government_bill',
    date_to: '9999-12-31',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ id: 'XXVIII/I/735', entry_date: '9999-12-31' }],
    filters: { date_to: '9999-12-31' },
  });
  expect(contentText(result)).not.toContain('23:59:59.999');
});

it('treats blank optional form fields like omitted search selectors', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      NRBR: ['NR'],
      VHG: ['RV'],
      GP_CODE: ['XXVIII'],
      INRNUM: ['735', '735'],
    });
    return index([bill(735, 900)]);
  });
  const result = await runToolContract(searchItems, {
    type: 'government_bill',
    number: 735,
    title_contains: '',
    date_from: '',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ id: 'XXVIII/I/735' }],
    filters: { period: 'XXVIII' },
  });
  expect(contentText(result)).toContain('735 d.B.');
});

it.each([
  { type: 'written_question' as const, title_contains: 'Bildung' },
  { chamber: 'BR' as const, type: 'government_bill' as const },
  { chamber: 'BR' as const, club: 'A' },
  { period: 'XXXIX' },
  { topic: 'bildung' },
  { date_from: '2026-02-01', date_to: '2026-01-01' },
  { number: 10, number_from: 5 },
  { number_from: 15, number_to: 5 },
])('rejects an unsupported scope before fetching (%j)', async (input) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(searchItems, input);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_filter' },
    },
  });
  expect(contentText(result)).toContain('Use atparl_list_reference');
  expect(request).not.toHaveBeenCalled();
});

it('rejects oversized title scopes before a full download', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.searchParams.has('showAll')).toBe(false);
    return index([bill(1, 10)], 7001, 7001);
  });
  const result = await runToolContract(searchItems, {
    type: 'government_bill',
    title_contains: 'für',
  });
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'scope_too_broad', count: 7001 },
    },
  });
  expect(contentText(result)).toContain('Narrow the search by type, date or topic');
});

it('returns a recoverable contract error for a row outside the selected subtype', async () => {
  const wrongScope = motion(438, 4);
  wrongScope[1] = 'unknown upstream notation';
  stubParliament((url) => (url.pathname === '/robots.txt' ? robots() : index([wrongScope])));
  const result = await runToolContract(searchItems, { type: 'government_bill' });
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(result)).toContain('retain the request ID');
});

it.each([{ status: [] }, { status: [0] }, { status: [6] }])(
  'rejects invalid status selection (%j)',
  async (input) => {
    const request = stubParliament(() => {
      throw new Error('Unexpected request');
    });
    const result = await runToolContract(searchItems, input);
    expect(result.structuredContent).toMatchObject({
      error: { code: -32602, data: { reason: 'invalid_arguments' } },
    });
    expect(contentText(result)).toContain('status');
    expect(request).not.toHaveBeenCalled();
  },
);

it('discloses an unrecognized citation on its title-matched candidate page', async () => {
  const unknown = bill(3, 13, 'Förderung');
  unknown[1] = 'unknown upstream notation';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.searchParams.has('showAll')) return index([unknown, bill(2, 9)]);
    return index([unknown], 2, 2);
  });
  const input = { type: 'government_bill', title_contains: 'FORDERUNG', limit: 1 } as const;
  const first = await runToolContract(searchItems, input);
  expect(first.structuredContent).toMatchObject({
    count: 2,
    items: [],
    next_page: 2,
    notices: ['Withheld 1 candidate with an unrecognized Parliament citation.'],
  });
  expect(contentText(first)).toContain('unrecognized Parliament citation');
  expect(contentText(first)).not.toContain('unknown upstream notation');
  const second = await runToolContract(searchItems, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    count: 2,
    items: [{ id: 'XXVIII/I/2' }],
    notices: [],
    next_page: null,
  });
  expect(contentText(second)).toContain('2 d.B.');
});

it('searches and projects plenary ESM resolution rows (BSESMP) under the resolution family', async () => {
  const bsesmpFields = [...fields, 'DOKTYP_LANG'];
  const row = [
    '/gegenstand/XXV/BSESM/1',
    '1/BSESM',
    'NR',
    'XXV',
    'BNR',
    'BSESMP',
    7641651,
    'Ermächtigung der österreichischen Vertreterin im ESM',
    '23.10.2014',
    '5',
    '05',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    'Beschluss ESM',
  ];
  const bodies: Record<string, unknown>[] = [];
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ ...filterEnvelope(bsesmpFields, [row]), count: 1, pages: 1 });
  });

  const byFamily = await runToolContract(searchItems, {
    type: 'resolution',
    period: 'XXV',
    number: 1,
  });
  expect(byFamily.structuredContent).toMatchObject({
    count: 1,
    items: [
      {
        id: 'XXV/BSESM/1',
        citation: '1/BSESM',
        type: 'resolution',
        subtype: 'BSESMP',
        subtype_label: 'Beschluss ESM',
        entry_date: '2014-10-23',
      },
    ],
  });
  expect(contentText(byFamily)).toContain('1/BSESM');
  expect(contentText(byFamily)).toContain('BSESMP');

  const bySubtype = await runToolContract(searchItems, {
    type: 'resolution',
    subtype: 'bsesmp',
    period: 'XXV',
  });
  expect(bySubtype.structuredContent).toMatchObject({
    count: 1,
    filters: { subtype: 'BSESMP' },
    items: [{ id: 'XXV/BSESM/1', subtype: 'BSESMP' }],
  });
  expect(bodies[1]).toMatchObject({
    NRBR: ['NR'],
    VHG: ['BNR'],
    DOKTYP: ['BSESMP'],
    GP_CODE: ['XXV'],
  });
  expect(contentText(bySubtype)).toContain('BSESMP');
});

it.each([
  { keyword: '   ' },
  { keyword: '\t\n' },
  { eurovoc: '   ' },
  { eurovoc: '\u00a0' },
  { title_contains: '\u0301' },
  { title_contains: '\u0301 \u0308' },
])('rejects blank or combining-only search terms pre-network (%j)', async (input) => {
  const request = stubParliament(() => {
    throw new Error('Blank search term should never contact Parliament');
  });
  const result = await runToolContract(searchItems, { type: 'government_bill', ...input });
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_filter' },
    },
  });
  expect(contentText(result)).toContain('invalid_filter');
  expect(request).not.toHaveBeenCalled();
});

it('preserves blankAsUnset for empty keyword/eurovoc, invalid_arguments for space-only title_contains, and exact spacing on valid keyword/eurovoc', async () => {
  const bodies: Record<string, unknown>[] = [];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    bodies.push(JSON.parse(String(init?.body)));
    return index([bill(735, 900)]);
  });

  // Empty strings stay omitted via blankAsUnset.
  const empty = await runToolContract(searchItems, {
    type: 'government_bill',
    keyword: '',
    eurovoc: '',
    title_contains: '',
  });
  expect(empty.structuredContent).toMatchObject({ count: 1 });
  expect(bodies[0]).not.toHaveProperty('SW');
  expect(bodies[0]).not.toHaveProperty('EUROVOC');

  // Whitespace-only title_contains still fails Zod schema with invalid_arguments.
  const spacesTitle = await runToolContract(searchItems, {
    type: 'government_bill',
    title_contains: '   ',
  });
  expect(spacesTitle.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
  });

  // Valid keyword & eurovoc retain exact case and surrounding/internal spacing verbatim.
  const exact = await runToolContract(searchItems, {
    type: 'government_bill',
    keyword: ' Förderung ',
    eurovoc: ' Berufsausbildung ',
  });
  expect(exact.structuredContent).toMatchObject({
    count: 1,
    filters: { keyword: ' Förderung ', eurovoc: ' Berufsausbildung ' },
  });
  expect(bodies[1]).toMatchObject({
    SW: [' Förderung '],
    EUROVOC: [' Berufsausbildung '],
  });
  expect(request.mock.calls.filter(([url]) => String(url).includes('/101'))).toHaveLength(2);
});

it('honors limits up to 900, scales multi-scope pagesize, handles beyond-end empty success, and enforces ATPARL_CLAMP_LIMITS=false pre-network', async () => {
  const seenPageSizes: string[] = [];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    seenPageSizes.push(url.searchParams.get('pagesize') ?? '');
    const body = JSON.parse(String(init?.body));
    if (body.VHG?.includes('III')) {
      return index([
        ['/gegenstand/XXVIII/III/109', 'III-109 d.B.', 'NR', 'XXVIII', 'III', 'BRH', 500],
      ]);
    }
    if (body.VHG?.includes('III-BR')) {
      return index([
        [
          '/gegenstand/BR/III-BR/928',
          'III-928-BR/2026 d.B.',
          'BR',
          'XXVIII',
          'III-BR',
          'BRG-BR',
          400,
        ],
      ]);
    }
    if (url.searchParams.get('page') === '2') {
      return index([], 150, 1);
    }
    return index([bill(735, 900)], 150, 1);
  });

  // Single-scope limit 362 sent directly as pagesize=362 without clamping.
  const single = await runToolContract(searchItems, {
    type: 'government_bill',
    period: 27,
    limit: 362,
  });
  expect(single.structuredContent).toMatchObject({
    limit: 362,
    count: 150,
    next_page: null,
    has_more: false,
    notices: [],
  });
  expect(seenPageSizes[0]).toBe('362');

  // Page 2 with limit 200 on 150 items returns empty success + beyondEndNotice.
  const beyond = await runToolContract(searchItems, {
    type: 'government_bill',
    period: 27,
    page: 2,
    limit: 200,
  });
  expect(beyond.structuredContent).toMatchObject({
    count: 150,
    page: 2,
    limit: 200,
    items: [],
    next_page: null,
    has_more: false,
    notices: ['This page is beyond the end of the matching items.'],
  });

  // Multi-scope limit <= 100 keeps pagesize=100; limit > 100 scales pagesize to limit.
  seenPageSizes.length = 0;
  const multiSmall = await runToolContract(searchItems, { type: 'report', limit: 25 });
  expect(multiSmall.structuredContent).toMatchObject({ limit: 25, count: 2, notices: [] });
  expect(seenPageSizes).toEqual(['100', '100']);

  seenPageSizes.length = 0;
  const multi = await runToolContract(searchItems, { type: 'report', limit: 250 });
  expect(multi.structuredContent).toMatchObject({ limit: 250, count: 2, notices: [] });
  expect(seenPageSizes).toEqual(['250', '250']);

  // Limit 901 clamps to 900 with the new notice format.
  seenPageSizes.length = 0;
  const clamped = await runToolContract(searchItems, {
    type: 'government_bill',
    period: 27,
    limit: 901,
  });
  expect(clamped.structuredContent).toMatchObject({
    limit: 900,
    notices: ['Requested limit 901 was clamped to 900.'],
  });
  expect(contentText(clamped)).toContain('Requested limit 901 was clamped to 900.');
  expect(seenPageSizes).toEqual(['900']);

  // Strict mode rejects limit 901 pre-network with invalid_filter naming 900.
  await expectStrictLimitRejection(
    async () => (await import('@/mcp-server/tools/definitions/search-items.tool.js')).searchItems,
    { type: 'government_bill', limit: 901 },
    900,
  );
  expect(request).toHaveBeenCalled();
});

it('logs structured clamping metadata, increments the OTel counter with mcp.tool.name only, and rejects invalid ATPARL_CLAMP_LIMITS', async () => {
  const counterAdditions: Array<{ name: string; value: number; attributes: unknown }> = [];
  vi.resetModules();
  vi.doMock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>();
    return {
      ...actual,
      createCounter(name: string, description: string, unit?: string) {
        const real = actual.createCounter(name, description, unit);
        return {
          add(value: number, attributes?: Record<string, unknown>) {
            counterAdditions.push({ name, value, attributes });
            real.add(value, attributes);
          },
        };
      },
    };
  });
  try {
    const { createMockContext } = await import('@cyanheads/mcp-ts-core/testing');
    const { searchItems: trackedTool } = await import(
      '@/mcp-server/tools/definitions/search-items.tool.js'
    );
    stubParliament((url) => (url.pathname === '/robots.txt' ? robots() : index([bill(735, 900)])));
    const ctx = createMockContext({ errors: trackedTool.errors });
    const infoSpy = vi.spyOn(ctx.log, 'info');
    const result = await trackedTool.handler(
      trackedTool.input.parse({ type: 'government_bill', limit: 950 }),
      ctx,
    );
    expect(result.limit).toBe(900);
    expect(result.notices).toContain('Requested limit 950 was clamped to 900.');
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('Clamped'),
      expect.objectContaining({
        requested_limit: 950,
        applied_limit: 900,
      }),
    );
    expect(counterAdditions).toEqual([
      {
        name: 'atparl.pagination.limit_clamped',
        value: 1,
        attributes: { 'mcp.tool.name': 'atparl_search_items' },
      },
    ]);

    // Invalid ATPARL_CLAMP_LIMITS fails server config parsing loudly naming the env var.
    const { getServerConfig, resetServerConfig } = await import('@/config/server-config.js');
    vi.stubEnv('ATPARL_CLAMP_LIMITS', 'not-a-bool');
    resetServerConfig();
    expect(() => getServerConfig()).toThrow(/ATPARL_CLAMP_LIMITS/);

    // Blank / placeholder ATPARL_CLAMP_LIMITS defaults to true.
    for (const unsetValue of ['', `\${ATPARL_CLAMP_LIMITS}`]) {
      vi.stubEnv('ATPARL_CLAMP_LIMITS', unsetValue);
      resetServerConfig();
      expect(getServerConfig().clampLimits).toBe(true);
    }
  } finally {
    vi.doUnmock('@cyanheads/mcp-ts-core/utils');
    vi.unstubAllEnvs();
  }
});
