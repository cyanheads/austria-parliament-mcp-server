/** @fileoverview Roster selection and pagination through the MCP contract. */
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { searchMembers } from '@/mcp-server/tools/definitions/search-members.tool.js';
import { expectStrictLimitRejection } from '../helpers/page-limit.js';
import { contentText, filterEnvelope, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

it.each([
  [',', 2],
  ['-', 1],
  ['–', 0],
  ['ranz', 1],
  ['Dr. Dr.', 0],
  ['Edtstadler Maria', 0],
  ['Walter Johann', 0],
  ['Bauer, Johann', 1],
  ['Bauer Maria', 0],
  ['Alt, Maria', 1],
  ['Dr. Rosenkranz', 1],
  ['Edtstadler, Karoline', 1],
  ['Meinl–Reisinger', 1],
  ['Früher, Maria', 1],
] as const)(
  'matches one display, citation or former name at a time (%s)',
  async (name_contains, count) => {
    vi.resetModules();
    const { searchMembers: isolated } = await import(
      '@/mcp-server/tools/definitions/search-members.tool.js'
    );
    stubParliament((url) =>
      url.pathname === '/robots.txt'
        ? robots()
        : Response.json(
            filterEnvelope(
              ['PERSON_NAME', 'ATTR_JSON'],
              [
                'Rosenkranz Walter, Dr. (bis 8.10.2000: Dr. Johann Bauer) (bis 1.1.1990: Maria Alt)',
                'Edtstadler Karoline, Mag.',
                'Meinl-Reisinger Beate',
              ].map((name, i) => [
                name,
                {
                  pad_intern: i + 1,
                  fruehere_namen_nvg: i === 1 ? ['Früher Maria'] : [],
                  mandate_detail: [
                    {
                      gremium_name: 'Nationalrat',
                      gp_code: 'XXVIII',
                      gp_text_full_short: 'XXVIII',
                    },
                  ],
                },
              ]),
            ),
          ),
    );
    const result = await runToolContract(isolated, { period: 'all', name_contains });
    expect(result.structuredContent).toMatchObject({ count });
    if (count) expect(contentText(result)).toContain('/person/');
  },
);

it('matches former names and same-mandate affiliations before sorting, deduplication and delistings', async () => {
  const label = 'ab 24.10.2024: XXVIII. Gesetzgebungsperiode';
  const mandate = {
    gremium_name: 'Nationalrat',
    gp_code: 'XXVIII',
    gp_text_full_short: label,
    mandat_von: '24.10.2024',
    wahlkreis_bundesland: 'Wien',
  };
  const older = { ...mandate, gp_code: 'XXVII' };
  const row = (name: string, pad: number, history = [mandate]) => [
    name,
    JSON.stringify({
      pad_intern: pad,
      fruehere_namen_nvg: ['<b>Grüber</b>'],
      mandate_detail: history,
    }),
  ];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/person/702');
    expect(url.pathname + url.search).toBe('/Filter/api/filter/data/409?js=eval&showAll=true');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Nationalrat'],
      'ATTR_JSON.mandate_detail.gp_text_full_short': [label],
      'ATTR_JSON.mandate_detail.wahlkreis_bundesland': ['Wien'],
      GESCHL_CODE: ['W'],
      PRAES: ['J'],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          row('Zeno', 704),
          row('Alma', 702),
          row('Alma', 702),
          row('Berta', 703, [{ ...mandate, wahlkreis_bundesland: 'Tirol' }, older]),
          row('Özlem', 705, [mandate, older]),
        ],
      ),
    );
  });
  const input = {
    bundesland: 'Wien',
    name_contains: 'GRUBER',
    gender: 'W',
    presidents_only: true,
    limit: 1,
  } as const;
  const first = await runToolContract(searchMembers, input);
  expect(first.structuredContent).toMatchObject({
    items: [],
    count: 3,
    next_page: 2,
    withheld: 1,
    withheld_reason: 'delisted',
  });
  expect(contentText(first)).toContain('delisted');
  expect(contentText(first)).not.toContain('beyond the end');
  expect(contentText(first)).not.toContain('Alma');
  const second = await runToolContract(searchMembers, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    items: [
      {
        pad: '705',
        name: 'Özlem',
        active: null,
        former_names: ['Grüber'],
        mandates: [
          { period: 'XXVIII', from: '2024-10-24', to: null, bundesland: 'Wien' },
          { period: 'XXVII' },
        ],
      },
    ],
    next_page: 3,
    data_as_of: '2026-06-17T10:00:00+02:00',
  });
  expect(contentText(second)).toContain('Grüber');
  expect(contentText(second)).toContain('XXVII');
  expect(contentText(second)).toContain('](<https://www.parlament.gv.at/person/705>)');
  const tail = await runToolContract(searchMembers, { ...input, page: 4 });
  expect(tail.structuredContent).toMatchObject({
    items: [],
    count: 3,
    next_page: null,
    has_more: false,
    notices: ['This page is beyond the end of the matching items.'],
  });
  expect(contentText(tail)).toContain('[]');
  expect(contentText(tail)).toContain('This page is beyond the end of the matching items.');
  const zero = await runToolContract(searchMembers, {
    ...input,
    name_contains: 'Nobody',
    limit: 801,
  });
  expect(zero.structuredContent).toMatchObject({
    items: [],
    count: 0,
    limit: 800,
    notices: [
      'Requested limit 801 was clamped to 800.',
      'No members matched NR in XXVIII with the requested filters.',
    ],
  });
  expect(contentText(zero)).toContain('No members matched NR in XXVIII');
  expect(request).toHaveBeenCalledTimes(2);
});

