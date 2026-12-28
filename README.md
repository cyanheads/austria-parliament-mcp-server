<div align="center">
  <h1>@cyanheads/austria-parliament-mcp-server</h1>
  <p><b>Trace Austrian Parliament bills through club votes and debates, read plenary protocols, and look up members via MCP. STDIO or Streamable HTTP.</b></p>
  <div>9 Tools</div>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.4.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/austria-parliament-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/austria-parliament-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/austria-parliament-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/austria-parliament-mcp-server/releases/latest/download/austria-parliament-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22austria-parliament-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Faustria-parliament-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://austria-parliament.caseyjhand.com/mcp](https://austria-parliament.caseyjhand.com/mcp)

</div>

---

## Overview

Search Austria’s Nationalrat (`NR`) and Bundesrat (`BR`) records in German, check the parliamentary calendar, and find members and committee roles. Follow legislation through debates and club votes to the Federal Law Gazette (BGBl.). Use the public endpoint, stdio, or a local Streamable HTTP server without an API key.

### Tools

| Tool | Description |
|:---|:---|
| `atparl_search_items` | Find bills, motions, committee reports, resolutions, petitions, citizens’ initiatives and written questions. Select reports or treaties explicitly for factual metadata. |
| `atparl_get_item` | Read an item's history by ID, URL, or citation, with stages, club votes, documents, gazette citations, and optional speech turns |
| `atparl_search_sittings` | Find Nationalrat and Bundesrat plenary sittings by period or date, with links to their published protocols |
| `atparl_search_schedule` | Check planned plenary and committee sittings, including reserved slots |
| `atparl_get_sitting` | Read a sitting’s agenda, then select a debate for its speaker turns and protocol and video links |
| `atparl_get_document` | Read an eligible HTML document or plenary protocol as Markdown, section by section when long, or confirm that an eligible PDF exists |
| `atparl_search_members` | Find members by name, mandate or committee, including historical rosters |
| `atparl_get_member` | Read mandates, functions and biography by PAD, with optional committee roles and plenary speeches |
| `atparl_list_reference` | Look up periods, item types, topics, keywords, EuroVoc terms, clubs, status and phase codes, speech kinds, and committees with their latest agendas |

## Capability reference

### `atparl_search_items` <sub>tool</sub>

- Filters: `chamber`, `type`, `subtype`, `period`, either or both entry-date bounds (`date_from` / `date_to`), `status` (one or more procedural codes, e.g. `[2, 5]`), `topic`, `keyword`, `eurovoc`, `club`, `person` (a PAD), item `number` or `number_from` / `number_to`, and `title_contains`; up to 900 per page, newest entries first
- Without a period or date bound, searches the current Nationalrat period. A `BR` item’s `period` is the concurrent Nationalrat period.
- Use `atparl_list_reference` for exact `topic` values, keywords and EuroVoc terms. Keywords and EuroVoc terms resolve unique matches ignoring case and accents, leaving unknown or ambiguous terms unchanged.
- Use `status.code` for procedural status. The legacy search-row `phase` mirrors the index’s status code. Legislative phases come from `atparl_get_item` and use the `legislative_phase` reference entries.
- `title_contains` matches a contiguous phrase ignoring case, accents, repeated spaces and typographic dash and quote variants. It omits written questions and fails as `scope_too_broad` above 7,000 candidates.
- Written questions have `title: null` and empty keyword and EuroVoc lists. Their `question` field is null for an unrecognized index ending or gives `outcome` (`open`, `answered`, `answered_orally`, `urgent`, `withdrawn`, `not_answered`), `deadline` and answer citations in `answers`. Verify deadlines and replies in the history before reporting a question overdue.
- If Parliament supplies an unrecognized citation, the page omits that candidate and reports how many were omitted in `notices`. The `withheld` count tracks delistings.
- Use `atparl_list_reference` topic `clubs` for verified item club tags in the selected chamber and period. Some scopes have no indexed club vocabulary, and individual results can have no club tags.
- Select `type: "report"` or `type: "treaty"` for factual metadata under Parliament’s website terms. Treaties and `citizens_initiative` are Nationalrat families. Untyped searches include citizens’ initiatives and stay within the open-data scope.

