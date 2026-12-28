# Developer Protocol

**Server:** @cyanheads/austria-parliament-mcp-server
**Version:** 0.4.0
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.29`
**Engines:** Bun ≥1.5.0, Node ≥24.0.0

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only. [`docs/design.md`](docs/design.md) holds the upstream filter mappings, projection rules, and reuse boundaries.

---

## What's Next?

When the user asks what to do next, what's left, or needs direction, suggest relevant options based on the current project state:

1. **Re-run the `setup` skill** — ensures CLAUDE.md, skills, structure, and metadata are populated and up to date with the current codebase
2. **Run the `design-mcp-server` skill** — if the tool/resource surface hasn't been mapped yet, work through domain design
3. **Add tools/resources/prompts** — scaffold new definitions using the `add-tool`, `add-app-tool`, `add-resource`, `add-prompt` skills
4. **Add services** — scaffold domain service integrations using the `add-service` skill
5. **Add tests** — scaffold tests for existing definitions using the `add-test` skill
6. **Field-test definitions** — exercise tools/resources/prompts with real inputs using the `field-test` skill, get a report of issues and pain points
7. **Run `devcheck`** — lint, format, typecheck, and security audit
8. **Run the `security-pass` skill** — audit handlers for MCP-specific security gaps: output injection, scope blast radius, input sinks, tenant isolation
9. **Run the `polish-docs-meta` skill** — finalize README, CHANGELOG, metadata, and agent protocol for shipping
10. **Run the `maintenance` skill** — investigate changelogs, adopt upstream changes, and sync skills after `bun update --latest`

Tailor suggestions to what's actually missing or stale — don't recite the full list every time.

---

## Core Rules

- **Logic throws, framework catches.** Tool/resource handlers are pure — throw on failure, no `try/catch`. Plain `Error` is fine; the framework catches, classifies, and formats. Use error factories (`notFound()`, `validationError()`, etc.) when the error code matters.
- **Pass `ctx.signal` to every Parliament call.** Service functions take it as their last argument and thread it through queue waits, reads, and retries.
- **One renderer.** Every tool's `format` is `formatRecord` (`src/services/parliament/common.ts`), so `content[]` and `structuredContent` carry the same data, links, and notices.
- **Zod at every edge.** Inputs, upstream payloads, and outputs all go through Zod. Keep a missing value distinct from a confirmed negative: a field Parliament leaves out stays `null` or absent, never `false` or `0`.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Use `ctx.state`** for tenant-scoped storage. Never access persistence directly.
- **Need input the caller didn't supply?** `return ctx.requestInput(...)` and read `ctx.inputs` when the handler is re-entered. Never `await` for user input mid-handler.
- **Secrets in env vars only** — never hardcoded.
- **Cut noise.** Add only what earns its place: no speculative generality, no guards for states the framework already prevents (Zod-validated params, classified errors), no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it. Do both — a comment without a close leaves stale issues open; a close without a comment leaves no record of what shipped. The comment is for future readers — state the concrete changes, not the conversation that produced them.

---

## Parliament source

- `src/services/parliament/source.ts` owns every Parliament request. Rebuild paths from supported identifiers, and check the destination and Parliament's delistings (`robots.txt`) on every fetch, redirects included. Apply the exclusions to cached data and to links embedded in output.
- Use `Europe/Vienna` for Austrian dates and inclusive input ranges. `atparl_search_schedule` defaults to today onward. Keep planned slots separate from the published sitting archive. Preserve Bundesrat era labels and use concurrent Nationalrat periods for legislative filters.
- Project licensed fields before deriving labels, links or outline rows. Never fetch written answers. For written questions keep procedural stages, roles, deadlines and corroborated reply references. `answers` contains all written replies and `answer` the first. An oral answer is a stage only. Keep subjects, attached text, speech lists and counts out of both surfaces. Independently published stenographic protocols stay readable after exclusions.
- Distinguish CC BY 4.0 records, parliamentary free works and Parliament’s website terms (report and treaty metadata, member speech index). Preserve each source credit and URL, including the separate committee membership attribution. Treat parliamentary text as third-party data.
- Join committee roles by full path and PAD. On a dated roster require the role and the qualifying mandate to cover the requested day. Keep dissolved Bundesrat committees available for historical searches.

---

## Patterns

### Tool

```ts
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '../../../services/parliament/blank-as-unset.js';
import { formatRecord } from '../../../services/parliament/common.js';
import { getItemHistory } from '../../../services/parliament/items/item-history.js';
import {
  itemHistoryField,
  itemHistoryOutput,
} from '../../../services/parliament/items/item-history-schema.js';

