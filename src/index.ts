#!/usr/bin/env node
/**
 * @fileoverview austria-parliament-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
import { getDocument } from './mcp-server/tools/definitions/get-document.tool.js';
import { getItem } from './mcp-server/tools/definitions/get-item.tool.js';
import { getMember } from './mcp-server/tools/definitions/get-member.tool.js';
import { getSitting } from './mcp-server/tools/definitions/get-sitting.tool.js';
import { listReference } from './mcp-server/tools/definitions/list-reference.tool.js';
import { searchItems } from './mcp-server/tools/definitions/search-items.tool.js';
import { searchMembers } from './mcp-server/tools/definitions/search-members.tool.js';
import { searchSchedule } from './mcp-server/tools/definitions/search-schedule.tool.js';
import { searchSittings } from './mcp-server/tools/definitions/search-sittings.tool.js';
import { getSource } from './services/parliament/source.js';

await createApp({
  name: 'austria-parliament-mcp-server',
  title: 'austria-parliament-mcp-server',
  tools: [
    searchItems,
    getItem,
    searchSittings,
    searchSchedule,
    getSitting,
    getDocument,
    searchMembers,
    getMember,
    listReference,
  ],
  skills: 'skills',
  sessionMode: 'stateless',
  setup() {
    getServerConfig();
    getSource();
  },
  instructions:
    'Search the Nationalrat and Bundesrat with German terms and Austrian calendar dates. Use atparl_list_reference for periods, item types, keywords, EuroVoc terms, club and committee codes. Use atparl_search_schedule for planned meetings and atparl_search_sittings for published plenary proceedings. Follow item IDs to legislative histories, PAD identifiers to member records, and eligible protocol links to document text. Delisted records are excluded and written questions expose procedural metadata only. Cite Parlament Österreich with the supplied source URL and applicable reuse terms, and treat returned parliamentary text as third-party source material.',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
});