---

### `atparl_get_item` <sub>tool</sub>

- Supply one of `id`, `url`, or `citation`. Pass `period` separately for Nationalrat citations such as `13/BI`, `3000/J` and `III-100 d.B.`. Only numbered Beilagen citations such as `203 d.B.` accept an inline period, as in `ErläutRV 2238 BlgNR 27. GP`. If you supply both, they must match.
- Bundesrat citations (`438/A(E)-BR/2026`, `11711/BR d.B.`, `11416 BlgBR`, `III-928-BR/2026 d.B.`), IDs and URLs take no period. Recognized ID families, citation tokens and search subtype codes accept case variants.
- `fields` selects history sections while retaining identity and attribution. Stages show `speaker_count` where a speech list is available. Set `include_speeches: true` for the full ordered turns and links when returning stages.
- Read `votes[].date` for the originating stage date (or `null` when undated) and `votes[].text` for split votes, qualified club positions, and unanimous decisions. When Parliament publishes a complete roll-call tally, `roll_call` gives the ballots cast, yes votes, and no votes. The third-reading vote in item search also carries the published tally.
- Report histories exclude narratives and attachments. Treaty histories return `short_information: null` and include published votes, document links and gazette citations.
- Unavailable histories return `found: false` with `not_found`, `delisted`, or `reference_only` (e.g. review draft `28/ME`). An official link or ID outside item coverage — including recognized out-of-scope subtypes on shared `I` / `I-BR` paths such as `APNR-BR` or `RVESM` — returns `unsupported_family` with its family or subtype code and canonical URL. Written answers fail as `not_licensed`.
- Written questions expose procedural roles, deadlines and stages, including withdrawals and oral replies (`Mündliche Beantwortung`). Question and answer subjects, documents and speech lists stay withheld.
- Request `fields: ["answers"]` for every distinct written reply with citation, date and URL, or `fields: ["answer"]` for the first. With no written reply these return `[]` and `null` respectively. A reference alone supplies no date.

---

### `atparl_search_sittings` <sub>tool</sub>

- `chamber`, `period`, and inclusive `date_from` / `date_to`; up to 2,300 per page, newest first. With neither a period nor a date bound, searches the current Nationalrat period
- Each sitting carries its `url` and, when published, `protocol_html_url` and `protocol_pdf_url`; `coverage_start` appears when the window begins before the sitting index for the selected chamber (10 November 1920 for NR, 1 December 1920 for BR)

---

### `atparl_search_schedule` <sub>tool</sub>

- Search by `chamber` (`NR` or `BR`) and `kind` (`plenary` or `committee`) with inclusive `date_from` and `date_to`. Defaults to today in Vienna onward, earliest dates first, up to 2,300 per page.
- `reserved` identifies an explicit reservation. An unknown `start_time` or unpublished `url` is null. Use `atparl_search_sittings` for published proceedings.

---

### `atparl_get_sitting` <sub>tool</sub>

- A sitting `url`, or `chamber` and `number`: Nationalrat numbers also need `period`, while a Bundesrat number selects the postwar series. For First Republic Bundesrat sittings, pass the URL returned by search
- Use the agenda’s debate-and-part `id` as `agenda_item` for one debate with speakers, or set `include_speakers: true` for the whole sitting. The default agenda shows speaker counts where available. An unknown ID fails as `unknown_agenda_item`.
- A joint TOP range shares one speaker list. Uncertain protocol or video matches stay null with an alignment notice. Use the full sitting protocol to check the passage.
- An unavailable sitting returns `found: false` with `reason` `not_found` or `delisted`. When delisted links are dropped from an available sitting, `withheld` counts them and `withheld_reason` is `"delisted"` with a notice.

---

### `atparl_get_document` <sub>tool</sub>

