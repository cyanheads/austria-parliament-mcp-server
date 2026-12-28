# austria-parliament-mcp-server design

## MCP surface

| Tool | Description |
|:--|:--|
| `atparl_search_items` | Find Austrian parliamentary business in either chamber, newest entered first. Filter by family, period, entry date, procedural status, or subject. Factual report and treaty metadata is opt-in. |
| `atparl_get_item` | Read one item's history by ID, Parliament URL, or citation, with stages, club votes, documents, gazette references, and optional speech turns. |
| `atparl_search_sittings` | Find Nationalrat and Bundesrat plenary sittings by period or date and get their published protocols. |
| `atparl_search_schedule` | Find scheduled plenary and committee meetings, including reservations, in calendar order. |
| `atparl_get_sitting` | Read one plenary sitting's agenda, speakers, and protocol links. Select a single agenda item when you know its ID. |
| `atparl_get_document` | Read a licensed parliamentary document as Markdown. Long documents return a filterable, paginated outline with section selectors. |
| `atparl_search_members` | Find members of Austria's parliamentary chambers and historical assemblies by name, mandate or committee. |
| `atparl_get_member` | Read a member's public mandates, functions, and biography by PAD, with optional committee roles and paginated plenary speeches. |
| `atparl_list_reference` | Look up periods, item types, topics, keywords, EuroVoc terms, clubs, status and phase codes, speech kinds, or committees and their latest agendas. |

All nine tools declare `readOnlyHint: true`, `openWorldHint: true`, and `idempotentHint: true`. The reference tool provides discovery for tool-only clients. The `austria-parliament-guide` skill resource covers bill-to-law research, written answers, historical rosters and quotations from plenary proceedings.

## Scope and sources

Support legislative research in German for the Nationalrat (NR) and Bundesrat (BR). Follow bills through both chambers to their Bundesgesetzblatt (BGBl.) citations, inspect club votes, read debate speech by speech, find members since 1918, and identify the asker and addressee of a written question using its published procedural metadata.