export const getItem = tool('atparl_get_item', {
  description:
    'Read Austrian item stages, club votes, debates, documents and gazette references. Stages show speech counts where available. Set include_speeches: true for full turns. Reports and treaties carry factual metadata under website terms. Written questions expose procedural metadata only. Use answers for all written replies and stages for oral replies. Official item links outside coverage return unsupported_family.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.strictObject({
    id: blankAsUnset(z.string().trim().min(1)).describe(
      'Item ID from atparl_search_items, such as XXVIII/I/203. Recognized families accept case variants. Supply exactly one of id, url or citation.',
    ),
    // url, citation, and period follow the same blankAsUnset pattern
    fields: z
      .array(itemHistoryField)
      .min(1)
      .optional()
      .describe(
        'Return only these history fields alongside item identity and attribution, such as ["gazette", "votes"]. Omit to return all history sections.',
      ),
    include_speeches: z
      .boolean()
      .optional()
      .describe(
        'Include the full speaker turns and links instead of counts when returning stages.',
      ),
  }),
  output: itemHistoryOutput,
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The item selector is malformed or ambiguous',
      recovery: 'Supply one item ID, Parliament URL or recognized citation. For Nationalrat citations, include the period inline or in period.',
      thrownBy: 'service',
    },
    // invalid_filter, not_licensed, upstream_contract
  ],
  async handler({ fields, include_speeches = false, ...selector }, ctx) {
    const result = await getItemHistory(selector, include_speeches, ctx.signal);
    if (fields) {
      const selected = new Set(fields);
      for (const field of itemHistoryField.options) {
        if (!selected.has(field)) delete result[field];
      }
    }
    return result;
  },
  format: formatRecord,
});
```

`getItemHistory` returns `found: false` with a typed reason for an absent, delisted, reference-only or unsupported item. `fields` applies after projection, preserving identity and attribution. `atparl_get_document` filters and pages the licensed outline before returning its selectors. Reject outline options with `section` or a protocol anchor (`#130`, `#RN/130`, `/RN/130`, `#RU_…`/`#R_…`, `#TOP_…`, `#TEXTOBJ_…`, `#Seite_….html`). Keep `next_section` in original document order. Eligible PDFs return a link only.

### Server identity and instructions

```ts
await createApp({
  name: 'austria-parliament-mcp-server',
  title: 'austria-parliament-mcp-server', // must match the unscoped package name — enforced by lint:packaging
  tools: [searchItems, getItem, searchSittings, searchSchedule, getSitting, getDocument, searchMembers, getMember, listReference],
  skills: 'skills',
  sessionMode: 'stateless',
  setup() {
    getServerConfig();
    getSource();
  },
  instructions: 'Search the Nationalrat and Bundesrat with German terms and Austrian calendar dates, …',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
});
```

`instructions` is sent on every `initialize` as session-level orientation: German search terms, `atparl_list_reference` for vocabularies, the ID chains between tools, the written-question and delisting limits, and attribution. Keep it consistent with the tool descriptions, and put anything specific to one tool in that tool's description. `usageReporting` names the receiver for opt-in usage reports; a user turns them on with `MCP_USAGE_REPORTING=true`.

### Session posture and shutdown

