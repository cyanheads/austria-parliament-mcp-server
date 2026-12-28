/** @fileoverview Sitting index filtering, pagination, and MCP rendering. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectStrictLimitRejection } from '../helpers/page-limit.js';
import { contentText, origin, robots, stubParliament } from '../source/fixtures.js';

let searchSittings: typeof import('@/mcp-server/tools/definitions/search-sittings.tool.js').searchSittings;
beforeEach(async () => {
  vi.resetModules();
  ({ searchSittings } = await import('@/mcp-server/tools/definitions/search-sittings.tool.js'));
});
afterEach(() => vi.unstubAllGlobals());

function envelope(rows: unknown[][]) {
  return {
    header: [
      { rnr: 1, label: 'Art' },
      { rnr: 2, label: 'uri' },
      { rnr: 3, feld_name: 'GP_CODE' },
      { rnr: 4, label: 'inr' },
      { rnr: 5, label: 'Zitation' },
      { rnr: 6, label: 'Art' },
      { rnr: 7, feld_name: 'DATUM' },
      { rnr: 8, label: 'Gesamtprotokoll' },
      { rnr: 9, feld_name: 'NBVS' },
    ],
    count: rows.length,
    pages: rows.length ? 1 : 0,
    lastSync: '2026-06-17 10:00:00',
    rows,
  };
}

function row(period: string, number: number, date: string, family = 'NRSITZ', links?: string) {
  return [
    'Plenarsitzung',
    `/gegenstand/${family === 'BRSITZ' ? 'BR' : period}/${family}/${number}`,
    period,
    number,
    `${number}/${family}`,
    'Gegensätzlicher Typ',
    date,
    links ?? null,
    family,
  ];
}

it('applies strict local filters, then sorts and paginates candidates before exclusions', async () => {
  const html = '/dokument/XXVIII/NRSITZ/72/fnameorig_123.html';
  const pdf = '/dokument/XXVIII/NRSITZ/72/imfname_123.pdf';
  const blocked = '/gegenstand/XXVIII/NRSITZ/71';
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots(blocked);
    expect(url.pathname + url.search).toBe('/Filter/api/filter/data/211?js=eval&showAll=true');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      DATUM: ['2025-10-01', '2025-10-21'],
      GP_CODE: ['XXVIII'],
      NBVS: ['NRSITZ'],
    });
    return Response.json(
      envelope([
        row('XXVIII', 73, '2025-10-01'),
        row(
          'XXVIII',
          72,
          '2025-10-20T00:00:00',
          'NRSITZ',
          `<a href="${pdf}">PDF</a><a href="${html}">HTML</a>`,
        ),
        row('XXVII', 74, '2025-10-20'),
        row('XXVIII', 75, '2025-10-21'),
        row('XXVIII', 76, '2025-09-30'),
        row('XXVIII', 977, '2025-10-20', 'BRSITZ'),
        row('XXVIII', 71, '2025-10-20'),
      ]),
    );
  });
  const input = {
    chamber: 'NR' as const,
    period: 28,
    date_from: '2025-10-01',
    date_to: '2025-10-20',
    limit: 1,
  };
  const first = await runToolContract(searchSittings, input);
  expect(first.structuredContent).toMatchObject({
    items: [],
    count: 3,
    page: 1,
    next_page: 2,
    has_more: true,
    withheld: 1,
    withheld_reason: 'delisted',
    data_as_of: '2026-06-17T10:00:00+02:00',
  });
  expect(contentText(first)).toContain('delisted');
  expect(contentText(first)).not.toContain('beyond the end');
  const second = await runToolContract(searchSittings, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    items: [
      {
        id: 'XXVIII/NRSITZ/72',
        number: 72,
        chamber: 'NR',
        period: 'XXVIII',
        date: '2025-10-20',
        protocol_html_url: origin + html,
        protocol_pdf_url: origin + pdf,
      },
    ],
    filters: { chamber: 'NR', period: 'XXVIII', date_from: '2025-10-01', date_to: '2025-10-20' },
    next_page: 3,
    withheld: 0,
  });
  expect(contentText(second)).toContain(`](<${origin}${html}>)`);
  expect(contentText(second)).toContain(`](<${origin}${pdf}>)`);
  const third = await runToolContract(searchSittings, { ...input, page: 3 });
  expect(third.structuredContent).toMatchObject({
    items: [{ number: 73, date: '2025-10-01', protocol_html_url: null, protocol_pdf_url: null }],
    has_more: false,
    next_page: null,
  });
  expect(contentText(third)).toContain('null');
  const tail = await runToolContract(searchSittings, { ...input, page: 4 });
  expect(tail.structuredContent).toMatchObject({
    items: [],
    count: 3,
    next_page: null,
    notices: ['This page is beyond the end of the matching items.'],
  });
  expect(contentText(tail)).toContain('This page is beyond the end of the matching items.');
  expect(request).toHaveBeenCalledTimes(2);
});

it('reports empty date-window coverage and clamps the candidate cap', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      DATUM: ['1919-01-01', '1920-01-01'],
      NBVS: ['NRSITZ', 'BRSITZ'],
    });
    return Response.json(envelope([]));
  });
  const result = await runToolContract(searchSittings, {
    date_from: '1919-01-01',
    date_to: '1919-12-31',
    limit: 2301,
  });
  expect(result.structuredContent).toMatchObject({
    items: [],
    count: 0,
    limit: 2300,
    next_page: null,
    filters: { chamber: null, period: null, date_from: '1919-01-01', date_to: '1919-12-31' },
    coverage_start: '1920-11-10',
    notices: [
      'Requested limit 2301 was clamped to 2300.',
      'No published sittings match the effective period and date window.',
    ],
  });
  expect(contentText(result)).toContain('clamped to 2300');
  expect(contentText(result)).toContain('No published sittings');
});

it('caps a populated page and retains the remaining candidate on the next page', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).toEqual({
      NBVS: ['NRSITZ', 'BRSITZ'],
    });
    return Response.json(
      envelope([
        row('XXVIII', 3300, '2025-06-30'),
        ...Array.from({ length: 2301 }, (_, index) => row('XXVIII', 2320 - index, '2025-07-01')),
      ]),
    );
  });
  const result = await runToolContract(searchSittings, { date_from: '2025-07-01', limit: 2500 });
  expect(result.structuredContent).toMatchObject({
    count: 2301,
    limit: 2300,
    page: 1,
    has_more: true,
    next_page: 2,
    filters: { chamber: null, period: null, date_from: '2025-07-01', date_to: null },
  });
  expect(result.structuredContent).toHaveProperty('items.length', 2300);
  expect(contentText(result)).toContain('next_page: 2');
  const remainder = await runToolContract(searchSittings, {
    date_from: '2025-07-01',
    limit: 2500,
    page: 2,
  });
  expect(remainder.structuredContent).toMatchObject({
    items: [{ number: 2320 }],
    count: 2301,
    has_more: false,
    next_page: null,
  });
  expect(contentText(remainder)).toContain('number: 2320');
});

it('rejects invalid inputs before a fetch and reports incompatible rows with recovery', async () => {
  const request = stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json(envelope([row('XXVIII', 101, 'not a date')])),
  );
  const unknownInput = { limit: 1, extra: true };
  const strict = await runToolContract(searchSittings, unknownInput);
  expect(strict.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  const invalid = await runToolContract(searchSittings, {
    date_from: '2025-10-21',
    date_to: '2025-10-20',
  });
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_filter' } },
  });
  expect(contentText(invalid)).toContain('supply an ordered date range');
  expect(request).not.toHaveBeenCalled();
  const malformed = await runToolContract(searchSittings, { chamber: 'BR' });
  expect(malformed.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.SerializationError, data: { reason: 'upstream_contract' } },
  });
  expect(contentText(malformed)).toContain('retain the request ID');
});

it('classifies a malformed upstream sitting URL as an incompatible response', async () => {
  const malformed = row('XXVIII', 101, '2025-10-20');
  malformed[1] = '/gegenstand/NRSITZ/101';
  stubParliament((url) =>
    url.pathname === '/robots.txt' ? robots() : Response.json(envelope([malformed])),
  );
  const result = await runToolContract(searchSittings, {});
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.SerializationError, data: { reason: 'upstream_contract' } },
  });
  expect(contentText(result)).toContain('retain the request ID');
});

it('applies open date bounds across both Bundesrat eras and preserves historical protocol links', async () => {
  const id = 'BR1RP/BRSITZ/91';
  const pdf = `/dokument/${id}/imfname_274812.pdf`;
  const historical = row('II', 91, '1925-07-08', 'BRSITZ', `<a href="${pdf}">PDF</a>`);
  historical[1] = `/gegenstand/${id}`;
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json(envelope([historical, row('XXVIII', 102, '2025-10-20', 'BRSITZ')])),
  );
  const recent = await runToolContract(searchSittings, { date_from: '2025-01-01', chamber: 'BR' });
  expect(recent.structuredContent).toMatchObject({ count: 1, items: [{ id: 'BR/BRSITZ/102' }] });
  expect(recent.structuredContent).not.toHaveProperty('coverage_start');
  const early = await runToolContract(searchSittings, { date_to: '1925-07-08', chamber: 'BR' });
  expect(early.structuredContent).toMatchObject({
    count: 1,
    coverage_start: '1920-12-01',
    items: [{ id, period: 'II', protocol_pdf_url: origin + pdf }],
  });
  expect(contentText(early)).toContain(`](<${origin}${pdf}>)`);
});

it('includes the upper calendar date even though Parliament filters it exclusively', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    const { DATUM } = JSON.parse(String(init?.body));
    const rows = [
      row('XXVIII', 44, '2025-12-31T00:00:00'),
      row('XXVIII', 45, '2026-01-01T00:00:00'),
    ];
    return Response.json(
      envelope(
        rows.filter((entry) => {
          const date = String(entry[6]).slice(0, 10);
          return DATUM[0] <= date && date < DATUM[1];
        }),
      ),
    );
  });
  const result = await runToolContract(searchSittings, {
    date_from: '2025-12-31',
    date_to: '2025-12-31',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ id: 'XXVIII/NRSITZ/44', date: '2025-12-31' }],
    filters: { date_from: '2025-12-31', date_to: '2025-12-31' },
  });
  expect(contentText(result)).toContain('date: 2025-12-31');
});

it('keeps the latest ISO date inclusive without sending an extended year to Parliament', async () => {
  stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('DATUM');
    return Response.json(
      envelope([row('XXVIII', 44, '2025-12-31'), row('XXVIII', 45, '2026-01-01')]),
    );
  });
  const result = await runToolContract(searchSittings, {
    date_from: '2026-01-01',
    date_to: '9999-12-31',
  });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ number: 45 }],
    filters: { date_from: '2026-01-01', date_to: '9999-12-31' },
  });
});

it('points future windows to the calendar without reclassifying published sittings', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-06-30T22:15:00Z'));
    stubParliament((url) =>
      url.pathname === '/robots.txt' ? robots() : Response.json(envelope([])),
    );
    for (const [dates, expected] of [
      [{ date_to: '2026-07-01' }, false],
      [{ date_from: '2026-07-01', date_to: '2026-07-02' }, true],
      [{ date_from: '2026-07-02' }, true],
    ] as const) {
      const result = await runToolContract(searchSittings, dates);
      expect(result.structuredContent).toMatchObject({ items: [], count: 0 });
      expect(JSON.stringify(result.structuredContent).includes('atparl_search_schedule')).toBe(
        expected,
      );
      expect(contentText(result).includes('atparl_search_schedule')).toBe(expected);
    }
  } finally {
    vi.useRealTimers();
  }
});

it('honors limits up to 2300, clamps above 2300 with notice, and rejects pre-network when ATPARL_CLAMP_LIMITS=false', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json(envelope([row('XXVIII', 1, '2025-10-01')])),
  );

  const withinCap = await runToolContract(searchSittings, { limit: 2300 });
  expect(withinCap.structuredContent).toMatchObject({ limit: 2300, count: 1, notices: [] });

  const clamped = await runToolContract(searchSittings, { limit: 2301 });
  expect(clamped.structuredContent).toMatchObject({
    limit: 2300,
    count: 1,
    notices: ['Requested limit 2301 was clamped to 2300.'],
  });
  expect(contentText(clamped)).toContain('Requested limit 2301 was clamped to 2300.');

  await expectStrictLimitRejection(
    async () =>
      (await import('@/mcp-server/tools/definitions/search-sittings.tool.js')).searchSittings,
    { limit: 2301 },
    2300,
  );
});

it('canonicalizes /sitzunghis/ rows across NR, BR, and BR1RP', async () => {
  const nrSameDay = row('XXVIII', 112, '2026-12-11', 'NRSITZ');
  nrSameDay[1] = '/sitzunghis/XXVIII/NRSITZ/112';
  const brSameDay = row('XXVIII', 982, '2026-12-10', 'BRSITZ');
  brSameDay[1] = '/sitzunghis/BR/BRSITZ/982';
  const br1rp = row('II', 91, '1925-07-08', 'BRSITZ');
  br1rp[1] = '/sitzunghis/BR1RP/BRSITZ/91';
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json(envelope([nrSameDay, brSameDay, br1rp])),
  );

  const ok = await runToolContract(searchSittings, { date_from: '1920-01-01' });
  expect(ok.structuredContent).toMatchObject({
    count: 3,
    items: [
      { id: 'XXVIII/NRSITZ/112', url: `${origin}/gegenstand/XXVIII/NRSITZ/112` },
      { id: 'BR/BRSITZ/982', url: `${origin}/gegenstand/BR/BRSITZ/982` },
      { id: 'BR1RP/BRSITZ/91', url: `${origin}/gegenstand/BR1RP/BRSITZ/91` },
    ],
  });
  expect(contentText(ok)).toContain(`${origin}/gegenstand/XXVIII/NRSITZ/112`);
  expect(contentText(ok)).not.toContain('/sitzunghis/');
});

it('rejects chamber/period mismatches under /sitzunghis/ as upstream_contract', async () => {
  const bad = row('II', 91, '1925-07-08', 'NRSITZ');
  bad[1] = '/sitzunghis/BR1RP/NRSITZ/91';
  stubParliament((url) =>
    url.pathname === '/robots.txt' ? robots() : Response.json(envelope([bad])),
  );
  const failed = await runToolContract(searchSittings, { date_from: '1920-01-01' });
  expect(failed.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.SerializationError, data: { reason: 'upstream_contract' } },
  });
});