it('selects one mandate on inclusive dates before paging and preserves the person’s history', async () => {
  vi.resetModules();
  const { searchMembers: isolated } = await import(
    '@/mcp-server/tools/definitions/search-members.tool.js'
  );
  const era = 'ab 19.12.1945: Bundesrat';
  const mandate = {
    gremium_name: 'Bundesrat',
    gp_code: 'BR',
    gp_text_full_short: era,
    mandat_von: '1.12.2025',
    wahlkreis_bundesland: 'Tirol',
  };
  const wrongState = { ...mandate, wahlkreis_bundesland: 'Wien' };
  const ended = { ...mandate, mandat_bis: '3.12.2025' };
  const row = (name: string, pad: number, ...mandates: object[]) => [
    name,
    { pad_intern: pad, aktiv: true, mandate_detail: mandates },
  ];
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/person/9101');
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Bundesrat'],
      'ATTR_JSON.mandate_detail.gp_text_full_short': [era],
      'ATTR_JSON.mandate_detail.wahlkreis_bundesland': ['Tirol'],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          row('Alma', 9101, ended),
          row('Alma', 9101, ended),
          row('Berta', 9102, ended, wrongState),
          row('Carla', 9103, { ...mandate, mandat_von: '3.12.2025' }),
          row('Daria', 9104, { ...ended, mandat_bis: '2.12.2025' }, wrongState),
          row('Eva', 9105, { ...mandate, mandat_von: null }),
          row('Frida', 9106, { ...mandate, mandat_von: '4.12.2025' }),
        ],
      ),
    );
  });
  const input = { chamber: 'BR', bundesland: 'Tirol', sitting_on: '2025-12-03', limit: 1 } as const;
  const first = await runToolContract(isolated, input);
  expect(first.structuredContent).toMatchObject({
    count: 3,
    items: [],
    withheld: 1,
    next_page: 2,
    notices: [],
    filters: { period: 'BR2', sitting_on: '2025-12-03' },
  });
  expect(contentText(first)).toContain('2025-12-03');
  const second = await runToolContract(isolated, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    next_page: 3,
    items: [
      {
        pad: '9102',
        mandates: [
          { bundesland: 'Tirol', to: '2025-12-03' },
          { bundesland: 'Wien', to: null },
        ],
      },
    ],
  });
  expect(contentText(second)).toContain('Wien');
  const third = await runToolContract(isolated, { ...input, page: 3 });
  expect(third.structuredContent).toMatchObject({
    next_page: null,
    items: [{ pad: '9103', mandates: [{ from: '2025-12-03', to: null }] }],
  });
  expect(contentText(third)).toContain('Carla');
});

