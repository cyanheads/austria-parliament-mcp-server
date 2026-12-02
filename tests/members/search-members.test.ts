/** @fileoverview Roster selection and pagination through the MCP contract. */
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { searchMembers } from '@/mcp-server/tools/definitions/search-members.tool.js';
import { contentText, filterEnvelope, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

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
  });
  expect(contentText(tail)).toContain('[]');
  const zero = await runToolContract(searchMembers, {
    ...input,
    name_contains: 'Nobody',
    limit: 101,
  });
  expect(zero.structuredContent).toMatchObject({
    items: [],
    count: 0,
    limit: 100,
    notices: [
      'The requested limit was clamped to 100.',
      'No members matched NR in XXVIII with the requested filters.',
    ],
  });
  expect(contentText(zero)).toContain('No members matched NR in XXVIII');
  expect(request).toHaveBeenCalledTimes(2);
});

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
  const result = await runToolContract(searchMembers, { club, limit: 101, page: 5 });
  expect(result.structuredContent).toMatchObject({
    count: 0,
    items: [],
    limit: 100,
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
  const ambiguous = await runToolContract(searchMembers, { period: 'XXII', club: 'F' });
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
