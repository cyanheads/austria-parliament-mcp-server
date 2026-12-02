/** @fileoverview Run committee output against synthetic Vienna dates in an isolated process. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { listReference } from '../../src/mcp-server/tools/definitions/list-reference.tool.js';

let lastSync = '2026-01-17 00:00:00';
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.href === 'https://www.parlament.gv.at/robots.txt') {
    return new Response('User-agent: *');
  }
  if (url.href === 'https://www.parlament.gv.at/Filter/api/filter/data/2008?js=eval&showAll=true') {
    return Response.json({ header: [], count: 0, pages: 0, rows: [], lastSync });
  }
  throw new Error('Unexpected fixture request');
};

const winter = await runToolContract(listReference, {
  topic: 'committees',
  period: 27,
  chamber: 'NR',
});
lastSync = '2026-06-17 00:00:00';
const summer = await runToolContract(listReference, {
  topic: 'committees',
  period: 28,
  chamber: 'NR',
});
process.stdout.write(
  JSON.stringify({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone, winter, summer }),
);