it.each([
  ['NR', '2024-10-23', 'XXVII', '23.10.2019 - 23.10.2024: XXVII. GP'],
  ['NR', '2024-10-24', 'XXVIII', 'ab 24.10.2024: XXVIII. Gesetzgebungsperiode'],
  ['BR', '1934-05-02', 'BR1', '01.12.1920 - 02.05.1934: Bundesrat in der Ersten Republik'],
  ['PN', '1918-10-21', 'PN', '21.10.1918 - 16.02.1919: Provisorische Nationalversammlung'],
] as const)(
  'infers %s scope on %s even when the selected roster is empty',
  async (chamber, day, period, label) => {
    vi.resetModules();
    const { searchMembers: isolated } = await import(
      '@/mcp-server/tools/definitions/search-members.tool.js'
    );
    stubParliament((url, init) => {
      if (url.pathname === '/robots.txt') return robots();
      expect(JSON.parse(String(init?.body))['ATTR_JSON.mandate_detail.gp_text_full_short']).toEqual(
        [label],
      );
      return Response.json(filterEnvelope(['PERSON_NAME', 'ATTR_JSON'], []));
    });
    const result = await runToolContract(isolated, {
      chamber,
      sitting_on: day,
      limit: 801,
      page: 2,
    });
    expect(result.structuredContent).toMatchObject({
      count: 0,
      items: [],
      limit: 800,
      next_page: null,
      filters: { period, sitting_on: day },
    });
    expect(contentText(result)).toContain('clamped to 800');
    expect(contentText(result)).not.toContain('beyond the end');
  },
);

it('accepts a concrete period on a shared boundary and reports the available choices otherwise', async () => {
  vi.resetModules();
  const { searchMembers: isolated } = await import(
    '@/mcp-server/tools/definitions/search-members.tool.js'
  );
  const label = '04.11.1971 - 04.11.1975: XIII. GP';
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toMatchObject({
      'ATTR_JSON.mandate_detail.gp_text_full_short': [label],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          [
            'Alma',
            {
              pad_intern: 9151,
              mandate_detail: [
                {
                  gremium_name: 'Nationalrat',
                  gp_code: 'XIII',
                  gp_text_full_short: label,
                  mandat_von: '04.11.1971',
                  mandat_bis: '04.11.1975',
                },
              ],
            },
          ],
        ],
      ),
    );
  });
  const date = { sitting_on: '1975-11-04' };
  const ambiguous = await runToolContract(isolated, date);
  expect(ambiguous.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_filter', candidates: ['XIV', 'XIII'] } },
  });
  expect(contentText(ambiguous)).toContain('Supply one of: XIV, XIII.');
  expect(request).not.toHaveBeenCalled();
  const selected = await runToolContract(isolated, { ...date, period: 'XIII' });
  expect(selected.structuredContent).toMatchObject({
    count: 1,
    filters: { ...date, period: 'XIII' },
    items: [{ pad: '9151' }],
  });
  expect(contentText(selected)).toContain('9151');
});

