/**
 * @fileoverview STDIO identity, discovery, and tool-call coverage for the server entry point.
 * @module tests/smoke/bootstrap.smoke.test
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { expect, it } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };

it('advertises the server and serves reference calls over STDIO', async () => {
  const signal = AbortSignal.timeout(4_000);
  const entry = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
  const child = spawn('bun', [entry], {
    env: { ...process.env, MCP_TRANSPORT_TYPE: 'stdio', MCP_AUTH_MODE: 'none' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const output = createInterface({ input: child.stdout });
  const send = (message: { method: string; id?: number; params?: object }) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };
  const request = async (id: number, method: string, params?: object) => {
    const reply = once(output, 'line', { signal });
    send({ id, method, ...(params && { params }) });
    const [line] = await reply;
    const response = JSON.parse(line);
    expect(response).toMatchObject({ jsonrpc: '2.0', id });
    return response.result;
  };
  try {
    const initialized = await request(1, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'smoke-test', version: '1' },
    });
    expect(initialized).toMatchObject({
      serverInfo: {
        name: 'austria-parliament-mcp-server',
        title: 'austria-parliament-mcp-server',
        version: pkg.version,
        description:
          'Trace Austrian bills, club votes and debates, read plenary records, and look up members via MCP. STDIO or Streamable HTTP.',
      },
    });
    send({ method: 'notifications/initialized' });

    const discovery = await request(2, 'tools/list');
    expect(discovery.tools).toHaveLength(8);
    expect(discovery.tools).toEqual(
      expect.arrayContaining(
        [
          'atparl_get_document',
          'atparl_get_item',
          'atparl_get_member',
          'atparl_get_sitting',
          'atparl_list_reference',
          'atparl_search_items',
          'atparl_search_members',
          'atparl_search_sittings',
        ].map((name) => expect.objectContaining({ name })),
      ),
    );

    const reference = await request(3, 'tools/call', {
      name: 'atparl_list_reference',
      arguments: { topic: 'item_types' },
    });
    expect(reference.structuredContent).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({
          code: 'A(E)-BR',
          family: 'motion',
          chamber: 'BR',
          path_type: 'A-BR',
          citation_suffix: 'A(E)-BR',
        }),
        expect.objectContaining({
          code: 'BSI',
          label: 'Beschluss Immunität',
          family: 'resolution',
          chamber: 'NR',
          path_type: 'BS',
        }),
        expect.objectContaining({ code: 'ME', family: 'reference_only', path_type: 'ME' }),
      ]),
    });
    for (const identifier of ['A(E)-BR', 'A-BR', 'Beschluss Immunität', 'reference_only']) {
      expect(reference.content).toContainEqual(
        expect.objectContaining({ type: 'text', text: expect.stringContaining(identifier) }),
      );
    }

    const invalid = await request(4, 'tools/call', {
      name: 'atparl_list_reference',
      arguments: { topic: 'periods', chamber: 'BR' },
    });
    const hint = 'Select clubs or committees to use a period or chamber filter.';
    expect(invalid).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: { reason: 'invalid_filter', recovery: { hint } },
        },
      },
      content: expect.arrayContaining([
        expect.objectContaining({ type: 'text', text: expect.stringContaining(hint) }),
      ]),
    });

    const exit = once(child, 'exit', { signal });
    child.stdin.end();
    await expect(exit).resolves.toEqual([0, null]);
  } finally {
    output.close();
    if (child.exitCode === null) child.kill();
  }
});
