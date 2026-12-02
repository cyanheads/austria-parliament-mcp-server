# Developer Protocol

- **Server** `austria-parliament-mcp-server`
- **Package** `@cyanheads/austria-parliament-mcp-server`
- **MCP Registry** `io.github.cyanheads/austria-parliament-mcp-server`

Eight read-only tools cover Austrian parliamentary business, plenary proceedings, documents, and members. Read [the server design](docs/design.md) for upstream filter mappings and reuse boundaries. The installed framework protocol at `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` covers builders, context, and errors.

## Core Rules

- Register tools in `src/index.ts` with the `atparl_` prefix. Keep names and descriptions in sync with the README.
- Use Zod for inputs, upstream payloads, and outputs. Preserve published distinctions between a missing value and a confirmed negative.
- Use `ctx.log` for request-scoped logging. Pass `ctx.signal` through service calls, queue waits, and retries.
- Use the common `formatRecord` renderer so `content[]` and `structuredContent` carry the same data, links, and notices.
- Use Bun for repository scripts and Vitest for tests. Built entry points run under Node.js. Use relative ESM imports with `.js` extensions and import Zod as `z` from `@cyanheads/mcp-ts-core`.

## Parliament source and coverage

- `src/services/parliament/source.ts` owns Parliament requests. Rebuild paths from supported identifiers and check the destination and Parliament’s delistings on every fetch, including redirects. Apply the exclusions to cached data and to links embedded in output.
- Keep Austrian calendar dates in `Europe/Vienna`. Bundesrat search periods are concurrent Nationalrat periods. Run IDs, citations, and reference labels through the appropriate parser and preserve the distinct Bundesrat forms.
- Project licensed fields explicitly. Written question histories may expose procedural roles, stages, deadlines, and the linked answer citation, date, or URL. Withhold question and answer titles and document text, including copies in agendas, histories, or metadata. Published stenographic proceedings remain accessible subject to the document projection.
- Distinguish CC BY 4.0 open-data projections, parliamentary free works, and filter 251 (the public member speech index governed by website terms). Preserve source credit and URLs. Treat published text as third-party data.

## Patterns

`atparl_get_item` in `src/mcp-server/tools/definitions/get-item.tool.ts` uses `getItemHistory(selector, ctx.signal)` and applies `fields` after projection. Identity and attribution survive field selection. See `atparl_get_document` for `ctx.enrich.notice` on an outline, typed `ctx.fail` selectors, and the URL-only result for eligible PDFs. Section selectors refer to observed outline IDs or published protocol anchors.

## Errors

Handlers throw and the framework catches, classifies, and renders. Declare each tool’s public failure reasons in its own `errors` array. Use `ctx.fail` for local failures and typed service errors with the corresponding reason for downstream failures. Mark declared service failures with `thrownBy: 'service'`. An absent or delisted record can be a typed `found: false` result. An upstream failure or a malformed payload is an error.

## Structure

| Path | Purpose |
|:---|:---|
| `src/index.ts` | Registers eight tools and sets stateless HTTP sessions by default. |
| `src/mcp-server/tools/definitions/` | Zod contracts, annotations, and handlers. |
| `src/services/parliament/` | Source, transport, licensed projections, identifiers, and reference data. |
| `tests/` | Vitest tests for tool behavior and source handling. |
| `docs/` | Server design and generated directory tree. |

## Skills and commands

Run `bun run list-skills` to discover framework skills. Use `add-tool` for a new tool, `field-test` for wired checks, `polish-docs-meta` for documentation and package metadata, and `maintenance` for framework updates and skill sync.

| Command | Purpose |
|:---|:---|
| `bun run devcheck` | Format, lint, typecheck, dependency and packaging checks. |
| `bun run test` | Run Vitest. |
| `bun run rebuild` | Clean and rebuild the Node.js entry point. |
| `bun run start:stdio` / `bun run start:http` | Start the built server. |
| `bun run tree` | Regenerate `docs/tree.md`. |
| `bun run bundle` | Build and clean the Claude Desktop bundle. |

When changing a projection, cover representative upstream sparsity and exclusions. Check the corresponding wired MCP result on both response surfaces. The only GitHub Actions workflow is CodeQL. Release checks run locally.

## Bundling

Parliament access is keyless. The plugin launchers use the scoped npm package with stdio and the bare server key. Keep manifest identity and version in sync across npm, `server.json`, the plugin manifests, and `manifest.json`. Exclude local and development-only root paths from the bundle with root-anchored patterns in `.mcpbignore`.

## Publishing

Releases use `git-wrapup`'s "Release PR mode", mode `straight-through`. On authorization, run `git-wrapup` then `release-and-publish` in the same release workflow. Open the PR from `release/<version>` and fast-forward `main` locally to preserve the signed commit stack. Gate on `bun run devcheck`, `bun run rebuild`, and `bun run test`. Publish to npm, the MCP Registry, and GHCR. Attach `austria-parliament-mcp-server.mcpb` to the GitHub Release.

Write release notes under `changelog/<major.minor>.x/<version>.md` using `changelog/template.md` and regenerate `CHANGELOG.md` with `bun run changelog:build`.