it.each([
  [{ sitting_on: '1975-11-04' }, 'invalid_filter', 'XIV'],
  [{ chamber: 'BR', sitting_on: '1934-05-03' }, 'invalid_filter', 'No BR'],
  [{ chamber: 'BR', period: 'XXVIII', sitting_on: '2024-10-23' }, 'invalid_filter', 'XXVIII'],
  [
    { period: 'all', name_contains: 'Alma', sitting_on: '2025-12-03' },
    'invalid_filter',
    'concrete period',
  ],
  [{ sitting_on: '2025-02-29' }, 'invalid_arguments', 'sitting_on'],
  [{ sitting_on: ' 2025-03-01' }, 'invalid_arguments', 'sitting_on'],
] as const)(
  'reports an actionable reason for an invalid date search %j',
  async (input, reason, hint) => {
    const request = stubParliament(() => {
      throw new Error('Invalid date scope should never contact Parliament');
    });
    const result = await runToolContract(searchMembers, input);
    expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
    expect(contentText(result)).toContain(hint);
    expect(request).not.toHaveBeenCalled();
  },
);

it('intersects Bundesrat mandate dates with the concurrent Nationalrat period', async () => {
  const era = 'ab 19.12.1945: Bundesrat';
  const mandate = { gremium_name: 'Bundesrat', gp_code: 'BR', gp_text_full_short: era };
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Bundesrat'],
      'ATTR_JSON.mandate_detail.gp_text_full_short': [era],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          [
            'Daria',
            { pad_intern: 706, mandate_detail: [{ ...mandate, mandat_von: '23.10.2024' }] },
          ],
          ['Egon', { pad_intern: 707, mandate_detail: [{ ...mandate, mandat_von: '24.10.2024' }] }],
        ],
      ),
    );
  });
  const result = await runToolContract(searchMembers, { chamber: 'BR', period: 27 });
  expect(result.structuredContent).toMatchObject({
    filters: { chamber: 'BR', period: 'XXVII' },
    count: 1,
    items: [{ name: 'Daria', mandates: [{ chamber: 'BR', period: era, to: null }] }],
  });
  expect(contentText(result)).toContain(era);
  expect(contentText(result)).not.toContain('Egon');
});

it('accepts an exact register club even when its selected scope is empty', async () => {
  const club = 'Klub Liberales Forum';
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Nationalrat'],
      'ATTR_JSON.mandate_detail.gp_text_full_short': [
        'ab 24.10.2024: XXVIII. Gesetzgebungsperiode',
      ],
      'ATTR_JSON.mandate_detail.fraktion': [club],
    });
    return Response.json(filterEnvelope(['ATTR_JSON'], []));
  });
  const result = await runToolContract(searchMembers, { club, limit: 801, page: 5 });
  expect(result.structuredContent).toMatchObject({
    count: 0,
    items: [],
    limit: 800,
    page: 5,
    next_page: null,
    filters: { club, chamber: 'NR', period: 'XXVIII' },
  });
  expect(contentText(result)).toContain(club);
  expect(contentText(result)).toContain('No members matched NR in XXVIII');
});