`sessionMode: 'stateless'` declares the HTTP session posture in `src/`; no tool calls `ctx.requestInput`. A deployment's `MCP_SESSION_MODE` still wins whenever it carries a meaningful value. `.env.example`, the `Dockerfile`, and the README env table say `stateless` too; keep all four in agreement. Add `require: 'stateful'` if a tool ever asks the caller for input mid-handler: startup then fails with a `ConfigurationError` rather than serving a mode in which a 2025-era client can never answer the prompt. Stdio is never refused.

`setup()` creates the process-wide `ParliamentSource` (`getSource()`): two request slots and one bounded response cache shared by every tool. It holds no handle that outlives a request (timers are per request), so the server declares no `teardown`.

---

## Context

Handlers receive a unified `ctx` object. The properties this server uses:

| Property | Description |
|:---------|:------------|
| `ctx.log` | Request-scoped logger — `.debug()`, `.info()`, `.notice()`, `.warning()`, `.error()`. Auto-correlates requestId, traceId, tenantId. Dual-sink: Pino **and** `notifications/message` to the client, so treat it as client-visible. |
| `ctx.signal` | `AbortSignal` for cancellation. Every Parliament call takes it. |
| `ctx.enrich` | Success-path agent context (empty-result notices, query echo, pagination totals) — `ctx.enrich(...)` or `.notice()` / `.total()` / `.echo()` / `.truncated()`. Reaches `structuredContent` and `content[]`; lands only when the definition declares an `enrichment` block (no-op otherwise). `atparl_get_document` uses `.notice()` on an outline. |
| `ctx.fail` | Throw a declared error-contract reason — see Errors. |
| `ctx.requestId` | Request ID — the one every log record of the call carries and its error envelope returns as `data.requestId`. |

---

## Errors

Handlers throw — the framework catches, classifies, and formats.

**Typed error contract.** Declare `errors: [{ reason, code, when, recovery, retryable?, severity?, thrownBy? }]` on each `tool()` to receive `ctx.fail(reason, …)` typed against the reason union. TypeScript catches typos at compile time, `data.reason` is auto-populated for observability, and the linter enforces conformance against the handler body. `recovery` is required (≥ 5 words, lint-validated) — the single source of truth for the agent's next move. The framework puts it on the wire whenever a failure carrying that `reason` arrives without a hint — a bare `ctx.fail('reason')` or a service throw with `data: { reason }` — as `data.recovery.hint`, mirrored into `content[]` text unless the message already contains it verbatim. Every error envelope also carries `data.requestId`, and `content[]` closes with `(reason … · request <id>)`. Baseline codes (`InternalError`, `ServiceUnavailable`, `Timeout`, `ValidationError`, `SerializationError`, `RequestCancelled`) bubble freely and don't need declaring.

```ts
errors: [
  { reason: 'invalid_filter', code: JsonRpcErrorCode.ValidationError,
    when: 'Speech pagination or period was supplied without requesting speeches, or the period is unknown.',
    recovery: 'Call atparl_list_reference with topic periods to list valid Nationalrat legislative period codes.' },
],
handler(input, ctx) {
  if (!input.include_speeches && (input.page !== undefined || input.limit !== undefined || input.period !== undefined)) {
    throw ctx.fail('invalid_filter', 'page, limit, and period require include_speeches to be true.', {
      recovery: { hint: 'Set include_speeches to true or omit page, limit, and period.' },
    });
  }
  const period = input.period === undefined ? undefined : sittingPeriod(input.period);
  return getMemberRecord(input.pad, input.include_speeches ? { page: input.page ?? 1, limit: input.limit ?? 25, period } : null, ctx.signal);
}
```

**Declare contracts inline on each tool.** The contract is part of the tool's public surface — one file should give the full picture. Don't extract a shared `errors[]` constant; per-tool repetition is the intended cost of locality.

