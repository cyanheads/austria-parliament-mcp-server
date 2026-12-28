# austria-parliament-mcp-server - Directory Structure

Generated on: 2026-12-28 03:18:51

```text
austria-parliament-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── austria-parliament-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       └── definitions/
│   │           ├── get-document.tool.ts
│   │           ├── get-item.tool.ts
│   │           ├── get-member.tool.ts
│   │           ├── get-sitting.tool.ts
│   │           ├── list-reference.tool.ts
│   │           ├── search-items.tool.ts
│   │           ├── search-members.tool.ts
│   │           ├── search-schedule.tool.ts
│   │           └── search-sittings.tool.ts
│   ├── services/
│   │   └── parliament/
│   │       ├── data/
│   │       │   ├── clubs.json
│   │       │   ├── item-terms.json
│   │       │   ├── item-types.json
│   │       │   ├── member-clubs.json
│   │       │   ├── member-dimensions.json
│   │       │   ├── periods.json
│   │       │   ├── speech-kinds.json
│   │       │   ├── status-and-phases.json
│   │       │   └── topics.json
│   │       ├── items/
│   │       │   ├── item-history-schema.ts
│   │       │   ├── item-history.ts
│   │       │   ├── item-identity.ts
│   │       │   ├── item-search.ts
│   │       │   ├── item-terms.ts
│   │       │   ├── item-votes.ts
│   │       │   ├── question-history.ts
│   │       │   ├── question-index.ts
│   │       │   ├── roll-call.ts
│   │       │   ├── website-attribution.ts
│   │       │   └── written-answer-citation.ts
│   │       ├── members/
│   │       │   ├── committee-memberships.ts
│   │       │   ├── get-member-record.ts
│   │       │   ├── member-schemas.ts
│   │       │   ├── member-speeches.ts
│   │       │   └── search-member-records.ts
│   │       ├── proceedings/
│   │       │   ├── document-markdown.ts
│   │       │   ├── document-path.ts
│   │       │   ├── document-table.ts
│   │       │   ├── schedule.ts
│   │       │   ├── sitting-path.ts
│   │       │   └── sitting-record.ts
│   │       ├── blank-as-unset.ts
│   │       ├── committee-index.ts
│   │       ├── common.ts
│   │       ├── page-limit.ts
│   │       ├── parliament-origin.ts
│   │       ├── reference-data.ts
│   │       ├── restricted-record.ts
│   │       ├── search-text.ts
│   │       ├── source.ts
│   │       └── transport.ts
│   └── index.ts
├── tests/
│   ├── helpers/
│   │   └── page-limit.ts
│   ├── items/
│   │   ├── composite-citation.test.ts
│   │   ├── get-item.test.ts
│   │   ├── item-identity.test.ts
│   │   └── search-items.test.ts
│   ├── members/
│   │   ├── committees.test.ts
│   │   ├── get-member.test.ts
│   │   └── search-members.test.ts
│   ├── proceedings/
│   │   ├── get-document.test.ts
│   │   ├── get-sitting.test.ts
│   │   ├── search-schedule.test.ts
│   │   └── search-sittings.test.ts
│   ├── reference/
│   │   └── list-reference.test.ts
│   ├── smoke/
│   │   └── bootstrap.smoke.test.ts
│   └── source/
│       ├── fixtures.ts
│       ├── parliament-links.test.ts
│       ├── parliament-source.test.ts
│       ├── parliament-transport.test.ts
│       ├── vienna-timestamp-child.ts
│       └── vienna-timestamp.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