it.each([
  ['NR', 'XXVIII', 'FPÖ', 'Freiheitlicher Parlamentsklub', 'Nationalrat', '2024-10-24'],
  ['NR', 'XXII', 'F-BZÖ', 'Freiheitlicher Parlamentsklub - BZÖ', 'Nationalrat', '2002-12-20'],
  ['BR', 'XXVIII', 'FPÖ', 'Freiheitliche Bundesratsfraktion', 'Bundesrat', '2024-10-24'],
] as const)(
  'matches %s %s %s through its exact register name',
  async (chamber, period, alias, club, label, from) => {
    const eraLabel =
      chamber === 'BR'
        ? 'ab 19.12.1945: Bundesrat'
        : period === 'XXII'
          ? '20.12.2002 - 29.10.2006: XXII. GP'
          : 'ab 24.10.2024: XXVIII. Gesetzgebungsperiode';
    const matching = {
      gremium_name: label,
      gp_code: chamber === 'BR' ? 'BR' : period,
      gp_text_full_short: eraLabel,
      mandat_von: from,
      fraktion: club,
      wahlkreis_bundesland: 'Wien',
    };
    const splitAffiliations = [
      { ...matching, wahlkreis_bundesland: 'Tirol' },
      { ...matching, fraktion: 'Different club' },
    ];
    const row = (pad: number, name: string, mandate_detail: unknown[]) => [
      name,
      { pad_intern: pad, mandate_detail },
    ];
    const request = stubParliament((url, init) => {
      if (url.pathname === '/robots.txt') return robots();
      expect(JSON.parse(String(init?.body))).toEqual({
        'ATTR_JSON.mandate_detail.gremium_name': [label],
        'ATTR_JSON.mandate_detail.gp_text_full_short': [eraLabel],
        'ATTR_JSON.mandate_detail.fraktion': [club],
        'ATTR_JSON.mandate_detail.wahlkreis_bundesland': ['Wien'],
      });
      return Response.json(
        filterEnvelope(
          ['PERSON_NAME', 'ATTR_JSON'],
          [
            row(801, 'Matching member', [matching]),
            row(802, 'Separate mandates', splitAffiliations),
            ...(chamber === 'BR'
              ? [
                  row(803, 'Previous mandate', [
                    { ...matching, mandat_von: '2023-01-01', mandat_bis: '2024-10-23' },
                  ]),
                ]
              : []),
          ],
        ),
      );
    });
    const filters = { chamber, period, bundesland: 'Wien' };
    const aliasResult = await runToolContract(searchMembers, { ...filters, club: alias });
    const exactResult = await runToolContract(searchMembers, { ...filters, club });
    expect(aliasResult.structuredContent).toEqual(exactResult.structuredContent);
    expect(aliasResult.structuredContent).toMatchObject({
      count: 1,
      filters: { chamber, period, club, bundesland: 'Wien' },
      items: [{ pad: '801' }],
    });
    expect(contentText(aliasResult)).toBe(contentText(exactResult));
    expect(contentText(aliasResult)).toContain(club);
    expect(contentText(aliasResult)).not.toMatch(/Separate mandates|Previous mandate/);
    if (chamber === 'NR' && period === 'XXVIII') {
      const letter = await runToolContract(searchMembers, { ...filters, club: 'f' });
      expect(letter.structuredContent).toEqual(exactResult.structuredContent);
      expect(contentText(letter)).toBe(contentText(exactResult));
    }
    expect(request.mock.calls.filter(([url]) => String(url).includes('/data/409'))).toHaveLength(1);
  },
);

it('reports every ambiguous register candidate and rejects an alias missing from the scope', async () => {
  const request = stubParliament(() => robots());
  for (const date of [{}, { sitting_on: '2003-01-01' }]) {
    const ambiguous = await runToolContract(searchMembers, { period: 'XXII', club: 'F', ...date });
    expect(ambiguous.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_filter',
          candidates: ['Freiheitlicher Parlamentsklub', 'Freiheitlicher Parlamentsklub - BZÖ'],
        },
      },
    });
    expect(contentText(ambiguous)).toContain('Freiheitlicher Parlamentsklub - BZÖ');
  }
  const shared = await runToolContract(searchMembers, {
    chamber: 'BR',
    period: 'XXVIII',
    club: 'GRÜNE',
  });
  expect(shared.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'invalid_filter',
        candidates: [
          'Bundesratsfraktion der Grünen; Grüne Fraktion im Bundesrat',
          'Grüne Fraktion im Bundesrat',
        ],
      },
    },
  });
  expect(contentText(shared)).toContain(
    'Bundesratsfraktion der Grünen; Grüne Fraktion im Bundesrat',
  );
  const absent = await runToolContract(searchMembers, {
    chamber: 'BR',
    period: 'XXVIII',
    club: 'NEOS',
  });
  expect(absent.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_filter' } },
  });
  expect(contentText(absent)).toContain('Use exact member values');
  expect(request).not.toHaveBeenCalled();
});

