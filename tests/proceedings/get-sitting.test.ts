/** @fileoverview Agenda projection and protocol alignment through the MCP contract. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  matchesSpeaker,
  parseSpeakerName,
} from '@/services/parliament/proceedings/sitting-record.js';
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

function speaker(order: number, name: string, pad: number, kind = 'p') {
  return [order, null, name, pad, null, kind, '09:03:14', '02:34', 5];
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

function listed(order: number, name: string, start: string | null) {
  return [order, null, name, null, null, 'wm', start, null, null];
}

function timed(name: string, rn: string, time: string, key = '?DEBATTE=1') {
  return { ...turn(name, rn, `${key}&TS=${rn}`), time };
}

async function readDebate(
  speakers: ReturnType<typeof listed>[],
  speeches: ReturnType<typeof timed>[],
) {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            { past_debates: [debate(1, 1, 'TOP 1', speakers)] },
            { progress: [{ text: 'TOP 1', video: `${video}?DEBATTE=1`, speeches }] },
          ],
        }),
  );
  return runToolContract(getSitting, { url: `/gegenstand/${modern}`, agenda_item: '1:1' });
}

it('retains consecutive timed turns and the opening turn after a resumption', async () => {
  const result = await readDebate(
    [listed(1, 'Eva Böhm', '09:00'), listed(2, 'Eva Böhm', '09:02')],
    [
      timed('Eva Böhm', '10', '09:00:40'),
      timed('Präsidium', '11', '09:01:03'),
      timed('Eva Böhm (fortsetzend)', '12', '09:01:20'),
      timed('Eva Böhm', '13', '09:02:18'),
    ],
  );
  expect(result.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        speakers: [
          { protocol_url: `${origin + document}/RN/10` },
          { protocol_url: `${origin + document}/RN/13` },
        ],
      },
    ],
  });
  expect(contentText(result)).not.toContain('/RN/12');
});

it('distinguishes commas inside leading offices from degrees and suffixes', async () => {
  const result = await readDebate(
    [
      listed(1, 'BM Leonore Gewessler, BA (G)', '15:02'),
      listed(2, 'BM Johannes Rauch (G)', '15:15'),
      listed(3, 'StS Mag. Andrea Mayer (G)', '15:23'),
    ],
    [
      timed(
        'Bundesministerin für Klimaschutz, Umwelt, Energie, Mobilität, Innovation und Technologie Leonore Gewessler, BA',
        '10',
        '15:02:31',
      ),
      timed(
        'Bundesminister für Soziales, Gesundheit, Pflege und Konsumentenschutz Johannes Rauch',
        '11',
        '15:15:08',
      ),
      timed(
        'Staatssekretärin im Bundesministerium für Kunst, Kultur, öffentlichen Dienst und Sport Mag. Andrea Mayer',
        '12',
        '15:23:11',
      ),
    ],
  );
  expect(result.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        speakers: [
          { protocol_url: `${origin + document}/RN/10` },
          { protocol_url: `${origin + document}/RN/11` },
          { protocol_url: `${origin + document}/RN/12` },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('/RN/12');
  expect(parseSpeakerName('Bundesminister')).toEqual({ surname: '', given: [] });
});

it('aligns listed points of order and floor speeches past procedural headings', async () => {
  const result = await readDebate(
    [
      listed(1, 'Dr. Nikolaus Scherak, MA (N)', '11:31'),
      listed(2, 'Mag. Dr. Martin Graf (F)', '16:23'),
      listed(3, 'Tanja Graf (V)', '17:02'),
    ],
    [
      timed('Wortmeldungen zur Geschäftsbehandlung', '10', '11:10:00'),
      timed('Nikolaus Scherak (NEOS) (zur Geschäftsbehandlung)', '11', '11:12:36'),
      timed('Nikolaus Scherak (NEOS) (zur Geschäftsbehandlung)', '12', '11:14:04'),
      timed('Nikolaus Scherak (NEOS)', '13', '11:31:42'),
      timed('Martin Graf (FPÖ) (zur Geschäftsbehandlung)', '14', '15:38:04'),
      timed('Ordnungsrufe', '15', '16:00:00'),
      timed('Wortmeldungen zur Geschäftsordnung', '16', '16:18:00'),
      timed('Martin Graf (FPÖ) (zur Geschäftsbehandlung)', '17', '16:22:32'),
      timed('Abstimmung über einen Antrag zur Geschäftsbehandlung', '18', '16:23:00'),
      timed('Fortsetzung der Abstimmung', '19', '16:45:00'),
      timed('Fortsetzung der Debatte', '20', '17:01:10'),
      timed('Tanja Graf (ÖVP)', '21', '17:02:09'),
    ],
  );
  expect(result.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        speakers: [
          { protocol_url: `${origin + document}/RN/13` },
          { protocol_url: `${origin + document}/RN/17` },
          { protocol_url: `${origin + document}/RN/21` },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('/RN/17');
  expect(contentText(result)).not.toMatch(/RN\/(?:11|12|14)/);
});

it('recovers after a missing or unnamed turn without reusing a speaker or guessing ties', async () => {
  const result = await readDebate(
    [
      listed(1, 'Christine Schwarz-Fuchs', '09:03'),
      listed(2, 'BM Dr. Martin Polaschek', '09:44'),
      listed(3, 'Philipp Kohl', '09:53'),
      listed(4, 'Karin Doppelbauer', null),
      listed(5, 'Manuel Litzke', '11:19'),
      listed(6, 'Michael Hammer', '11:21'),
      listed(7, 'Eva Böhm', '11:23'),
      listed(8, 'Manuel Litzke', '11:25'),
    ],
    [
      timed('Aktuelle Stunde zur Gewaltprävention an Schulen', '10', '09:02:09'),
      timed('Bundesrätin Mag. Christine Schwarz-Fuchs (ÖVP, Vorarlberg)', '11', '09:03:27'),
      timed('Bundesminister', '12', '09:44:38'),
      timed('Philipp Kohl', '13', '09:53:17'),
      timed('Manuel Litzke', '14', '11:19:24'),
      timed('Lukas Hammer', '15', '11:21:15'),
      timed('Eva Böhm', '16', '11:22:50'),
      timed('Eva Böhm', '17', '11:23:10'),
    ],
  );
  expect(result.structuredContent).toMatchObject({
    notices: ['Some speech links could not be matched in agenda item 1:1.'],
    agenda: [
      {
        speakers: [
          { protocol_url: `${origin + document}/RN/11` },
          { protocol_url: null },
          { protocol_url: `${origin + document}/RN/13` },
          { protocol_url: null },
          { protocol_url: `${origin + document}/RN/14` },
          { protocol_url: null },
          { protocol_url: null },
          { protocol_url: null },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('/RN/14');
  expect(contentText(result)).not.toMatch(/RN\/(?:12|15|16|17)/);
});

it('distinguishes the day path from continuation parts and ignores foreign chair keys only', async () => {
  const key = '/2?DEBATTE=10';
  const next = `${key}&DEBATTE_TEIL=2`;
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(10, 2, 'TOP 1', [
                  listed(1, 'Eva Böhm', '09:00'),
                  listed(2, 'Ada Grün', '09:30'),
                ]),
                debate(11, 3, 'TOP 1', [listed(1, 'Tom Klein', '09:00')]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 1 Budget',
                  video: video + key,
                  speeches: [
                    timed('Präsidium', '10', '08:59:00', '/2?DEBATTE=300'),
                    timed('Eva Böhm', '11', '09:00:10', key),
                  ],
                },
                {
                  text: 'Fortsetzung der Tagesordnung TOP 1 Budget',
                  speeches: [timed('Ada Grün', '12', '09:30:10', next)],
                },
                {
                  text: 'TOP 1 Budget',
                  video: `${video}/3?DEBATTE=11`,
                  speeches: [timed('Tom Klein', '13', '09:00:10', '/2?DEBATTE=11')],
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
    notices: ['Some speech links could not be matched in agenda item 11:3.'],
    agenda: [
      {
        speakers: [
          {
            protocol_url: `${origin + document}/RN/11`,
            video_url: `${origin + video}/2?DEBATTE=10&TS=11`,
          },
          {
            protocol_url: `${origin + document}/RN/12`,
            video_url: `${origin + video}/2?DEBATTE=10&DEBATTE_TEIL=2&TS=12`,
          },
        ],
      },
      { speakers: [{ protocol_url: null, video_url: null }] },
    ],
  });
  expect(contentText(result)).toContain('/RN/12');
  expect(contentText(result)).not.toContain('/RN/13');
});

it('accepts a stale TOP label only with the same day, debate and ordered speakers', async () => {
  const key = '/3?DEBATTE=13';
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(13, 3, 'TOP 16-18', [listed(1, 'Friedrich Ofenauer', '12:45')]),
                debate(14, 3, 'TOP 16-18', [listed(1, 'Ada Roth', '14:16')]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 1-3 Budget',
                  video: video + key,
                  speeches: [timed('Friedrich Ofenauer', '10', '12:45:10', key)],
                },
                {
                  text: 'TOP 1-3 Budget',
                  video: `${video}/3?DEBATTE=14`,
                  speeches: [
                    timed('Ada Roth', '11', '14:16:19', '/3?DEBATTE=14'),
                    timed('Other Speaker', '12', '14:18:30', '/3?DEBATTE=14'),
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
    notices: ['Some speech links could not be matched in agenda item 14:3.'],
    agenda: [
      { speakers: [{ protocol_url: `${origin + document}/RN/10` }] },
      { speakers: [{ protocol_url: null }] },
    ],
  });
  expect(contentText(result)).toContain('/RN/10');
  expect(contentText(result)).not.toContain('/RN/11');
});

it('preserves office names with multiple degrees and full office labels', () => {
  expect(parseSpeakerName('Landeshauptmann von Oberösterreich Mag. Thomas Stelzer')).toEqual({
    surname: 'stelzer',
    given: ['thomas'],
  });
  expect(
    parseSpeakerName('Bundesministerin für Kunst, Kultur und Sport Eva Mayer, BSc MBA'),
  ).toEqual({
    surname: 'mayer',
    given: ['eva'],
  });
});

it('leaves a tied timed intervention unlinked even when a third speaker has the same name', async () => {
  const result = await readDebate(
    [listed(1, 'Eva Böhm', '09:00')],
    [
      timed('Eva Böhm', '10', '09:00:10'),
      timed('Eva Böhm', '11', '09:00:10'),
      timed('Eva Böhm', '12', '09:00:10'),
    ],
  );
  expect(result.structuredContent).toMatchObject({
    notices: ['Some speech links could not be matched in agenda item 1:1.'],
    agenda: [{ speakers: [{ protocol_url: null, video_url: null }] }],
  });
  expect(contentText(result)).not.toContain('/RN/');
});

it('does not assign a single timed turn equally close to two listed turns', async () => {
  const result = await readDebate(
    [listed(1, 'Eva Böhm', '09:00'), listed(2, 'Eva Böhm', '09:01')],
    [timed('Eva Böhm', '10', '09:00:30')],
  );
  expect(result.structuredContent).toMatchObject({
    notices: ['Some speech links could not be matched in agenda item 1:1.'],
    agenda: [{ speakers: [{ protocol_url: null }, { protocol_url: null }] }],
  });
  expect(contentText(result)).not.toContain('/RN/');
});

it('recovers across midnight only inside the time window and rejects malformed clocks', async () => {
  const result = await readDebate(
    [
      listed(1, 'Ada Grün', null),
      listed(2, 'Eva Böhm', '00:00'),
      listed(3, 'Tom Klein', '00:01'),
      listed(4, 'Sean Lang', '01:59'),
    ],
    [
      timed('Eva Böhm', '10', '23:57:30'),
      timed('Tom Klein', '11', '00:03:31'),
      timed('Sean Lang', '12', '01:60:00'),
    ],
  );
  expect(result.structuredContent).toMatchObject({
    notices: ['Some speech links could not be matched in agenda item 1:1.'],
    agenda: [
      {
        speakers: [
          { protocol_url: null },
          { protocol_url: `${origin + document}/RN/10` },
          { protocol_url: null },
          { protocol_url: null },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('/RN/10');
  expect(contentText(result)).not.toMatch(/RN\/(?:11|12)/);
});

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

it('skips named NR and BR presiding-officer turns while keeping external offices and floor speeches aligned', async () => {
  const nrId = 'XXVII/NRSITZ/249';
  const nrVideo = `/aktuelles/mediathek/${nrId}`;
  const brId = 'BR/BRSITZ/959';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const turnFor = (id: string) => (texta: string, filename: string, query: string) => ({
    texta,
    video: `/aktuelles/mediathek/${id}${query}`,
    protocol: {
      data: {
        links: [{ documents: [{ type: 'HTML', link: `/dokument/${id}/${filename}` }] }],
      },
    },
  });
  const nrTurn = turnFor(nrId);
  const brTurn = turnFor(brId);

  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === `/gegenstand/${nrId}`) {
      return Response.json({
        content: [
          {
            title: '249. Sitzung des Nationalrats vom 31. Jänner 2024',
            zitation: '249/NRSITZ',
            inr: 249,
            ityp: 'NRSITZ',
            gp_code: 'XXVII',
            nr_gp_code: 'XXVII',
            einlangen: '2024-01-31T00:00:00',
          },
          {
            past_debates: [
              {
                id: 7,
                part: 1,
                type: 'ND',
                top: 'TOP 7-8',
                starttime: '2024-01-31T16:27:00',
                speeches: [
                  [1, 'fertig', 'Mag. Harald Stefan (F)', 51571, 0, 'c', '16:28', '4:10', 4, '*'],
                  [2, 'fertig', 'Mag. Wolfgang Gerstl (V)', 67199, 0, 'p', '16:33', '7:08', 5, '*'],
                ],
              },
              {
                id: 10,
                part: 1,
                type: 'ND',
                top: 'TOP 10',
                starttime: '2024-01-31T19:20:00',
                speeches: [
                  [1, 'fertig', 'Lukas Brandweiner (V)', 5438, 0, 'p', '19:20', '5:18', 5, '*'],
                  [2, 'fertig', 'PRRH Dr. Margit Kraker (A)', 88771, 0, 'rb', '20:00', '14:25', 0],
                ],
              },
            ],
          },
          {
            progress: [
              {
                text: 'TOP 7-8 Informationsrecht statt Amtsgeheimnis',
                video: `${nrVideo}?DEBATTE=7`,
                speeches: [
                  nrTurn(
                    'Wolfgang Sobotka, Präsident des Nationalrates',
                    'A_-_16_27_35_00315521.html',
                    '?DEBATTE=7',
                  ),
                  nrTurn(
                    'Harald Stefan (FPÖ)',
                    'A_-_16_28_50_00315527.html',
                    '?DEBATTE=7&TS=1706718536',
                  ),
                  nrTurn(
                    'Peter Haubner, Zweiter Präsident des Nationalrates',
                    'A_-_16_33_00_00315470.html',
                    '?DEBATTE=7&TS=1706718780',
                  ),
                  nrTurn(
                    'Wolfgang Gerstl (ÖVP)',
                    'A_-_16_33_18_00315477.html',
                    '?DEBATTE=7&TS=1706718802',
                  ),
                  nrTurn(
                    'Doris Bures, Zweite Präsidentin des Nationalrates',
                    'A_-_18_02_18_00315581.html',
                    '?DEBATTE=7&TS=1706724148',
                  ),
                  nrTurn(
                    'Doris Bures, Präsidentin des Nationalrates',
                    'A_-_18_02_25_00315582.html',
                    '?DEBATTE=7&TS=1706724155',
                  ),
                  nrTurn(
                    'Anneliese Kitzmüller, Dritte Präsidentin des Nationalrates',
                    'A_-_18_02_30_00315583.html',
                    '?DEBATTE=7&TS=1706724160',
                  ),
                ],
              },
              {
                text: 'TOP 10 Rechnungshofbericht',
                video: `${nrVideo}?DEBATTE=10`,
                speeches: [
                  nrTurn(
                    'Norbert Hofer, Präsident des Nationalrates',
                    'A_-_19_20_03_00315647.html',
                    '?DEBATTE=10',
                  ),
                  nrTurn(
                    'Lukas Brandweiner (ÖVP)',
                    'A_-_19_20_10_00315648.html',
                    '?DEBATTE=10&TS=1706728810',
                  ),
                  nrTurn(
                    'Margit Kraker, Präsidentin des Rechnungshofes',
                    'A_-_20_00_23_00315682.html',
                    '?DEBATTE=10&TS=1706731232',
                  ),
                  nrTurn(
                    'Norbert Hofer, Dritter Präsident des Nationalrates',
                    'A_-_20_33_15_00315728.html',
                    '?DEBATTE=10&TS=1706733205',
                  ),
                ],
              },
            ],
          },
        ],
      });
    }
    expect(url.pathname).toBe(`/gegenstand/${brId}`);
    return Response.json({
      content: [
        {
          title: '959. Sitzung des Bundesrats vom 8. November 2023',
          zitation: '959/BRSITZ/2023',
          inr: 959,
          ityp: 'BRSITZ',
          gp_code: 'BR',
          nr_gp_code: 'XXVII',
          einlangen: '2023-11-08T00:00:00',
        },
        {
          past_debates: [
            {
              id: 15,
              part: 1,
              type: 'ND',
              top: 'TOP 15',
              starttime: '2023-11-08T17:23:00',
              speeches: [
                [1, 'fertig', 'Doris Hahn, MEd MA (S/N)', 3456, 0, 'p', '17:28', '9:56', 10, '*'],
              ],
            },
          ],
        },
        {
          progress: [
            {
              text: 'TOP 15 Bildung',
              video: `${brVideo}?DEBATTE=15`,
              speeches: [
                brTurn(
                  'Doris Hahn, Vizepräsidentin des Bundesrates',
                  'A_-_17_23_19_00308121.html',
                  '?DEBATTE=15',
                ),
                brTurn(
                  'Michael Wanner, Vizepräsident des Bundesrates',
                  'A_-_17_25_00_00308125.html',
                  '?DEBATTE=15&TS=1699464300',
                ),
                brTurn(
                  'Doris Hahn (SPÖ / Niederösterreich)',
                  'A_-_17_28_20_00308135.html',
                  '?DEBATTE=15&TS=1699464507',
                ),
                brTurn(
                  'Günter Kovacs, Präsident des Bundesrates',
                  'A_-_17_45_00_00308138.html',
                  '?DEBATTE=15&TS=1699465500',
                ),
                brTurn(
                  'Claudia Arpa, Präsidentin des Bundesrates',
                  'A_-_17_50_57_00308139.html',
                  '?DEBATTE=15&TS=1699465862',
                ),
              ],
            },
          ],
        },
      ],
    });
  });

  const nr = await runToolContract(getSitting, {
    chamber: 'NR',
    period: 'XXVII',
    number: 249,
    include_speakers: true,
  });
  expect(nr.structuredContent).toMatchObject({
    id: nrId,
    notices: [],
    agenda: [
      {
        id: '7:1',
        speakers: [
          {
            name: 'Mag. Harald Stefan (F)',
            protocol_url: `${origin}/dokument/${nrId}/A_-_16_28_50_00315527.html`,
            video_url: `${origin}${nrVideo}?DEBATTE=7&TS=1706718536`,
          },
          {
            name: 'Mag. Wolfgang Gerstl (V)',
            protocol_url: `${origin}/dokument/${nrId}/A_-_16_33_18_00315477.html`,
            video_url: `${origin}${nrVideo}?DEBATTE=7&TS=1706718802`,
          },
        ],
      },
      {
        id: '10:1',
        speakers: [
          {
            name: 'Lukas Brandweiner (V)',
            protocol_url: `${origin}/dokument/${nrId}/A_-_19_20_10_00315648.html`,
            video_url: `${origin}${nrVideo}?DEBATTE=10&TS=1706728810`,
          },
          {
            name: 'PRRH Dr. Margit Kraker (A)',
            kind: 'rb',
            kind_label: 'Wortmeldung eines Regierungsmitglieds',
            protocol_url: `${origin}/dokument/${nrId}/A_-_20_00_23_00315682.html`,
            video_url: `${origin}${nrVideo}?DEBATTE=10&TS=1706731232`,
          },
        ],
      },
    ],
  });
  expect(contentText(nr)).toContain('A_-_20_00_23_00315682.html');
  expect(contentText(nr)).toContain('Wortmeldung eines Regierungsmitglieds');
  expect(contentText(nr)).not.toContain('could not be matched');

  const br = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 959,
    agenda_item: '15:1',
  });
  expect(br.structuredContent).toMatchObject({
    id: brId,
    notices: [],
    agenda: [
      {
        id: '15:1',
        speakers: [
          {
            name: 'Doris Hahn, MEd MA (S/N)',
            protocol_url: `${origin}/dokument/${brId}/A_-_17_28_20_00308135.html`,
            video_url: `${origin}${brVideo}?DEBATTE=15&TS=1699464507`,
          },
        ],
      },
    ],
  });
  expect(contentText(br)).toContain('A_-_17_28_20_00308135.html');
  expect(contentText(br)).not.toContain('A_-_17_23_19_00308121.html');
});

it('projects official speech kind labels on speaker turns and keeps unrecognized codes null', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(1, 1, 'TOP 1', [
                  speaker(1, 'Eva Böhm (X)', 501, 'p'),
                  speaker(2, 'Ada Gruber (Y)', 502, 'c'),
                  speaker(3, 'Egon Pichler (Z)', 503, 'wm'),
                  speaker(4, 'Lia Maier (X)', 504, 'tb'),
                  speaker(5, 'Tom Klein (Y)', 505, 'zz'),
                ]),
              ],
            },
            null,
          ],
        }),
  );
  const result = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    agenda_item: '1:1',
  });
  expect(result.structuredContent).toMatchObject({
    agenda: [
      {
        id: '1:1',
        speakers: [
          { kind: 'p', kind_label: 'Pro' },
          { kind: 'c', kind_label: 'Contra' },
          { kind: 'wm', kind_label: 'Wortmeldung in einer Plenarsitzung' },
          { kind: 'tb', kind_label: 'Tatsächliche Berichtigung in einer Plenarsitzung' },
          { kind: 'zz', kind_label: null },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('Wortmeldung in einer Plenarsitzung');
  expect(contentText(result)).toContain('Tatsächliche Berichtigung in einer Plenarsitzung');
  expect(contentText(result)).toContain('kind_label: null');
});

it('rejects cross-debate, multi-part header/child, and duplicate part-1 progress conflicts', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(1, 1, 'TOP 1', [speaker(1, 'Eva Böhm (X)', 501)]),
                debate(2, 1, 'TOP 2', [speaker(1, 'Ada Gruber (Y)', 502)]),
                debate(2, 2, 'TOP 2', [speaker(1, 'Egon Pichler (Z)', 503)]),
                debate(3, 1, 'TOP 3', [
                  speaker(1, 'Lia Maier (X)', 504),
                  speaker(2, 'Tom Klein (Y)', 505),
                ]),
              ],
            },
            {
              progress: [
                {
                  // Cross-debate ID conflict between header (1) and child (99)
                  text: 'TOP 1 Beratung',
                  video: `${video}?DEBATTE=1`,
                  speeches: [turn('Eva Böhm (X)', '10', '?DEBATTE=99&TS=1')],
                },
                {
                  // Multi-part debate: header part=1, child part=2 must be rejected
                  text: 'TOP 2 Beratung',
                  video: `${video}?DEBATTE=2`,
                  speeches: [turn('Ada Gruber (Y)', '20', '?DEBATTE=2&DEBATTE_TEIL=2&TS=2')],
                },
                {
                  // Duplicate part=1 without continuation on sole debate
                  text: 'TOP 3 Beratung',
                  video: `${video}?DEBATTE=3`,
                  speeches: [turn('Lia Maier (X)', '30', '?DEBATTE=3&TS=3')],
                },
                {
                  text: 'TOP 3 Beratung',
                  video: `${video}?DEBATTE=3`,
                  speeches: [turn('Tom Klein (Y)', '31', '?DEBATTE=3&TS=4')],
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
      { id: '1:1', speakers: [{ protocol_url: null, video_url: null }] },
      { id: '2:1', speakers: [{ protocol_url: null, video_url: null }] },
      { id: '2:2', speakers: [{ protocol_url: null, video_url: null }] },
      {
        id: '3:1',
        speakers: [
          { protocol_url: null, video_url: null },
          { protocol_url: null, video_url: null },
        ],
      },
    ],
    notices: [
      'Some speech links could not be matched in agenda item 1:1.',
      'Some speech links could not be matched in agenda item 2:1.',
      'Some speech links could not be matched in agenda item 2:2.',
      'Some speech links could not be matched in agenda item 3:1.',
    ],
  });
});

it('never shifts NR debates, non-TOP BR debates, multi-turn extras, or trailing extras', async () => {
  const brId = 'BR/BRSITZ/963';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const brTurn = (texta: string, filename: string, query: string) => ({
    texta,
    video: brVideo + query,
    protocol: {
      data: { links: [{ documents: [{ type: 'HTML', link: `/dokument/${brId}/${filename}` }] }] },
    },
  });
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === `/gegenstand/${modern}`) {
      return Response.json({
        content: [
          record(modern),
          {
            past_debates: [debate(1, 1, 'TOP 1', [speaker(1, 'Eva Böhm (X)', 501)])],
          },
          {
            progress: [
              {
                text: 'TOP 1 Beratung',
                video: `${video}?DEBATTE=1`,
                speeches: [
                  turn('Viktoria Hutter (V)', '10', '?DEBATTE=1&TS=1'),
                  turn('Eva Böhm (X)', '11', '?DEBATTE=1&TS=2'),
                ],
              },
            ],
          },
        ],
      });
    }
    return Response.json({
      content: [
        record(brId),
        {
          past_debates: [
            // Non-TOP BR debate (DA, top: null) with one extra leading turn
            { id: 60, part: 1, type: 'DA', top: null, speeches: [speaker(1, 'Eva Böhm (X)', 501)] },
            // Non-TOP BR debate (FS, top: null) with zero floor speakers and one turn
            { id: 100, part: 1, type: 'FS', top: null, speeches: [] },
            // BR TOP with TWO extra leading turns (multi-turn extra)
            debate(1, 1, 'TOP 1', [speaker(1, 'Eva Böhm (X)', 501)]),
            // BR TOP with a TRAILING extra turn (unshifted prefix matches)
            debate(2, 1, 'TOP 2', [speaker(1, 'Eva Böhm (X)', 501)]),
            // BR TOP with genuine surname mismatch even after shifting
            debate(3, 1, 'TOP 3', [
              speaker(1, 'Eva Böhm (X)', 501),
              speaker(2, 'Ada Gruber (Y)', 502),
            ]),
          ],
        },
        {
          progress: [
            {
              text: 'Dringliche Anfrage',
              video: `${brVideo}?DEBATTE=60`,
              speeches: [
                brTurn('Viktoria Hutter (ÖVP)', 'A_-_10_00_00_00000001.html', '?DEBATTE=60&TS=1'),
                brTurn('Eva Böhm (X)', 'A_-_10_01_00_00000002.html', '?DEBATTE=60&TS=2'),
              ],
            },
            {
              text: 'Fragestunde',
              video: `${brVideo}?DEBATTE=100`,
              speeches: [
                brTurn('Viktoria Hutter (ÖVP)', 'A_-_10_02_00_00000003.html', '?DEBATTE=100&TS=3'),
              ],
            },
            {
              text: 'TOP 1 Beratung',
              video: `${brVideo}?DEBATTE=1`,
              speeches: [
                brTurn('Viktoria Hutter (ÖVP)', 'A_-_10_03_00_00000004.html', '?DEBATTE=1&TS=4'),
                brTurn('Maria Huber (GRÜNE)', 'A_-_10_04_00_00000005.html', '?DEBATTE=1&TS=5'),
                brTurn('Eva Böhm (X)', 'A_-_10_05_00_00000006.html', '?DEBATTE=1&TS=6'),
              ],
            },
            {
              text: 'TOP 2 Beratung',
              video: `${brVideo}?DEBATTE=2`,
              speeches: [
                brTurn('Eva Böhm (X)', 'A_-_10_06_00_00000007.html', '?DEBATTE=2&TS=7'),
                brTurn('Ada Gruber (Y)', 'A_-_10_07_00_00000008.html', '?DEBATTE=2&TS=8'),
              ],
            },
            {
              text: 'TOP 3 Beratung',
              video: `${brVideo}?DEBATTE=3`,
              speeches: [
                brTurn('Viktoria Hutter (ÖVP)', 'A_-_10_08_00_00000009.html', '?DEBATTE=3&TS=9'),
                brTurn('Eva Böhm (X)', 'A_-_10_09_00_00000010.html', '?DEBATTE=3&TS=10'),
                brTurn('Tom Klein (Y)', 'A_-_10_10_00_00000011.html', '?DEBATTE=3&TS=11'),
              ],
            },
          ],
        },
      ],
    });
  });

  const nr = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    include_speakers: true,
  });
  expect(nr.structuredContent).toMatchObject({
    agenda: [{ id: '1:1', speakers: [{ protocol_url: null, video_url: null }] }],
    notices: ['Some speech links could not be matched in agenda item 1:1.'],
  });

  const br = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 963,
    include_speakers: true,
  });
  expect(br.structuredContent).toMatchObject({
    agenda: [
      { id: '60:1', speakers: [{ protocol_url: null, video_url: null }] },
      { id: '100:1', speakers: [] },
      { id: '1:1', speakers: [{ protocol_url: null, video_url: null }] },
      // Trailing extra keeps unshifted match for speaker 0, still emits mismatch notice for length !=
      {
        id: '2:1',
        speakers: [{ protocol_url: `${origin}/dokument/${brId}/A_-_10_06_00_00000007.html` }],
      },
      {
        id: '3:1',
        speakers: [
          { protocol_url: null, video_url: null },
          { protocol_url: null, video_url: null },
        ],
      },
    ],
    notices: [
      'Some speech links could not be matched in agenda item 60:1.',
      'Some speech links could not be matched in agenda item 100:1.',
      'Some speech links could not be matched in agenda item 1:1.',
      'Some speech links could not be matched in agenda item 2:1.',
      'Some speech links could not be matched in agenda item 3:1.',
    ],
  });
});

it('matches split-debate progress continuations across all three sole-debate shapes', async () => {
  const brId = 'BR/BRSITZ/963';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const brDoc = `/dokument/${brId}/A_-_15_00_00_00000001.html`;
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === `/gegenstand/${modern}`) {
      return Response.json({
        content: [
          record(modern),
          {
            past_debates: [
              // Shape 1: header DEBATTE_TEIL=2, children DEBATTE_TEIL=3 (like XXVIII/NRSITZ/35 5:1)
              debate(5, 1, 'TOP 13-14', [
                speaker(1, 'Gernot Darmann (F)', 501),
                speaker(2, 'Andreas Minnich (V)', 502),
              ]),
              // Shape 2: repeated "TOP 5 ..." heading with DEBATTE_TEIL=2, no "Fortsetzung" (like XXVII/NRSITZ/249 5:1)
              debate(6, 1, 'TOP 5', [
                speaker(1, 'Agnes Sirkka Prammer (G)', 503),
                speaker(2, 'Harald Troch (S)', 504),
              ]),
              // Negative: non-increasing DEBATTE_TEIL (2 then 2) must still reject
              debate(7, 1, 'TOP 7', [
                speaker(1, 'Eva Böhm (X)', 505),
                speaker(2, 'Ada Gruber (Y)', 506),
              ]),
              // Negative: mismatched TOP on DEBATTE_TEIL=2 must still reject
              debate(8, 1, 'TOP 8', [
                speaker(1, 'Lia Maier (X)', 507),
                speaker(2, 'Tom Klein (Y)', 508),
              ]),
            ],
          },
          {
            progress: [
              {
                text: 'TOP 13-14 Asylrecht',
                video: `${video}?DEBATTE=5`,
                speeches: [turn('Gernot Darmann (FPÖ)', '10', '?DEBATTE=5&TS=1')],
              },
              {
                text: 'Fortsetzung der Tagesordnung TOP 13-14',
                video: null,
                speeches: [],
              },
              {
                text: 'Fortsetzung der Tagesordnung TOP 13-14',
                video: `${video}?DEBATTE=5&DEBATTE_TEIL=2`,
                speeches: [
                  turn('Präsidium', '11', '?DEBATTE=5&DEBATTE_TEIL=3&TS=2'),
                  turn('Andreas Minnich (ÖVP)', '12', '?DEBATTE=5&DEBATTE_TEIL=3&TS=3'),
                ],
              },
              {
                text: 'TOP 5 Justiz',
                video: `${video}?DEBATTE=6`,
                speeches: [turn('Agnes Sirkka Prammer (GRÜNE)', '20', '?DEBATTE=6&TS=4')],
              },
              {
                text: 'TOP 5 Justiz',
                video: `${video}?DEBATTE=6&DEBATTE_TEIL=2`,
                speeches: [turn('Harald Troch (SPÖ)', '21', '?DEBATTE=6&DEBATTE_TEIL=2&TS=5')],
              },
              {
                text: 'TOP 7 Beratung',
                video: `${video}?DEBATTE=7&DEBATTE_TEIL=2`,
                speeches: [turn('Eva Böhm (X)', '30', '?DEBATTE=7&DEBATTE_TEIL=2&TS=6')],
              },
              {
                text: 'TOP 7 Beratung',
                video: `${video}?DEBATTE=7&DEBATTE_TEIL=2`,
                speeches: [turn('Ada Gruber (Y)', '31', '?DEBATTE=7&DEBATTE_TEIL=2&TS=7')],
              },
              {
                text: 'TOP 8 Beratung',
                video: `${video}?DEBATTE=8`,
                speeches: [turn('Lia Maier (X)', '40', '?DEBATTE=8&TS=8')],
              },
              {
                text: 'TOP 9 Fremde Debatte',
                video: `${video}?DEBATTE=8&DEBATTE_TEIL=2`,
                speeches: [turn('Tom Klein (Y)', '41', '?DEBATTE=8&DEBATTE_TEIL=2&TS=9')],
              },
            ],
          },
        ],
      });
    }
    // Shape 3: empty part 1, speakers only in DEBATTE_TEIL=2 on non-TOP DA (like BR/BRSITZ/963 60:1)
    return Response.json({
      content: [
        record(brId),
        {
          past_debates: [
            {
              id: 60,
              part: 1,
              type: 'DA',
              top: null,
              speeches: [
                speaker(1, 'Günter Kovacs (S/B)', 601),
                speaker(2, 'BM Mag. Gerhard Karner (V)', 602),
              ],
            },
          ],
        },
        {
          progress: [
            { text: ' Dringliche Anfrage', video: `${brVideo}?DEBATTE=60`, speeches: [] },
            {
              text: ' Dringliche Anfrage',
              video: `${brVideo}?DEBATTE=60&DEBATTE_TEIL=2`,
              speeches: [
                {
                  texta: 'Franz Ebner, Vizepräsident des Bundesrates',
                  video: `${brVideo}?DEBATTE=60&DEBATTE_TEIL=2`,
                },
                {
                  texta: 'Günter Kovacs (SPÖ / Burgenland)',
                  video: `${brVideo}?DEBATTE=60&DEBATTE_TEIL=2&TS=100`,
                  protocol: { data: { links: [{ documents: [{ type: 'HTML', link: brDoc }] }] } },
                },
                {
                  texta: 'Gerhard Karner, Bundesminister',
                  video: `${brVideo}?DEBATTE=60&DEBATTE_TEIL=2&TS=200`,
                  protocol: { data: { links: [{ documents: [{ type: 'HTML', link: brDoc }] }] } },
                },
              ],
            },
          ],
        },
      ],
    });
  });

  const nr = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    include_speakers: true,
  });
  expect(nr.structuredContent).toMatchObject({
    agenda: [
      {
        id: '5:1',
        speakers: [
          { protocol_url: `${origin + document}/RN/10` },
          {
            protocol_url: `${origin + document}/RN/12`,
            video_url: `${origin + video}?DEBATTE=5&DEBATTE_TEIL=3&TS=3`,
          },
        ],
      },
      {
        id: '6:1',
        speakers: [
          { protocol_url: `${origin + document}/RN/20` },
          {
            protocol_url: `${origin + document}/RN/21`,
            video_url: `${origin + video}?DEBATTE=6&DEBATTE_TEIL=2&TS=5`,
          },
        ],
      },
      {
        id: '7:1',
        speakers: [
          { protocol_url: null, video_url: null },
          { protocol_url: null, video_url: null },
        ],
      },
      {
        id: '8:1',
        speakers: [
          { protocol_url: null, video_url: null },
          { protocol_url: null, video_url: null },
        ],
      },
    ],
    notices: [
      'Some speech links could not be matched in agenda item 7:1.',
      'Some speech links could not be matched in agenda item 8:1.',
    ],
  });
  expect(contentText(nr)).toContain('/RN/12');
  expect(contentText(nr)).toContain('/RN/21');

  const br = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 963,
    agenda_item: '60:1',
  });
  expect(br.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        id: '60:1',
        speakers: [
          { name: 'Günter Kovacs (S/B)', protocol_url: origin + brDoc },
          { name: 'BM Mag. Gerhard Karner (V)', protocol_url: origin + brDoc },
        ],
      },
    ],
  });
  expect(contentText(br)).toContain(origin + brDoc);
  expect(contentText(br)).not.toContain('could not be matched');
});

it('strips a single unlabeled opening Bundesrat committee rapporteur on TOP debates', async () => {
  const brId = 'BR/BRSITZ/959';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const brTurn = (texta: string, filename: string, query: string) => ({
    texta,
    video: brVideo + query,
    protocol: {
      data: { links: [{ documents: [{ type: 'HTML', link: `/dokument/${brId}/${filename}` }] }] },
    },
  });
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(brId),
            {
              past_debates: [
                // Opening rapporteur who does not speak from the floor
                debate(1, 1, 'TOP 1', [
                  speaker(1, 'Mag. Isabella Theuermann (F/K)', 501),
                  speaker(2, 'Bernadette Geieregger, BA MSc (V/N)', 502),
                ]),
                // Opening rapporteur who ALSO speaks first from the floor (like BR/BRSITZ/959 19:1)
                debate(19, 1, 'TOP 22', [
                  speaker(1, 'Claudia Hauschildt-Buschberger (G/O)', 503),
                  speaker(2, 'Michael Bernard (F/N)', 504),
                ]),
                // Rapporteur-only TOP with zero floor speakers (like BR/BRSITZ/959 11:1)
                debate(11, 1, 'TOP 13', []),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 1 Informationsrecht',
                  video: `${brVideo}?DEBATTE=1`,
                  speeches: [
                    brTurn(
                      'Franz Ebner, Vizepräsident des Bundesrates',
                      'A_-_01.html',
                      '?DEBATTE=1',
                    ),
                    brTurn(
                      'Viktoria Hutter (ÖVP / Niederösterreich)',
                      'A_-_02.html',
                      '?DEBATTE=1&TS=1',
                    ),
                    brTurn('Isabella Theuermann (FPÖ / Kärnten)', 'A_-_03.html', '?DEBATTE=1&TS=2'),
                    brTurn(
                      'Bernadette Geieregger (ÖVP / Niederösterreich)',
                      'A_-_04.html',
                      '?DEBATTE=1&TS=3',
                    ),
                  ],
                },
                {
                  text: 'TOP 22 Doppelauftritt',
                  video: `${brVideo}?DEBATTE=19`,
                  speeches: [
                    brTurn(
                      'Claudia Hauschildt-Buschberger (GRÜNE / Oberösterreich)',
                      'A_-_10.html',
                      '?DEBATTE=19&TS=10',
                    ),
                    brTurn(
                      'Claudia Hauschildt-Buschberger (GRÜNE / Oberösterreich)',
                      'A_-_11.html',
                      '?DEBATTE=19&TS=11',
                    ),
                    brTurn(
                      'Michael Bernard (FPÖ / Niederösterreich)',
                      'A_-_12.html',
                      '?DEBATTE=19&TS=12',
                    ),
                  ],
                },
                {
                  text: 'TOP 13 Nur Bericht',
                  video: `${brVideo}?DEBATTE=11`,
                  speeches: [
                    brTurn(
                      'Ernest Schwindsackl (ÖVP / Steiermark)',
                      'A_-_20.html',
                      '?DEBATTE=11&TS=20',
                    ),
                  ],
                },
              ],
            },
          ],
        }),
  );

  const result = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 959,
    include_speakers: true,
  });
  expect(result.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        id: '1:1',
        speakers: [
          { protocol_url: `${origin}/dokument/${brId}/A_-_03.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_04.html` },
        ],
      },
      {
        id: '19:1',
        speakers: [
          { protocol_url: `${origin}/dokument/${brId}/A_-_11.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_12.html` },
        ],
      },
      {
        id: '11:1',
        speakers: [],
      },
    ],
  });
  expect(contentText(result)).toContain('A_-_03.html');
  expect(contentText(result)).toContain('A_-_11.html');
  expect(contentText(result)).not.toContain('A_-_02.html');
  expect(contentText(result)).not.toContain('A_-_10.html');
  expect(contentText(result)).not.toContain('could not be matched');
});

it('accepts /sitzunghis/ sitting URLs and fetches canonical /gegenstand/ paths', async () => {
  const nrId = 'XXVIII/NRSITZ/112';
  const brId = 'BR/BRSITZ/982';
  const br1rpId = 'BR1RP/BRSITZ/91';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).not.toContain('/sitzunghis/');
    if (url.pathname === `/gegenstand/${nrId}`)
      return Response.json({ content: [record(nrId), null, null] });
    if (url.pathname === `/gegenstand/${brId}`)
      return Response.json({ content: [record(brId), null, null] });
    expect(url.pathname + url.search).toBe(`/gegenstand/${br1rpId}?json=TRUE`);
    return Response.json({
      content: [
        { ...record(br1rpId), nr_gp_code: 'II', einlangen: '1925-07-08T00:00:00' },
        null,
        null,
      ],
    });
  });

  for (const [alias, id] of [
    [`/sitzunghis/${nrId}`, nrId],
    [`${origin}/sitzunghis/${brId}/`, brId],
    [`/sitzunghis/${br1rpId}`, br1rpId],
  ] as const) {
    const res = await runToolContract(getSitting, { url: alias });
    expect(res.structuredContent).toMatchObject({
      id,
      url: `${origin}/gegenstand/${id}`,
      found: true,
    });
    expect(contentText(res)).toContain(`${origin}/gegenstand/${id}`);
  }
  const bad = await runToolContract(getSitting, { url: '/sitzunghis/BR1RP/NRSITZ/91' });
  expect(bad.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_identifier' } },
  });
  expect(request).toHaveBeenCalledTimes(4);
});

it('reports withheld delisted sitting links scoped to the returned response without leaking URLs', async () => {
  const id = 'XXVIII/NRSITZ/63';
  const docBase = `/dokument/${id}`;
  const vidBase = `/aktuelles/mediathek/${id}`;
  const delistedDocA = `${docBase}/TO_16604143.pdf`;
  const delistedDocB = `${docBase}/TO_16604143.html`;
  const delistedDocC = `${docBase}/A_-_00_00_00_00900731.pdf`;
  const delistedDocD = `${docBase}/A_-_00_00_00_00900731.html`;
  const delistedDocE = `${docBase}/Antragsliste.pdf`;
  const delistedDocF = `${docBase}/fname_1734445.pdf`;
  const delistedDocG = `${docBase}/fnameorig_1734445.html`;
  const delistedPress = '/aktuelles/pk/jahr_2026/pk0099';
  const delistedRelation = '/gegenstand/XXVIII/I/999';
  const delistedVideo = `${vidBase}?DEBATTE=2&TS=200`;

  stubParliament((url) => {
    if (url.pathname === '/robots.txt') {
      return robots(`${docBase}/`, delistedPress, delistedRelation);
    }
    if (url.pathname === `/gegenstand/${id}`) {
      return Response.json({
        content: [
          {
            ...record(id),
            agenda: [
              {
                title: 'Tagesordnung',
                documents: [
                  { link: delistedDocA, type: 'PDF' },
                  { link: delistedDocB, type: 'HTML' },
                ],
              },
              {
                title: 'Inhaltsverzeichnis',
                documents: [
                  { link: delistedDocC, type: 'PDF' },
                  { link: delistedDocD, type: 'HTML' },
                ],
              },
              { title: 'Antragsliste', documents: [{ link: delistedDocE, type: 'PDF' }] },
              // Licensing-excluded written question and invalid foreign link must NEVER increment withheld
              {
                title: 'Schriftliche Anfrage 1/J',
                documents: [{ link: `${docBase}/fname_999.html`, type: 'HTML' }],
              },
              {
                title: 'Ungültig',
                documents: [{ link: 'https://example.invalid/doc.pdf', type: 'PDF' }],
              },
            ],
            // Duplicate of Inhaltsverzeichnis — must not double-count
            stdocuments: [
              {
                title: 'Inhaltsverzeichnis',
                documents: [
                  { link: delistedDocC, type: 'PDF' },
                  { link: delistedDocD, type: 'HTML' },
                ],
              },
            ],
            documents: [
              {
                title: 'Zuweisungsmitteilung',
                documents: [
                  { link: delistedDocF, type: 'PDF' },
                  { link: delistedDocG, type: 'HTML' },
                ],
              },
            ],
            correspondence: [
              {
                title: 'Erlaubte Aussendung',
                url: '/aktuelles/pk/jahr_2026/pk0024',
                date: '2026-01-21',
              },
              { title: 'Delistete Aussendung', url: delistedPress, date: '2026-01-21' },
            ],
          },
          {
            past_debates: [
              {
                ...debate(1, 1, 'TOP 1', [
                  speaker(1, 'Eva Böhm (X)', 501),
                  speaker(2, 'Ada Gruber (Y)', 502),
                ]),
                agenda: [
                  { ityp: 'I', zitation: '999 d.B.', text: 'Vorlage', url: delistedRelation },
                  // Statement is licensing-excluded -> never counted even if delisted
                  { ityp: 'SN', zitation: '1/SN', text: 'Stellungnahme', url: delistedRelation },
                ],
              },
              debate(2, 1, 'TOP 2', [speaker(1, 'Egon Pichler (Z)', 503)]),
            ],
          },
          {
            progress: [
              {
                text: 'TOP 1 Beratung',
                video: `${vidBase}?DEBATTE=1`,
                speeches: [
                  {
                    texta: 'Eva Böhm (X)',
                    video: `${vidBase}?DEBATTE=1&TS=100`,
                    protocol: {
                      data: {
                        links: [
                          {
                            documents: [{ type: 'HTML', link: `${docBase}/A_-_09_00_00_001.html` }],
                          },
                        ],
                      },
                    },
                  },
                  {
                    texta: 'Ada Gruber (Y)',
                    video: `${vidBase}?DEBATTE=1&TS=101`,
                    protocol: {
                      data: {
                        links: [
                          {
                            documents: [{ type: 'HTML', link: `${docBase}/A_-_09_05_00_002.html` }],
                          },
                        ],
                      },
                    },
                  },
                ],
              },
              {
                text: 'TOP 2 Beratung',
                video: `${vidBase}?DEBATTE=2`,
                speeches: [
                  {
                    texta: 'Egon Pichler (Z)',
                    video: delistedVideo,
                    protocol: {
                      data: {
                        links: [
                          {
                            documents: [{ type: 'HTML', link: `${docBase}/A_-_10_00_00_003.html` }],
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname === `/gegenstand/${modern}`) {
      return Response.json({ content: [record(modern), null, null] });
    }
    return new Response(null, { status: 404 });
  });

  // Outline: 7 unique docs + 1 press + 1 relation in agenda = 9 withheld
  const outline = await runToolContract(getSitting, { url: `/gegenstand/${id}` });
  expect(outline.structuredContent).toMatchObject({
    found: true,
    documents: [],
    withheld: 9,
    withheld_reason: 'delisted',
    press: [{ title: 'Erlaubte Aussendung' }],
    agenda: [{ id: '1:1', relations: [{ citation: '999 d.B.', url: null }] }, { id: '2:1' }],
  });
  expect(
    getSitting.output
      .parse(outline.structuredContent)
      .notices?.some((n) => /delisted|withheld/i.test(n)),
  ).toBe(true);
  expect(JSON.stringify(outline.structuredContent)).not.toContain(docBase);
  expect(JSON.stringify(outline.structuredContent)).not.toContain(delistedPress);
  expect(JSON.stringify(outline.structuredContent)).not.toContain(delistedRelation);
  expect(contentText(outline)).toContain('withheld: 9');
  expect(contentText(outline)).toContain('withheld_reason: delisted');
  expect(contentText(outline)).not.toContain(docBase);

  // Scoped agenda_item 2:1 (no delisted relation in 2:1, 1 delisted protocol_url, video preserved):
  // 7 docs + 1 press + 1 speaker protocol_url = 9
  const scoped = await runToolContract(getSitting, {
    url: `/gegenstand/${id}`,
    agenda_item: '2:1',
  });
  expect(scoped.structuredContent).toMatchObject({
    found: true,
    withheld: 9,
    withheld_reason: 'delisted',
    agenda: [
      {
        id: '2:1',
        speakers: [
          { name: 'Egon Pichler (Z)', protocol_url: null, video_url: origin + delistedVideo },
        ],
      },
    ],
  });
  expect(contentText(scoped)).toContain(origin + delistedVideo);
  expect(contentText(scoped)).not.toContain(docBase);

  // Full detail mode: 7 docs + 1 press + 1 relation + 3 speaker protocol_urls = 12
  const detail = await runToolContract(getSitting, {
    url: `/gegenstand/${id}`,
    include_speakers: true,
  });
  expect(detail.structuredContent).toMatchObject({
    found: true,
    withheld: 12,
    withheld_reason: 'delisted',
  });
  expect(contentText(detail)).toContain('withheld: 12');

  // Clean sitting (found: true, 0 delisted) -> withheld: 0, no withheld_reason
  const clean = await runToolContract(getSitting, { url: `/gegenstand/${modern}` });
  expect(clean.structuredContent).toMatchObject({ found: true, withheld: 0 });
  expect(clean.structuredContent).not.toHaveProperty('withheld_reason');
  expect(contentText(clean)).toContain('withheld: 0');
  expect(contentText(clean)).not.toContain('withheld_reason');

  // found: false -> omits both withheld and withheld_reason
  const missing = await runToolContract(getSitting, { url: '/gegenstand/XXVIII/NRSITZ/999' });
  expect(missing.structuredContent).toMatchObject({ found: false, reason: 'not_found' });
  expect(missing.structuredContent).not.toHaveProperty('withheld');
  expect(missing.structuredContent).not.toHaveProperty('withheld_reason');
});

it('counts delisted speaker video_url links and rejects backwards child DEBATTE_TEIL on sole debates', async () => {
  const sittingId = 'XXVIII/NRSITZ/64';
  const docBase = `/dokument/${sittingId}`;
  const vidBase = `/aktuelles/mediathek/${sittingId}`;
  const blockedVideo = `${vidBase}?DEBATTE=1&TS=100`;
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(`${vidBase}`);
    return Response.json({
      content: [
        {
          title: '64. Sitzung des Nationalrats vom 1. Mai 2026',
          zitation: '64/NRSITZ',
          inr: 64,
          ityp: 'NRSITZ',
          gp_code: 'XXVIII',
          nr_gp_code: 'XXVIII',
          einlangen: '2026-05-01T00:00:00',
        },
        {
          past_debates: [
            {
              id: 1,
              part: 1,
              type: 'ND',
              top: 'TOP 1',
              starttime: '2026-05-01T09:00:00',
              speeches: [[1, 'fertig', 'Anna Huber (V)', 101, 0, 'p', '09:01', '3:00', 5, '*']],
            },
            {
              id: 2,
              part: 1,
              type: 'ND',
              top: 'TOP 2',
              starttime: '2026-05-01T10:00:00',
              speeches: [
                [1, 'fertig', 'Berta Novak (S)', 102, 0, 'p', '10:01', '3:00', 5, '*'],
                [2, 'fertig', 'Carl Berger (F)', 103, 0, 'c', '10:05', '3:00', 5, '*'],
              ],
            },
          ],
        },
        {
          progress: [
            {
              text: 'TOP 1 Beratung',
              video: `${vidBase}?DEBATTE=1`,
              speeches: [
                {
                  texta: 'Anna Huber (ÖVP)',
                  video: blockedVideo,
                  protocol: {
                    data: {
                      links: [
                        { documents: [{ type: 'HTML', link: `${docBase}/A_-_09_01_00_001.html` }] },
                      ],
                    },
                  },
                },
              ],
            },
            {
              text: 'TOP 2 Beratung',
              video: `${vidBase}?DEBATTE=2&DEBATTE_TEIL=3`,
              speeches: [
                {
                  texta: 'Berta Novak (SPÖ)',
                  video: `${vidBase}?DEBATTE=2&DEBATTE_TEIL=2&TS=200`,
                  protocol: {
                    data: {
                      links: [
                        { documents: [{ type: 'HTML', link: `${docBase}/A_-_10_01_00_002.html` }] },
                      ],
                    },
                  },
                },
                {
                  texta: 'Carl Berger (FPÖ)',
                  video: `${vidBase}?DEBATTE=2&DEBATTE_TEIL=2&TS=250`,
                  protocol: {
                    data: {
                      links: [
                        { documents: [{ type: 'HTML', link: `${docBase}/A_-_10_05_00_003.html` }] },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    });
  });

  const top1 = await runToolContract(getSitting, {
    url: `/gegenstand/${sittingId}`,
    agenda_item: '1:1',
  });
  expect(top1.structuredContent).toMatchObject({
    found: true,
    withheld: 1,
    withheld_reason: 'delisted',
    agenda: [
      {
        id: '1:1',
        speakers: [
          {
            name: 'Anna Huber (V)',
            protocol_url: `${origin}${docBase}/A_-_09_01_00_001.html`,
            video_url: null,
          },
        ],
      },
    ],
  });
  expect(contentText(top1)).not.toContain(vidBase);
  expect(contentText(top1)).toContain('1 delisted link was withheld');

  // Backwards child DEBATTE_TEIL (header=3, child=2) on a sole debate must be rejected with notice.
  const top2 = await runToolContract(getSitting, {
    url: `/gegenstand/${sittingId}`,
    agenda_item: '2:1',
  });
  expect(top2.structuredContent).toMatchObject({
    found: true,
    withheld: 0,
    notices: ['Some speech links could not be matched in agenda item 2:1.'],
    agenda: [
      {
        id: '2:1',
        speakers: [
          { name: 'Berta Novak (S)', protocol_url: null, video_url: null },
          { name: 'Carl Berger (F)', protocol_url: null, video_url: null },
        ],
      },
    ],
  });
});

it('characterizes existing (fortsetzend), rapporteur, procedural, and exact-surname turn alignment', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(1, 1, 'TOP 1', [
                  speaker(1, 'Claudia Gamon, MSc (WU) (N)', 501),
                  speaker(2, 'BM Dr. Magnus Brunner, LL.M. (V)', 502, 'rb'),
                  speaker(3, 'Ernst Gödl (V)', 503, 'wm'),
                ]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 1 Beratung',
                  video: `${video}?DEBATTE=1`,
                  speeches: [
                    turn('Berichterstatter Sandro Beer', '10', '?DEBATTE=1&TS=1'),
                    turn('Berichterstatterin Verena Schweiger', '11', '?DEBATTE=1&TS=2'),
                    turn(
                      'Unlisted Member (ÖVP) (zur Geschäftsbehandlung)',
                      '12',
                      '?DEBATTE=1&TS=3',
                    ),
                    turn('Claudia Gamon (NEOS)', '13', '?DEBATTE=1&TS=4'),
                    turn('Ordnungsruf', '14', '?DEBATTE=1&TS=5'),
                    turn('Claudia Gamon (NEOS) (fortsetzend)', '15', '?DEBATTE=1&TS=6'),
                    turn('Ruf zur Sache', '16', '?DEBATTE=1&TS=7'),
                    turn('Sitzungsunterbrechung', '17', '?DEBATTE=1&TS=8'),
                    turn('Wortmeldung zur Geschäftsbehandlung', '18', '?DEBATTE=1&TS=9'),
                    turn('Magnus Brunner, Bundesminister', '19', '?DEBATTE=1&TS=10'),
                    turn('Ernst Gödl (ÖVP) (zur Geschäftsbehandlung)', '20', '?DEBATTE=1&TS=11'),
                    turn('Abstimmung', '21', '?DEBATTE=1&TS=12'),
                    turn(
                      'Fortsetzung der Abstimmung, Ergebnis der namentlichen Abstimmung',
                      '22',
                      '?DEBATTE=1&TS=13',
                    ),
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
    notices: [],
    agenda: [
      {
        id: '1:1',
        speakers: [
          {
            name: 'Claudia Gamon, MSc (WU) (N)',
            protocol_url: `${origin + document}/RN/13`,
            video_url: `${origin + video}?DEBATTE=1&TS=4`,
          },
          {
            name: 'BM Dr. Magnus Brunner, LL.M. (V)',
            protocol_url: `${origin + document}/RN/19`,
            video_url: `${origin + video}?DEBATTE=1&TS=10`,
          },
          {
            name: 'Ernst Gödl (V)',
            protocol_url: `${origin + document}/RN/20`,
            video_url: `${origin + video}?DEBATTE=1&TS=11`,
          },
        ],
      },
    ],
  });
  expect(contentText(result)).toContain('/RN/13');
  expect(contentText(result)).toContain('/RN/19');
  expect(contentText(result)).toContain('/RN/20');
  expect(contentText(result)).not.toMatch(/RN\/(?:10|11|12|14|15|16|17|18|21|22)/);
});

it('aligns hyphenated surname variants with given-name corroboration, comma-in-parens clubs, and BR rapporteur stripping', async () => {
  const brId = 'BR/BRSITZ/940';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const brTurn = (texta: string, filename: string, query?: string) => ({
    texta,
    ...(query ? { video: brVideo + query } : {}),
    protocol: {
      data: { links: [{ documents: [{ type: 'HTML', link: `/dokument/${brId}/${filename}` }] }] },
    },
  });

  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === `/gegenstand/${brId}`) {
      return Response.json({
        content: [
          record(brId),
          {
            past_debates: [
              debate(3, 1, 'TOP 3', [
                speaker(1, 'Günter Pröller (F/O)', 20233, 'c'),
                speaker(2, 'David Egger (S/S)', 7569, 'p'),
              ]),
              debate(4, 1, 'TOP 4', [
                speaker(1, 'Elisabeth Lindner-Wolff, MSc (V/W)', 17876, 'p'),
                speaker(2, 'Mag.<sup>a</sup> Dr.<sup>in</sup> Petra Oberrauner (S)', 501, 'p'),
                speaker(3, 'MMst. Mag. (FH) Maria Neumann (V)', 3133, 'p'),
                speaker(4, 'Eva-Maria Holzleitner, BSc (S)', 502, 'p'),
                speaker(5, 'BK Dr. Brigitte Bierlein-Alt (A)', 503, 'rb'),
                speaker(6, 'Dipl.-Ing. (FH) Martha Bißmann (A)', 504, 'p'),
                speaker(7, 'VK Dr. Dr. h.c. Clemens Jabloner (A)', 505, 'rb'),
                speaker(8, 'Ing. Markus Vogl (S)', 506, 'p'),
                speaker(9, 'Mst. Johann Höfinger, MBA (V)', 507, 'p'),
                speaker(10, 'StS Claudia Plakolm (V)', 508, 'rb'),
                speaker(11, 'LH Mario Kunasek (F)', 509, 'rb'),
                speaker(12, 'VA Dr. Günther Kräuter (A)', 510, 'rb'),
                speaker(13, 'PRRH Dr. Margit Kraker (A)', 511, 'rb'),
                speaker(14, 'MEP Mag. Dr. Georg Mayer, MBL-HSG (F)', 512, 'rb'),
                speaker(15, 'DDr. Hubert Fuchs (F)', 513, 'p'),
              ]),
              {
                id: 61,
                part: 1,
                type: 'DA',
                top: null,
                starttime: '16:00:00',
                speeches: [
                  speaker(1, 'Dominik Reisinger (S/O)', 4483, 'wm'),
                  speaker(2, 'David Egger (S/S)', 7569, 'wm'),
                ],
              },
            ],
          },
          {
            progress: [
              {
                text: 'TOP 3 Gesundheit',
                video: `${brVideo}?DEBATTE=3`,
                speeches: [
                  brTurn(
                    'Günther Novak, Vizepräsident des Bundesrates',
                    'A_-_01.html',
                    '?DEBATTE=3',
                  ),
                  brTurn('Claudia Hauschildt-Buschberger (GRÜNE / Oberösterreich)', 'A_-_02.html'),
                  brTurn('Günter Pröller (FPÖ / Oberösterreich)', 'A_-_03.html', '?DEBATTE=3&TS=1'),
                  brTurn(
                    'David Egger-Kranzinger (SPÖ / Salzburg)',
                    'A_-_04.html',
                    '?DEBATTE=3&TS=2',
                  ),
                ],
              },
              {
                text: 'TOP 4 Pendlerpauschale',
                video: `${brVideo}?DEBATTE=4`,
                speeches: [
                  brTurn('Alexandra Platzer (ÖVP, Oberösterreich)', 'A_-_10.html'),
                  brTurn(
                    'Bundesrätin Elisabeth Wolff (ÖVP, Wien)',
                    'A_-_11.html',
                    '?DEBATTE=4&TS=1',
                  ),
                  brTurn(
                    'Abgeordnete Petra Oberrauner-Test (SPÖ, Kärnten)',
                    'A_-_12.html',
                    '?DEBATTE=4&TS=2',
                  ),
                  brTurn(
                    'Mag. Maria Smodics-Neumann (ÖVP, Wien)',
                    'A_-_13.html',
                    '?DEBATTE=4&TS=3',
                  ),
                  brTurn(
                    'Eva Maria Holzleitner-Neu (SPÖ, Oberösterreich)',
                    'A_-_14.html',
                    '?DEBATTE=4&TS=4',
                  ),
                  brTurn('Brigitte Bierlein (A)', 'A_-_15.html', '?DEBATTE=4&TS=5'),
                  brTurn('Martha Bissmann-Berg (A)', 'A_-_16.html', '?DEBATTE=4&TS=6'),
                  brTurn('Clemens Jabloner-Wien (A)', 'A_-_17.html', '?DEBATTE=4&TS=7'),
                  brTurn(
                    'Bundesrat Markus Vogl-Steyr (SPÖ, Oberösterreich)',
                    'A_-_18.html',
                    '?DEBATTE=4&TS=8',
                  ),
                  brTurn(
                    'Abgeordneter Johann Höfinger-Land (ÖVP, Niederösterreich)',
                    'A_-_19.html',
                    '?DEBATTE=4&TS=9',
                  ),
                  brTurn('BM Claudia Plakolm-Test (ÖVP)', 'A_-_20.html', '?DEBATTE=4&TS=10'),
                  brTurn('Mario Kunasek-Graz (FPÖ)', 'A_-_21.html', '?DEBATTE=4&TS=11'),
                  brTurn('Günther Kräuter-Steiermark (SPÖ)', 'A_-_22.html', '?DEBATTE=4&TS=12'),
                  brTurn('Margit Kraker-Test (A)', 'A_-_23.html', '?DEBATTE=4&TS=13'),
                  brTurn('Georg Mayer-Test (FPÖ)', 'A_-_24.html', '?DEBATTE=4&TS=14'),
                  brTurn('Hubert Fuchs-Wien (FPÖ)', 'A_-_25.html', '?DEBATTE=4&TS=15'),
                ],
              },
              {
                text: 'Dringliche Anfrage',
                video: `${brVideo}?DEBATTE=61`,
                speeches: [
                  brTurn(
                    'Dominik Reisinger (SPÖ, Oberösterreich)',
                    'A_-_30.html',
                    '?DEBATTE=61&TS=1',
                  ),
                  brTurn(
                    'David Egger-Kranzinger (SPÖ / Salzburg)',
                    'A_-_31.html',
                    '?DEBATTE=61&TS=2',
                  ),
                  brTurn('Andrea Eder-Gitschthaler (ÖVP / Salzburg)', 'A_-_32.html'),
                ],
              },
            ],
          },
        ],
      });
    }
    return Response.json({
      content: [
        record(modern),
        {
          past_debates: [
            debate(6, 1, 'TOP 3-4', [speaker(1, 'Eva Böhm (X)', 501)]),
            debate(6, 2, 'TOP 3-4', [
              speaker(1, 'David Egger (S/S)', 7569),
              speaker(2, 'Elisabeth Lindner-Wolff, MSc (V/W)', 17876),
            ]),
          ],
        },
        {
          progress: [
            {
              text: 'TOP 3-4 Beratung',
              video: `${video}?DEBATTE=6`,
              speeches: [turn('Eva Böhm (X)', '20', '?DEBATTE=6&TS=1')],
            },
            {
              text: 'Fortsetzung der Tagesordnung TOP 3-4',
              speeches: [
                turn('Berichterstatter David Egger-Kranzinger (SPÖ)', '21'),
                turn('Ordnungsruf', '22'),
                turn('David Egger (SPÖ) (fortsetzend)', '23'),
                turn('Berichterstatterin Unlisted Person', '24'),
                turn('Elisabeth Wolff (ÖVP, Wien) (zur Geschäftsbehandlung)', '25'),
              ],
            },
          ],
        },
      ],
    });
  });

  const br = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 940,
    include_speakers: true,
  });
  expect(br.structuredContent).toMatchObject({
    notices: ['Some speech links could not be matched in agenda item 61:1.'],
    agenda: [
      {
        id: '3:1',
        speakers: [
          { protocol_url: `${origin}/dokument/${brId}/A_-_03.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_04.html` },
        ],
      },
      {
        id: '4:1',
        speakers: Array.from({ length: 15 }, (_, idx) => ({
          protocol_url: `${origin}/dokument/${brId}/A_-_${idx + 11}.html`,
        })),
      },
      {
        id: '61:1',
        speakers: [
          { protocol_url: `${origin}/dokument/${brId}/A_-_30.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_31.html` },
        ],
      },
    ],
  });
  expect(contentText(br)).toContain('A_-_04.html');
  expect(contentText(br)).toContain('A_-_25.html');
  expect(contentText(br)).toContain('A_-_31.html');
  expect(contentText(br)).not.toContain('A_-_02.html');
  expect(contentText(br)).not.toContain('A_-_10.html');
  expect(contentText(br)).not.toContain('A_-_32.html');

  const nr = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    agenda_item: '6:2',
  });
  expect(nr.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        id: '6:2',
        speakers: [
          { protocol_url: `${origin + document}/RN/21` },
          { protocol_url: `${origin + document}/RN/25` },
        ],
      },
    ],
  });
  expect(contentText(nr)).toContain('/RN/21');
  expect(contentText(nr)).toContain('/RN/25');
  expect(contentText(nr)).not.toContain('/RN/23');
});

it('rejects disjoint surnames, conflicting given names, double-hyphen mismatches, and missing given names', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                debate(1, 1, 'TOP 1', [speaker(1, 'Marlies Steiner-Wieser (F/S)', 3727)]),
                debate(2, 1, 'TOP 2', [speaker(1, 'MMst. Mag. (FH) Maria Neumann (V)', 3133)]),
                debate(3, 1, 'TOP 3', [speaker(1, 'David Egger (S/S)', 7569)]),
                debate(4, 1, 'TOP 4', [speaker(1, 'Hans-Peter Müller-Meier (V)', 501)]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 1 Beratung',
                  video: `${video}?DEBATTE=1`,
                  speeches: [turn('Marlies Doppler (FPÖ / Salzburg)', '10', '?DEBATTE=1&TS=1')],
                },
                {
                  text: 'TOP 2 Beratung',
                  video: `${video}?DEBATTE=2`,
                  speeches: [turn('Irene Neumann-Hartberger (ÖVP)', '20', '?DEBATTE=2&TS=1')],
                },
                {
                  text: 'TOP 3 Beratung',
                  video: `${video}?DEBATTE=3`,
                  speeches: [turn('Egger-Kranzinger (SPÖ / Salzburg)', '30', '?DEBATTE=3&TS=1')],
                },
                {
                  text: 'TOP 4 Beratung',
                  video: `${video}?DEBATTE=4`,
                  speeches: [turn('Hans-Peter Meier-Schulz (ÖVP)', '40', '?DEBATTE=4&TS=1')],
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
    notices: [
      'Some speech links could not be matched in agenda item 1:1.',
      'Some speech links could not be matched in agenda item 2:1.',
      'Some speech links could not be matched in agenda item 3:1.',
      'Some speech links could not be matched in agenda item 4:1.',
    ],
    agenda: [
      { id: '1:1', speakers: [{ protocol_url: null, video_url: null }] },
      { id: '2:1', speakers: [{ protocol_url: null, video_url: null }] },
      { id: '3:1', speakers: [{ protocol_url: null, video_url: null }] },
      { id: '4:1', speakers: [{ protocol_url: null, video_url: null }] },
    ],
  });
  expect(contentText(result)).not.toMatch(/RN\/(?:10|20|30|40)/);
});

it('collapses interruption-gated bare-name resumed turns across NR/BR, repeated interruptions, #41 rapporteur stripping, #51 surnames, and ordered continuations', async () => {
  const nrId = 'XXVI/NRSITZ/88';
  const nrVideo = `/aktuelles/mediathek/${nrId}`;
  const nrDoc = `/dokument/${nrId}/fnameorig_100.html`;
  const nrTurn = (texta: string, rn: string, query?: string) => ({
    texta,
    ...(query ? { video: nrVideo + query } : {}),
    protocol: {
      data: { links: [{ documents: [{ type: 'HTML', link: `${nrDoc}/RN/${rn}` }] }] },
    },
  });
  const brId = 'BR/BRSITZ/920';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const brTurn = (texta: string, filename: string, query?: string) => ({
    texta,
    ...(query ? { video: brVideo + query } : {}),
    protocol: {
      data: { links: [{ documents: [{ type: 'HTML', link: `/dokument/${brId}/${filename}` }] }] },
    },
  });

  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === `/gegenstand/${nrId}`) {
      return Response.json({
        content: [
          record(nrId),
          {
            past_debates: [
              debate(2, 1, 'TOP 2-10', [
                speaker(1, 'Wolfgang Zanger (F)', 501),
                speaker(2, 'Kai Jan Krainer (S)', 502),
              ]),
              debate(2, 2, 'TOP 2-10', [
                speaker(1, 'Eva-Maria Holzleitner, BSc (S)', 503),
                speaker(2, 'Harald Stefan (F)', 504),
              ]),
            ],
          },
          {
            progress: [
              {
                text: 'TOP 2-10 Budget',
                video: `${nrVideo}?DEBATTE=2`,
                speeches: [
                  nrTurn('Wolfgang Zanger (FPÖ)', '10', '?DEBATTE=2&TS=1'),
                  nrTurn(
                    'Doris Bures, Zweite Präsidentin des Nationalrates',
                    '11',
                    '?DEBATTE=2&TS=2',
                  ),
                  nrTurn('Wolfgang Zanger (FPÖ)', '12', '?DEBATTE=2&TS=3'),
                  nrTurn('Ordnungsruf', '13', '?DEBATTE=2&TS=4'),
                  nrTurn('Wolfgang Zanger (FPÖ)', '14', '?DEBATTE=2&TS=5'),
                  nrTurn('Ruf zur Sache', '15', '?DEBATTE=2&TS=6'),
                  nrTurn('Wolfgang Zanger (FPÖ)', '16', '?DEBATTE=2&TS=7'),
                  nrTurn('Kai Jan Krainer (SPÖ)', '17', '?DEBATTE=2&TS=8'),
                  nrTurn(
                    'Unlisted Member (ÖVP) (zur Geschäftsbehandlung)',
                    '18',
                    '?DEBATTE=2&TS=9',
                  ),
                  nrTurn('Kai Jan Krainer (SPÖ)', '19', '?DEBATTE=2&TS=10'),
                ],
              },
              {
                text: 'Fortsetzung der Tagesordnung TOP 2-10',
                speeches: [
                  nrTurn('Eva Maria Holzleitner (SPÖ)', '20'),
                  nrTurn('Sitzungsunterbrechung', '21'),
                  nrTurn('Eva-Maria Holzleitner (SPÖ)', '22'),
                  nrTurn('Harald Stefan (FPÖ)', '23'),
                  nrTurn('Wortmeldung zur Geschäftsbehandlung', '24'),
                  nrTurn('Harald Stefan (FPÖ)', '25'),
                ],
              },
            ],
          },
        ],
      });
    }
    return Response.json({
      content: [
        record(brId),
        {
          past_debates: [
            debate(1, 1, 'TOP 1', [
              speaker(1, 'Christoph Steiner (F/T)', 3489),
              speaker(2, 'Marco Schreuder (G/W)', 3490),
              speaker(3, 'Christoph Steiner (F/T)', 3489),
              speaker(4, 'Elisabeth Lindner-Wolff, MSc (V/W)', 17876),
            ]),
          ],
        },
        {
          progress: [
            {
              text: 'TOP 1 Beratung',
              video: `${brVideo}?DEBATTE=1`,
              speeches: [
                brTurn(
                  'Christian Buchmann, Präsident des Bundesrates',
                  'A_-_00.html',
                  '?DEBATTE=1',
                ),
                brTurn('Otto Auer (ÖVP / Niederösterreich)', 'A_-_01.html'),
                brTurn('Christoph Steiner (FPÖ / Tirol)', 'A_-_02.html', '?DEBATTE=1&TS=1'),
                brTurn(
                  'Christian Buchmann, Präsident des Bundesrates',
                  'A_-_03.html',
                  '?DEBATTE=1&TS=2',
                ),
                brTurn('Christoph Steiner (FPÖ / Tirol)', 'A_-_04.html', '?DEBATTE=1&TS=3'),
                brTurn('Marco Schreuder (GRÜNE / Wien)', 'A_-_05.html', '?DEBATTE=1&TS=4'),
                brTurn('Christoph Steiner (FPÖ / Tirol)', 'A_-_06.html', '?DEBATTE=1&TS=5'),
                brTurn('Elisabeth Wolff (ÖVP / Wien)', 'A_-_07.html', '?DEBATTE=1&TS=6'),
                brTurn('Präsidium', 'A_-_08.html', '?DEBATTE=1&TS=7'),
                brTurn('Elisabeth Wolff (ÖVP / Wien)', 'A_-_09.html', '?DEBATTE=1&TS=8'),
              ],
            },
          ],
        },
      ],
    });
  });

  const nr = await runToolContract(getSitting, {
    chamber: 'NR',
    period: 'XXVI',
    number: 88,
    include_speakers: true,
  });
  expect(nr.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        id: '2:1',
        speakers: [
          {
            protocol_url: `${origin + nrDoc}/RN/10`,
            video_url: `${origin + nrVideo}?DEBATTE=2&TS=1`,
          },
          {
            protocol_url: `${origin + nrDoc}/RN/17`,
            video_url: `${origin + nrVideo}?DEBATTE=2&TS=8`,
          },
        ],
      },
      {
        id: '2:2',
        speakers: [
          { protocol_url: `${origin + nrDoc}/RN/20` },
          { protocol_url: `${origin + nrDoc}/RN/23` },
        ],
      },
    ],
  });
  expect(contentText(nr)).toContain('/RN/10');
  expect(contentText(nr)).toContain('/RN/17');
  expect(contentText(nr)).toContain('/RN/20');
  expect(contentText(nr)).toContain('/RN/23');
  expect(contentText(nr)).not.toMatch(/RN\/(?:12|14|16|19|22|25)/);

  const br = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 920,
    agenda_item: '1:1',
  });
  expect(br.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        id: '1:1',
        speakers: [
          { protocol_url: `${origin}/dokument/${brId}/A_-_02.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_05.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_06.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_07.html` },
        ],
      },
    ],
  });
  expect(contentText(br)).toContain('A_-_02.html');
  expect(contentText(br)).toContain('A_-_06.html');
  expect(contentText(br)).toContain('A_-_07.html');
  expect(contentText(br)).not.toMatch(/A_-_(?:01|04|09)\.html/);
});

it('never collapses genuine consecutive past_debates turns, distinct same-surname speakers, surname-only turns, non-interruption procedural turns, or uninterrupted repeats', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : Response.json({
          content: [
            record(modern),
            {
              past_debates: [
                // Genuine consecutive turns (tb + wm) by the same speaker in past_debates
                debate(1, 1, 'TOP 1', [
                  speaker(1, 'Mag. Muna Duzdar (S)', 60446, 'tb'),
                  speaker(2, 'Mag. Muna Duzdar (S)', 60446, 'wm'),
                ]),
                // Distinct speakers sharing a surname across a chair turn (plus interrupted first speaker)
                debate(2, 1, 'TOP 2', [
                  speaker(1, 'Mag. Michael Hammer (V)', 55227),
                  speaker(2, 'Mag. Lukas Hammer (G)', 65219),
                ]),
                // Surname-only turns around chair must not collapse (no given name)
                debate(3, 1, 'TOP 3', [speaker(1, 'Hammer (V)', 501)]),
                // Non-interruption procedural turn (Abstimmung) between identical names must not collapse
                debate(4, 1, 'TOP 4', [speaker(1, 'Ada Gruber (Y)', 502)]),
                // Uninterrupted consecutive repeat with no skipped turn must not collapse
                debate(5, 1, 'TOP 5', [speaker(1, 'Egon Pichler (Z)', 503)]),
              ],
            },
            {
              progress: [
                {
                  text: 'TOP 1 Beratung',
                  video: `${video}?DEBATTE=1`,
                  speeches: [
                    turn('Muna Duzdar (SPÖ)', '10', '?DEBATTE=1&TS=1'),
                    turn(
                      'Doris Bures, Zweite Präsidentin des Nationalrates',
                      '11',
                      '?DEBATTE=1&TS=2',
                    ),
                    turn('Muna Duzdar (SPÖ)', '12', '?DEBATTE=1&TS=3'),
                  ],
                },
                {
                  text: 'TOP 2 Beratung',
                  video: `${video}?DEBATTE=2`,
                  speeches: [
                    turn('Michael Hammer (ÖVP)', '20', '?DEBATTE=2&TS=1'),
                    turn('Präsidium', '21', '?DEBATTE=2&TS=2'),
                    turn('Michael Hammer (ÖVP)', '22', '?DEBATTE=2&TS=3'),
                    turn('Präsidium', '23', '?DEBATTE=2&TS=4'),
                    turn('Lukas Hammer (GRÜNE)', '24', '?DEBATTE=2&TS=5'),
                  ],
                },
                {
                  text: 'TOP 3 Beratung',
                  video: `${video}?DEBATTE=3`,
                  speeches: [
                    turn('Hammer (ÖVP)', '30', '?DEBATTE=3&TS=1'),
                    turn('Präsidium', '31', '?DEBATTE=3&TS=2'),
                    turn('Hammer (ÖVP)', '32', '?DEBATTE=3&TS=3'),
                  ],
                },
                {
                  text: 'TOP 4 Beratung',
                  video: `${video}?DEBATTE=4`,
                  speeches: [
                    turn('Ada Gruber (Y)', '40', '?DEBATTE=4&TS=1'),
                    turn('Abstimmung', '41', '?DEBATTE=4&TS=2'),
                    turn('Ada Gruber (Y)', '42', '?DEBATTE=4&TS=3'),
                  ],
                },
                {
                  text: 'TOP 5 Beratung',
                  video: `${video}?DEBATTE=5`,
                  speeches: [
                    turn('Egon Pichler (Z)', '50', '?DEBATTE=5&TS=1'),
                    turn('Egon Pichler (Z)', '51', '?DEBATTE=5&TS=2'),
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
    notices: [
      'Some speech links could not be matched in agenda item 3:1.',
      'Some speech links could not be matched in agenda item 4:1.',
      'Some speech links could not be matched in agenda item 5:1.',
    ],
    agenda: [
      {
        id: '1:1',
        speakers: [
          { protocol_url: `${origin + document}/RN/10` },
          { protocol_url: `${origin + document}/RN/12` },
        ],
      },
      {
        id: '2:1',
        speakers: [
          { protocol_url: `${origin + document}/RN/20` },
          { protocol_url: `${origin + document}/RN/24` },
        ],
      },
      { id: '3:1', speakers: [{ protocol_url: `${origin + document}/RN/30` }] },
      { id: '4:1', speakers: [{ protocol_url: `${origin + document}/RN/40` }] },
      { id: '5:1', speakers: [{ protocol_url: `${origin + document}/RN/50` }] },
    ],
  });
  expect(contentText(result)).toContain('/RN/12');
  expect(contentText(result)).toContain('/RN/24');
  expect(contentText(result)).not.toContain('/RN/22');
});

it('scopes consecutive-speaker and in-debate checks by full identity and keeps rapporteur turns distinct from floor turns', async () => {
  const brId = 'BR/BRSITZ/959';
  const brVideo = `/aktuelles/mediathek/${brId}`;
  const brTurn = (texta: string, file: string, query: string) => ({
    texta,
    video: `${brVideo}${query}`,
    protocol: {
      data: {
        links: [{ documents: [{ link: `/dokument/${brId}/${file}`, type: 'HTML' }] }],
      },
    },
  });
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === `/gegenstand/${brId}`)
      return Response.json({
        content: [
          {
            ...record(brId),
            inr: 959,
            ityp: 'BRSITZ',
            gp_code: 'BR',
            nr_gp_code: 'XXVII',
            zitation: '959/BRSITZ',
          },
          {
            past_debates: [
              debate(19, 1, 'TOP 19', [
                speaker(1, 'Claudia Hauschildt-Buschberger (G/O)', 70001),
                speaker(2, 'Markus Leinfellner (F/St)', 70002),
              ]),
            ],
          },
          {
            progress: [
              {
                text: 'TOP 19 Beratung',
                video: `${brVideo}?DEBATTE=19`,
                speeches: [
                  brTurn(
                    'Berichterstatterin Claudia Hauschildt-Buschberger',
                    'A_-_70.html',
                    '?DEBATTE=19&TS=1',
                  ),
                  brTurn(
                    'Günther Novak, Vizepräsident des Bundesrates',
                    'A_-_71.html',
                    '?DEBATTE=19&TS=2',
                  ),
                  brTurn(
                    'Claudia Hauschildt-Buschberger (GRÜNE / Oberösterreich)',
                    'A_-_72.html',
                    '?DEBATTE=19&TS=3',
                  ),
                  brTurn(
                    'Markus Leinfellner (FPÖ / Steiermark)',
                    'A_-_73.html',
                    '?DEBATTE=19&TS=4',
                  ),
                ],
              },
            ],
          },
        ],
      });
    return Response.json({
      content: [
        record(modern),
        {
          past_debates: [
            // Another speaker sharing a surname has consecutive turns; Michael Hammer does not.
            debate(6, 1, 'TOP 6', [
              speaker(1, 'Mag. Michael Hammer (V)', 55227),
              speaker(2, 'Mag. Lukas Hammer (G)', 65219, 'tb'),
              speaker(3, 'Mag. Lukas Hammer (G)', 65219, 'wm'),
            ]),
            // Unlisted Michael Hammer must not satisfy in-debate via Lukas Hammer's surname.
            debate(7, 1, 'TOP 7', [
              speaker(1, 'Mag. Lukas Hammer (G)', 65219),
              speaker(2, 'Ada Gruber (Y)', 502),
            ]),
          ],
        },
        {
          progress: [
            {
              text: 'TOP 6 Beratung',
              video: `${video}?DEBATTE=6`,
              speeches: [
                turn('Michael Hammer (ÖVP)', '60', '?DEBATTE=6&TS=1'),
                turn('Präsidium', '61', '?DEBATTE=6&TS=2'),
                turn('Michael Hammer (ÖVP)', '62', '?DEBATTE=6&TS=3'),
                turn('Lukas Hammer (GRÜNE)', '63', '?DEBATTE=6&TS=4'),
                turn('Lukas Hammer (GRÜNE)', '64', '?DEBATTE=6&TS=5'),
              ],
            },
            {
              text: 'TOP 7 Beratung',
              video: `${video}?DEBATTE=7`,
              speeches: [
                turn('Michael Hammer (ÖVP)', '70', '?DEBATTE=7&TS=1'),
                turn('Präsidium', '71', '?DEBATTE=7&TS=2'),
                turn('Michael Hammer (ÖVP)', '72', '?DEBATTE=7&TS=3'),
                turn('Ada Gruber (Y)', '73', '?DEBATTE=7&TS=4'),
              ],
            },
          ],
        },
      ],
    });
  });

  const nr = await runToolContract(getSitting, {
    url: `/gegenstand/${modern}`,
    include_speakers: true,
  });
  expect(nr.structuredContent).toMatchObject({
    notices: ['Some speech links could not be matched in agenda item 7:1.'],
    agenda: [
      {
        id: '6:1',
        speakers: [
          { protocol_url: `${origin + document}/RN/60` },
          { protocol_url: `${origin + document}/RN/63` },
          { protocol_url: `${origin + document}/RN/64` },
        ],
      },
      {
        id: '7:1',
        speakers: [{ protocol_url: `${origin + document}/RN/70` }, { protocol_url: null }],
      },
    ],
  });
  expect(contentText(nr)).toContain('/RN/60');
  expect(contentText(nr)).toContain('/RN/63');
  expect(contentText(nr)).toContain('/RN/64');
  expect(contentText(nr)).not.toContain('/RN/62');

  const br = await runToolContract(getSitting, {
    chamber: 'BR',
    number: 959,
    agenda_item: '19:1',
  });
  expect(br.structuredContent).toMatchObject({
    notices: [],
    agenda: [
      {
        id: '19:1',
        speakers: [
          { protocol_url: `${origin}/dokument/${brId}/A_-_72.html` },
          { protocol_url: `${origin}/dokument/${brId}/A_-_73.html` },
        ],
      },
    ],
  });
  expect(contentText(br)).toContain('A_-_72.html');
  expect(contentText(br)).toContain('A_-_73.html');
  expect(contentText(br)).not.toContain('A_-_70.html');
});

it('parses and matches speaker labels across upstream title, HTML, parenthetical, and boundary shapes', () => {
  for (const [input, expected] of [
    ['', { surname: '', given: [] }],
    ['   ', { surname: '', given: [] }],
    ['(ÖVP)', { surname: '', given: [] }],
    ['Egger', { surname: 'egger', given: [] }],
    ['David Egger (S/S)', { surname: 'egger', given: ['david'] }],
    ['David Egger-Kranzinger (SPÖ / Salzburg)', { surname: 'egger-kranzinger', given: ['david'] }],
    ['Elisabeth Lindner-Wolff, MSc (V/W)', { surname: 'lindner-wolff', given: ['elisabeth'] }],
    ['Bundesrätin Heike Eder, BSc MBA (ÖVP, Vorarlberg)', { surname: 'eder', given: ['heike'] }],
    ['Claudia Gamon, MSc (WU) (N)', { surname: 'gamon', given: ['claudia'] }],
    ['Ada Gruber (ÖVP), Bundesministerin', { surname: 'gruber', given: ['ada'] }],
    ['Mag.<sup>a</sup> Claudia Arpa (S/K)', { surname: 'arpa', given: ['claudia'] }],
    [
      'Mag.<sup>a</sup> Dr.<sup>in</sup> Petra Oberrauner (S)',
      { surname: 'oberrauner', given: ['petra'] },
    ],
    ['MMst. Mag. (FH) Maria Neumann (V)', { surname: 'neumann', given: ['maria'] }],
    ['Dipl.-Ing. (FH) Martha Bißmann (A)', { surname: 'bissmann', given: ['martha'] }],
    ['VK Dr. Dr. h.c. Clemens Jabloner (A)', { surname: 'jabloner', given: ['clemens'] }],
    ['Eva-Maria Holzleitner, BSc (S)', { surname: 'holzleitner', given: ['eva', 'maria'] }],
    ['Eva Maria Holzleitner (SPÖ)', { surname: 'holzleitner', given: ['eva', 'maria'] }],
    ['Berichterstatter Sandro Beer', { surname: 'beer', given: ['sandro'] }],
    ['Berichterstatterin Verena Schweiger', { surname: 'schweiger', given: ['verena'] }],
    ['Abgeordneter Max Mustermann (ÖVP)', { surname: 'mustermann', given: ['max'] }],
    ['Abgeordnete Anna Mustermann (SPÖ)', { surname: 'mustermann', given: ['anna'] }],
    ['Ernst Gödl (ÖVP) (zur Geschäftsbehandlung)', { surname: 'godl', given: ['ernst'] }],
    ['Olga Voglauer (Grüne) (fortsetzend)', { surname: 'voglauer', given: ['olga'] }],
  ] as const) {
    expect(parseSpeakerName(input), input).toEqual(expected);
  }

  // Positive pairs
  for (const [a, b] of [
    ['David Egger (S/S)', 'David Egger-Kranzinger (SPÖ / Salzburg)'],
    ['Elisabeth Lindner-Wolff, MSc (V/W)', 'Elisabeth Wolff (ÖVP, Wien)'],
    ['MMst. Mag. (FH) Maria Neumann (V)', 'Mag. Maria Smodics-Neumann (V)'],
    ['Eva-Maria Holzleitner, BSc (S)', 'Eva Maria Holzleitner-Neu (SPÖ)'],
    ['Mag.<sup>a</sup> Claudia Arpa (S/K)', 'Claudia Arpa-Test (SPÖ, Kärnten)'],
    ['Egger', 'Egger'],
  ] as const) {
    expect(matchesSpeaker(a, b), `${a} <-> ${b}`).toBe(true);
    expect(matchesSpeaker(b, a), `${b} <-> ${a}`).toBe(true);
  }

  // Negative pairs
  for (const [a, b] of [
    ['', ''],
    ['(ÖVP)', '(SPÖ)'],
    ['Ada Grün', 'Ada Roth'],
    ['Marlies Steiner-Wieser (F/S)', 'Marlies Doppler (FPÖ / Salzburg)'],
    ['MMst. Mag. (FH) Maria Neumann (V)', 'Irene Neumann-Hartberger (ÖVP)'],
    ['David Egger (S/S)', 'Egger-Kranzinger (SPÖ / Salzburg)'],
    ['Egger', 'Egger-Kranzinger'],
    ['Hans-Peter Müller-Meier', 'Hans-Peter Meier-Schulz'],
    ['David -Egger', 'David Egger-Kranzinger'],
  ] as const) {
    expect(matchesSpeaker(a, b), `${a} != ${b}`).toBe(false);
    expect(matchesSpeaker(b, a), `${b} != ${a}`).toBe(false);
  }
});

it('keeps parseSpeakerName strictly linear in CPU time across a 64x span', { timeout: 0 }, () => {
  const minCpuUs = (input: string, iterations: number, trials = 5) => {
    let best = Number.POSITIVE_INFINITY;
    for (let trial = 0; trial < trials; trial++) {
      const start = process.threadCpuUsage();
      for (let i = 0; i < iterations; i++) parseSpeakerName(input);
      const delta = process.threadCpuUsage(start);
      const total = delta.user + delta.system;
      if (total < best) best = total;
    }
    return best;
  };
  const baseChars = 5_000;
  const factors = [2, 4, 8, 16, 32, 64] as const;
  const shapes: Array<{ name: string; build: (chars: number) => string }> = [
    { name: 'repeated unclosed (', build: (chars) => '('.repeat(chars) },
    {
      name: 'repeated () before non-paren tail',
      build: (chars) => `${'() '.repeat(Math.floor(chars / 3))}x`,
    },
    { name: 'repeated unclosed <', build: (chars) => '<'.repeat(chars) },
    { name: 'repeated < before closing >', build: (chars) => `${'<'.repeat(chars - 1)}>` },
    { name: 'repeated HTML tags', build: (chars) => '<a>'.repeat(Math.floor(chars / 3)) },
    {
      name: 'repeated dots hyphens spaces',
      build: (chars) => '. - '.repeat(Math.floor(chars / 4)),
    },
    {
      name: 'long line ending in \\ny',
      build: (chars) => `${'§1 x'.repeat(Math.floor(chars / 4))}\ny`,
    },
    { name: 'repeated crlf whitespace', build: (chars) => '  \r\n'.repeat(Math.floor(chars / 4)) },
  ];

  for (const { name, build } of shapes) {
    const baseInput = build(baseChars);
    // Warm up JIT on base and scaled shapes before measuring.
    minCpuUs(baseInput, 8, 2);
    minCpuUs(build(baseChars * 4), 2, 2);

    for (const factor of factors) {
      const scaledInput = build(baseChars * factor);
      const baseReps = 32;
      const scaledReps = Math.max(1, Math.floor(baseReps / factor));
      // Re-time baseline beside each larger size to cancel CPU frequency drift.
      const basePerCall = Math.max(minCpuUs(baseInput, baseReps) / baseReps, 1);
      const scaledPerCall = minCpuUs(scaledInput, scaledReps) / scaledReps;
      // Quadratic scaling reaches ~factor^2 (4096x at 64x); linear stays well under 8*factor.
      expect(scaledPerCall, `${name} at ${factor}x (${scaledInput.length} chars)`).toBeLessThan(
        basePerCall * factor * 8 + 2000,
      );
    }
  }
});
