/** @fileoverview Copyable citations shared by the item index and history. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { getItem } from '@/mcp-server/tools/definitions/get-item.tool.js';
import { searchItems } from '@/mcp-server/tools/definitions/search-items.tool.js';
import { contentText, filterEnvelope, origin, robots, stubParliament } from '../source/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

const citation = '735 und Zu 735 d.B.';
const path = '/gegenstand/XXVIII/I/735';

it('preserves the composite government-bill citation in filter 101', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe('/Filter/api/filter/data/101');
    return Response.json(
      filterEnvelope(
        ['HIS_URL', 'ZITATION', 'NRBR', 'GP_CODE', 'VHG', 'DOKTYP', 'WENTRY_ID'],
        [[path, citation, 'NR', 'XXVIII', 'RV', 'RV', 17001]],
      ),
    );
  });
  const result = await runToolContract(searchItems, { type: 'government_bill', limit: 100 });
  expect(result.structuredContent).toMatchObject({
    count: 1,
    items: [{ id: 'XXVIII/I/735', citation, url: origin + path }],
  });
  expect(contentText(result)).toContain(citation);
});

it('opens a bill by its published composite citation or base citation', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(path);
    return Response.json({
      pagetype: 'geschichtsseite',
      content: { gp_code: 'XXVIII', ityp: 'I', inr: 735, doktyp: 'RV', zitation: citation },
    });
  });
  for (const selector of [citation, '735 d.B.']) {
    const result = await runToolContract(getItem, { citation: selector, period: 28 });
    expect(result.structuredContent).toMatchObject({
      found: true,
      id: 'XXVIII/I/735',
      citation,
      url: origin + path,
    });
    expect(contentText(result)).toContain(citation);
  }
});

it('keeps the composite citation when opening a bill by a BlgNR alias', async () => {
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(path);
    return Response.json({
      pagetype: 'geschichtsseite',
      content: { gp_code: 'XXVIII', ityp: 'I', inr: 735, doktyp: 'RV', zitation: citation },
    });
  });
  const result = await runToolContract(getItem, { citation: 'ErläutRV 735 BlgNR (28. GP)' });
  expect(result.structuredContent).toMatchObject({ id: 'XXVIII/I/735', citation });
  expect(contentText(result)).toContain(citation);
});

it.each([
  ['XXVIII/URH2/1', 'URH2', '1/URH2', '1/URH2', 'ANTR'],
  ['XXIV/I/2161', 'RV', '2161 und Zu 2161 d.B', '2161 d.B.', 'RV'],
  ['XXII/I/782', 'AUB', '782 d.B. und Zu 782 d.B. [1 u. 2]', '782 d.B.', 'AUB'],
  ['XIX/A/242', 'A(E)', '242/A(E) und zu 242/A(E)', '242/A(E)', 'ANTR'],
  ['BR/I-BR/7790', 'AUB-BR', '7790/BR und Zu 7790/BR d.B.', '7790/BR d.B.', 'AUB-BR'],
])('preserves the published citation for %s', async (id, doktyp, published, primary, vhg) => {
  const [gp, ityp, inr] = id.split('/');
  const chamber = gp === 'BR' ? 'BR' : 'NR';
  const period = gp === 'BR' ? 'XXVIII' : gp;
  const url = `/gegenstand/${id}`;
  stubParliament((request) => {
    if (request.pathname === '/robots.txt') return robots();
    if (request.pathname === '/Filter/api/filter/data/101') {
      return Response.json(
        filterEnvelope(
          ['HIS_URL', 'ZITATION', 'NRBR', 'GP_CODE', 'VHG', 'DOKTYP', 'WENTRY_ID', 'PFAD'],
          [[url, published, chamber, period, vhg, doktyp, 1, 'Testtitel']],
        ),
      );
    }
    expect(request.pathname).toBe(url);
    return Response.json({
      pagetype: 'geschichtsseite',
      content: { gp_code: gp, ityp, inr: Number(inr), doktyp, zitation: published },
    });
  });
  const search = await runToolContract(searchItems, {
    chamber,
    period,
    title_contains: 'Testtitel',
  });
  expect(search.structuredContent).toMatchObject({
    count: 1,
    items: [{ id, citation: published }],
  });
  expect(contentText(search).replace(/\\([[\]])/g, '$1')).toContain(published);
  for (const citation of [published, primary]) {
    const selector = gp === 'BR' ? { citation } : { citation, period };
    const result = await runToolContract(getItem, selector);
    expect(result.structuredContent).toMatchObject({ found: true, id, citation: published });
    expect(contentText(result).replace(/\\([[\]])/g, '$1')).toContain(published);
  }
});

it.each(['2161 und Zu 2162 d.B.', '100 d.B. und Zu 100 d.B. [arbitrary text]'])(
  'rejects malformed composite citation %s before fetching',
  async (citation) => {
    const request = stubParliament(() => {
      throw new Error('Unexpected request');
    });
    const result = await runToolContract(getItem, { citation, period: 'XXVIII' });
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_identifier' } },
    });
    expect(contentText(result)).toContain('Supply one item ID');
    expect(request).not.toHaveBeenCalled();
  },
);