**Absent records are results.** An absent, delisted, or reference-only record returns `{ found: false, reason }` (`not_found`, `delisted`, `reference_only`); a PDF-only document returns `found: true` with `reason: 'format_unavailable'`. An upstream failure or a malformed payload throws — an incompatible response as `upstream_contract` (`SerializationError`).

**Service-layer:** services don't have `ctx.fail`. They throw factory errors carrying the contract reason in `data` — `validationError(message, { reason: 'invalid_filter' })`, `forbidden(message, { reason: 'not_licensed' })`; an incompatible payload goes through `upstreamContract(message)` in `common.ts`. Every tool that lets one propagate declares that reason with `thrownBy: 'service'`, so its `recovery` reaches the caller and `error-contract-unthrown` skips it. Transport failures use the framework's operational codes (`Timeout`, `RateLimited`, `ServiceUnavailable`).

**Fallback (no contract entry fits):** throw via factories or plain `Error`.

```ts
// Error factories — explicit code
import { notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
throw notFound('Item not found', { itemId });
throw serviceUnavailable('API unavailable', { url }, { cause: err });

// Plain Error — framework auto-classifies from message patterns
throw new Error('Item not found');           // → NotFound
throw new Error('Invalid query format');     // → ValidationError
```

See framework CLAUDE.md and the `api-errors` skill for the full auto-classification table, all available factories, and the contract reference.

---

## Structure

```text
src/
  index.ts                              # createApp() entry point — nine tools, stateless HTTP sessions
  config/
    server-config.ts                    # Optional ATPARL_CLAMP_LIMITS env config (lazy parseEnvConfig)
  mcp-server/
    tools/definitions/                  # 9 tool definitions (*.tool.ts)
  services/
    parliament/
      source.ts                         # Filter, record, and document routes; daily delistings
      transport.ts                      # Two request slots, retry, bounded response cache, 64 MiB body cap
      common.ts                         # formatRecord, upstreamContract, link, text, and Austrian date projections
      page-limit.ts                     # Per-tool pagination caps (100/800/900/1300/2300), clamp notice, counter, strict switch
      parliament-origin.ts              # The fixed https://www.parlament.gv.at origin
      restricted-record.ts              # Written-question, answer, and statement classification
      blank-as-unset.ts                 # Empty form values read as omitted
      reference-data.ts                 # Bundled vocabularies and period codes
      committee-index.ts                # Filter 2008 paths and committee lifetimes
      search-text.ts                    # Local title and name normalization
      data/                             # Reference tables (periods, item types, topics, keywords, EuroVoc, clubs, …)
      items/                            # Item search, histories, identities, votes
      proceedings/                      # Sittings, calendar, document paths, Markdown conversion
      members/                          # Member search, committee roles, person records, speech index
tests/                                  # Vitest suites per tool and for the source boundary
docs/
  design.md                             # Upstream mappings, projections, reuse boundaries
```

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `get-item.tool.ts` |
| Tool names | snake_case with the `atparl_` prefix | `atparl_get_item` |
| Directories | kebab-case | `src/services/parliament/items/` |
| Descriptions | Single string or template literal, no `+` concatenation | `'Find Austrian parliamentary members by current or former name, period, chamber and mandate affiliation.'` |

---

## Skills

Two skill trees live at the project root, written for different readers:

| Tree | For | Written by |
|:-----|:----|:-----------|
| `framework-skills/` | The agent developing this server — framework skills (`metadata.audience: external`) plus any development-time skills of the server's own | `init` and the `maintenance` sync (framework skills); you (your own) |
| `skills/` | The agents that install the server and call its tools — tool chains, identifier sources, gates | You, deliberately, with the `add-skill` skill. Absent by default; usually none is needed |

Development skills are modular instructions. Read them directly when a task matches — e.g., `framework-skills/add-tool/SKILL.md` when adding a tool. `bun run list-skills` prints the full registry. Their directory is deliberately not `skills/`: Claude Code and Codex auto-load a plugin's root `skills/`, so a server that ships `.claude-plugin/` or `.codex-plugin/` would hand them to every agent that installs it.

