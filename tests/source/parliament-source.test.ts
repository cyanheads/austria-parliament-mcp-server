/** @fileoverview Filter envelope and record policy tests with synthetic HTTP responses. */
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { expect, it, vi } from 'vitest';
import { ParliamentSource } from '@/services/parliament/source.js';
import { filterEnvelope, origin, robots } from './fixtures.js';

it('projects filter fields by unique descriptors and verifies the outbound paging query', async () => {
  const envelope = {
    ...filterEnvelope([], [['A', 'B', 'C', 'D', 'E']]),
    header: [
      { rnr: 7, feld_name: 'NAME', label: 'Display' },
      { rnr: 2, label: 'Fallback' },
      { rnr: 15, label: 'Repeated' },
      { rnr: 3, label: 'Repeated' },
      { rnr: 11 },
    ],
  };
  const request = vi.fn<typeof fetch>(async (input, init) => {
    expect(String(input)).toBe(
      `${origin}/Filter/api/filter/data/101?js=eval&page=2&pagesize=17&sortrnr=7&ascDesc=DESC`,
    );
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'manual',
      body: '{"A":[17],"Z":["Wien"]}',
    });
    return Response.json(envelope);
  });
  const source = new ParliamentSource(request);
  const query = { page: 2, pageSize: 17, sort: { rnr: 7, direction: 'DESC' } } as const;
  const signal = new AbortController().signal;
  const result = await source.filter(101, { Z: ['Wien'], A: [17] }, query, signal);
  expect(result.rows).toEqual([
    { '#7': 'A', NAME: 'A', '#2': 'B', Fallback: 'B', '#15': 'C', '#3': 'D', '#11': 'E' },
  ]);
  await source.filter(101, { A: [17], Z: ['Wien'] }, query, signal);
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  ['non-JSON text', () => new Response('<html>unavailable</html>')],
  [
    'missing rows at nonzero count',
    () => Response.json({ ...filterEnvelope([], []), count: 1, rows: undefined }),
  ],
  ['wrong row width', () => Response.json(filterEnvelope(['NAME'], [['A', 'B']]))],
  ['incomplete full list', () => Response.json({ ...filterEnvelope(['NAME'], [['A']]), count: 2 })],
  ['missing filter route', () => new Response(null, { status: 404 })],
])('rejects %s as an upstream contract error', async (_name, respond) => {
  const source = new ParliamentSource(async () => respond());
  await expect(
    source.filter(211, {}, { showAll: true }, new AbortController().signal),
  ).rejects.toMatchObject({
    code: JsonRpcErrorCode.SerializationError,
    data: { reason: 'upstream_contract' },
  });
});

it('accepts an explicitly empty envelope without rows', async () => {
  const source = new ParliamentSource(async () =>
    Response.json({ ...filterEnvelope(['NAME'], []), rows: undefined }),
  );
  await expect(
    source.filter(211, {}, { showAll: true }, new AbortController().signal),
  ).resolves.toMatchObject({ count: 0, pages: 0, rows: [] });
});

it('does not attach a JSON parser error to an invalid response error', async () => {
  const source = new ParliamentSource(
    async () =>
      new Response('fixture response text', { headers: { 'content-type': 'application/json' } }),
  );
  await expect(
    source.filter(211, {}, { showAll: true }, new AbortController().signal),
  ).rejects.toSatisfy((error: unknown) => {
    expect(error).toMatchObject({
      message: 'Parliament returned invalid JSON.',
      data: { reason: 'upstream_contract' },
    });
    return error instanceof McpError && error.cause === undefined;
  });
});

it('rechecks intermediate hops of a cached document against newly refreshed delistings', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    const directory = '/dokument/XXVIII/NRSITZ/51/';
    const initial = directory + 'fname_1.html';
    const intermediate = directory + 'fname_2.html';
    const final = directory + 'fname_3.html';
    const request = vi.fn<typeof fetch>(async (input) => {
      switch (new URL(String(input)).pathname) {
        case '/robots.txt':
          return Date.now() === 0 ? robots() : robots(intermediate);
        case initial:
          return new Response(null, { status: 302, headers: { location: intermediate } });
        case intermediate:
          return new Response(null, { status: 307, headers: { location: final } });
        default:
          return new Response('<p>Sitting fixture</p>', {
            headers: { 'content-type': 'text/html' },
          });
      }
    });
    const source = new ParliamentSource(request);
    const signal = new AbortController().signal;
    await source.delistings(signal);
    now.mockReturnValue(24 * 3_600_000 - 1);
    await expect(source.document(initial, signal)).resolves.toMatchObject({ kind: 'html' });
    now.mockReturnValue(24 * 3_600_000);
    await expect(source.document(initial, signal)).rejects.toMatchObject({
      data: { reason: 'delisted' },
    });
    expect(request.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/robots.txt',
      initial,
      intermediate,
      final,
      '/robots.txt',
    ]);
  } finally {
    now.mockRestore();
  }
});

