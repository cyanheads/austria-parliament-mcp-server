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