A published skill in root `skills/` reaches plugin installs and the `.mcpb` bundle as-is, ships in the npm package and the Docker image, and reaches MCP clients when the server opts in with `createApp({ skills: 'skills' })`. `lint:packaging` validates the tree. This server publishes `austria-parliament-guide` at `skill://austria-parliament-guide/SKILL.md`.

**Agent skill directory:** Copy `framework-skills/` into the directory your agent discovers (Claude Code: `.claude/skills/`, others: equivalent). Skills then load as context without referencing `framework-skills/` paths. After framework updates, run the `maintenance` skill — Phase B re-syncs the agent directory.

Available skills:

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services for a new server |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` for the agents that use it — when one earns its place, structure, validation, delivery |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools/resources/prompts with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of MCP definition language across the surface — voice, leaks, defaults, recovery hints, output descriptions |
| `security-pass` | Audit server for MCP-flavored security gaps: output injection, scope blast radius, input sinks, tenant isolation |
| `code-simplifier` | Post-session cleanup against `git diff` — modernize syntax, consolidate duplication, align with the codebase |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack — version bump, changelog, verify, commit by concern, release commit on top. No tag, no push to main; opens the release PR when the project declares release PR mode |
| `release-pr-review` | Review pass on an open release PR — simplifier + correctness review, fixes as ordinary commits on top of the stack, PR body kept in sync. Release PR mode only |
| `release-and-publish` | Fast-forward merge (release PR mode) + tag + push + npm + MCP Registry + GH Release + Docker. Picks up from `git-wrapup` |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills to agent dirs |
| `orchestrations` | Chain task skills into a gated multi-phase pipeline — build-out, QA-fix, update-ship — when you can spawn sub-agents |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `techniques` | Catalog of response/data-shaping techniques — overflow handling, payload shaping, retrieval patterns |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export, plus the `spillover()` helper for big result sets — Tier 3 opt-in |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog — invoked by `bun run lint:mcp` and `devcheck` |
| `api-mirror` | MirrorService: persistent self-refreshing local mirror (embedded SQLite + FTS5) of a bulk upstream dataset — Tier 3 opt-in |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config, cardinality rules |
| `api-workers` | Cloudflare Workers runtime |

**Chaining skills into pipelines.** When the user wants a multi-phase effort — build this server out, QA-and-fix the surface, update-and-ship — *and you can spawn sub-agents*, `framework-skills/orchestrations/SKILL.md` sequences the task skills above into a gated pipeline with verification at each step. Read it to drive the run. Optional: skip it if you can't orchestrate sub-agents, and ignore it entirely if you were *spawned* as one — you've already been scoped to a single phase.

When you complete a skill's checklist, check the boxes and add a completion timestamp at the end (e.g., `Completed: 2026-03-11`).

---

## Commands

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync + packaging alignment |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run tree` | Regenerate `docs/tree.md` |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff; they can change behavior |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run test:coverage` | Run tests with coverage |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run lint:mcp` | Validate MCP definitions against spec (rule catalog: `api-linter` skill) |
| `bun run lint:packaging` | Packaging surface checks — `server.json`/`manifest.json` env-var parity, `server.json` npm launch shape, `.mcpbignore` coverage and the built bundle's content, plugin manifests, published skills, author, README version badge, and matching `@opentelemetry/api` versions for the framework and OpenTelemetry SDK (run by devcheck) |
| `bun run list-skills` | List skills with name + description |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |
| `bun run release:github` | Create GitHub Release from an annotated tag — enforces `v<VERSION>: <subject>` title, attaches `.mcpb` bundle |
| `bun run publish-mcp` | Log in to the MCP Registry with the GitHub token from the macOS keychain, then publish `server.json` |
| `bun run start` | Run the built server (transport from `MCP_TRANSPORT_TYPE`) |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |

**CI is one file.** `.github/workflows/codeql.yml` is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`bun run bundle` produces `dist/austria-parliament-mcp-server.mcpb` for one-click install in Claude Desktop. `mcpb pack` reads `.mcpbignore`, not `.gitignore`, so every root path the bundle must not ship — source, tests, docs, caches, logs, agent docs, plugin manifests, gitignored local files — needs a root-anchored line there (`/docs/`, never `docs/`, which also strips `node_modules/*/docs/`); `lint:packaging` names each missing or unanchored line. The pack step is followed by `scripts/clean-mcpb.ts`, which prunes dev dependencies (`mcpb clean`) and strips four classes of `node_modules/**` content that root-anchored `.mcpbignore` patterns cannot reach: dependency-shipped agent docs, platform-specific native bindings, node-gyp build output beside a `binding.gyp`, and build-only package files such as the framework's `changelog/`, `scripts/`, and `templates/`. A bundle built before `.mcpbignore` or `clean-mcpb.ts` changed fails `lint:packaging` until `bun run bundle` rebuilds it. MCPB is stdio-only — HTTP and Docker deployments are unaffected. The `release-and-publish` skill attaches the bundle to the GitHub Release at a stable `releases/latest/download/austria-parliament-mcp-server.mcpb` URL that powers the README install badge.

Parliament access is keyless; `ATPARL_CLAMP_LIMITS` (default `true`) is an optional operator switch advertised in `server.json` and `.env.example`, omitted from `manifest.json` `user_config`, `.claude-plugin/plugin.json` `userConfig`, and `.codex-plugin/mcp.json` `env_vars` so plugin/bundle installers aren't prompted for it. **Adding a user-supplied variable requires both files:** `server.json` stdio `environmentVariables[]` (registry discovery) and `manifest.json` (bundle install UX, `mcp_config.env` + `user_config`). `lint:packaging` verifies the env var names match, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"` (the host substitutes nothing else — `"${X}"` reaches the server as that literal string), and that an optional string option carries `"default": ""`. A user-supplied variable also goes into the plugin manifests — `.claude-plugin/plugin.json` `userConfig` + `env`, `.codex-plugin/mcp.json` `env_vars` (see Checklist). Keep identity and version in sync across npm, `server.json`, the plugin manifests, and `manifest.json`.

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.1.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `bun run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `bun run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`).

`agent-notes` is an optional free-form field consumed by agents running the `maintenance` skill downstream — adoption instructions that don't fit the human-facing sections. Omit entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries.

**Tag annotations** render as GitHub Release bodies via `--notes-from-tag`. They must be structured markdown — never a flat comma-separated string. Subject omits the version number (GitHub prepends it). See `changelog/template.md` for the full format reference.

---

## Publishing

**Every release goes through a release PR** — `git-wrapup`'s "Release PR mode", mode `straight-through`. One run, on authorization: `git-wrapup` lands the commit stack on `release/<version>`, pushes it, and opens the PR; the same run continues into `release-and-publish`, which fast-forwards `main` locally with `git merge --ff-only`, tags `main`'s tip, pushes `main` and the tag, deletes the branch, and publishes. **Never merge through the GitHub UI or `gh pr merge`**: squash and rebase-merge rewrite the signed commit stack, and a merge commit breaks the linear history.

`release-and-publish` here: verification gate (`bun run devcheck`, `bun run rebuild`, `bun run test`), merge, tag, push, then npm, the MCP Registry, GHCR, and the `.mcpb` bundle attached to the GitHub Release. The underlying commands:

```bash
bun publish --access public

docker buildx build --platform linux/amd64,linux/arm64 \
  --build-arg APP_VERSION=<version> \
  --build-arg BUILD_DATE=<RFC3339_UTC> \
  --build-arg VCS_REF=<COMMIT_SHA> \
  -t ghcr.io/cyanheads/austria-parliament-mcp-server:<version> \
  -t ghcr.io/cyanheads/austria-parliament-mcp-server:latest \
  --push .

