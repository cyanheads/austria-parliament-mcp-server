/** @fileoverview Person, biography and nested speech index contracts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { getMember } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { sittingPath } from '@/services/parliament/proceedings/sitting-path.js';
import { periodCode } from '@/services/parliament/reference-data.js';
import { contentText, filterEnvelope, origin, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

it('projects licensed person fields and orders speeches by recorded position across pages', async () => {
  const sitting = '<a href="/sitzung/XXVIII/NRSITZ/8?selectedStage=111">8. Sitzung</a>';
  const protocol = '/dokument/XXVIII/NRSITZ/8/fname.html';
  const video = '/aktuelles/mediathek/abc?TS=1764601240';
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/person/801', '/aktuelles/mediathek/abc');
    if (url.pathname === '/person/802') {
      expect(url.search).toBe('?json=TRUE');
      return Response.json({
        content: {
          headingbox: { title: '<b>Ines Beispiel</b>' },
          personInfo: { pad_intern: 802, aktiv: false, kontakt: 'Excluded contact' },
          biografie: {
            kurzbiografie: {
              gebtext: 'Geb.: 2.3.1980 in Wien',
              beruflicherWerdegang: ['<em>Historikerin</em>', 'Redakteurin'],
            },
            mandatefunktionen: {
              mandate: [{ bez: 'Abgeordnete XXVIII. GP', gremium: 'nr', mandatVon: '24.10.2024' }],
            },
          },
        },
      });
    }
    expect(url.pathname + url.search).toBe('/Filter/api/filter/data/251?js=eval&showAll=true');
    expect(JSON.parse(String(init?.body))).toEqual({ PAD_INTERN: ['802'] });
    const envelope = filterEnvelope(
      ['GREMIUM', 'GP_CODE', 'SITZUNG', 'Rede', 'fromDate', '', '', 'PAD_INTERN'],
      [
        [
          'N',
          'XXVIII',
          sitting,
          '<a href="/gegenstand/XXVIII/J/77">Second synthetic subject</a>',
          '1.12.2025',
          `<a href="${protocol}#RN/129">Protocol</a>`,
          '',
          802,
        ],
        [
          'N',
          'XXVIII',
          sitting,
          'Musterprojekt Glockenblume (77/ABM)',
          '1.12.2025',
          `<a href="${protocol}#RN/130">Protocol</a>`,
          '',
          802,
        ],
        [
          'N',
          'XXVIII',
          sitting,
          'Budgetdebatte',
          '1.12.2025',
          `<a href="${protocol}#RN/95">Protocol</a>`,
          '',
          '802',
        ],
        ['B', 'BR', '7. Sitzung', null, '2.12.2025', '', `<a href="${video}">Video</a>`, 802],
      ],
    );
    return Response.json(envelope);
  });
  const blocked = await runToolContract(getMember, { pad: '801', include_speeches: true });
  expect(blocked.structuredContent).toEqual({ pad: '801', found: false, reason: 'delisted' });
  expect(contentText(blocked)).toContain('delisted');
  expect(request).toHaveBeenCalledTimes(1);
  const input = { pad: '802', include_speeches: true, limit: 2 };
  const first = await runToolContract(getMember, input);
  expect(first.structuredContent).toMatchObject({
    found: true,
    name: 'Ines Beispiel',
    active: false,
    has_more: true,
    biography: {
      birth_date: '1980-03-02',
      birth_place: 'Wien',
      career: ['Historikerin', 'Redakteurin'],
    },
    mandates: [{ period: 'XXVIII.', from: '2024-10-24', to: null, active: null }],
    speeches: {
      count: 4,
      next_page: 2,
      items: [
        { chamber: 'BR', video_url: null, date: '2025-12-02' },
        {
          chamber: 'NR',
          agenda_label: 'Budgetdebatte',
          sitting_url: `${origin}/gegenstand/XXVIII/NRSITZ/8`,
          protocol_url: `${origin + protocol}#RN/95`,
        },
      ],
    },
  });
  expect(contentText(first)).toContain('Redakteurin');
  expect(contentText(first)).toContain('Budgetdebatte');
  expect(contentText(first)).toContain('#RN/95>)');
  expect(contentText(first)).toContain(`${origin}/gegenstand/XXVIII/NRSITZ/8>`);
  expect(contentText(first)).not.toContain('selectedStage');
  const projected = getMember.output.parse(first.structuredContent);
  const period = projected.mandates?.[0]?.period;
  const url = projected.speeches?.items[1]?.sitting_url;
  if (!period || !url) throw new Error('Expected a mandate period and sitting URL.');
  expect(periodCode(period)).toBe('XXVIII');
  expect(sittingPath(url).number).toBe(8);
  expect(JSON.stringify(first)).not.toMatch(/Excluded contact|mediathek\/abc/);
  const second = await runToolContract(getMember, { ...input, page: 2 });
  expect(second.structuredContent).toMatchObject({
    has_more: false,
    speeches: {
      next_page: null,
      items: [
        { agenda_label: null, protocol_url: `${origin + protocol}#RN/129` },
        { agenda_label: null, protocol_url: `${origin + protocol}#RN/130` },
      ],
    },
  });
  expect(contentText(second)).toContain('#RN/130>)');
  expect(JSON.stringify(second)).not.toMatch(/Musterprojekt Glockenblume|Second synthetic subject/);
  const tail = await runToolContract(getMember, { ...input, page: 3, limit: 101 });
  expect(tail.structuredContent).toMatchObject({
    speeches: {
      count: 4,
      items: [],
      limit: 100,
      next_page: null,
      notices: [
        'The requested limit was clamped to 100.',
        'This page is beyond the end of the matching items.',
      ],
    },
  });
  expect(contentText(tail)).toContain('clamped to 100');
  expect(contentText(tail)).toContain('This page is beyond the end of the matching items.');
  expect(request).toHaveBeenCalledTimes(3);
});

it('accepts a published dotted mandate period as a period selector', () => {
  expect(periodCode('XXVIII.')).toBe(periodCode('XXVIII'));
  for (const value of ['XXVIII..', 'XXX.', '28.', 'XXVII.–XXVIII.']) {
    expect(() => periodCode(value)).toThrow('Unknown period');
  }
});

it('emits only recognized official sitting URLs and withholds delisted sittings', async () => {
  vi.resetModules();
  const { getMember: isolatedTool } = await import(
    '@/mcp-server/tools/definitions/get-member.tool.js'
  );
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots('/gegenstand/XXVIII/NRSITZ/9');
    if (url.pathname === '/person/807') {
      return Response.json({
        content: { headingbox: { title: 'Test member' }, personInfo: { pad_intern: 807 } },
      });
    }
    return Response.json(
      filterEnvelope(
        ['GREMIUM', 'GP_CODE', 'SITZUNG', 'fromDate'],
        [
          [
            'N',
            'XXVIII',
            '<a href="/sitzung/XXVIII/NRSITZ/9?selectedStage=1">9. Sitzung</a>',
            '1.12.2025',
          ],
          [
            'N',
            'XXVIII',
            '<a href="https://example.org/sitzung/XXVIII/NRSITZ/8">Foreign sitting</a>',
            '1.12.2025',
          ],
          [
            'N',
            'XXVIII',
            '<a href="/sitzung/XXVIII/INVALID/8?selectedStage=1">Unknown sitting</a>',
            '1.12.2025',
          ],
          [
            'N',
            'XXVIII',
            '<a href="/sitzung/XXVIII/NRSITZ/7?selectedStage=1">7. Sitzung</a>',
            '1.12.2025',
          ],
        ],
      ),
    );
  });
  const result = await runToolContract(isolatedTool, { pad: '807', include_speeches: true });
  expect(result.structuredContent).toMatchObject({
    speeches: {
      count: 4,
      withheld: 1,
      withheld_reason: 'delisted',
      items: expect.arrayContaining([
        expect.objectContaining({ sitting: 'Foreign sitting', sitting_url: null }),
        expect.objectContaining({ sitting: 'Unknown sitting', sitting_url: null }),
        expect.objectContaining({
          sitting: '7. Sitzung',
          sitting_url: `${origin}/gegenstand/XXVIII/NRSITZ/7`,
        }),
      ]),
    },
  });
  const rendered = contentText(result);
  expect(rendered).toContain(`${origin}/gegenstand/XXVIII/NRSITZ/7>`);
  expect(rendered).not.toMatch(/example\.org|NRSITZ\/9|INVALID\/8/);
});

it('distinguishes a missing person from an incompatible record and invalid input', async () => {
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === '/person/803')
      return new Response('<html>missing</html>', { status: 404 });
    return Response.json({
      content: { headingbox: { title: 'Wrong person' }, personInfo: { pad_intern: 806 } },
    });
  });
  const invalid = await runToolContract(getMember, { pad: '803', page: 2 });
  expect(invalid.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: {
        reason: 'invalid_filter',
        recovery: { hint: expect.stringContaining('omit page, limit, and period') },
      },
    },
  });
  expect(contentText(invalid)).toContain('omit page, limit, and period');
  const periodWithoutSpeeches = await runToolContract(getMember, { pad: '803', period: 'XXVII' });
  expect(periodWithoutSpeeches.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: {
        reason: 'invalid_filter',
        recovery: { hint: expect.stringContaining('omit page, limit, and period') },
      },
    },
  });
  expect(contentText(periodWithoutSpeeches)).toContain('include_speeches');
  for (const badPeriod of ['NOPE', 'BR2', 'PN', 'KN']) {
    const unknown = await runToolContract(getMember, {
      pad: '803',
      include_speeches: true,
      period: badPeriod,
    });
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
    expect(contentText(unknown)).not.toContain('include_speeches');
  }
  for (const nonPositive of [0, -1]) {
    const badNum = await runToolContract(getMember, {
      pad: '803',
      include_speeches: true,
      period: nonPositive,
    });
    expect(badNum.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(contentText(badNum)).toContain('period');
  }
  const invalidPad = await runToolContract(getMember, { pad: '0803' });
  expect(invalidPad.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(contentText(invalidPad)).toContain('pad');
  expect(request).not.toHaveBeenCalled();
  const missing = await runToolContract(getMember, { pad: '803' });
  expect(missing.structuredContent).toEqual({ found: false, reason: 'not_found', pad: '803' });
  expect(contentText(missing)).toContain('not');
  const malformed = await runToolContract(getMember, { pad: '804' });
  expect(malformed.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.SerializationError, data: { reason: 'upstream_contract' } },
  });
  expect(contentText(malformed)).toContain('retain the request ID');
});

it('filters cached Filter 251 speeches locally by concurrent NR period without mutating cache or extra requests', async () => {
  vi.resetModules();
  const { getMember: isolatedTool } = await import(
    '@/mcp-server/tools/definitions/get-member.tool.js'
  );
  // Real Filter 251 rows captured from PAD 2979 across XXVIII (NR), XXVII (NR + BR), and XXVI (BR).
  const capturedRows = [
    [
      'N',
      'XXVIII',
      'Thu Oct 24 02:00:00 CEST 2024',
      '<a href="/sitzung/XXVIII/NRSITZ/32?selectedStage=111" target="_blank">32. Sitzung (18.06.2025) des Nationalrats der XXVIII GP.</a>',
      'BFRG, BFG 2025 und BFG 2026, UG 12 Äußeres',
      '<a href="/dokument/XXVIII/NRSITZ/32/fnameorig_1740953.html#62" target="_blank">Protokoll</a>',
      '<a href="/aktuelles/mediathek/XXVIII/NRSITZ/32?DEBATTE=3&TS=1750115006" target="_blank">Abspielen</a>',
      '2979',
      '2025-06-18T12:00:00',
    ],
    [
      'N',
      'XXVII',
      'Wed Oct 23 02:00:00 CEST 2019',
      '<a href="/sitzung/XXVII/NRSITZ/270?selectedStage=111" target="_blank">270. Sitzung (03.07.2024) des Nationalrats der XXVII GP.</a>',
      '2. Freiwilliger Nationaler Bericht zur Umsetzung der Nachhaltigen Entwicklungsziele',
      '<a href="/dokument/XXVII/NRSITZ/270/fnameorig_1676798.html#RU_327588" target="_blank">Protokoll</a>',
      '<a href="/aktuelles/mediathek/XXVII/NRSITZ/270?DEBATTE=1&TS=1720003694" target="_blank">Abspielen</a>',
      '2979',
      '2024-07-03T12:00:00',
    ],
    [
      'B',
      'XXVII',
      'Wed Dec 19 01:00:00 CET 1945',
      '<a href="/sitzung/BR/BRSITZ/968?selectedStage=111" target="_blank">968. Sitzung (27.06.2024) des Bundesrats</a>',
      'Dringl. Anfrage (4203/J-BR/2024)',
      '<a href="/dokument/BR/BRSITZ/968/fnameorig_1672958.html#RU_327338" target="_blank">Protokoll</a>',
      '<a href="/aktuelles/mediathek/BR/BRSITZ/968?DEBATTE=61&TS=1719515916" target="_blank">Abspielen</a>',
      '2979',
      '2024-06-27T12:00:00',
    ],
    [
      'B',
      'XXVII',
      'Wed Dec 19 01:00:00 CET 1945',
      '<a href="/sitzung/BR/BRSITZ/967?selectedStage=111" target="_blank">967. Sitzung (15.05.2024) des Bundesrats</a>',
      'Bundesrat Debatte',
      '<a href="/dokument/BR/BRSITZ/967/fnameorig_1672900.html#RU_327100" target="_blank">Protokoll</a>',
      '',
      '2979',
      '2024-05-15T12:00:00',
    ],
    [
      'B',
      'XXVI',
      'Wed Dec 19 01:00:00 CET 1945',
      '<a href="/sitzung/BR/BRSITZ/887?selectedStage=111" target="_blank">887. Sitzung (19.12.2018) des Bundesrats</a>',
      'Netz- und Informationssystemsicherheitsgesetz – NISG',
      '<a href="/dokument/BR/BRSITZ/887/fnameorig_771166.html#RU_193544" target="_blank">Protokoll</a>',
      null,
      '2979',
      '2018-12-19T12:00:00',
    ],
  ];
  const request = stubParliament((url, init) => {
    if (url.pathname === '/robots.txt') return robots('/gegenstand/BR/BRSITZ/967');
    if (url.pathname === '/person/2979') {
      return Response.json({
        content: { headingbox: { title: 'Test Member 2979' }, personInfo: { pad_intern: 2979 } },
      });
    }
    expect(url.pathname + url.search).toBe('/Filter/api/filter/data/251?js=eval&showAll=true');
    expect(JSON.parse(String(init?.body))).toEqual({ PAD_INTERN: ['2979'] });
    return Response.json(
      filterEnvelope(
        ['GREMIUM', 'GP_CODE', 'gp_von', 'SITZUNG', 'Rede', '', '', 'PAD_INTERN', 'fromDate'],
        capturedRows,
      ),
    );
  });

  // Blank period with include_speeches: false is treated as unset (no error, no Filter 251 call).
  const blankNoSpeeches = await runToolContract(isolatedTool, {
    pad: '2979',
    include_speeches: false,
    period: '',
  });
  expect(blankNoSpeeches.structuredContent).toMatchObject({ found: true, pad: '2979' });
  expect(blankNoSpeeches.structuredContent).not.toHaveProperty('speeches');

  // Accepts Roman, Arabic number, Arabic string, and trailing-dot forms; returns both NR and BR rows in XXVII.
  for (const periodInput of ['XXVII', 27, '27', 'XXVII.', 'xxvii'] as const) {
    const page1 = await runToolContract(isolatedTool, {
      pad: '2979',
      include_speeches: true,
      period: periodInput,
      limit: 2,
    });
    expect(page1.structuredContent).toMatchObject({
      found: true,
      has_more: true,
      speeches: {
        period: 'XXVII',
        count: 3,
        page: 1,
        limit: 2,
        next_page: 2,
        withheld: 0,
        items: [
          {
            chamber: 'NR',
            period: 'XXVII',
            date: '2024-07-03',
            protocol_url: `${origin}/dokument/XXVII/NRSITZ/270/fnameorig_1676798.html#RU_327588`,
          },
          {
            chamber: 'BR',
            period: 'XXVII',
            date: '2024-06-27',
            agenda_label: null,
            protocol_url: `${origin}/dokument/BR/BRSITZ/968/fnameorig_1672958.html#RU_327338`,
          },
        ],
      },
    });
    expect(contentText(page1)).toContain('period: XXVII');
    expect(contentText(page1)).not.toContain('period: XXVIII');
    expect(contentText(page1)).not.toContain('period: XXVI\n');
    expect(contentText(page1)).not.toContain('887');
  }

  // Page 2 of XXVII contains the single delisted sitting (BR/BRSITZ/967): withheld counted over subset.
  const page2 = await runToolContract(isolatedTool, {
    pad: '2979',
    include_speeches: true,
    period: 'XXVII',
    page: 2,
    limit: 2,
  });
  expect(page2.structuredContent).toMatchObject({
    has_more: false,
    speeches: {
      period: 'XXVII',
      count: 3,
      page: 2,
      next_page: null,
      withheld: 1,
      withheld_reason: 'delisted',
      items: [],
      notices: [],
    },
  });

  // Page past the end on filtered subset emits beyond-end notice.
  const pastEnd = await runToolContract(isolatedTool, {
    pad: '2979',
    include_speeches: true,
    period: 'XXVII',
    page: 3,
    limit: 2,
  });
  expect(pastEnd.structuredContent).toMatchObject({
    has_more: false,
    speeches: {
      period: 'XXVII',
      count: 3,
      items: [],
      next_page: null,
      notices: ['This page is beyond the end of the matching items.'],
    },
  });

  // Zero-match valid period returns count: 0, echoed period, has_more: false, and scope notice.
  const emptyPeriod = await runToolContract(isolatedTool, {
    pad: '2979',
    include_speeches: true,
    period: 'XX',
  });
  expect(emptyPeriod.structuredContent).toMatchObject({
    has_more: false,
    speeches: {
      period: 'XX',
      count: 0,
      items: [],
      next_page: null,
      withheld: 0,
      notices: ['No plenary speeches matched period XX for this member.'],
    },
  });
  expect(contentText(emptyPeriod)).toContain('period: XX');
  expect(contentText(emptyPeriod)).toContain('No plenary speeches matched period XX');

  // Unfiltered or blank period returns all 5 rows and omits speeches.period (cache not mutated).
  for (const input of [
    { pad: '2979', include_speeches: true },
    { pad: '2979', include_speeches: true, period: '' },
  ]) {
    const all = await runToolContract(isolatedTool, input);
    expect(all.structuredContent).toMatchObject({
      has_more: false,
      speeches: { count: 5, withheld: 1, next_page: null },
    });
    expect(all.structuredContent).not.toHaveProperty('speeches.period');
  }

  // Only 3 network requests total: /robots.txt, /person/2979, and ONE Filter 251 fetch.
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls.filter(([url]) => String(url).includes('/data/251'))).toHaveLength(1);
});