it('applies policy from every user-agent group to aliases and path boundaries', async () => {
  const request = vi.fn<typeof fetch>(
    async () =>
      new Response(
        'User-agent: research\nDisallow: /person/17  # source withdrawal\nUser-agent: *\n' +
          'Disallow: /sitzung/XXVIII/NRSITZ/51/\nDisallow: /dokument/XXVIII/NRSITZ/51\nDisallow: /assets/*\n',
      ),
  );
  const source = new ParliamentSource(request);
  const signal = new AbortController().signal;
  const policy = await source.delistings(signal);
  expect(policy.blocked('/person/17?json=TRUE#bio')).toBe(true);
  expect(policy.blocked('/person/170')).toBe(false);
  expect(policy.blocked('https://example.invalid/person/17')).toBe(false);
  expect(policy.blocked('/gegenstand/XXVIII/NRSITZ/51')).toBe(true);
  expect(policy.blocked('/dokument/XXVIII/NRSITZ/51/fname.html')).toBe(true);
  expect(policy.blocked('/assets/image.png')).toBe(false);
  await expect(source.page('/person/17', signal)).rejects.toMatchObject({
    data: { reason: 'delisted' },
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it('re-checks newly refreshed delistings before serving an otherwise cached record', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    let withdrawals = 0;
    const request = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/robots.txt'))
        return withdrawals++ === 0 ? robots() : robots('/person/77');
      return Response.json({ content: { name: 'Fixture' } });
    });
    const source = new ParliamentSource(request);
    const signal = new AbortController().signal;
    await source.delistings(signal);
    now.mockReturnValue(24 * 3_600_000 - 1);
    await expect(source.page('/person/77', signal)).resolves.toMatchObject({
      content: { name: 'Fixture' },
    });
    now.mockReturnValue(24 * 3_600_000);
    await expect(source.page('/person/77', signal)).rejects.toMatchObject({
      data: { reason: 'delisted' },
    });
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    now.mockRestore();
  }
});

it.each([false, true])(
  'fails closed when robots.txt is unavailable (previous policy: %s)',
  async (warm) => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    const request = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/robots.txt') {
        return warm && Date.now() === 0
          ? robots('/person/78')
          : new Response(null, { status: 404 });
      }
      expect(warm && Date.now() < 24 * 3_600_000).toBe(true);
      return Response.json({ content: { name: 'Fixture' } });
    });
    const source = new ParliamentSource(request);
    const signal = new AbortController().signal;
    try {
      if (warm) {
        await source.delistings(signal);
        now.mockReturnValue(24 * 3_600_000 - 1);
        await expect(source.page('/person/77', signal)).resolves.toMatchObject({
          content: { name: 'Fixture' },
        });
        now.mockReturnValue(24 * 3_600_000);
      }
      await expect(source.page('/person/77', signal)).rejects.toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        message: 'Parliament’s robots policy is unavailable.',
      });
      expect(request.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual(
        warm ? ['/robots.txt', '/person/77', '/robots.txt'] : ['/robots.txt'],
      );
    } finally {
      now.mockRestore();
    }
  },
);

it.each([
  '/person/18?json=TRUE',
  '/person/17?json=FALSE',
  'https://example.invalid/person/17?json=TRUE',
])('does not follow a record redirect to %s', async (location) => {
  const request = vi.fn<typeof fetch>(async (input) =>
    String(input).endsWith('/robots.txt')
      ? robots('/person/18')
      : new Response(null, { status: 302, headers: { location } }),
  );
  const source = new ParliamentSource(request);
  await expect(source.page('/person/17', new AbortController().signal)).rejects.toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
  });
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([
    `${origin}/robots.txt`,
    `${origin}/person/17?json=TRUE`,
  ]);
});

it('follows an allowed sitting alias and returns null for a canonical HTML 404', async () => {
  const request = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/gegenstand/XXVIII/NRSITZ/13')
      return new Response(null, {
        status: 307,
        headers: { location: '/sitzung/XXVIII/NRSITZ/13?json=TRUE' },
      });
    expect(url.href).toBe(`${origin}/sitzung/XXVIII/NRSITZ/13?json=TRUE`);
    return new Response('<html>Not found</html>', { status: 404 });
  });
  const source = new ParliamentSource(request);
  const signal = new AbortController().signal;
  await expect(source.page('/gegenstand/XXVIII/NRSITZ/13', signal)).resolves.toBeNull();
  await expect(source.page('/person/13?x=1', signal)).rejects.toMatchObject({
    data: { reason: 'invalid_identifier' },
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it('unifies /sitzunghis/ with /gegenstand/ and /sitzung/ in delistings and redirect validation', async () => {
  const request = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/robots.txt') {
      return robots('/sitzunghis/XXVIII/NRSITZ/52/', '/gegenstand/BR/BRSITZ/983');
    }
    if (url.pathname === '/gegenstand/XXVIII/NRSITZ/112') {
      return new Response(null, {
        status: 307,
        headers: { location: '/sitzunghis/XXVIII/NRSITZ/112?json=TRUE' },
      });
    }
    expect(url.href).toBe(`${origin}/sitzunghis/XXVIII/NRSITZ/112?json=TRUE`);
    return Response.json({ content: [{ title: 'Sitting 112' }] });
  });
  const source = new ParliamentSource(request);
  const signal = new AbortController().signal;
  const policy = await source.delistings(signal);
  expect(policy.blocked('/gegenstand/XXVIII/NRSITZ/52')).toBe(true);
  expect(policy.blocked('/sitzung/XXVIII/NRSITZ/52')).toBe(true);
  expect(policy.blocked('/sitzunghis/XXVIII/NRSITZ/52')).toBe(true);
  expect(policy.blocked('/sitzunghis/BR/BRSITZ/983')).toBe(true);
  expect(policy.blocked('/sitzunghis/XXVIII/NRSITZ/112')).toBe(false);
  await expect(source.page('/gegenstand/XXVIII/NRSITZ/52', signal)).rejects.toMatchObject({
    data: { reason: 'delisted' },
  });
  await expect(source.page('/sitzunghis/XXVIII/NRSITZ/112', signal)).rejects.toMatchObject({
    data: { reason: 'invalid_identifier' },
  });
  await expect(source.page('/gegenstand/XXVIII/NRSITZ/112', signal)).resolves.toMatchObject({
    content: [{ title: 'Sitting 112' }],
  });
  expect(request).toHaveBeenCalledTimes(3);
});
