/** @fileoverview Committee history and roster contracts at the Parliament request boundary. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { getMember as defaultMember } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { contentText, filterEnvelope, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

async function definitions() {
  vi.resetModules();
  const { getMember } = await import('@/mcp-server/tools/definitions/get-member.tool.js');
  const { searchMembers } = await import('@/mcp-server/tools/definitions/search-members.tool.js');
  return { getMember, searchMembers };
}

const person = {
  content: { headingbox: { title_plain: 'Beispiel Anna' }, personInfo: { pad_intern: 60446 } },
};

it('makes no committee request by default and keeps the normal member response', async () => {
  const request = stubParliament((url) =>
    url.pathname === '/robots.txt' ? robots() : Response.json(person),
  );
  const result = await runToolContract(defaultMember, { pad: '60446' });
  expect(result.structuredContent).toMatchObject({
    found: true,
    name: 'Beispiel Anna',
    mandates: [],
  });
  expect(JSON.stringify(result)).not.toContain('committees');
  expect(request).toHaveBeenCalledTimes(2);
});

const vf = '/ausschuss/XXVIII/A-VF/1/00938';
const br = '/ausschuss/BR/A-WA-BR/1/00211';
const vfLegacy = '/PAKT/VHG/XXVIII/A-VF/A-VF_00001_00938/index.shtml';
const brLegacy = '/PAKT/VHG/BR/A-WA-BR/A-WA-BR_00001_00211/index.shtml';
const fields = [
  'GP',
  '',
  'FUNKTION',
  '',
  '',
  '',
  'PAD_INTERN',
  '',
  'AUSSCHUSS',
  'GREMIUM',
  'PERSONENREGISTER',
];
const role = (pad: string, title: string, span: string, legacy = vfLegacy) => [
  legacy === brLegacy ? 'BR' : 'XXVIII',
  null,
  title,
  `Ausschuss (Sonderfall) (${span})`,
  null,
  legacy,
  pad,
  null,
  'Ausschuss (Sonderfall)',
  legacy === brLegacy ? 'Bundesrat' : 'Nationalrat',
  null,
];

it('keeps each role, including unlisted subcommittees, independently of speeches and withholds excluded paths', async () => {
  const { getMember } = await definitions();
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt')
      return robots('/person/9', br, '/PAKT/VHG/XXVIII/A-VF/A-VF_00003_00938');
    if (url.pathname === '/person/60446') return Response.json(person);
    if (url.pathname === '/person/8') return new Response('', { status: 404 });
    expect(JSON.parse(String(init?.body))).toEqual({ PAD_INTERN: ['60446'] });
    if (url.pathname.endsWith('/251')) return Response.json(filterEnvelope([], []));
    expect(url.pathname).toBe('/Filter/api/filter/data/250');
    return Response.json(
      filterEnvelope(fields, [
        role('60446', 'Obfrau', '26.02.2025'),
        role('60446', 'Mitglied', '26.02.2025 - 02.07.2025'),
        role('60446', 'Unlisted', '03.11.2025 - 02.11.2025', vfLegacy.replace('_00001', '_00002')),
        role('60446', 'Private', '26.02.2025', brLegacy),
        role('60446', 'Private', '26.02.2025', vfLegacy.replace('_00001', '_00003')),
        [
          'XX',
          null,
          null,
          'Register',
          null,
          '<a href="/dokument/XX/WD/1/file.html">Private</a>',
          '60446',
          null,
          null,
          'Nationalrat',
          'Bundesrat',
        ],
      ]),
    );
  });
  for (const pad of ['9', '8']) {
    const unavailable = await runToolContract(getMember, { pad, include_committees: true });
    expect(unavailable.structuredContent).toEqual({
      pad,
      found: false,
      reason: pad === '9' ? 'delisted' : 'not_found',
    });
  }
  expect(request).toHaveBeenCalledTimes(2);
  const result = await runToolContract(getMember, {
    pad: '60446',
    include_committees: true,
    include_speeches: true,
    period: 27,
  });
  expect(result.structuredContent).toMatchObject({
    committees: [
      { code: vf, role: 'Obfrau', period: 'XXVIII', chamber: 'NR', from: '2025-02-26', to: null },
      { code: vf, role: 'Mitglied', to: '2025-07-02' },
      { code: '/ausschuss/XXVIII/A-VF/2/00938', role: 'Unlisted', to: '2025-11-02' },
    ],
    committee_source: { license: 'CC BY 4.0 (normalized)' },
    speeches: { period: 'XXVII', items: [] },
  });
  expect(JSON.stringify(result)).not.toContain('Private');
  for (const term of [
    'Obfrau',
    'Mitglied',
    'Unlisted',
    'Delisted',
    'Historical',
    'before it began',
    '/data/250',
  ])
    expect(contentText(result)).toContain(term);
});

function roster(committee: string, end: string | null, roles: unknown[][]) {
  const upper = committee === br;
  const chamber = upper ? 'Bundesrat' : 'Nationalrat';
  const mandate = {
    gremium_name: chamber,
    gp_code: upper ? 'BR' : 'XXVIII',
    gp_text_full_short: upper ? 'ab 19.12.1945: Bundesrat' : 'XXVIII',
    mandat_von: '01.01.1998',
    wahlkreis_bundesland: 'Wien',
  };
  return stubParliament((url, init) => {
    if (url.pathname === '/robots.txt')
      return robots('/person/2', '/ausschuss/XXVIII/A-VF/3/00938');
    if (url.pathname.endsWith('/2008'))
      return Response.json(
        filterEnvelope(
          ['TITLE', 'LINK', 'GREMIUM', 'GP_CODE', 'AKTIV_TEXT', 'AUS_ART', 'AUS_VON', 'AUS_BIS'],
          [
            [
              'Different label',
              committee,
              upper ? 'BR' : 'NR',
              upper ? null : 'XXVIII',
              end ? 'aufgelöste Ausschüsse' : 'aktive',
              'AUS',
              upper ? '28.04.1998' : '26.02.2025',
              end,
            ],
            [
              'Excluded',
              '/ausschuss/XXVIII/A-VF/3/00938',
              'NR',
              'XXVIII',
              'aktive',
              'UA',
              '26.02.2025',
              null,
            ],
          ],
        ),
      );
    if (url.pathname.endsWith('/250')) {
      expect(JSON.parse(String(init?.body))).toEqual({ GP: [upper ? 'BR' : 'XXVIII'] });
      return Response.json(filterEnvelope(fields, roles));
    }
    expect(url.pathname).toBe('/Filter/api/filter/data/409');
    return Response.json(
      filterEnvelope(
        ['PERSON_NAME', 'ATTR_JSON'],
        [
          ['Anna', { pad_intern: 1, mandate_detail: [mandate] }],
          ['Berta', { pad_intern: 2, mandate_detail: [mandate] }],
          [
            'Carla',
            {
              pad_intern: 3,
              mandate_detail: [
                { ...mandate, mandat_bis: '01.01.2025' },
                { ...mandate, wahlkreis_bundesland: 'Tirol' },
              ],
            },
          ],
        ],
      ),
    );
  });
}

it('joins by path and PAD before pagination, preserving distinct roles and same-mandate filters', async () => {
  const { searchMembers } = await definitions();
  roster(vf, null, [
    role('1', 'Mitglied', '26.02.2025'),
    role('1', 'Obfrau', '26.02.2025'),
    role('1', 'Secretary', '26.02.2025 - 02.07.2025'),
    role('2', 'Hidden', '26.02.2025'),
    role('3', 'Extra', '26.02.2025'),
    role('9', 'Missing', '26.02.2025'),
    role('1', 'Sibling', '26.02.2025', vfLegacy.replace('_00001', '_00002')),
  ]);
  const input = { committee: vf, limit: 1 };
  const first = await runToolContract(searchMembers, input);
  expect(first.structuredContent).toMatchObject({
    count: 3,
    next_page: 2,
    items: [{ pad: '1', committees: [{ role: 'Mitglied' }, { role: 'Obfrau' }] }],
    filters: { committee: vf, period: 'XXVIII', chamber: 'NR' },
  });
  expect(contentText(first)).toContain('Obfrau');
  expect(contentText(first)).toContain('incomplete');
  expect(contentText(first)).toContain('/data/250');
  const second = await runToolContract(searchMembers, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({ items: [], withheld: 1, next_page: 3 });
  expect(JSON.stringify(second)).not.toContain('Hidden');
  expect(
    (await runToolContract(searchMembers, { ...input, page: 4 })).structuredContent,
  ).toMatchObject({ items: [], count: 3, next_page: null });
  for (const sitting_on of ['2025-02-26', '2025-07-02']) {
    const result = await runToolContract(searchMembers, {
      ...input,
      sitting_on,
      bundesland: 'Wien',
    });
    expect(result.structuredContent).toMatchObject({
      count: 2,
      items: [{ committees: [{ role: 'Mitglied' }, { role: 'Obfrau' }, { role: 'Secretary' }] }],
    });
  }
  expect(
    (await runToolContract(searchMembers, { ...input, sitting_on: '2025-02-25' }))
      .structuredContent,
  ).toMatchObject({ count: 0, items: [] });
});

it.each(['06.04.2000', null])(
  'infers BR and respects committee dissolution %s and concurrent periods',
  async (end) => {
    const { searchMembers } = await definitions();
    roster(br, end, [role('1', 'Former', '28.04.1998 - 06.04.2000', brLegacy)]);
    const result = await runToolContract(searchMembers, { committee: br, chamber: '' });
    expect(result.structuredContent).toMatchObject({
      filters: { period: 'BR2', chamber: 'BR' },
      count: end ? 1 : 0,
    });
    const history = await runToolContract(searchMembers, { committee: br, period: 20 });
    expect(history.structuredContent).toMatchObject({
      count: 1,
      items: [{ committees: [{ code: br, period: 'BR', role: 'Former', to: '2000-04-06' }] }],
    });
    expect(contentText(history)).toContain('Former');
    if (end)
      expect(
        (await runToolContract(searchMembers, { committee: br, period: 28 })).structuredContent,
      ).toMatchObject({ error: { data: { reason: 'invalid_filter' } } });
  },
);

it('distinguishes an empty committee from an invalid or excluded selector', async () => {
  const { searchMembers } = await definitions();
  const request = roster(vf, null, []);
  for (const input of [
    { committee: br, chamber: 'NR' as const },
    { committee: vf, period: 27 },
    { committee: vf, period: 'all', name_contains: 'Anna' },
    { committee: 'bad' },
  ]) {
    const r = await runToolContract(searchMembers, input);
    expect(r.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'invalid_filter',
          recovery: { hint: expect.stringContaining('atparl_list_reference') },
        },
      },
    });
    expect(contentText(r)).toContain('atparl_list_reference');
  }
  expect(request).not.toHaveBeenCalled();
  for (const committee of ['/ausschuss/XXVIII/A-VF/2/00938', '/ausschuss/XXVIII/A-VF/3/00938']) {
    expect((await runToolContract(searchMembers, { committee })).structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_filter' } },
    });
  }
  expect((await runToolContract(searchMembers, { committee: vf })).structuredContent).toMatchObject(
    { items: [], count: 0 },
  );
});

it.each(
  [
    role('9', 'Role', '26.02.2025'),
    role('60446', 'Role', '31.02.2025'),
    role('60446', 'Role', '01.01.2025', '/foreign'),
  ].map((row) => ({ row })),
)('rejects an inconsistent role record', async ({ row }) => {
  const { getMember } = await definitions();
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : url.pathname.startsWith('/person/')
        ? Response.json(person)
        : Response.json(filterEnvelope(fields, [row])),
  );
  const result = await runToolContract(getMember, { pad: '60446', include_committees: true });
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'upstream_contract' } },
  });
  expect(contentText(result)).toContain('retain the request ID');
});
