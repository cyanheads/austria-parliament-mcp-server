/** @fileoverview Person, biography and nested speech index contracts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { getMember } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { contentText, filterEnvelope, origin, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

it('projects licensed person fields and orders speeches by recorded position across pages', async () => {
  const sitting = '<a href="/sitzung/XXVIII/NRSITZ/8">8. Sitzung</a>';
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
          protocol_url: `${origin + protocol}#RN/95`,
        },
      ],
    },
  });
  expect(contentText(first)).toContain('Redakteurin');
  expect(contentText(first)).toContain('Budgetdebatte');
  expect(contentText(first)).toContain('#RN/95>)');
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
    speeches: { count: 4, items: [], limit: 100, next_page: null },
  });
  expect(contentText(tail)).toContain('clamped to 100');
  expect(request).toHaveBeenCalledTimes(3);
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
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_filter' } },
  });
  expect(contentText(invalid)).toContain('omit page and limit');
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
