/** @fileoverview Shared assertion helper for strict ATPARL_CLAMP_LIMITS=false pre-network rejections. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, vi } from 'vitest';
import { contentText, stubParliament } from '../source/fixtures.js';

/** Verify that a tool rejects an over-cap limit pre-network when `ATPARL_CLAMP_LIMITS=false`. */
export async function expectStrictLimitRejection<T extends Parameters<typeof runToolContract>[0]>(
  loadTool: () => Promise<T>,
  input: Parameters<typeof runToolContract<T>>[1],
  cap: number,
) {
  vi.stubEnv('ATPARL_CLAMP_LIMITS', 'false');
  try {
    vi.resetModules();
    const strictTool = await loadTool();
    const strictRequest = stubParliament(() => {
      throw new Error('Strict limit rejection must happen pre-network');
    });
    const rejected = await runToolContract(strictTool, input);
    expect(rejected.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_filter',
          recovery: { hint: expect.stringContaining(String(cap)) },
        },
      },
    });
    expect(contentText(rejected)).toContain(String(cap));
    expect(strictRequest).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
}