it('returns recovery for invalid dimensions and malformed roster rows', async () => {
  const invalidAttributes = 'fixture member attributes';
  const request = stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json(filterEnvelope(['ATTR_JSON'], [[invalidAttributes]])),
  );
  const invalid = await runToolContract(searchMembers, { club: 'No such club' });
  expect(invalid.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_filter' },
    },
  });
  expect(contentText(invalid)).toContain('Use exact member values');
  expect(request).not.toHaveBeenCalled();
  const malformed = await runToolContract(searchMembers, { gender: 'M' });
  expect(malformed.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(malformed)).toContain('retain the request ID');
  expect(contentText(malformed)).not.toContain(invalidAttributes);
  expect(JSON.stringify(malformed.structuredContent)).not.toContain(invalidAttributes);
  await expect(
    searchMembers.handler(
      searchMembers.input.parse({ gender: 'M' }),
      createMockContext({ errors: searchMembers.errors }),
    ),
  ).rejects.toSatisfy((error: unknown) => {
    expect(error).toMatchObject({
      message: 'Parliament returned unreadable member attributes.',
      data: { reason: 'upstream_contract' },
    });
    return error instanceof McpError && error.cause === undefined;
  });
});

it('returns every recorded mandate after one matches a concrete period', async () => {
  const current = {
    gremium_name: 'Nationalrat',
    gp_code: 'XXVIII',
    gp_text_full_short: 'ab 24.10.2024: XXVIII. Gesetzgebungsperiode',
  };
  const other = {
    gremium_name: 'Bundesrat',
    gp_code: 'BR',
    gp_text_full_short: 'ab 19.12.1945: Bundesrat',
  };
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots('/person/702')
      : Response.json(
          filterEnvelope(
            ['PERSON_NAME', 'ATTR_JSON'],
            [['Alma', { pad_intern: 901, mandate_detail: [other, current] }]],
          ),
        ),
  );
  const result = await runToolContract(searchMembers, {
    name_contains: 'Alma',
    period: 'XXVIII.',
    gender: 'W',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    filters: { chamber: 'NR', period: 'XXVIII' },
    items: [
      {
        pad: '901',
        mandates: [
          { chamber: 'BR', period: 'ab 19.12.1945: Bundesrat' },
          { chamber: 'NR', period: 'XXVIII' },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('ab 19.12.1945: Bundesrat');
});

it('finds historical Nationalrat names in a chamber-wide roster before deduplicating and paging', async () => {
  const nr = {
    gremium_name: 'Nationalrat',
    gp_code: 'XXVI.',
    gp_text_full_short: 'Historical Nationalrat period',
  };
  const br = {
    gremium_name: 'Bundesrat',
    gp_code: 'BR',
    gp_text_full_short: 'ab 19.12.1945: Bundesrat',
  };
  const row = (name: string, pad: number, mandate_detail = [br, nr]) => [
    name,
    { pad_intern: pad, fruehere_namen_nvg: 'Grüber', mandate_detail },
  ];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/person/702');
    expect(url.pathname + url.search).toBe('/Filter/api/filter/data/409?js=eval&showAll=true');
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Nationalrat'],
      GESCHL_CODE: ['W'],
      PRAES: ['J'],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [row('Özlem', 912), row('Alma', 702), row('Özlem', 912), row('Berta', 913, [br])],
      ),
    );
  });
  const input = {
    period: 'ALL',
    gender: 'W',
    presidents_only: true,
    name_contains: 'ruber',
    limit: 1,
  } as const;
  const first = await runToolContract(searchMembers, input);
  expect(first.structuredContent).toMatchObject({
    filters: { chamber: 'NR', period: 'all', name_contains: 'ruber' },
    items: [],
    count: 2,
    next_page: 2,
    withheld_reason: 'delisted',
  });
  expect(contentText(first)).not.toContain('Alma');
  const second = await runToolContract(searchMembers, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    count: 2,
    items: [
      {
        pad: '912',
        mandates: [
          { chamber: 'BR', period: 'ab 19.12.1945: Bundesrat' },
          { chamber: 'NR', period: 'XXVI.' },
        ],
      },
    ],
    next_page: null,
  });
  expect(contentText(second)).toContain('XXVI.');
  expect(contentText(second)).toContain('Grüber');
  const tail = await runToolContract(searchMembers, { ...input, page: 3 });
  expect(tail.structuredContent).toMatchObject({ count: 2, items: [], has_more: false });
  expect(contentText(tail)).toContain('[]');
  const zero = await runToolContract(searchMembers, {
    ...input,
    name_contains: 'Missing',
    limit: 801,
  });
  expect(zero.structuredContent).toMatchObject({ count: 0, items: [], limit: 800 });
  expect(contentText(zero)).toContain('No members matched NR across all periods');
  expect(contentText(zero)).toContain('Requested limit 801 was clamped to 800.');
  expect(request.mock.calls.filter(([url]) => String(url).includes('/data/409'))).toHaveLength(1);
});

