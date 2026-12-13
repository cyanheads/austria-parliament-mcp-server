/** @fileoverview Centralized per-tool page-limit caps, clamping telemetry, and strict rejection. */
import type { ContextLogger } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { ATTR_MCP_TOOL_NAME, createCounter } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '../../config/server-config.js';

/** Maximum effective candidate page size per paginated tool (~1 MB content[] ceiling). */
export const PAGE_LIMITS = {
  atparl_search_items: 900,
  atparl_search_members: 800,
  atparl_get_member: 1300,
  atparl_search_sittings: 2300,
} as const;

/** Tool names that accept a candidate page limit. */
export type PaginatedToolName = keyof typeof PAGE_LIMITS;

/** Effective page size and optional clamping disclosure returned by {@link resolvePageLimit}. */
export interface ResolvedPageLimit {
  limit: number;
  notice?: string;
}

const limitClampedCounter = createCounter(
  'atparl.pagination.limit_clamped',
  'Number of tool calls whose requested page limit was clamped to the tool cap',
  '{calls}',
);

/**
 * Resolve a requested page limit against the tool's cap.
 * Clamps with a notice, structured info log, and OTel counter by default, or rejects with
 * `invalid_filter` pre-network when `ATPARL_CLAMP_LIMITS` is disabled.
 */
export function resolvePageLimit(
  toolName: PaginatedToolName,
  requested: number,
  log?: ContextLogger,
): ResolvedPageLimit {
  const cap = PAGE_LIMITS[toolName];
  if (requested <= cap) return { limit: requested };
  if (!getServerConfig().clampLimits) {
    throw validationError(
      `Requested limit ${requested} exceeds the maximum of ${cap} for ${toolName}.`,
      {
        reason: 'invalid_filter',
        recovery: {
          hint: `Supply a limit of ${cap} or less for ${toolName}.`,
        },
      },
    );
  }
  log?.info('Clamped requested page limit to tool cap.', {
    tool: toolName,
    requested_limit: requested,
    applied_limit: cap,
  });
  limitClampedCounter.add(1, { [ATTR_MCP_TOOL_NAME]: toolName });
  return {
    limit: cap,
    notice: `Requested limit ${requested} was clamped to ${cap}.`,
  };
}
