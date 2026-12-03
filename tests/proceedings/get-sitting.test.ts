/** @fileoverview Agenda projection and protocol alignment through the MCP contract. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { contentText, origin, robots, stubParliament } from '../source/fixtures.js';

let getSitting: typeof import('@/mcp-server/tools/definitions/get-sitting.tool.js').getSitting;
beforeEach(async () => {
  vi.resetModules();
  ({ getSitting } = await import('@/mcp-server/tools/definitions/get-sitting.tool.js'));
});
afterEach(() => vi.unstubAllGlobals());

const modern = 'XXVIII/NRSITZ/61';
const video = `/aktuelles/mediathek/${modern}`;
const document = `/dokument/${modern}/fnameorig_510.html`;

function record(id: string) {
  const [period, ityp, nr] = id.split('/');
  return {
    title: '<b>Plenarsitzung</b>',
    zitation: `${nr}/${ityp}`,
    inr: Number(nr),
    ityp,
    gp_code: period,
    nr_gp_code: period === 'BR' ? 'XXVIII' : period,
    einlangen: '2025-04-03T00:00:00',
  };
}

function speaker(order: number, name: string, pad: number) {
  return [order, null, name, pad, null, 'p', '09:03:14', '02:34', 5];
}

function debate(id: number, part: number, top: string, speeches: unknown[][]) {
  return { id, part, type: 'D', top, starttime: '09:03:00', speeches };
}

function turn(texta: string, rn: string, key?: string) {
  return {
    texta,
    ...(key ? { video: video + key } : {}),
    protocol: {
      data: { links: [{ documents: [{ type: 'HTML', link: `${document}/RN/${rn}` }] }] },
    },
  };
}

it('joins modern speech groups by debate part and corroborates an ordered continuation', async () => {
  const base = '?DEBATTE=6';
  const pdf = `/dokument/${modern}/imfname_510.pdf`;
  const group = { title: 'Gesamtprotokoll', documents: [{ link: pdf, type: 'PDF' }] };
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname + url.search).toBe(`/gegenstand/${modern}?json=TRUE`);
    return Response.json({
      content: [
        { ...record(modern), agenda: [group], stdocuments: [group], documents: [group] },
        {
          past_debates: [
            debate(6, 1, 'TOP 3-4', [speaker(1, 'Eva Böhm (X)', 501)]),
            debate(6, 2, 'TOP 3-4', [speaker(1, 'Ada Gruber (Y)', 502)]),
            debate(6, 3, 'TOP 3-4', [speaker(1, 'Egon Pichler (Z)', 503)]),
          ],
        },
        {
          progress: [
            {
              text: 'TOP 3-4 Beratung',
              video: video + base,
              speeches: [turn('Präsidium', '20'), turn('Eva Bohm (X)', '21', `${base}&TS=555`)],
            },
            {
              text: 'Fortsetzung der Tagesordnung TOP 3-4',
              speeches: [turn('Ada Gruber', '22.2')],
            },
            {
              text: 'TOP 3-4 Beratung',
              video: `${video + base}&DEBATTE_TEIL=3`,
              speeches: [turn('Egon Pichler', '23')],
            },
          ],
        },
      ],
    });
  });
  const result = await runToolContract(getSitting, {
    url: `/sitzung/${modern}/`,
    include_speakers: true,
  });
  expect(result.structuredContent).toMatchObject({
    id: modern,
    date: '2025-04-03',
    title: 'Plenarsitzung',
    documents: [{ title: 'Gesamtprotokoll', links: [{ url: origin + pdf, format: 'PDF' }] }],
    agenda: [
      {
        id: '6:1',
        order: 1,
        top: 'TOP 3-4',
        speakers: [
          {
            name: 'Eva Böhm (X)',
            pad: '501',
            club: 'X',
            kind: 'p',
            kind_label: 'Pro',
            start_local: '09:03:14',
            duration_seconds: 154,
            limit_minutes: 5,
            protocol_url: `${origin + document}/RN/21`,
            video_url: `${origin + video + base}&TS=555`,
          },
        ],
      },
      {
        id: '6:2',
        order: 2,
        speakers: [
          {
            protocol_url: `${origin + document}/RN/22.2`,
            video_url: null,
          },
        ],
      },
      { id: '6:3', order: 3, speakers: [{ protocol_url: `${origin + document}/RN/23` }] },
    ],
    notices: [],
  });
  expect(contentText(result)).toContain(`](<${origin}${document}/RN/22.2>)`);
  expect(contentText(result)).toContain('duration_seconds: 154');
  expect(contentText(result)).toContain('Egon Pichler');
  const selected = await runToolContract(getSitting, {
    chamber: 'NR',
    number: 61,
    period: 28,
    agenda_item: '6:2',
  });
  expect(selected.structuredContent).toMatchObject({
    agenda: [{ id: '6:2', order: 2, speakers: [{ name: 'Ada Gruber (Y)' }] }],
  });
  expect(contentText(selected)).toContain('Ada Gruber');
  expect(contentText(selected)).not.toContain('Egon Pichler');
  const missing = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    agenda_item: '6:4',
  });
  expect(missing.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'unknown_agenda_item' },
    },
  });
  expect(contentText(missing)).toContain('use an agenda ID');
  expect(request).toHaveBeenCalledTimes(2);
});

it('retains the verified prefix but withholds later speech links after a mismatch', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(12, 1, 'TOP 7', [
                  speaker(1, 'Lia Maier', 501),
                  speaker(2, 'Ada Grün', 502),
                  speaker(3, 'Tom Klein', 503),
                ]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 7 Beratung',
                  video: `${video}?DEBATTE=12`,
                  speeches: [
                    turn('Lia Maier', '70'),
                    turn('Präsidium', '71'),
                    turn('Ada Roth', '72'),
                    turn('Tom Klein', '73'),
                  ],
                },
              ],
            },
          ],
        }),
  );
  const result = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    include_speakers: true,
  });
  expect(result.structuredContent).toMatchObject({
    agenda: [
      {
        id: '12:1',
        speakers: [
          { name: 'Lia Maier', protocol_url: `${origin + document}/RN/70` },
          { name: 'Ada Grün', protocol_url: null, video_url: null },
          { name: 'Tom Klein', protocol_url: null, video_url: null },
        ],
      },
    ],
    notices: ['Some speech links could not be matched in agenda item 12:1.'],
  });
  expect(contentText(result)).toContain('could not be matched');
  expect(contentText(result)).not.toMatch(/RN\/(?:71|72|73)/);
});

it('excludes committee assignments and scopes alignment notices to the selected debate', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(19, 1, 'TOP 46', [speaker(1, 'Ada Gruber', 501)]),
                debate(20, 1, 'TOP 47', [speaker(1, 'Lia Maier', 502)]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 46 Erste Lesung',
                  video: `${video}?DEBATTE=19`,
                  speeches: [
                    turn('Präsidium', '70'),
                    turn('Ada Gruber', '71'),
                    turn('Zuweisung', '72'),
                  ],
                },
                {
                  text: 'TOP 47 Erste Lesung',
                  video: `${video}?DEBATTE=20`,
                  speeches: [turn('Tom Klein', '73')],
                },
              ],
            },
          ],
        }),
  );
  const url = `/gegenstand/${modern}`;
  const notice = 'Some speech links could not be matched in agenda item 20:1.';
  const selected = await runToolContract(getSitting, { url, agenda_item: '19:1' });
  expect(selected.structuredContent).toMatchObject({
    agenda: [{ id: '19:1', speakers: [{ protocol_url: `${origin + document}/RN/71` }] }],
    notices: [],
  });
  expect(contentText(selected)).toContain('/RN/71');
  expect(contentText(selected)).not.toMatch(/could not be matched|RN\/72/);
  for (const selection of [{ agenda_item: '20:1' }, { include_speakers: true }]) {
    const mismatch = await runToolContract(getSitting, { url, ...selection });
    expect(mismatch.structuredContent).toHaveProperty('notices', [notice]);
    expect(contentText(mismatch)).toContain(notice);
    expect(contentText(mismatch)).not.toContain('/RN/73');
  }
});

it('joins Bundesrat protocol continuations aggregated under one joint agenda entry', async () => {
  const id = 'BR/BRSITZ/981';
  const groupVideo = `/aktuelles/mediathek/${id}?DEBATTE=9`;
  const followupVideo = `${groupVideo}&DEBATTE_TEIL=2`;
  const full = `/dokument/${id}/fnameorig_610.html`;
  const turnFor = (texta: string, rn: string, key: string) => ({
    texta,
    video: key,
    protocol: { data: { links: [{ documents: [{ type: 'HTML', link: `${full}/RN/${rn}` }] }] } },
  });
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(`/gegenstand/${id}`);
    return Response.json({
      content: [
        record(id),
        {
          past_debates: [
            {
              ...debate(9, 1, 'TOP 7-8', [
                speaker(1, 'Ada Gruber', 502),
                speaker(2, 'Egon Pichler', 503),
              ]),
              text: 'QuestionSubjectLeak',
              agenda: [
                {
                  ityp: 'J-BR',
                  zitation: '2/J-BR/2025',
                  text: 'QuestionSubjectLeak',
                  url: '/gegenstand/BR/J-BR/2',
                },
              ],
            },
          ],
        },
        {
          progress: [
            {
              text: 'TOP 7-8 Beratung',
              video: groupVideo,
              speeches: [turnFor('Ada Gruber', '14', `${groupVideo}&TS=123`)],
            },
            {
              text: 'Fortsetzung der Tagesordnung TOP 7-8',
              video: followupVideo,
              speeches: [
                { texta: 'Präsidium' },
                turnFor('Egon Pichler', '15', `${followupVideo}&TS=456`),
              ],
            },
          ],
        },
      ],
    });
  });
  const result = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 981,
    include_speakers: true,
  });
  expect(result.structuredContent).toMatchObject({
    id,
    chamber: 'BR',
    period: 'XXVIII',
    agenda: [
      {
        id: '9:1',
        top: 'TOP 7-8',
        title: null,
        relations: [{ label: '2/J-BR/2025', citation: '2/J-BR/2025' }],
        speakers: [
          { name: 'Ada Gruber', protocol_url: `${origin + full}/RN/14` },
          {
            name: 'Egon Pichler',
            protocol_url: `${origin + full}/RN/15`,
            video_url: `${origin + followupVideo}&TS=456`,
          },
        ],
      },
    ],
    notices: [],
  });
  expect(contentText(result)).toContain('2/J-BR/2025');
  expect(contentText(result)).toContain(`](<${origin}${full}/RN/15>)`);
  expect(contentText(result)).not.toContain('QuestionSubjectLeak');
});

it('preserves historical debate parts and full protocols when speech progress is absent', async () => {
  const historical = 'XXV/NRSITZ/66';
  const full = `/dokument/${historical}/fnameorig_628.html`;
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(`/gegenstand/${historical}`);
    return Response.json({
      content: [
        { ...record(historical), documents: [{ documents: [{ link: full, type: 'HTML' }] }] },
        {
          past_debates: [
            debate(19, 1, 'TOP 5', [speaker(1, 'Lia Maier', 501)]),
            debate(19, 2, 'TOP 5', [speaker(1, 'Lia Maier', 501)]),
          ],
        },
        { completed: true },
      ],
    });
  });
  const result = await runToolContract(getSitting, {
    chamber: 'NR',
    number: 66,
    period: 'XXV',
    include_speakers: true,
  });
  expect(result.structuredContent).toMatchObject({
    agenda: [
      { id: '19:1', speakers: [{ name: 'Lia Maier', protocol_url: null, video_url: null }] },
      { id: '19:2', speakers: [{ name: 'Lia Maier', protocol_url: null, video_url: null }] },
    ],
    documents: [{ title: null, links: [{ url: origin + full, format: 'HTML' }] }],
    notices: [
      'Structured speech protocols are unavailable for this sitting. Use the published full protocol.',
    ],
  });
  expect(contentText(result)).toContain('Structured speech protocols are unavailable');
  expect(contentText(result)).toContain(`](<${origin}${full}>)`);
});

it('keeps canonical historical answer citations and omits copied agenda subjects', async () => {
  const id = 'BR/BRSITZ/981';
  const subject = 'Musterprojekt Glockenblume';
  const answer = '/gegenstand/BR/ABM-BR/7';
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(id),
            {
              past_debates: [
                {
                  ...debate(1, 1, 'TOP 1', []),
                  text: subject,
                  agenda: [{ ityp: 'ABM-BR', zitation: '7/ABM-BR/99', text: subject, url: answer }],
                },
                { ...debate(2, 1, 'TOP 2', []), text: 'Beantwortung offener Fragen im Ausschuss' },
              ],
            },
            null,
          ],
        }),
  );
  const result = await runToolContract(getSitting, { chamber: 'BR', number: 981 });
  expect(result.structuredContent).toMatchObject({
    agenda: [
      {
        title: null,
        relations: [{ citation: '7/ABM-BR/99', label: '7/ABM-BR/99', url: origin + answer }],
      },
      { title: 'Beantwortung offener Fragen im Ausschuss' },
    ],
  });
  expect(contentText(result)).toContain('7/ABM-BR/99');
  expect(contentText(result)).toContain('Beantwortung offener Fragen im Ausschuss');
  expect(JSON.stringify(result)).not.toContain(subject);
});

it('distinguishes a missing record, a delisting, and incompatible raw blocks', async () => {
  const br = '/gegenstand/BR/BRSITZ/';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(`${br}979`);
    if (url.pathname === `${br}977`) {
      return Response.json({ content: [record('BR/BRSITZ/977'), null, null] });
    }
    if (url.pathname === `${br}978`) return new Response(null, { status: 404 });
    expect(url.pathname).toBe(`${br}980`);
    return Response.json({ content: [record('BR/BRSITZ/980'), { past_debates: 'invalid' }, null] });
  });
  for (const [number, reason] of [
    [978, 'not_found'],
    [979, 'delisted'],
  ] as const) {
    const result = await runToolContract(getSitting, { chamber: 'BR', number });
    expect(result.structuredContent).toMatchObject({
      found: false,
      reason,
      url: origin + br + number,
    });
    expect(contentText(result)).toContain(reason);
  }
  const sparse = await runToolContract(getSitting, { chamber: 'BR', number: 977 });
  expect(sparse.structuredContent).toMatchObject({
    id: 'BR/BRSITZ/977',
    found: true,
    period: 'XXVIII',
    agenda: [],
    press: [],
  });
  expect(contentText(sparse)).toContain('period: XXVIII');
  const bad = await runToolContract(getSitting, { chamber: 'BR', number: 980 });
  expect(bad.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(bad)).toContain('retain the request ID');
  const invalid = await runToolContract(getSitting, {
    url: `${br}980`,
    number: 980,
    chamber: 'BR',
  });
  expect(invalid.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_identifier' },
    },
  });
  expect(contentText(invalid)).toContain('supply chamber and number');
  const unknownPeriod = await runToolContract(getSitting, { chamber: 'NR', number: 1, period: 99 });
  expect(unknownPeriod.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_filter' },
    },
  });
  expect(contentText(unknownPeriod)).toContain('and retry');
  expect(request).toHaveBeenCalledTimes(4);
});

it('resolves a bare Bundesrat number on the postwar route', async () => {
  const id = 'BR/BRSITZ/91';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(`/gegenstand/${id}`);
    return Response.json({ content: [record(id), null, null] });
  });
  const result = await runToolContract(getSitting, { chamber: 'BR', number: 91 });
  expect(result.structuredContent).toMatchObject({ id, found: true });
  expect(contentText(result)).toContain(`id: ${id}`);
});

it('resolves early Nationalrat and First Republic Bundesrat sitting histories', async () => {
  const nr = 'XVIII/NRSITZ/8';
  const br = 'BR1RP/BRSITZ/91';
  const pdf = `/dokument/${br}/imfname_274812.pdf`;
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots('/sitzung/BR1RP/BRSITZ/92');
    if (url.pathname === `/gegenstand/${nr}`) {
      return Response.json({ content: [record(nr), null, null] });
    }
    expect(url.pathname + url.search).toBe(`/gegenstand/${br}?json=TRUE`);
    return Response.json({
      content: [
        {
          ...record(br),
          nr_gp_code: 'II',
          einlangen: '1925-07-08T00:00:00',
          stdocuments: [{ documents: [{ link: pdf, type: 'PDF' }] }],
        },
        null,
        null,
      ],
    });
  });
  const historicNr = await runToolContract(getSitting, { chamber: 'NR', number: 8, period: 18 });
  expect(historicNr.structuredContent).toMatchObject({ id: nr, found: true, agenda: [] });
  const historicBr = await runToolContract(getSitting, { url: `/sitzung/${br}` });
  expect(historicBr.structuredContent).toMatchObject({
    id: br,
    found: true,
    chamber: 'BR',
    period: 'II',
    date: '1925-07-08',
    agenda: [],
    documents: [{ links: [{ url: origin + pdf, format: 'PDF' }] }],
  });
  expect(contentText(historicBr)).toContain(`](<${origin}${pdf}>)`);
  const delisted = await runToolContract(getSitting, { url: '/gegenstand/BR1RP/BRSITZ/92' });
  expect(delisted.structuredContent).toMatchObject({ found: false, reason: 'delisted' });
  const wrongFamily = await runToolContract(getSitting, { url: '/gegenstand/BR1RP/NRSITZ/91' });
  expect(wrongFamily.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_identifier' } },
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it('outlines agenda parts and separates absent speaker data from a published zero', async () => {
  const title = 'Beratung';
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                { ...debate(6, 1, 'TOP 3-4', [speaker(1, 'Eva Böhm (X)', 501)]), text: title },
                debate(6, 2, 'TOP 3-4', []),
                { id: 7, part: 1, type: 'D', top: 'TOP 5' },
              ],
            },
            null,
          ],
        }),
  );
  const input = { url: `/gegenstand/${modern}` };
  const outline = await runToolContract(getSitting, input);
  expect(outline.structuredContent).toMatchObject({
    agenda: [
      { id: '6:1', order: 1, top: 'TOP 3-4', title, speaker_count: 1 },
      { id: '6:2', order: 2, top: 'TOP 3-4', speaker_count: 0 },
      { id: '7:1', order: 3, top: 'TOP 5' },
    ],
  });
  expect(outline.structuredContent).not.toHaveProperty('agenda.0.speakers');
  expect(outline.structuredContent).not.toHaveProperty('agenda.2.speaker_count');
  expect(contentText(outline)).toContain('speaker_count: 0');
  expect(contentText(outline)).not.toContain('Eva Böhm');
  const selection = await runToolContract(getSitting, { ...input, agenda_item: '6:1' });
  expect(selection.structuredContent).toMatchObject({
    agenda: [{ id: '6:1', speakers: [{ name: 'Eva Böhm (X)' }] }],
  });
  const selectedOutline = await runToolContract(getSitting, {
    ...input,
    agenda_item: '6:1',
    include_speakers: false,
  });
  expect(selectedOutline.structuredContent).toMatchObject({
    agenda: [{ id: '6:1', speaker_count: 1 }],
  });
  expect(selectedOutline.structuredContent).not.toHaveProperty('agenda.0.speakers');
  expect(contentText(selectedOutline)).not.toContain('Eva Böhm');
});
