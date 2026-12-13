/** @fileoverview Server-specific configuration parsed lazily from environment variables. */
import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  clampLimits: z
    .stringbool()
    .default(true)
    .describe('Clamp requested page limits above each tool cap instead of rejecting.'),
});

/** Validated server-specific configuration for austria-parliament-mcp-server. */
export type ServerConfig = z.infer<typeof ServerConfigSchema>;

let cached: ServerConfig | undefined;

/** Parse and cache server-specific environment variables on first access. */
export function getServerConfig(): ServerConfig {
  cached ??= parseEnvConfig(ServerConfigSchema, {
    clampLimits: 'ATPARL_CLAMP_LIMITS',
  });
  return cached;
}

/** Clear the cached server configuration so the next read re-parses the environment. */
export function resetServerConfig(): void {
  cached = undefined;
}