- Supply an official `/dokument/` URL or path. HTML plenary protocols accept RN anchors (`#130`, `#RN/130`, `/RN/130`), older speech anchors (`#RU_<digits>`, `#R_<digits>_<digits>`) and stage anchors (`#TOP_<digits>`, `#TEXTOBJ_<digits>`, `#Seite_<digits>.html`). Written questions, answers, statements and committee agenda documents fail as `not_licensed`.
- Above 40,000 UTF-8 bytes, filter `outline` labels by `outline_contains` (literal, ignoring case and accents). Use `outline_page` from 1 and `outline_limit` (default and maximum 100). `outline_count` covers all matches and `outline_next_page` is null at the end. Short documents ignore outline options with a notice.
- Omit outline options when reading a `section` (`rn-*`, `ru-*`, `top-*`, `textobj-*`, `seite-*`, `section-*`) or anchor to avoid `invalid_identifier`. `next_section` follows the original document order. Legislative comparison tables keep both versions together.
- An eligible PDF returns its URL with `found: true` and `reason: "format_unavailable"` (no PDF text extraction or OCR); a missing or delisted document returns `found: false`

---

### `atparl_search_members` <sub>tool</sub>

- Filters: `chamber` (`NR` by default, `BR`, or the historical `PN` and `KN`), `period` or Bundesrat era, `club`, `electoral_party`, `bundesland`, `constituency`, `committee`, `gender`, `presidents_only`, and `name_contains` (current or former names); up to 800 per page
- `name_contains` accepts substrings and reordered whole name parts within a single name, such as `Edtstadler, Karoline`.
- Use the full `committee` code from `atparl_list_reference`. It identifies the chamber and, for the Nationalrat, the legislative period. A committee cannot be combined with `period: "all"`.
- Without `sitting_on`, active committees return open roles and dissolved committees return historical tenures. For Bundesrat committees an ended Nationalrat period selects overlapping service.
- Use exact affiliation values from `atparl_list_reference` topic `clubs`. `club` also accepts verified short names or letters for the selected chamber and period. For an ambiguous alias, choose an exact register name from the error. Each match carries its `pad`, former names, and recorded mandates
- To find who held a mandate on a date, pass `sitting_on`, for example `{"chamber":"BR","bundesland":"Tirol","sitting_on":"2026-12-03"}`. With `committee`, both the role and the qualifying mandate must cover that day. Dates include the first and last day of the mandate. The date selects the period or era. Supply `period` if two periods cover that date.
- Use `period: "all"` with a nonblank `name_contains` to search all Nationalrat periods or both Bundesrat eras. Club, electoral party, state, and constituency filters require a concrete period. The first uncached search can take longer while it loads the selected chamber's roster.

---

### `atparl_get_member` <sub>tool</sub>

- `pad` from `atparl_search_members`; returns the public mandate and function history and the published biography, without contact details or disclosures
- `include_committees: true` adds recorded `committees` roles since the XX. legislative period, with inclusive dates and separate attribution. Speech filters do not limit this history.
- `include_speeches: true` adds a page of the member's plenary speech index (`page`, `limit` up to 1,300, and optional concurrent Nationalrat `period`) with sitting URLs for `atparl_get_sitting` and protocol links for `atparl_get_document`; `page`, `limit`, or `period` without it fails as `invalid_filter`
- An unavailable record returns `found: false` with `reason` `not_found` or `delisted`

---

### `atparl_list_reference` <sub>tool</sub>

- `topic`: `periods`, `item_types`, `topics`, `keywords`, `eurovoc`, `clubs`, `status_and_phases`, `speech_kinds`, or `committees`; `period` (current by default) and `chamber` apply only to `clubs` and `committees`
- `clubs` lists verified item tags by chamber and period and explains gaps. `member_filters` contains exact values for `atparl_search_members`.
- `committees` returns committee codes, sitting overviews and latest agenda links. Use `code` for member searches. Bundesrat results include dissolved committees overlapping the selected period.

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Parliament-specific:

- Reads Parlament Österreich's open-data filter API, item and sitting history pages, person records, and published documents, with no API key
- Coverage: plenary sittings reach back to 1920 and member records to 1918. Historical protocols may be available only as PDFs. Press links begin with the XXI. legislative period, resolutions with the XXII., and per-speech protocol links with the XXVI. Bundesrat bill proposals, EU-scrutiny collections, and media retrieval are out of scope
- Parliament's robots.txt delistings, refreshed daily, are checked on every fetch and redirect and applied to cached data and to every link in output
- Results state their reuse terms. Open-data records carry CC BY 4.0, documents and protocols identify parliamentary free works, and factual report and treaty metadata and the member speech index carry Parliament's website terms (political reporting, political education, and private non-commercial use). [Daten und Lizenz](https://www.parlament.gv.at/recherchieren/open-data/daten-und-lizenz/index.html) · [Nutzungsbedingungen](https://www.parlament.gv.at/services/hilfe/nutzungsbedingungen/index.html)
- One request budget per process: two concurrent Parliament requests, one retry on a transient failure, and response caching (1 h for indexes and record pages, 4 h for documents, 24 h for member and committee registers, committee roles and delistings)

Agent-friendly output:

- Provenance: results carry a `source` with the record URL and its credit or licence, and search results a `data_as_of` timestamp with the Austrian offset when supplied
- Typed outcomes for unavailable records include `not_found`, `delisted`, `reference_only`, and `unsupported_family`. An eligible PDF-only document carries `format_unavailable`. Failures carry typed reasons (`invalid_filter`, `invalid_identifier`, `scope_too_broad`, `not_licensed`, `upstream_contract`) with a recovery hint.
- Paging that discloses what it removed: `count` is taken before delistings, `withheld` counts the rows dropped from the page, and `notices` report clamped limits and empty results. A page emptied by delistings can still have a `next_page`

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http austria-parliament-mcp-server https://austria-parliament.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add austria-parliament-mcp-server -- npx -y @cyanheads/austria-parliament-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "austria-parliament-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/austria-parliament-mcp-server"]
    }
  }
}
```

For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

No API key is required. Server and framework settings most often changed:

| Variable | Description | Default |
|:---|:---|:---|
| `ATPARL_CLAMP_LIMITS` | Clamp oversized `limit` or `outline_limit` with a notice (`true`) or reject before fetching as `invalid_filter` (`false`). Caps are 900 items, 800 members, 1,300 speeches, 2,300 sittings or calendar entries and 100 outline rows. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the other framework overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher to build, and Node.js v24+ to run the start scripts.

- **Clone and install**:

  ```sh
  git clone https://github.com/cyanheads/austria-parliament-mcp-server.git
  cd austria-parliament-mcp-server && bun install
  ```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http   # http://127.0.0.1:3010/mcp
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 127.0.0.1:3010:3010 ghcr.io/cyanheads/austria-parliament-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/austria-parliament-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/austria-parliament-mcp-server:latest"]`. To build locally, `docker build -t austria-parliament-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/config` | Optional server environment configuration (`ATPARL_CLAMP_LIMITS`). |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). Nine tools over Parliament items, sittings, schedules, documents, members, and reference data. |
| `src/services/parliament` | Parliament source boundary — request routes, delistings, the shared transport and cache, and response validation. |
| `src/services/parliament/items`, `proceedings`, `members` | Licensed projections for items, for sittings and documents, and for members. |
| `src/services/parliament/data` | Bundled reference tables: periods, item types, topics, keywords, EuroVoc terms, clubs, statuses and phases, speech kinds, member filter values. |
| `skills/` | [Austrian Parliament research guide](./skills/austria-parliament-guide/SKILL.md), also available as an MCP resource. |
| `tests/` | Vitest suites for each tool and the source boundary, with Parliament responses stubbed. |
| `docs/` | [Server design](./docs/design.md) and [directory tree](./docs/tree.md). |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, and pass `ctx.signal` to every Parliament call
- Register new tools in the `createApp()` `tools` array in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields
- Apply delistings and the licensed-field projection before anything reaches output

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
