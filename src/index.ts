#!/usr/bin/env node
/**
 * @fileoverview austria-parliament-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';

await createApp({
  name: 'austria-parliament-mcp-server',
  title: 'austria-parliament-mcp-server',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
});