| Source | Role |
|:--|:--|
| [Parlament Österreich Open Data](https://www.parlament.gv.at/recherchieren/open-data) and [Daten und Lizenz](https://www.parlament.gv.at/recherchieren/open-data/daten-und-lizenz/index.html) | Covered filter results and history pages use CC BY 4.0 with dataset-specific exclusions. Parliamentary documents designated as free works are independently reusable. Attribute CC data as “Parlament Österreich, CC BY 4.0” with the source URL and note normalization or excerpts when applicable. |
| [Nutzungsbedingungen](https://www.parlament.gv.at/services/hilfe/nutzungsbedingungen/index.html) | Factual report and treaty metadata and the member speech index (251) are outside the open-data offer. Attribute them to Parlament Österreich under the website terms, which cover political reporting, political education, and private non-commercial use. Written-answer links come from the question history. The server does not retrieve answer pages or texts. |
| [Robots exclusions](https://www.parlament.gv.at/robots.txt) | Parliament delists individual items, people, and document subtrees here. Apply these exclusions independently of family and licence. |

The sitting index starts on 1920-11-10 for the Nationalrat and 1920-12-01 for the Bundesrat. Early protocols can be PDF-only. Resolutions begin with the XXII. GP. Press links appear from the XXI. GP and per-speech protocol documents from the XXVI. GP. BR paths place `BR` where NR paths place the GP. First Republic Bundesrat sitting paths use `BR1RP`. BR index rows carry the concurrent NR period, and most BR citation forms include a year. BR committee reports use `number/BR d.B.` without a year. Members include the Provisorische and Konstituierende Nationalversammlung. Scope excludes BR bill proposals, EU-scrutiny collections, the press-service search, video retrieval, and review-draft content. Review drafts can appear as references.

## Shared service

Use one service initialized in `createApp.setup`. All tools use this boundary with a fixed `https://www.parlament.gv.at` origin and injected fetch in tests.

```ts
type FilterId = 101 | 211 | 250 | 251 | 409 | 600 | 2008;
type Dimensions = Readonly<Record<string, readonly (string | number)[]>>;
type FilterQuery =
  | { showAll: true; sort?: { rnr: number; direction: 'ASC' | 'DESC' } }
  | { page: number; pageSize: number; sort?: { rnr: number; direction: 'ASC' | 'DESC' } };

interface ParliamentSource {
  filter(id: FilterId, dimensions: Dimensions, query: FilterQuery, signal: AbortSignal): Promise<FilterResult>;
  page(path: ItemPath | SittingPath | PersonPath, signal: AbortSignal): Promise<PageResult>;
  document(path: DocumentPath, signal: AbortSignal): Promise<DocumentResult>;
  delistings(signal: AbortSignal): Promise<Delistings>;
}
```

`FilterResult` is a validated envelope of `count`, `pages`, `lastSync`, headers, and positional rows. `PageResult` distinguishes validated page JSON from an HTML 404. `DocumentResult` distinguishes HTML, PDF, and 404. These are service-internal shapes. Tool handlers receive typed projections with the exclusions already applied.

- POST `/Filter/api/filter/data/{id}` with JSON dimension arrays. Use `js=eval` for all filters. The export view of 2008 omits the chamber, period, kind and active flag. The export view of 409 also omits the president flag and several identity columns. Add `showAll=true` or `page` and `pagesize`, and `sortrnr` with `ascDesc` where specified. Dimensions are ANDed, values within one dimension ORed, with inclusive number ranges and filter-specific date encodings. GET history pages and person records with `?json=TRUE`. Request slash-less item and person paths.
- Send a descriptive User-Agent. Share a cancellation-aware limit of two in-flight requests. Use 30 s ordinary and 45 s showAll attempt ceilings inside a total deadline shorter than the caller's transport deadline. Retry read operations only on transient network errors, 408, 429, 500, 502, 503, and 504 when time remains. Retry wraps fetch and body read, honors a bounded Retry-After, and preserves caller cancellation. Pass `ctx.signal` through queues, reads, and retries. Use bounded in-process caches keyed by normalized query and source variant. TTLs are 1 h for index and history data, 4 h for document content, and 24 h for filters 250, 409, 2008 and the robots policy. Recheck the current exclusions even on a hit in a document or index cache.
- Count decompressed upstream bytes during transfer before UTF-8 decoding each chunk. Cancel a body exceeding 64 MiB and return `upstream_contract`. Eligible PDF responses are confirmed from the status and media type, and their bodies are cancelled unread.
- Parse by `feld_name`, falling back to an unambiguous `label`. Use verified `rnr` for unnamed and ambiguously labelled columns. Verify required fields, row width, and JSON-in-string fields before projecting. Reject a header-only 200 or a malformed body as `upstream_contract`. A genuine in-range zero, such as 211 over the August 2025 recess, returns HTTP 200 with `count:0`, `pages:0`, its header, and `rows:[]`. Parse HTML into plain text and separately typed links, resolving relative URLs against the origin. Preserve upstream public RIS link schemes.
- Dates on input are real Gregorian `YYYY-MM-DD` strings with inclusive endpoints and start at or before end. An omitted endpoint is open except for the schedule, which defaults its start to today in Vienna. Translate only to a verified upstream encoding or apply the bound locally. Interpret naive Austrian dates and times in `Europe/Vienna`, independent of process timezone. For a calendar date, use its local date components directly. Never turn a local midnight into the previous UTC date. For timestamps such as `data_as_of` from `lastSync`, include the actual offset. Preserve a missing time as null.
- Fixed allowlisted routes are the sole fetch destinations. Parse caller IDs and links, rebuild a canonical path, and reject userinfo, unexpected ports, foreign hosts, dot segments, encoded path separators, unknown path shapes, and irrelevant query parameters. For document fragments allow documented RN (`#130`, `#RN/130`, `/RN/130`), plenary speech (`#RU_<digits>`, `#R_<digits>_<digits>`), and stage protocol (`#TOP_<digits>`, `#TEXTOBJ_<digits>`, `#Seite_<digits>(?:.html?)?`) selectors only and strip them from the network request. Validate redirect targets before following, then reapply path and delisting checks. Outbound links in results do not authorize any new fetch. Upstream HTML, titles, and transcripts are third-party data. Omit active markup and never treat it as instructions.

### Exclusions at projection

Build a path matcher from record-specific robots exclusions across user-agent groups. Match exact paths or slash-delimited descendants as directed by the exclusion, strip query/fragment for matching, and unify equivalent item and sitting path aliases (`/gegenstand/`, `/sitzung/`, and `/sitzunghis/`). A person or item can remain named in another record when its page alone is delisted. Suppress the delisted link and keep the permitted name or citation. A direct hit returns `{found:false, reason:"delisted"}` without fetching the record. Apply the same check to document, video, and protocol links, including links within Markdown. Keep the last successfully parsed policy until its cache expires. If a refresh fails with no fresh policy available, surface a retryable service error before serving filtered data.

Construct explicit licensed projections. Strip statements, portraits, presentation containers, and raw payloads. Identify question and answer records by family and by canonical route, citation, or structured relationship. Strip subject, title, description, quoted original question text, and document links from **every** question or answer representation. Safe links display the citation or a generic type label. Apply this rule before deriving relation labels, stage text, agenda text, press labels, outline entries, or index entries. Where a mixed HTML or text field repeats the excluded title or embeds its document, drop the affected fragment if it cannot be separated confidently. On the speech index, whose `Rede` can copy an excluded title without a link, suppress question/answer agenda labels instead of relaying them. Apply the same restriction to copied labels in sitting agenda/document navigation. Independently published stenographic reporting remains available as proceedings. Strip embedded question-document copies and links and redact identifiable quoted title/description or attached written-question text before returning a protocol section or outline.

Members expose names, mandate, committee and function dates and affiliations, and biography. Exclude contact data, §9 BezBegrBVG disclosures, media, activity, dedicated presidency sections, and portraits. For a licensed question return its procedural stages, deadline and named roles, and written answer citations, dates and links from the question history only. Do not use raw answer data to populate a record.

### Output and errors

Use strict Zod inputs and typed outputs. Every input has a description. `content[]` and `structuredContent` convey the same fields, links, notices, and text. Render clickable links and preserve Markdown document line breaks. Expose source URLs on results and distinguish CC BY data, free works, and website-index metadata.

List inputs use positive integer `page` (default 1) and `limit` (default 25), with per-tool row caps (`900` for `atparl_search_items`, `800` for `atparl_search_members`, `1,300` for `atparl_get_member` speeches, `2,300` for `atparl_search_sittings` and `atparl_search_schedule`, `100` for `atparl_get_document` outlines with separate `outline_page` and `outline_limit` defaults of 1 and 100) centralized in `page-limit.ts`. By default (`ATPARL_CLAMP_LIMITS=true`), requests over the cap clamp with a notice (`Requested limit <N> was clamped to <cap>.`), a `ctx.log.info` record, and the `atparl.pagination.limit_clamped` OTel counter (attributed only by `mcp.tool.name`); `ATPARL_CLAMP_LIMITS=false` rejects them pre-network with `invalid_filter` without mutating `inputSchema`. Return `items`, `count`, `page`, `next_page` (null at end), effective filters, and `data_as_of` where supplied. After local selection, count is the candidate count before delistings. For upstream-paged 101 and 600, use the upstream count and page boundaries. `withheld` counts delistings on the returned candidate page and `withheld_reason` is `delisted` when nonzero. Record any unrecognized item citations separately in `notices`. A fully withheld page can still have a next page. A successful zero echoes the validated effective filters, including dates and implicit period. A page beyond the end returns an empty page and null next page with the matched count. If the count is positive, explain that the page is beyond the end. Apply this check to the candidate page before delistings.

| Reason | Code | When and recovery |
|:--|:--|:--|
| `invalid_filter`, `invalid_identifier` | ValidationError | Unsupported values, malformed IDs, ambiguous lookup, or contradictory selectors. “Use atparl_list_reference for the valid values or supply an ID returned by the corresponding search tool.” Include the accepted formats for the field in question. |
| `scope_too_broad` | ValidationError | Title matching would fetch over 7,000 candidates. “Narrow the search by type, date, or topic and try again.” Include the scoped count. |
| `unknown_agenda_item`, `unknown_section` | ValidationError | The requested selector is absent. “Call the same tool without a selector and use an ID from its result.” |
| `not_licensed` | Forbidden | The requested content family is excluded. “Use the metadata from atparl_get_item or select an eligible parliamentary document.” |
| `upstream_contract` | SerializationError | A required response field is missing or an upstream route returns an incompatible body. “Retry the request once and retain the request ID if the error persists.” |

Use the framework's operational error codes for rate limits, timeouts, cancellations, and HTTP failures. A filter 404 is an upstream route error. 404 on a valid record path returns `{found:false, reason:"not_found"}`. Avoid raw request and response bodies in errors, logs, and caches of public projections.

## Item tools

### `atparl_search_items`

| Input | Type and mapping |
|:--|:--|
| `chamber` | `NR\|BR` to `NRBR`. If omitted, query eligible families in both chambers or infer the only eligible chamber for an NR-only family. |
| `type`, `subtype` | Optional friendly family and code from `item_types`, to `VHG` and `DOKTYP`. Resolve subtype codes case-insensitively and echo their canonical spelling. Select `type: "report"` or `type: "treaty"` explicitly for factual metadata under website terms. Untyped searches cover the open-data families. |
| `period` | Roman GP (including a trailing dot) or Arabic GP number, normalized to `GP_CODE`. Default to the current GP if neither period nor date window is supplied. |
| `date_from`, `date_to` | Inclusive entry dates to `DATUM_VON`, in ISO format. Filter 101 uses an exclusive upper endpoint. An empty endpoint matches nothing. Translate an explicit final day for Parliament and retain the caller’s inclusive dates in the echo. A lower-only query uses `9999-12-31` upstream. When a window is given, leave period unrestricted unless the caller supplies it. |
| `status` | One or more procedural codes 1–5, sent as strings in filter 101’s `STATUS` dimension. |
| `topic`, `keyword`, `eurovoc` | Validate `THEMEN` exactly. Resolve `SW` and `EUROVOC` in their respective vocabularies, preferring exact spelling, then a unique case- and accent-folded match. Send and echo ambiguous or unknown terms verbatim. Omit `""` and reject whitespace-only values before fetching. |
| `club`, `person` | Resolve the club short name or confirmed letter in the item vocabulary for the selected chamber and period, then send the short name as `FRAK_CODE`. Reject ambiguous letters and request the period or short name. PAD maps to `PAD_INTERN` as a positive digit string. |
| `number`, `number_from`, `number_to` | An exact number or an inclusive pair to `INRNUM`, serialized as strings. Exact means `[n,n]`. Use mutually exclusive selectors. |
| `title_contains` | Local contiguous phrase using `search-text.ts`. Fold case and accents, normalize dashes, quotes and apostrophes, drop soft hyphens and collapse whitespace. Preserve word boundaries around hyphens and match punctuation-only queries literally. Reject combining-only values that fold to empty/blank pre-network (`invalid_filter`), reject an explicitly selected written-question family, omit written questions from a mixed title query, and echo the effective scope. |
| `page`, `limit` | Shared pagination. |

| Family | NR `VHG` | BR `VHG` | Path families and citation evidence |
|:--|:--|:--|:--|
| `government_bill` | RV | — | `I`, e.g. `203 d.B.` |
| `treaty` | RVS | — | `I`, e.g. `960 d.B.` in XXVII. |
| `motion` | ANTR | ANTR-BR | `A`, `A-BR`, `UEA` and other verified mappings. E.g. `438/A(E)-BR/2026` lives at `BR/A-BR/438`. |
| `committee_report` | AUB | AUB-BR | `I`, `I-BR`; NR uses d.B. as bills do. Use the actual row path and citation for BR. |
| `report` | III | III-BR | `III`, `III-BR`. Examples are `III-100 d.B.` in XXVIII and `III-928-BR/2026 d.B.`. |
| `resolution` | BNR | — | `BNR` and verified `BS`, `BSE`, `BSESM` (`BSESM`, `BSESMP`) subtype mappings. |
| `petition` | PET | — | `PET`. |
| `citizens_initiative` | BI | — | `BI`, e.g. `13/BI` in XXVIII. |
| `written_question` | J_JPR_M | J_JPR_M-BR | Send `DOKTYP:["J","JPR"]` or `["J-BR","JPR-BR"]` explicitly, narrowed further if requested. `JPR-BR` uses `J-BR` in the observed listing. Oral `M` and `M-BR` are outside the selector. |

Build the type filter as a union of eligible family predicates within a chamber. Where the API cannot express a mixed union without bringing in oral questions or unsupported families, query disjoint scopes and merge sorted streams by `WENTRY_ID`. A single upstream query is preferable when its `VHG` and explicit `DOKTYP` sets exactly encode the requested union. Verify each row against the scope before projecting. Search ordinary scopes with `sortrnr=27&ascDesc=DESC`. For a merged page, fetch `Math.max(100, limit)` (bounded by cap `900`) ordered candidates per partition to establish the global page boundary without unnecessary serial continuations, or consume in order until that boundary. Sum disjoint counts and use one shared effective limit. For `title_contains`, probe scoped counts at `pagesize=1`, reject over 7,000 before `showAll`, then filter the complete permitted scope, sort by WENTRY_ID, and page the cached projections. Date-only sorting can repeat or omit rows at a page boundary.

Output each row's ID and URL from `HIS_URL`, source citation `ZITATION`, chamber `NRBR`, concurrent period `GP_CODE`, family `VHG`, subtype code/label `DOKTYP/DOKTYP_LANG`, title or null `PFAD`, entry date `DATUM_VON`, status code/label `STATUS`, legacy `phase` from `PHASEN_BIS` (zero-padded status in observed rows), topics `THEMEN`, keywords `SW`, EuroVoc `EUROVOC`, positive PAD strings `PAD_INTERN`, club names `FRAK_CODE` with verified period-letter aliases, and the third-reading vote when present `VOTE_YES/VOTE_NO/VOTE_TEXT`. Retain source vote text and the roll-call comment (`VOTE_COMMENT`). A complete published tally (accepting `,` or `;` separators, optional `davon`, and an optional trailing `; <explanation>`, while keeping incomplete or invalid-ballot tallies unstructured) supplies a `roll_call` object with `cast`, `yes`, and `no`. No last-action date is inferred from the list. PAD ordering carries no role information. Status 5 is closed in the listing. On a genuine zero, point to the requested vocabulary. Distinguish listed terms without hits from unlisted ones. Suggest related terms from both tables only for nonblank unlisted terms, keeping the vocabulary label on each suggestion.

Only written-question rows carry `question`. Read the complete terminal marker before the club attribution in `PFAD`, never subject prose. Recognize `open` (a deadline), `answered` (ordered citations including addenda), `answered_orally`, `urgent`, `withdrawn` and `not_answered`. Use `deadline: null` and `answers: []` where absent. Return `question: null` for an unrecognized ending, invalid date or partial citation list. This projection makes no history requests. A deadline can remain indexed after a reply, so use the question history to verify dates.

Keep nonblank published item club tags even when no letter is known. An empty tag list indicates missing index associations. The filter-101 vocabulary follows observed tags by chamber and period, including sparse and empty historical scopes. Member affiliation values come from the separate filter-409 register.

Report searches use the report family for each selected chamber and return factual index metadata under Parliament's website terms. Verify the report subtype, chamber, route, and citation against the row.

### `atparl_get_item`

Accept exactly one of `id` (canonical e.g. `XXVIII/I/203`), `url` (absolute Parliament URL or `/gegenstand/…`), or `citation` (with `period` for NR unless a numbered Beilagen citation supplies it). Recognize the citation's family suffix via the reference table. For BR infer the chamber from the BR citation and verify the returned year for citation forms that include it. Resolve `number/BR d.B.` via `/gegenstand/BR/I-BR/{number}` and verify the committee report citation. Verify the returned record identity when a type shares its path namespace. Accept `28/ME` as a recognized citation with a reference-only outcome, and provide the official URL without fetching review-draft content. Direct written-answer IDs return `not_licensed`.

Normalize `dB`, `d. B.`, `der Beilagen` and `BlgNR` on the caller’s Nationalrat Beilagen citation. Accept optional `RV`, `ErläutRV`, `ErlRV` and `AB` prefixes and a trailing Arabic or Roman GP, optionally parenthesized. Reject conflicting periods and bare numbers. `11416 BlgBR` resolves as `11416/BR d.B.` without a period. Preserve the published citation and validate the subtype on the shared route. `2521/AB` remains a written answer.

An official item ID or URL in an unsupported family returns `found: false`, `reason: "unsupported_family"`, the family code, and the canonical URL without fetching the item. After verifying delisting, envelope shape, path identity, and citation match, recognized out-of-scope subtypes sharing `I` (`EBR`, `VOLKBG`, `GABR`, `GABR13`, `RVEU`, `RVVB`, `RVESM`) or `I-BR` (`APNR-BR`) paths also return `found: false`, `reason: "unsupported_family"` with `family` set to the `doktyp`, verified `citation`, and canonical URL; unrecognized `doktyp` values stay `upstream_contract`. Delistings take precedence. Reject malformed selectors at the input boundary.

For ordinary items return canonical ID, citation, chamber and concurrent period, type and subtype, title, description, short information, status number and plain text, ordered phases, documents, gazette references, related items, named people, topics, keywords, EuroVoc, and press links. Optional `fields` selects a nonempty list of top-level history fields, such as `["gazette", "votes"]`. The selector preserves the outcome, source attribution, and available identity fields. Omit it to return all history sections. Use `progress[].id/name/empty` as phase availability and join `phase[].id` for details. Preserve stage order, normalized dates, text, phase association, typed item/sitting/committee links, and `fsth` RN anchors. Combine related records from `reference` and typed item links in stage/status text, by canonical path, preserving relationships and citations. Excluded subjects never supply a label. Extract permitted item, phase, and stage document groups with titles and HTML/PDF alternatives.

Stages omit speech arrays by default. Return `speaker_count` for published lists using the eligible turns, including repeat speakers. A published empty list gives zero and an absent list leaves the count absent. With `include_speeches: true`, return ordered arrays instead of counts for selected stages. Decode named columns in `reden.data` for speaker name, club letter, PAD from person link, speech kind, protocol RN URL, and Mediathek URL. Written questions expose no speech content or counts.

The detailed vote projection includes phase, chamber, originating stage `date` (`YYYY-MM-DD` or `null`), reading or decision, outcome, source vote text, and clubs with `name`, `code`, `seats`, and `in_favor` where available. Parse only top-level club positions, interpreting a standalone dash as an empty side and retaining any parenthetical breakdown as source text. Preserve the full split-vote description and leave the club list empty when there is no single set of positions. Retain a published unanimity or qualified majority line even when the club list is empty. Read roll-call counts from the individual stage because several votes can share a phase, accepting `;` or `,` before `davon`, optional `davon`, and an optional trailing `; <explanation>` while leaving incomplete or invalid-ballot tallies unstructured. Prefer a matching third reading for the phase's structured `vote.result` and `fraction` seat counts. Otherwise require a unique matching stage in that phase and chamber. Resolve historical letters and short names by period and chamber. Votes by individual members can appear in the transcript as proceedings.

Report histories return factual metadata including the published title, dates, procedural references, and canonical URL. Nationalrat report citations require a period. Bundesrat report citations identify their year, which must match the history. Keep published combined citations such as `III-109 und Zu III-109 d.B.` and accept the primary citation for lookup. Preserve verified citations and separate source terms on related report records. Exclude report narrative and attachments from all report projections.

Treaties use the Nationalrat `I` path and `d.B.` numbering. Keep their factual metadata, votes, linked documents and gazette references under the applicable source credits. Withhold `shortinfo` by returning `short_information: null`. Citizens’ initiatives use `BI` and CC BY 4.0 metadata. Include people only with a valid Parliament person link. Apply free-work rules separately to eligible documents and exclude statements in either family.

Use `status.bgbllinks` to emit normalized gazette citation, RIS URL and `Dokumentnummer` for BgblAuth links, with other legal-reference links labelled separately. Example `203 d.B.` in XXVIII links to `BGBl. I Nr. 66/2025`, RIS `BGBLA_2025_I_66`. The gazette identifier joins to the Austrian RIS promulgated and consolidated law collections. The Parliament bill, committee, debate, and resolution citations identify legislative proceedings.

For written questions, project phase stages with their phase IDs, followed by top-level stages. Return named procedural roles, the filing deadline, safe sitting and protocol links, and only recognized procedural labels. Preserve withdrawals and urgent debates. Unknown text stays null. A `Mündliche Beantwortung` stage has `kind: "answer"` and establishes an oral reply only.

Collect `Schriftliche Beantwortung` links in stage order, matching each citation to the correct chamber and answer path. Append unmatched explicit `Beantwortung` references with a null date. Deduplicate by canonical path before removing delisted URLs so safe citations and dates survive. Never fetch answer pages. `answers` holds the full list and `answer` its first entry. Both are independently selectable and default to `[]` and `null` for a question without a written reply. `XXVIII/J/394` links `405/AB` and `410/AB`, while `BR/J-BR/3713` supplies an undated reference.

## Sitting and document tools

### `atparl_search_sittings`

Inputs `chamber` (NR/BR, omitted means both), `period`, `date_from`, `date_to`, `page`, and `limit` use the item defaults and pagination. Send `NBVS:[NRSITZ|BRSITZ]`, `GP_CODE` if set, and `DATUM` for bounded ranges with an exclusive upper endpoint. Apply inclusive calendar bounds locally, including one-sided windows. Fetch the whole scoped list using filter 211, sort date descending then by chamber/period/number, and page from cache. Use `NBVS` for chamber, `GP_CODE` for period, `DATUM` for date, unique labels `uri`, `inr`, `Zitation`, and `Gesamtprotokoll` for stable ID, number, citation, and HTML/PDF protocol links. Two headers have label `Art`; neither is a fallback for chamber. Missing publication links are null. Examples `44/NRSITZ`, `982/BRSITZ/2025`. A recess or an earlier unsupported search window can return zero with the window echoed. Mark the coverage start when the requested window predates it.

### `atparl_search_schedule`

Use calendar filter 600 for planned events, including those with no archive identity yet. Default `date_from` to today in `Europe/Vienna` and leave `date_to` open. Reject reversed windows. Send `DATERANGE` with an exclusive upper bound for an inclusive final day. Send `TERMINART` values `Plenarsitzung` and `Ausschusssitzung oder Ausschuss`, narrowed by `kind` (`plenary` or `committee`), and `GREMIUM` for an optional chamber. Page upstream in ascending date order (`rnr=2`), then apply delistings.

Return date, decoded title, chamber, kind and local `start_time` (`..:..` or missing becomes null). Set `reserved` only for explicit reservations. Preserve published sitting or committee URLs, including committee session parameters. A calendar entry need not have a URL. Archive searches extending into the future point to the schedule.

### `atparl_get_sitting`

Accept `url` (including verified `/sitzung/…` and `/sitzunghis/…` aliases, canonicalized to `/gegenstand/…` across `NRSITZ`, `BR/BRSITZ`, and `BR1RP/BRSITZ`) or `chamber` and `number` with `period` for NR. BR number selectors address the postwar series at `/gegenstand/BR/BRSITZ/{number}`. Use the returned `BR1RP/BRSITZ` link for the earlier series. The default outline preserves debate IDs and order, with a speaker count when the list is published. `agenda_item` selects the debate ID and part as a pair and includes its speakers. An explicit `include_speakers` selects the projection in either case. Return ID, citation, chamber, concurrent period, title, local date from `einlangen`, agenda/protocol/table-of-contents document groups, agenda items, press links, and `withheld` (counting delisted eligible links dropped across deduplicated `documents`, `press`, and returned `agenda` `relations`/`speakers`, scoped to `agenda_item`, `0` when clean and omitted on `found: false`; `withheld_reason: "delisted"` plus a URL-free notice when nonzero). Deduplicate document links by canonical URL across `agenda`, `documents`, and `stdocuments`.

Decode `content` as record, debate block, and protocol block. Take debate order, `id`, `part`, TOP label, kind, title, local start/end, limit in minutes, and relations from `past_debates`. Preserve a joint debate's TOP range. Those speakers belong to the joint debate as a whole. Speaker tuple indices 0/2/3/5/6/7/8 supply order, display name with club letter, PAD, kind, local start, duration, and limit. Preserve original kind code with its official German label from Parliament's protocol legend (`p`/`c` stay `"Pro"`/`"Contra"`, unrecognized codes stay `null`) and normalize duration to seconds.

Join Mediathek groups by sitting and `DEBATTE`. On multi-day sittings a path segment such as `/2` selects the agenda day while `DEBATTE_TEIL` orders continuations within it. A stale TOP on such a group is acceptable only with matching header and child keys and a corroborated speaker sequence. Ignore chair and interruption keys. Reject conflicting speaker keys and repeated or backward continuation parts. For a single agenda entry, combine increasing parts even when the first is empty or the children carry a later part than the header. A continuation without a key needs a unique TOP assignment or an ordered, name-checked continuation.

Skip procedural headings, voting labels, calls to order and named NR/BR chair turns. Keep external offices such as `Präsidentin des Rechnungshofes`. A listed point of order can be the member’s actual turn. Use identity and available start times to distinguish it from earlier interventions. Keep the opening turn through `(fortsetzend)` and through an interrupted bare-name resumption only when full names agree, the speaker is listed, the previous turn was not a rapporteur and the roster does not show consecutive speeches by that speaker. A non-interruption procedure resets the interruption state. For BR TOPs, drop a single unlabeled opening report when the remaining sequence matches and the unshifted sequence fails, or there are no floor speakers.

Parse names after stripping HTML, trailing parentheticals, degrees and office text, including commas within leading portfolios. Fold given-name hyphens to spaces. Require agreement of nonempty given names for a hyphenated surname matched by one segment. Preserve the verified ordered prefix when times are absent. After a gap, match unused turns in order only on mutually unique nearest starts within 150 seconds and compatible identities. Compare local clocks across midnight. Leave uncertain links null and report a scoped alignment notice. Never substitute the rapporteur’s video for an absent floor video. Check delistings on each matched HTML and video link. Before XXVI, structured progress can be absent even when a full protocol is published.

### `atparl_get_document`

Input `url` is an official `/dokument/…` path or absolute URL from another result. Canonicalize `/dokument/`, period, and family segments to uppercase while preserving filename case and fragments before licence, delisting, and fetch checks. Accept optional `section` from the returned outline or an RN (`#130`, `#RN/130`, `/RN/130`), plenary speech (`#RU_<digits>`, `#R_<digits>_<digits>`, normalizing to `ru-<digits>`), or stage protocol (`#TOP_<digits>`, `#TEXTOBJ_<digits>`, `#Seite_<digits>(?:.html?)?`, normalizing to `top-<digits>` / `textobj-<digits>` / `seite-<digits>` with zero-padding preserved) fragment from the URL on HTML `NRSITZ`/`BRSITZ` protocols. If both selectors are supplied, require them to agree. Parse exact path patterns for licensed document families (`I`, `A`, `AUB`, `BNR`, `PET`, `BI`, `NRSITZ`, `BRSITZ`, and verified BR and motion variants), including `A_-_`, `B_-_` and `C_-_` speech files and `SEITE_<digits>.html` sitting pages. Use family and document variant policy before fetching, and recheck a redirect. Refuse questions, answers, statements (`SN*`), and families outside the allowlist. A licensed PDF input yields its URL with `found:true, reason:"format_unavailable"`. No OCR or PDF text extraction.

Committee agenda HTML and PDF paths (case-insensitive on `/dokument/`, period, and family) are recognized and return `not_licensed` without a fetch. Committee reference results can link directly to those agendas. Report attachment routes remain outside the document allowlist.

Before indexing a plenary protocol, remove question and answer copies introduced by an explicit `hat folgenden Wortlaut` heading. The copy may span several pages. Resume at the closing separator, chair turn or next speech or agenda item. Keep page and agenda anchors available for navigation to the remaining text.

Parse the document body to Markdown, excluding chrome, active content, hidden navigation, and prohibited material. Keep speech including interjections and its closing chair line as published. One speech normally returns full text. A converted body exceeding 40,000 UTF-8 bytes returns an outline and a disclosure with the measured size. For a full protocol, read actual `p.randnummer[id]` identifiers (e.g. `130`, `42.2`), pre-XXVIII `<a name="RU_<digits>">` / paired `R_<digits>_<digits>` speech anchors (deduplicated across page breaks as `ru-<digits>` with `rn: null` and `#RU_<digits>` URLs), and heading boundaries. Keep `<a name="TOP_<digits>">`, `<a name="TEXTOBJ_<digits>">` and `<a name="Seite_<digits>.html">` out of default outlines; when selected by fragment or `section`, resolve on demand from the anchored licensed block through its containing outline section (merging subsequent non-anchored sections while within 40,000 bytes), returning `rn: null`, canonical `#TOP_<digits>` / `#TEXTOBJ_<digits>` / `#Seite_<digits>.html` `section.url`, and `next_section` pointing to the next outline section ID (or `null`). RN entries preserve their labels, anchor URLs, and section IDs. Keep non-anchored headings inside an open anchored (`rn` or `ru`) section until the next anchor or 40,000-byte cap, while pre-anchor frontmatter and non-anchored documents split on headings. Use textual headings for other long documents. Group blocks into positional sections when headings or anchors are absent. A table stays in one section. A legislative comparison with a header row renders as a GFM table and keeps each amendment in its source column. Heading labels and ATX heading Markdown collapse HTML `<br>` and surrounding whitespace to a single space without changing table-cell `<br>`. A plain paragraph can continue on the next section. Preserve an indivisible formatted block in one explicitly selected section even when it exceeds the outline threshold. A returned section preserves all its content and can point to the next section. Never silently slice an output. Branches return canonical URL, applicable source credit, and either Markdown, an outline, or the typed unavailable/missing outcome.

Filter licensed outline labels by literal, case- and accent-folded `outline_contains` before paging. Preserve document order, original IDs and `next_section` navigation across filters. Return `outline_count`, `outline_next_page` and `has_more`. Explain empty matches and past-end pages. Combine any clamp notice with navigation guidance. Reject outline inputs with `section` or an anchor before fetching (`invalid_identifier`). On a whole short document disclose ignored outline options.

## Member and reference tools

### `atparl_search_members`

| Input | Mapping |
|:--|:--|
| `chamber` | `NR\|BR\|PN\|KN` to `ATTR_JSON.mandate_detail.gremium_name` with German form values. |
| `period` | Map an NR GP or historical assembly/BR era to `ATTR_JSON.mandate_detail.gp_text_full_short` using the exact source label. With `all`, use the selected NR or BR chamber without a period dimension. |
| `sitting_on` | Resolve the Austrian calendar date to a chamber period or era, or check it against the supplied period. On a shared boundary require the caller to choose a period. Match the date inclusively against the same mandate as the affiliation filters, before deduplication and paging. |
| `club`, `electoral_party`, `bundesland`, `constituency` | Exact values from the member dimensions in `atparl_list_reference`. Resolve verified club short names and letters to the exact register value for the chamber and period before querying; prefix `ATTR_JSON.mandate_detail.` and use keys `fraktion`, `wahlpartei_full_txt`, `wahlkreis_bundesland`, `wahlkreis` respectively. |
| `gender`, `presidents_only` | `M\|W` to `GESCHL_CODE`, true to `PRAES:["J"]`. |
| `name_contains` | Normalize like title phrases. Also accept reordered comma- or space-separated whole name parts, each using a separate occurrence within one display, citation or former name. Keep partial substring matching and reject a folded blank before fetching. |
| `committee` | Full filter-2008 path from `atparl_list_reference`. Infer chamber and NR period before defaults. Reject unknown paths, contradictory scopes and `period: "all"` with `invalid_filter`. |
| `page`, `limit` | Shared pagination. |

Default to current GP for NR. BR uses the official historical label “ab 19.12.1945: Bundesrat” for its modern era. When a concurrent NR GP is requested for BR, intersect BR mandate dates with the GP interval locally, including open-ended mandates. BR records retain their source era. PN and KN select their single historical label. Use the verified member dimension values and check period, chamber, and affiliation predicates against the **same mandate** locally so a person is not selected by a combination from unrelated mandates. Return the person's recorded mandates once a match is established. Fetch the scoped filter-409 set whole, sort by German name then PAD, deduplicate by PAD, and page from a 24 h cache. Use `ATTR_JSON` and name column to emit name, former names (`fruehere_namen_nvg`), PAD, active flag, source URL, and mandates with chamber, period/era, from/to, constituency, Bundesland, club, and electoral party. A missing birth or affiliation field stays absent or null as the schema specifies. State the scope in the zero-hit notice.

An all-period search requires a nonblank name and accepts gender and president filters. Club, electoral party, federal state, and constituency require a concrete period. A cold all-period search loads the full scoped chamber roster within the shared upstream deadline and response-body limits. Other names reuse the roster for the same upstream filter scope. Match only people with a mandate in the selected chamber, return their recorded mandates with their original labels, and echo `filters.period: "all"`.

For a committee roster, query filter 250 by `GP`, then match the full committee path against 2008 and the person’s PAD against 409. Convert `/PAKT/VHG/XXVIII/A-VF/A-VF_00001_00938/index.shtml` to `/ausschuss/XXVIII/A-VF/1/00938`, retaining the final identifier’s leading zeros. Parse the final interval in column `#4`, treating a single date as open. Exclude historical register pointers without roles. Preserve distinct functions and tenures in `committees` before paging people. Report gaps in register joins and disclose `committee_source`.

On `sitting_on`, the role and a qualifying mandate must both cover that day, inclusively. Otherwise an active committee selects open roles and mandates. For dissolved committees and an ended concurrent NR period on a BR committee, select tenures overlapping the scope and a qualifying mandate. Keep dissolved BR bodies such as `/ausschuss/BR/A-WA-BR/1/00211` distinct from an unknown code. A listed committee can have zero structured roles.

### `atparl_get_member`

Input `pad` is a positive digit string. Read `headingbox`, `personInfo`, `biografie.mandatefunktionen`, and `biografie.kurzbiografie` for name, active status, mandates and functions with periods and dates, birth date/place from `gebtext`, occupation, career, and education. Biography keys are optional. Preserve active/open-ended intervals.

`include_committees: true` queries filter 250 with `PAD_INTERN:[pad]`. Return recorded roles since the XX. GP with name, code, role, chamber, period, inclusive `from` / `to`, separate `committee_source` and `committee_notices`. Keep roles absent from the committee directory under their own codes. Speech filters apply only to speeches.

With `include_speeches:true`, accept `page`, `limit`, and optional `period` (a concurrent Nationalrat Roman or Arabic legislative period via `sittingPeriod()`) for the nested speech list. POST filter 251 with `PAD_INTERN:[pad]` and `showAll=true`. Map `GREMIUM`, `GP_CODE`, `SITZUNG`, `Rede`, `fromDate`, and the unnamed protocol and video columns by `rnr=6` and `rnr=7` respectively. Normalize the chamber (e.g. `N` represents NR in the capture), emit a query-free sitting link, and keep full-protocol RN, `#RU_`/`#R_`, or per-speech anchors as returned after filtering. Derive `date` and intra-sitting `positionOf` seconds-of-day from valid positive Mediathek `TS` query parameters (`^[1-9]\d{0,10}$`, UTC year 1970–9999) read as UTC calendar/clock fields (Parliament encodes Austrian local wall-clock time as UTC epoch in both CET and CEST); fall back to `fromDate` (and protocol filename clock) when `TS` is absent or invalid, emitting one page-level notice only when at least one visible item on the returned page used the fallback. Sort newest date then sitting, with a stable intra-sitting order based on the recorded protocol/video position and source order for exact ties. `Sortier` repeats within a sitting. When `period` is supplied, filter locally over the cached Filter 251 rows across both NR and BR speeches before `count`, delistings, `next_page`, and `has_more`, echo `speeches.period` (omitted when unset), and emit a notice if zero speeches match. Output chamber, sitting reference, date, safe agenda label, protocol link, video link, source attribution, and nested pagination. The index can already contain the exact RN/130 and Mediathek timestamp used by a bill history and sitting.

### `atparl_list_reference`

Input `topic` is one of the values below, with optional `period` and `chamber` only for `clubs` and `committees`. Committee filters default to the current GP where applicable. Return the topic's typed entries, effective scope, and source attribution. Bundle reference metadata derived from live form values and checked against rows. Preserve source spelling.

| Topic | Entries |
|:--|:--|
| `periods` | GP code, dates, applicable chamber, coverage, and exact filter-409 labels. Use public stable keys for BR First Republic and modern BR eras whose source `gp_code` is BR. |
| `item_types` | Friendly family, chamber, `VHG`, `DOKTYP`, German label, citation suffix and verified path ITYP. Distinguish browse-only relation citations such as `ME`. |
| `topics` | Exact `THEMEN` values. |
| `keywords`, `eurovoc` | Unscoped `SW` and `EUROVOC` options from Parliament’s `FP_001` form, with original spelling in both `code` and `label`. |
| `clubs` | Item club short name and confirmed letter by chamber and period, including verified historical tags such as NR `OK` and BR `OF` in XIX. Explain an empty item vocabulary and retain the separate member-filter group with exact searchable club labels, electoral-party values, Bundesländer, and constituencies. |
| `status_and_phases` | German labels for numeric status and phase codes when confirmed, preserve raw unknown or source-specific codes. |
| `speech_kinds` | `p` = Pro, `c` = Contra, plus official German labels from Parliament's stenographic protocol legend for `bg`, `rb`, `sr`, `tb`, `un`, and `wm`. Unrecognized future codes keep a `null` label. |
| `committees` | Filter 2008. Send `GREMIUM`, NR `GP_CODE`, committee kinds with `AUS_ART` (AUS/UA/USA), and BR `AKTIV` as applicable for active and dissolved records. Return chamber, period, type, name, URL, overview from `SITZUNGEN_LINK`, and latest agenda links from `RECENTAGENDA`, with status and dates from `AKTIV/AUS_VON/AUS_BIS`. For BR query both active and dissolved committees and select those overlapping the requested NR period. Return the full `LINK` as `code` for member search. Committee agenda links are references to Parliament's site. |

Item type options can be inspected with `POST /Filter/api/filterform/form?fbez=FP_001` and a scoped `NRBR` and `VHG` body. Verify citation suffix–ITYP pairs against actual matching rows before advertising citation resolution. Preserve unknown club codes as upstream data. Never guess a historical letter whose correspondence is ambiguous. Period labels are literal source values, including the end date as printed in the member filter label.

### Verification limits

An advertised form value establishes an accepted selector. An observed row establishes its citation and path mapping. Verify each historical motion subtype or club alias against a matching record before publishing it as routable. Available BR question rows establish the index family and the `JPR-BR` path alias. Use a BR question history when checking whether its procedural labels differ from the NR labels. Check BR committee status filters directly with 2008 and verify any BR speech-index chamber token with an actual 251 row before mapping it.

## Application and packaging

Support Bun and Node.js, STDIO and stateless Streamable HTTP. The upstream is free and keyless; `ATPARL_CLAMP_LIMITS` (default `true`, parsed lazily via `parseEnvConfig` and validated in `setup`) is the sole optional server environment variable. Use framework auth and transport configuration. No native helper is required. Register the nine tools explicitly with `createApp({ tools: [...] })` and initialize the shared service in `setup`.

| Surface | Identity |
|:--|:--|
| App `name` and `title`, display/machine names, Docker and MCPB | `austria-parliament-mcp-server` |
| npm name, README H1 and badge, installation snippets, npx/bunx commands in both plugins, `server.json` `packages[].identifier` | `@cyanheads/austria-parliament-mcp-server` |
| MCP Registry `server.json` name and package `mcpName` | `io.github.cyanheads/austria-parliament-mcp-server` |
| Author | Casey Hand &lt;casey@caseyjhand.com&gt; (https://caseyjhand.com) |
| Description | Trace Austrian Parliament bills through club votes and debates, read plenary protocols, and look up members via MCP. STDIO or Streamable HTTP. |
| `server.json` description | Trace Austrian Parliament bills through club votes and debates, read protocols, and look up members. |

Set `createApp()` `name` and `title` as above and `usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' }`. Usage reporting is opt-in through `MCP_USAGE_REPORTING=true`.

### Server instructions

The `createApp()` `instructions` string in `src/index.ts` is authoritative. It covers German search terms and Austrian calendar dates, `atparl_list_reference` for periods, item types, and club codes, the item ID, PAD, and protocol-link chains between tools, delisted records and written-question limits, attribution with the source URL and reuse terms, and treating returned parliamentary text as third-party source material.

## Implementation and verification

1. Establish the request boundary, reference data, date and licence rules. Connect items and reference tools using the same validated paths and exclusions.
2. Add sitting, schedule, document, and member tools against that boundary, then verify the nine registrations and end-to-end chains.

Exercise the following contracts with fixtures and read-only live calls against Parliament.

| Case | Expected result |
|:--|:--|
| 101 NR and BR searches, including no family, explicit written questions, and invalid dimensions | Stable adjacent WENTRY_ID pages with no overlap. NR `J/JPR` and BR `J-BR/JPR-BR` are explicit outbound selectors. No oral `M` or `M-BR` rows. Unknown enums fail before network. Exact terms and an in-range zero report effective filters. |
| Ordinary and closed/pending item histories | XXVIII `203 d.B.` resolves to its legislation, distinct second/third reading and BR result, RN/130, and `BGBLA_2025_I_66`. `438/A(E)-BR/2026` resolves through `A-BR`. `3000/J` has dated `2521/AB` metadata. A pending question has a deadline and null answer. |
| Relayed question data and path exclusions | Seed unique restricted strings in direct titles, statuses, subjects, link text, speeches, agenda/navigation, Markdown fragments, and redirects. Assert absence from both MCP outputs and errors. Test delisted person links, petition rows, and NR 19/63 document paths, plus a distinct adjacent path such as sitting 190. |
| 211 sitting dates and 409 member dates | Use the duplicate `Art` header, a recess date range, a missing protocol, and midnight plus DST timestamps under two process timezones. BR search period and direct BR path agree. Verify modern and historical chamber labels, multiple mandates, null biography fields, and same-mandate matching. |
| 44/NRSITZ, 982/BRSITZ/2025, and XXV NRSITZ 100 | Use split debates, chair turns, mismatched names, start-time rounding differences, and an old sitting without progress. RN/130 identifies the same speaker across the index, history, and sitting. |
| Documents and 251 member speeches | One speech reads whole, full protocol outlines, RN fragments and section IDs resolve, and eligible PDF inputs return their source URL. Reordering unnamed 251 columns leaves links attached to the right fields. Repeated Sortier values do not duplicate or skip a speech from a cached list. |
| Errors and MCP dispatch | Distinguish a true empty, HTML 404, response missing `count` or `rows`, filter HTTP failure, timeout, cancellation, and unavailable licence policy. Check all nine tools through STDIO and HTTP, including output parity, scope notice and typed recovery. |
