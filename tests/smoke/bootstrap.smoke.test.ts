/**
 * @fileoverview STDIO handshake coverage for the server entry point.
 * @module tests/smoke/bootstrap.smoke.test
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('advertises the server identity over STDIO', async () => {
  const signal = AbortSignal.timeout(4_000);
  const entry = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
  const child = spawn('bun', [entry], {
    env: { ...process.env, MCP_TRANSPORT_TYPE: 'stdio', MCP_AUTH_MODE: 'none' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const output = createInterface({ input: child.stdout });
  try {
    const reply = once(output, 'line', { signal });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'smoke-test', version: '1' },
        },
      })}\n`,
    );
    const [line] = await reply;
    expect(JSON.parse(line)).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: {
        serverInfo: {
          name: 'austria-parliament-mcp-server',
          title: 'austria-parliament-mcp-server',
          description:
            'Trace Austrian bills, club votes and debates, read plenary records, and look up members via MCP. STDIO or Streamable HTTP.',
        },
      },
    });
    const exit = once(child, 'exit', { signal });
    child.stdin.end();
    await expect(exit).resolves.toEqual([0, null]);
  } finally {
    output.close();
    if (child.exitCode === null) child.kill();
  }
});
