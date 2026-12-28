/**
 * @fileoverview Calendar queries and output at the Parliament HTTP boundary.
 * @module tests/proceedings/search-schedule
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectStrictLimitRejection } from '../helpers/page-limit.js';
import { contentText, filterEnvelope, origin, robots, stubParliament } from '../source/fixtures.js';

const loadTool = async () =>
  (await import('@/mcp-server/tools/definitions/search-schedule.tool.js')).searchSchedule;
let search: Awaited<ReturnType<typeof loadTool>>;
beforeEach(async () => {
  vi.resetModules();
  search = await loadTool();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const committee = 'Ausschusssitzung oder Ausschuss';
const fields = ['DATUM', 'ZEIT', 'TEXT', 'Link', 'TERMINART', 'GREMIUM'];
const link = '/ausschuss/XXVIII/A-MV/1/00943?selectedSession=11&selectedDate=12012027';
const meeting = [
  '12.01.2027',
  '09:30',
  '11. Sitzung Ausschuss für Menschenrechte',
  link,
  committee,
  'Nationalrat',
];
const reserve = [
  '21.01.2027',
  '..:..',
  '...&nbsp;(Reserviert für Sitzung des Nationalrates)',
  null,
  'Plenarsitzung',
  'Nationalrat',
];
const br = [
  '28.01.2027',
  '11:00',
  '1000.&nbsp;Sitzung des Bundesrates',
  '/gegenstand/BR/BRSITZ/1000',
  'Plenarsitzung',
  'Bundesrat',
];

it('uses Vienna midnight, keeps unknown times separate from reservations and renders session URLs', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-11T23:10:00Z'));
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname + url.search).toBe(
      '/Filter/api/filter/data/600?js=eval&page=1&pagesize=25&sortrnr=2&ascDesc=ASC',
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      DATERANGE: ['2027-01-12'],
      TERMINART: ['Plenarsitzung', committee],
    });
    return Response.json(
      filterEnvelope(fields, [
        meeting,
        ['20.01.2027', '..:..', 'Sitzung', null, 'Plenarsitzung', 'Nationalrat'],
        reserve,
        br,
      ]),
    );
  });
  const r = await runToolContract(search, {});
  expect(r.structuredContent).toMatchObject({
    count: 4,
    page: 1,
    limit: 25,
    next_page: null,
    has_more: false,
    withheld: 0,
    filters: { date_from: '2027-01-12', date_to: null, kind: null, chamber: null },
    items: [
      {
        date: '2027-01-12',
        chamber: 'NR',
        kind: 'committee',
        url: origin + link,
        start_time: '09:30',
        reserved: false,
      },
      { start_time: null, reserved: false, url: null },
      { start_time: null, reserved: true, title: '... (Reserviert für Sitzung des Nationalrates)' },
      {
        start_time: '11:00',
        chamber: 'BR',
        kind: 'plenary',
        title: '1000. Sitzung des Bundesrates',
        url: `${origin}/gegenstand/BR/BRSITZ/1000`,
      },
    ],
    source: { credit: expect.stringContaining('CC BY 4.0') },
  });
  expect(contentText(r)).toContain('1000\\. Sitzung des Bundesrates');
  expect(contentText(r)).toContain('reserved: true');
  expect(contentText(r)).toContain(link);
});

it('combines chamber, kind and an inclusive single day, preserving continuation through a withheld page', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/ausschuss/XXVIII/A-MV/1/00943');
    expect(JSON.parse(String(init?.body))).toEqual({
      GREMIUM: ['Nationalrat'],
      TERMINART: [committee],
      DATERANGE: ['2027-01-12', '2027-01-13'],
    });
    const page = Number(url.searchParams.get('page'));
    expect(url.searchParams.get('pagesize')).toBe('1');
    return Response.json({
      ...filterEnvelope(
        fields,
        [meeting, ['12.01.2027', '13:30', 'EU-Ausschuss', null, committee, 'Nationalrat']].slice(
          page - 1,
          page,
        ),
      ),
      count: 2,
      pages: 2,
    });
  });
  const args = {
    chamber: 'NR',
    kind: 'committee',
    date_from: '2027-01-12',
    date_to: '2027-01-12',
    limit: 1,
  } as const;
  const first = await runToolContract(search, args);
  expect(first.structuredContent).toMatchObject({
    items: [],
    withheld: 1,
    withheld_reason: 'delisted',
    count: 2,
    next_page: 2,
    has_more: true,
  });
  expect(contentText(first)).not.toContain('Menschenrechte');
  expect(contentText(first)).toContain('next_page: 2');
  const last = await runToolContract(search, { ...args, page: 2 });
  expect(last.structuredContent).toMatchObject({
    items: [{ title: 'EU-Ausschuss' }],
    next_page: null,
    has_more: false,
  });
  const past = await runToolContract(search, { ...args, page: 3 });
  expect(past.structuredContent).toMatchObject({ items: [], count: 2, next_page: null });
  expect(contentText(past)).toContain('beyond the end');
});

it('discloses an empty calendar and clamps a large page or rejects before fetching in strict mode', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      DATERANGE: ['9999-12-31'],
      TERMINART: ['Plenarsitzung'],
      GREMIUM: ['Bundesrat'],
    });
    expect(url.searchParams.get('pagesize')).toBe('2300');
    return Response.json(filterEnvelope(fields, []));
  });
  const r = await runToolContract(search, {
    date_from: '9999-12-31',
    date_to: '9999-12-31',
    chamber: 'BR',
    kind: 'plenary',
    limit: 2301,
  });
  expect(r.structuredContent).toMatchObject({
    count: 0,
    limit: 2300,
    items: [],
    notices: [expect.stringContaining('clamped'), expect.stringContaining('No calendar')],
  });
  expect(contentText(r)).toContain('clamped to 2300');
  await expectStrictLimitRejection(loadTool, { limit: 2301 }, 2300);
});

it('uses a count probe instead of wrapping large offsets back to page one', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.searchParams.get('page')).toBe('1');
    expect(url.searchParams.get('pagesize')).toBe('1');
    return Response.json(filterEnvelope(fields, [br]));
  });
  const r = await runToolContract(search, {
    date_from: '2027-01-01',
    page: 1_000_000,
    limit: 2300,
  });
  expect(r.structuredContent).toMatchObject({ count: 1, items: [], next_page: null });
  expect(contentText(r)).toContain('beyond the end');
});

it('rejects reversed dates before fetching', async () => {
  const request = stubParliament(() => robots());
  const r = await runToolContract(search, { date_from: '2027-02-01', date_to: '2027-01-31' });
  expect(r.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_filter' } } });
  expect(contentText(r)).toContain('date_from');
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ['wrong chamber', [meeting[0], ...br.slice(1)]],
  [
    'wrong record family',
    [meeting[0], br[1], br[2], '/gegenstand/XXVIII/J/99', 'Plenarsitzung', 'Nationalrat'],
  ],
  ['link to the other chamber', [meeting[0], ...br.slice(1, 5), 'Nationalrat']],
  ['malformed date', ['31.02.2027', ...meeting.slice(1)]],
  ['malformed time', [meeting[0], '27:80', ...meeting.slice(2)]],
  [
    'foreign link',
    [...meeting.slice(0, 3), 'https://example.org/ausschuss/1', ...meeting.slice(4)],
  ],
  ['out of range', ['01.04.2027', ...reserve.slice(1)]],
] as const)('reports %s without fabricating a calendar entry', async (_, row) => {
  stubParliament((url) =>
    url.pathname === '/robots.txt' ? robots() : Response.json(filterEnvelope(fields, [[...row]])),
  );
  const r = await runToolContract(search, {
    date_from: '2027-01-12',
    date_to: '2027-03-31',
    chamber: 'NR',
  });
  expect(r.structuredContent).toMatchObject({ error: { data: { reason: 'upstream_contract' } } });
  expect(contentText(r)).toContain('request ID');
});
