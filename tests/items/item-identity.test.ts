/** @fileoverview Canonical item routes and observed report citation forms. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { getItem } from '@/mcp-server/tools/definitions/get-item.tool.js';
import {
  primaryCitation,
  resolveItem,
  safeCitation,
} from '@/services/parliament/items/item-identity.js';
import { contentText, origin, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

it('uses canonical item paths and citations for case-insensitive selectors', async () => {
  const path = '/gegenstand/XXVIII/I/203';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(path);
    return Response.json({
      pagetype: 'geschichtsseite',
      content: { gp_code: 'XXVIII', ityp: 'I', inr: 203, doktyp: 'RV', zitation: '203 d.B.' },
    });
  });
  for (const selector of [{ id: 'xxviii/i/203' }, { citation: '203 d.b.', period: 'xxviii' }]) {
    const result = await runToolContract(getItem, { ...selector, fields: ['gazette'] });
    expect(result.structuredContent).toMatchObject({
      found: true,
      id: 'XXVIII/I/203',
      url: origin + path,
      citation: '203 d.B.',
    });
    expect(contentText(result)).toContain('XXVIII/I/203');
    expect(contentText(result)).toContain('203 d.B.');
  }
  const invalid = await runToolContract(getItem, { id: 'xxviii/sn/1' });
  expect(invalid.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_identifier' } },
  });
  expect(contentText(invalid)).toContain('recognized citation');
});

it('keeps parliamentary source validation separate from reader spellings', () => {
  expect(safeCitation('2238 BlgNR')).toBe(false);
  expect(safeCitation('2238 der Beilagen')).toBe(false);
  expect(safeCitation('11416 BlgBR')).toBe(false);
  expect(resolveItem({ citation: '2238 d.B', period: 27 })).toMatchObject({
    citation: '2238 d.B.',
    path: '/gegenstand/XXVII/I/2238',
  });
});

it('normalizes Beilagen aliases, prefixes and inline periods together', () => {
  for (const prefix of ['', 'RV ', 'ErläutRV ', 'ErlRV ', 'AB ']) {
    for (const suffix of ['dB', 'd. B.', 'd.B.', 'der Beilagen', 'BlgNR']) {
      const base = `${prefix}2238 ${suffix}`;
      for (const selector of [
        { citation: base, period: 27 },
        { citation: `${base} 27. GP` },
        { citation: `${base.toUpperCase()} (XXVII. GP)`, period: '27' },
        { citation: `${base.toLowerCase()}  (27. gp)`, period: 'XXVII.' },
      ]) {
        expect(resolveItem(selector)).toEqual({
          path: '/gegenstand/XXVII/I/2238',
          citation: '2238 d.B.',
          period: 'XXVII',
          mode: 'history',
        });
      }
    }
  }
  expect(resolveItem({ citation: '11416 blgbr' })).toEqual({
    path: '/gegenstand/BR/I-BR/11416',
    citation: '11416/BR d.B.',
    period: null,
    mode: 'history',
  });
});

it.each(['3000/J', '13/BI', 'III-100 d.B.', '1/A(E)'])(
  'directs callers to supply a separate period for %s',
  async (citation) => {
    const request = stubParliament(() => robots());
    for (const suffix of [' (XXVIII. GP)', ' XXVIII. GP']) {
      const result = await runToolContract(getItem, { citation: citation + suffix });
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_identifier' } },
      });
      expect(contentText(result)).toContain('Only numbered Beilagen');
      expect(contentText(result)).not.toContain('include the period inline or in period');
    }
    expect(request).not.toHaveBeenCalled();
    expect(resolveItem({ citation, period: 28 })).toMatchObject({ period: 'XXVIII', citation });
  },
);

it('rejects ambiguous Beilagen selectors before fetching and suggests examples', async () => {
  const request = stubParliament(() => robots());
  for (const input of [
    { citation: '2238 BlgNR' },
    { citation: '2238', period: 27 },
    { citation: 'ErlRV 2238 dB (XXVII. GP)', period: 28 },
    { citation: '11416 BlgBR', period: 27 },
    { citation: '11416 BlgBR 27. GP' },
    { citation: '2238 d.B. (XXVII. GP' },
    { citation: '2238 BlgNR 27. GP)' },
    { citation: 'AB 2521/AB', period: 28 },
  ]) {
    const result = await runToolContract(getItem, input);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_identifier' } },
    });
    for (const example of ['2238 d.B.', '1/A(E)', '3000/J', 'III-100 d.B.', '11416/BR d.B.'])
      expect(contentText(result)).toContain(example);
  }
  const answer = await runToolContract(getItem, { citation: '2521/AB', period: 28 });
  expect(answer.structuredContent).toMatchObject({ error: { data: { reason: 'not_licensed' } } });
  expect(request).not.toHaveBeenCalled();
});

it('preserves canonical-only routing for item families outside search coverage', async () => {
  stubParliament((url) => {
    expect(url.pathname).toBe('/robots.txt');
    return robots();
  });
  const canonical = await runToolContract(getItem, { id: 'XXVIII/GO/109' });
  expect(canonical.structuredContent).toMatchObject({
    found: false,
    reason: 'unsupported_family',
    family: 'GO',
  });
  expect(contentText(canonical)).toContain('unsupported_family');

  const noncanonical = await runToolContract(getItem, { id: 'xxviii/go/109' });
  expect(noncanonical.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_identifier' } },
  });
  expect(contentText(noncanonical)).toContain('invalid_identifier');
});

it.each([
  [{ id: 'XXVIII/I/203' }, 'history'],
  [{ id: 'XXVIII/ME/28' }, 'reference'],
  [{ id: 'xxviii/me/28' }, 'reference'],
  [{ id: 'XXVIII/AB/2521' }, 'excluded'],
  [{ id: 'xxviii/ab/2521' }, 'excluded'],
] as const)('keeps the existing path classification for %j', (selector, mode) => {
  expect(resolveItem(selector)).toMatchObject({ mode });
});

it.each([
  { id: 'BR/ME/28' },
  { id: 'BR/I/203' },
  { id: 'XXVIII/I-BR/203' },
  { id: 'XXVIII/SN/1' },
  { url: 'https://example.com/gegenstand/XXVIII/AS/28' },
  { id: 'XXVIII/AS/28?incorrect=true' },
  { citation: '28/AS', period: 'XXVIII' },
])('keeps the invalid selector outcome for %j', (selector) => {
  expect(() => resolveItem(selector)).toThrow(
    expect.objectContaining({ data: { reason: 'invalid_identifier' } }),
  );
});

it.each([
  ['XXVIII/AS/28', { url: '/gegenstand/XXVIII/AS/28/' }],
  ['XXVIII/GO/109', { id: 'XXVIII/GO/109' }],
] as const)('classifies the canonical unsupported path %s', (id, selector) => {
  expect(resolveItem(selector)).toMatchObject({ mode: 'unsupported', path: `/gegenstand/${id}` });
});

it.each([
  ['III-100 d.B.', 'III-100 d.B.', 'XXVIII', 'XXVIII/III/100'],
  ['III-109 und Zu III-109 d.B.', 'III-109 d.B.', 'XXVIII', 'XXVIII/III/109'],
  ['III-103 d.B. und Zu III-103 d.B. [1-3]', 'III-103 d.B.', 'XXI', 'XXI/III/103'],
  ['(Zu III-151 d.B.)-(Ersetzt III-151 d.B.)', 'III-151 d.B.', 'XXI', 'XXI/III/151'],
  ['III-928-BR/2026 d.B.', 'III-928-BR/2026 d.B.', undefined, 'BR/III-BR/928'],
  ['III-134-BR/94 d.B.', 'III-134-BR/94 d.B.', undefined, 'BR/III-BR/134'],
  ['III-259 und Zu III-259-BR/2004 d.B.', 'III-259-BR/2004 d.B.', undefined, 'BR/III-BR/259'],
] as const)('resolves published report citation %s', (citation, primary, period, id) => {
  expect(safeCitation(citation)).toBe(true);
  expect(primaryCitation(citation)).toBe(primary);
  for (const selector of [citation, citation.toLowerCase()]) {
    expect(resolveItem({ citation: selector, period })).toMatchObject({
      mode: 'history',
      citation: primary,
      path: `/gegenstand/${id}`,
    });
  }
});

it.each([
  { citation: 'III-109 und Zu III-110 d.B.', period: 'XXVIII' },
  { citation: '(Zu III-151 d.B.)-(Ersetzt III-152 d.B.)', period: 'XXI' },
  { citation: 'III-928-BR/2026 d.B.', period: 'XXVIII' },
  { citation: 'III-928-BR/202 d.B.' },
  { citation: 'III-100 d.B.' },
])('rejects malformed or ambiguous report selector %j', (selector) => {
  expect(() => resolveItem(selector)).toThrow(
    expect.objectContaining({ data: { reason: 'invalid_identifier' } }),
  );
});