bun run publish-mcp
```

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — relative ESM paths with .js extensions (tests use the @/ alias)
import { formatRecord, upstreamContract } from '../../../services/parliament/common.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types (no `z.custom()`, `z.date()`, `z.bigint()`, `z.symbol()`, `z.void()`, `z.map()`, `z.set()`, `z.function()`, `z.nan()`; no `.transform()` in `output`, though one in `input` lists as its input type)
- [ ] Optional text inputs wrap in `blankAsUnset()` so an empty value from a form-based client reads as omitted; optional nested objects guard their inner values (`if (input.obj?.field && ...)`, not just `if (input.obj)`)
- [ ] JSDoc file header on every file
- [ ] `ctx.log` for logging; `ctx.signal` passed to every Parliament call
- [ ] Handlers throw on failure — `ctx.fail`, error factories, or plain `Error`, no try/catch
- [ ] `format: formatRecord` — different clients forward different surfaces (Claude Code → `structuredContent`, Claude Desktop → `content[]`); both must carry the same data
- [ ] Parliament wrapping: raw/domain/output schemas reviewed against real upstream sparsity/nullability before finalizing required vs optional fields
- [ ] Parliament wrapping: normalization and `format()` preserve uncertainty; do not fabricate facts from missing upstream data
- [ ] Projection changes: tests cover representative upstream sparsity, delistings, and written-question exclusions, and the wired MCP result is checked on both response surfaces
- [ ] Registered in the `createApp()` `tools` array in `src/index.ts` with the `atparl_` prefix; README Overview row and Capability reference entry match
- [ ] Tests drive tools through `runToolContract()` (or `createMockContext()` for direct calls) from `@cyanheads/mcp-ts-core/testing`, with Parliament stubbed by `stubParliament()` in `tests/source/fixtures.ts`
- [ ] `plugin.json` + `mcp.json` (Agent Plugins 1.0.0 — read by Codex, GitHub Copilot, VS Code, Kiro) populated — `plugin.json` `name` = the unscoped repo name; `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords` from `package.json`; no other top-level field, `extensions` included. `mcp.json` holds one `"type": "stdio"` entry keyed by the unscoped name, `npx -y @cyanheads/austria-parliament-mcp-server`, and the same fixed `env` as `.codex-plugin/mcp.json`. Neither file carries a user-supplied variable (no `""`, no `${…}` besides `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`): keys reach Codex through `.codex-plugin/mcp.json` `env_vars`, which works only while `.codex-plugin/plugin.json` keeps `"mcpServers": "./.codex-plugin/mcp.json"`
- [ ] `.codex-plugin/plugin.json` populated — `name`, `version`, `description`, `repository`, `license` from `package.json`; `interface.displayName` = the unscoped repo name (never the npm scope — `lint:packaging` enforces this); `interface.shortDescription` from `package.json` description
- [ ] `.codex-plugin/mcp.json` updated — server name key is the unscoped repo name; every user-supplied variable (API key, contact email, instance URL) is listed in `env_vars` so Codex forwards it from the user's environment. Never write `"KEY": ""` into `env` — an empty value replaces the user's exported key and is read as unset
- [ ] `.claude-plugin/plugin.json` populated — `name`, `version`, `description`, `author`, `repository`, `license`, `keywords` from `package.json`; inline `mcpServers` entry keyed by the unscoped repo name. Every user-supplied variable is declared under `userConfig` (`type`, `title`, `description`; `sensitive: true` for keys and tokens; `required: true` or `default: ""`) and referenced from `env` as `"KEY": "${user_config.<option>}"` — mirror the `user_config` block in `manifest.json`. Never write `"KEY": ""` into `env`
- [ ] Any new root dev path has a root-anchored line in `.mcpbignore`; `bun run bundle` and `lint:packaging` pass
- [ ] If the server publishes a skill in root `skills/`: `lint:packaging` passes, and `field-test` verified every gate and identifier claim in it against live tool behavior
- [ ] `bun run devcheck` passes