it('finds Bundesrat members in both eras while retaining the source era labels', async () => {
  const eras = [
    '01.12.1920 - 02.05.1934: Bundesrat in der Ersten Republik',
    'ab 19.12.1945: Bundesrat',
  ];
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Bundesrat'],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          [
            'Breitner Hugo',
            {
              pad_intern: 70,
              mandate_detail: eras.map((gp_text_full_short) => ({
                gremium_name: 'Bundesrat',
                gp_code: 'BR',
                gp_text_full_short,
              })),
            },
          ],
        ],
      ),
    );
  });
  const result = await runToolContract(searchMembers, {
    chamber: 'BR',
    period: 'all',
    name_contains: 'eitner',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ pad: '70', mandates: eras.map((period) => ({ chamber: 'BR', period })) }],
  });
  expect(contentText(result)).toContain('Bundesrat in der Ersten Republik');
});

it.each([
  [{ name_contains: '' }, 'nonblank name_contains'],
  [{ name_contains: '\u0301' }, 'nonblank name_contains'],
  [{}, 'nonblank name_contains'],
  [{ chamber: 'PN', name_contains: 'Alma' }, 'only available for NR and BR'],
  [{ name_contains: 'Alma', club: 'FPÖ' }, 'concrete period'],
  [{ name_contains: 'Alma', electoral_party: 'ÖVP' }, 'concrete period'],
  [{ name_contains: 'Alma', bundesland: 'Wien' }, 'concrete period'],
  [{ name_contains: 'Alma', constituency: 'Wien' }, 'concrete period'],
] as const)(
  'rejects incompatible all-period input %o before contacting Parliament',
  async (input, explanation) => {
    const request = stubParliament(() => robots());
    const result = await runToolContract(searchMembers, { ...input, period: 'all' });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_filter',
          recovery: { hint: expect.stringContaining('atparl_list_reference') },
        },
      },
    });
    expect(contentText(result)).toContain(explanation);
    expect(contentText(result)).toContain('Use exact member values');
    expect(request).not.toHaveBeenCalled();
  },
);

it('rejects a whitespace-only name through the argument contract', async () => {
  const request = stubParliament(() => robots());
  const result = await runToolContract(searchMembers, { period: 'all', name_contains: ' ' });
  expect(result.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'invalid_arguments',
        recovery: { hint: expect.stringContaining('name_contains') },
      },
    },
  });
  expect(contentText(result)).toContain('name_contains');
  expect(request).not.toHaveBeenCalled();
});

it('treats blank sitting_on and chamber as omitted while still rejecting invalid non-empty values', async () => {
  vi.resetModules();
  const { searchMembers: isolated } = await import(
    '@/mcp-server/tools/definitions/search-members.tool.js'
  );
  const schema = z.toJSONSchema(isolated.input, { io: 'input', unrepresentable: 'any' });
  expect(schema).not.toHaveProperty('properties.chamber.default');
  expect(schema).toMatchObject({
    properties: {
      chamber: { description: expect.stringContaining('Defaults to the committee chamber or NR') },
    },
  });
  const label = 'ab 24.10.2024: XXVIII. Gesetzgebungsperiode';
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      'ATTR_JSON.mandate_detail.gremium_name': ['Nationalrat'],
      'ATTR_JSON.mandate_detail.gp_text_full_short': [label],
    });
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          [
            'Alma',
            {
              pad_intern: 9201,
              mandate_detail: [
                {
                  gremium_name: 'Nationalrat',
                  gp_code: 'XXVIII',
                  gp_text_full_short: label,
                  mandat_von: '24.10.2024',
                },
              ],
            },
          ],
        ],
      ),
    );
  });
  for (const input of [
    { chamber: 'NR', sitting_on: '', limit: 3 },
    { chamber: '', limit: 3 },
    { chamber: '', sitting_on: '', limit: 3 },
  ] as const) {
    const result = await runToolContract(isolated, input);
    expect(result.structuredContent).toMatchObject({
      count: 1,
      filters: { chamber: 'NR', period: 'XXVIII' },
      items: [{ pad: '9201' }],
    });
    expect(result.structuredContent).not.toHaveProperty('filters.sitting_on');
    expect(contentText(result)).toContain('9201');
    expect(contentText(result)).not.toContain('sitting_on');
    expect(contentText(result)).not.toContain('undefined');
  }
  expect(request.mock.calls.filter(([url]) => String(url).includes('/data/409'))).toHaveLength(1);
  for (const [bad, field] of [
    [{ sitting_on: ' ' }, 'sitting_on'],
    [{ sitting_on: 'not-a-date' }, 'sitting_on'],
    [{ chamber: 'XX' }, 'chamber'],
    [{ chamber: ' ' }, 'chamber'],
  ] as const) {
    const invalid = await runToolContract(isolated, bad as never);
    expect(invalid.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(contentText(invalid)).toContain(field);
  }
});

it.each([
  { period: 'XXVIII', name_contains: '\u0308' },
  { period: 'XXVIII', name_contains: '\u0301 \u0308' },
  { name_contains: '\u0301' },
  { period: 'all', name_contains: '\u0301 \u0308' },
])(
  'rejects combining-only name_contains pre-network across concrete and all periods (%j)',
  async (input) => {
    const request = stubParliament(() => {
      throw new Error('Combining-only name_contains should never contact Parliament');
    });
    const result = await runToolContract(searchMembers, input);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'invalid_filter' },
      },
    });
    if (input.period === 'all') {
      expect(contentText(result)).toContain('nonblank name_contains');
    }
    expect(request).not.toHaveBeenCalled();
  },
);

it('honors limits up to 800, clamps above 800 with notice, and rejects pre-network when ATPARL_CLAMP_LIMITS=false', async () => {
  vi.resetModules();
  const { searchMembers: isolated } = await import(
    '@/mcp-server/tools/definitions/search-members.tool.js'
  );
  const label = 'ab 24.10.2024: XXVIII. Gesetzgebungsperiode';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          [
            'Alma',
            {
              pad_intern: 9301,
              mandate_detail: [
                {
                  gremium_name: 'Nationalrat',
                  gp_code: 'XXVIII',
                  gp_text_full_short: label,
                  mandat_von: '24.10.2024',
                },
              ],
            },
          ],
        ],
      ),
    );
  });

  const withinCap = await runToolContract(isolated, { period: 'XXVIII', limit: 800 });
  expect(withinCap.structuredContent).toMatchObject({ limit: 800, count: 1, notices: [] });

  const clamped = await runToolContract(isolated, { period: 'XXVIII', limit: 801 });
  expect(clamped.structuredContent).toMatchObject({
    limit: 800,
    count: 1,
    notices: ['Requested limit 801 was clamped to 800.'],
  });
  expect(contentText(clamped)).toContain('Requested limit 801 was clamped to 800.');

  await expectStrictLimitRejection(
    async () =>
      (await import('@/mcp-server/tools/definitions/search-members.tool.js')).searchMembers,
    { period: 'XXVIII', limit: 801 },
    800,
  );
});
