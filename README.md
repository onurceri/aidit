# aidit

> One local dashboard for MCP servers and Agent Skills across 35 tools plus shared Agent Skills folders, including Claude Code, Codex, Cursor, Copilot, Antigravity, Kiro, opencode, Goose and Zed. It binds to localhost only and makes no outbound network requests.

[![CI](https://github.com/onurceri/aidit/actions/workflows/ci.yml/badge.svg)](https://github.com/onurceri/aidit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/aidit.svg)](https://www.npmjs.com/package/aidit)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node 22.13+](https://img.shields.io/badge/node-%E2%89%A522.13-339933.svg)](https://nodejs.org)
[![Local-only](https://img.shields.io/badge/network-localhost%20only-orange.svg)](#security)

<p align="center">
  <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/overview.png" alt="aidit overview" width="880" />
</p>

```bash
npx aidit start
```

The published npm release is `0.2.0`. The current checkout contains additional unreleased features listed under `[Unreleased]` in [CHANGELOG.md](./CHANGELOG.md), including the Tools page, workspace selection, skill copy, per-file skill backups and five additional agent entries. Build from source to use them.

The scanner checks the built-in registry of 116 paths for 35 tools plus shared Agent Skills folders and reports which known agents have matching files. `aidit start` opens the dashboard in your browser. From there you can read, edit, diff and sync MCP server configs and Agent Skills for detected agents.

---

## Why aidit?

Every agent keeps MCP servers in its own file, and the formats differ:

- `mcpServers` in JSON or JSONC for Claude Code, Cursor, Kiro and others
- `servers` for VS Code
- `mcp` for opencode, Kilo Code and Crush
- `[mcp_servers]` TOML tables for Codex and Grok Build
- `[[mcp_servers]]` TOML array for Mistral Vibe
- `context_servers` for Zed
- `amp.mcpServers` for Amp
- `extensions` YAML for Goose
- `mcp_servers` YAML for Hermes Agent
- a YAML list for Continue

Skills are spread across `~/.claude/skills`, `~/.agents/skills`, `~/.cursor/skills`, `~/.kiro/skills` and more. If you run three agents, you keep three configs in sync by hand.

aidit shows all of it in one window. It also writes changes back **in each agent's own format**.

## Features

- **Agent overview.** See which known agents have registered config or skills files on disk, plus the files and servers found for each. Other registered agents appear as missing rather than detected.
- **MCP editor that understands each dialect.** Add, edit, rename, enable/disable and delete servers using 12 MCP dialects across JSON, JSONC, YAML and TOML. Enable/disable toggles are only offered where the agent supports a per-entry flag.
  - Structured JSON and JSONC edits preserve comments and formatting outside the edited entries. YAML and TOML files are re-serialized after edits, so comments and original formatting in those files are not preserved.
  - Optional OAuth config fields can be edited for Claude Code HTTP/SSE servers (`clientId`, `callbackPort`) and opencode remote servers (`client_id`, `scope` or `oauth: false`). aidit only writes these config fields. It does not run OAuth login or manage tokens.
- **Diff & Sync.** Compare two config files side by side and copy servers between them. Copying from Cursor to Codex is translated from JSON to TOML for you.
- **Tools.** Onboarding, offline MCP diagnostics, templates and bulk add/copy, and portable MCP profiles.
- **Skills browser.** View skills in every registered folder. Edit and create skills in project skills folders, including `.agents/skills`. Global skills directories are read-only. Copy a single skill file to a project skills folder with preview, overwrite confirmation, backup and conflict check. Copy transfers only that file and does not copy sibling assets.
- **Workspace.** Choose one active project directory in Settings for scanning, the file watcher, skills and config writes. Keep a saved list of project directories and switch between them. The default workspace is the directory aidit was started from.
- **Safe writes.** Config writes validate, back up, write atomically and log to history. Config and skill writes check expected target paths and modification times or content hashes and reject stale edits with a conflict. Backups are scoped per canonical target file. Config history entries and backups can be restored from the UI.
- **Live updates.** Edits made on disk show up in the UI immediately, over WebSocket. Changing the workspace refreshes the watcher.
- **Path registry.** Comes with 116 built-in path entries across 35 tools plus shared Agent Skills folders. You can add your own paths and import or export the registry.
- **Command palette** for keyboard-driven navigation.

## Supported agents

| Agent                                                                                            | MCP config                                                                                                    | Format / key                    | Skills                                                                                               |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [Claude Code](https://code.claude.com/docs)                                                      | `~/.claude.json` (global + `projects[...]`), `.mcp.json`                                                      | JSON `mcpServers`               | `~/.claude/skills`, `.claude/skills`                                                                 |
| [Claude Desktop](https://claude.ai/download)                                                     | `claude_desktop_config.json` (macOS, Windows via WSL)                                                         | JSON `mcpServers`               | —                                                                                                    |
| [OpenAI Codex](https://developers.openai.com/codex)                                              | `~/.codex/config.toml`, `.codex/config.toml`                                                                  | TOML `mcp_servers`              | `~/.codex/skills` (legacy)                                                                           |
| [Google Antigravity](https://antigravity.google)                                                 | `~/.gemini/config/mcp_config.json`, legacy `~/.gemini/antigravity/mcp_config.json`, `.agents/mcp_config.json` | JSON `mcpServers` (`serverUrl`) | `~/.gemini/config/skills`, `~/.gemini/antigravity-cli/skills`, legacy `~/.gemini/antigravity/skills` |
| [Gemini CLI (legacy)](https://geminicli.com)                                                     | `~/.gemini/settings.json`, `.gemini/settings.json`                                                            | JSON `mcpServers` (`httpUrl`)   | `~/.gemini/skills`, `.gemini/skills`                                                                 |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli)                     | `~/.copilot/mcp-config.json`, `.github/mcp.json`                                                              | JSON `mcpServers`               | `~/.copilot/skills`, `.github/skills`                                                                |
| [VS Code (Copilot)](https://code.visualstudio.com/docs/copilot/customization/mcp-servers)        | user `mcp.json`, `.vscode/mcp.json`                                                                           | JSONC `servers`                 | —                                                                                                    |
| [Cursor](https://cursor.com/docs)                                                                | `~/.cursor/mcp.json`, `.cursor/mcp.json`                                                                      | JSONC `mcpServers`              | `~/.cursor/skills`, `.cursor/skills`                                                                 |
| [Devin Desktop (Windsurf)](https://docs.devin.ai/desktop)                                        | `~/.config/devin/mcp_config.json`, legacy `~/.codeium/windsurf/mcp_config.json`                               | JSON `mcpServers` (`serverUrl`) | `~/.config/devin/skills`, `.devin/skills`, legacy `~/.codeium/windsurf/skills`, `.windsurf/skills`   |
| [Kiro](https://kiro.dev/docs)                                                                    | `~/.kiro/settings/mcp.json`, `.kiro/settings/mcp.json`                                                        | JSON `mcpServers`               | `~/.kiro/skills`, `.kiro/skills`                                                                     |
| [Amazon Q Developer](https://aws.amazon.com/q/developer/)                                        | `~/.aws/amazonq/mcp.json`, `.amazonq/mcp.json`                                                                | JSON `mcpServers`               | —                                                                                                    |
| [Cline](https://docs.cline.bot)                                                                  | `~/.cline/data/settings/cline_mcp_settings.json`, VS Code extension settings                                  | JSON `mcpServers`               | `~/.cline/skills`, `.cline/skills`                                                                   |
| [Roo Code (archived)](https://github.com/RooCodeInc/Roo-Code)                                    | VS Code extension settings, `.roo/mcp.json`                                                                   | JSON `mcpServers`               | `~/.roo/skills`, `.roo/skills`                                                                       |
| [Kilo Code](https://kilo.ai/docs)                                                                | `~/.config/kilo/kilo.jsonc`, `.kilo/kilo.jsonc`                                                               | JSONC `mcp`                     | —                                                                                                    |
| [Continue](https://docs.continue.dev)                                                            | `~/.continue/config.yaml`, `.continue/config.yaml`, `.continue/mcpServers/*.yaml`                             | YAML `mcpServers` list          | —                                                                                                    |
| [Zed](https://zed.dev/docs/ai/mcp)                                                               | `~/.config/zed/settings.json`, legacy `~/Library/Application Support/Zed/settings.json`                       | JSONC `context_servers`         | —                                                                                                    |
| [opencode](https://opencode.ai/docs)                                                             | `~/.config/opencode/opencode.json[c]`, `opencode.json`                                                        | JSON/JSONC `mcp`                | `~/.config/opencode/skills`, `.opencode/skills`                                                      |
| [Crush](https://github.com/charmbracelet/crush)                                                  | `~/.config/crush/crush.json`, `.crush.json` (legacy JSON)                                                     | JSON `mcp`                      | `~/.config/crush/skills`, `.crush/skills`                                                            |
| [Amp](https://ampcode.com/manual)                                                                | `~/.config/amp/settings.json`, `.amp/settings.json`                                                           | JSONC `amp.mcpServers`          | `~/.config/amp/skills`                                                                               |
| [Goose](https://goose-docs.ai)                                                                   | `~/.config/goose/config.yaml`                                                                                 | YAML `extensions`               | `.goose/skills`                                                                                      |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/)                                            | `~/.qwen/settings.json`, `.qwen/settings.json`                                                                | JSONC `mcpServers`              | —                                                                                                    |
| [Factory Droid](https://docs.factory.com)                                                        | `~/.factory/mcp.json`, `.factory/mcp.json`                                                                    | JSON `mcpServers`               | `~/.factory/skills`, `.factory/skills`                                                               |
| [Augment (Auggie)](https://docs.augmentcode.com)                                                 | `~/.augment/settings.json`                                                                                    | JSONC `mcpServers`              | —                                                                                                    |
| [JetBrains Junie](https://junie.jetbrains.com/docs/)                                             | `~/.junie/mcp/mcp.json`, `.junie/mcp/mcp.json`                                                                | JSON `mcpServers`               | —                                                                                                    |
| [Warp](https://docs.warp.dev)                                                                    | `~/.warp/.mcp.json`, `.warp/.mcp.json`                                                                        | JSON `mcpServers`               | —                                                                                                    |
| [Mistral Vibe](https://github.com/mistralai/mistral-vibe)                                        | `~/.vibe/config.toml`, `.vibe/config.toml`                                                                    | TOML `[[mcp_servers]]`          | `~/.vibe/skills`, `.vibe/skills`                                                                     |
| [Kimi Code](https://moonshotai.github.io/kimi-cli/)                                              | `~/.kimi/mcp.json`                                                                                            | JSON `mcpServers`               | —                                                                                                    |
| [Grok Build](https://docs.x.ai)                                                                  | `~/.grok/config.toml`, `.grok/config.toml`                                                                    | TOML `mcp_servers`              | `~/.grok/skills`                                                                                     |
| [Trae](https://trae.ai)                                                                          | `~/Library/Application Support/Trae/User/mcp.json`, `.trae/mcp.json`                                          | JSON `mcpServers`               | —                                                                                                    |
| [LM Studio](https://lmstudio.ai/docs/app/mcp)                                                    | `~/.lmstudio/mcp.json`                                                                                        | JSON `mcpServers`               | —                                                                                                    |
| [Pi](https://docs.pi.dev/latest/mcp) (unreleased)                                                | `~/.pi/agent/mcp.json`, `.pi/mcp.json`                                                                        | JSON `mcpServers`               | `~/.pi/agent/skills`, `.pi/skills`                                                                   |
| [Hermes Agent](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/) (unreleased) | `~/.hermes/config.yaml`                                                                                       | YAML `mcp_servers`              | `~/.hermes/skills`, `.hermes/skills`                                                                 |
| [Qoder CLI](https://docs.qoder.com/cli/mcp-reference) (unreleased)                               | `~/.qoder/settings.json`, `.qoder/settings.json`, `.qoder/settings.local.json`                                | JSON/JSONC `mcpServers`         | `~/.qoder/skills`, `.qoder/skills`                                                                   |
| [Tencent CodeBuddy](https://www.codebuddy.ai/docs/cli/mcp) (unreleased)                          | `~/.codebuddy/.mcp.json`                                                                                      | JSONC `mcpServers`              | `~/.codebuddy/skills`, `.codebuddy/skills`                                                           |
| [OpenClaw](https://docs.openclaw.ai/concepts/agent) (unreleased)                                 | —                                                                                                             | —                               | `~/.openclaw/skills`, `~/.openclaw/workspace/skills`                                                 |
| [Shared Agent Skills](https://agentskills.io)                                                    | —                                                                                                             | —                               | `~/.agents/skills`, `~/.config/agents/skills`, `.agents/skills`                                      |

Agent names link to the homepage or documentation URL in `packages/backend/src/registry/agents.ts`. The table covers 35 tools plus shared Agent Skills folders. Pi, Hermes Agent, Qoder CLI, Tencent CodeBuddy and OpenClaw are unreleased entries in the current checkout and are not in npm `0.2.0`.

Project paths resolve against the active workspace, which defaults to the directory you run aidit from. Paths that are missing on your machine are skipped. You can add any other file under **Settings → Paths**. aidit uses the owning agent's dialect, with content detection as a fallback for custom paths.

Claude Code local project servers in `~/.claude.json` under `projects[...]` and Continue files matching `.continue/mcpServers/*.yaml` appear as virtual project config entries. aidit does not write directly to the parent container or to the glob pattern.

Is your agent missing, or has a path changed? [Open an agent-support issue](https://github.com/onurceri/aidit/issues/new?template=agent_support.yml). Adding an agent usually takes three small edits; see [CONTRIBUTING.md](./CONTRIBUTING.md#adding-a-new-agent).

## Installation

```bash
npx aidit start          # no install needed
# or
npm install -g aidit
aidit start
```

Requirements:

- **Node.js 22.13 or later.** aidit uses the built-in `node:sqlite`, so nothing native has to compile.
- macOS or Linux. Windows works through WSL.

To install from source, use pnpm 9.15.4 as pinned in `package.json`.

```bash
git clone https://github.com/onurceri/aidit.git
cd aidit
pnpm install --frozen-lockfile
pnpm build
node bin/aidit.js start
```

Building from source gives you the current checkout, including the unreleased features listed in [CHANGELOG.md](./CHANGELOG.md).

## Usage

```bash
aidit start                  # start the server and open the dashboard
aidit start --port 4000      # override the saved API port (if taken, the next free one is used)
aidit start --no-open        # don't open a browser
aidit start --token          # require a random auth token for API and WebSocket requests
aidit scan > agents.json     # print a JSON scan (contains raw configs and may include secrets)
aidit --help
aidit --version
```

When `--port` is omitted, `aidit start` uses the API port saved in Settings. The dashboard is served at <http://127.0.0.1:3001> by default.

| Environment variable | Purpose                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `AIDIT_DATA_DIR`     | Where aidit keeps its database, backups and token (default `~/.config/aidit`). It does not relocate agent config or skill paths. |
| `XDG_CONFIG_HOME`    | Base used by `$XDG_CONFIG_HOME` agent path entries (default `~/.config`)                                                         |

`aidit scan` prints the full scan result to stdout, including raw config contents, absolute paths, env values, args and headers. It also initializes the data directory and records scan metadata. Treat scan output, the data directory and backups as private because they can contain tokens or other secrets from your agent configs.

## Tools

The Tools page groups local helpers. None of them run configured commands or make outbound requests.

- **Onboarding.** A checklist for discovered configs, server setup, offline readiness checks and profiles.
- **Diagnostics.** Offline readiness checks for every configured MCP server. They check command availability on PATH or at absolute and `~` paths, missing environment values and placeholders, and remote URL syntax. Commands are never executed and URLs are never contacted. Relative command paths and URLs containing environment references return warnings. Live reachability and credentials are not validated.
- **Templates and bulk.** Built-in MCP templates or existing servers can be added to multiple writable config files. Preview the plan, choose skip or overwrite for conflicts and confirm the apply. Each write backs up the target file first. A file conflict stops further changes to that target.
- **Profiles.** Named portable JSON profiles use the `aidit-mcp-profile` v1 format and are stored in browser localStorage. Tokens, keys, auth headers, sensitive URL parts and secret-looking arguments are replaced with environment placeholders on create, import, preview, save and export. Redaction is best effort based on field names and value patterns, so review any exported or imported profile before sharing it. Placeholders must be filled in after applying.

## How it works

```
┌─────────────────────┐         ┌──────────────────────────────┐
│  packages/frontend  │  HTTP   │  packages/backend            │
│  React + Vite       │ ◀────▶  │  Express on 127.0.0.1        │
│  Tailwind + Monaco  │  /api   │  scanner → dialects → writer │
│                     │  /ws    │  node:sqlite + chokidar      │
└─────────────────────┘         └──────────────────────────────┘
                                       │
                                       ▼
                                ~/.config/aidit/
                                ├── aidit.db    # settings, path registry, scan metadata, write history
                                ├── backups/    # per-file config, skill and path-registry backups
                                └── token       # only with --token
```

- **Shared contract.** `packages/shared/scan.d.ts` defines the scan result types used by both backend and frontend.
- **Scanner.** Resolves the path registry for the active workspace, then parses each file (JSON, JSONC, YAML or TOML). Claude Code local project servers and Continue project files are exposed as virtual config entries.
- **Dialects** (`packages/backend/src/scanner/dialects.ts`). The backend defines 12 dialect ids. Each dialect decodes one agent's MCP layout into a common server model and encodes it back. One mutation API (`POST /api/config/:id/servers`) works for every registered MCP layout.
- **Safe writer.** Validates config content, backs up the previous file, writes to a temp file next to the canonical target and renames it into place. The original file mode is preserved when replacing an existing file and every config write is logged. Config and skill writes check expected target paths and modification times or content hashes before replacing files.
- **Backups.** Config backups live under `backups/<pathEntryId>/<sha256 of canonical target>/`. Skill backups live under `backups/skills/<sha256 prefix of file path>/`. Backups created by older versions directly in `backups/<pathEntryId>/` use the legacy flat layout. They remain available for entries with stable paths. Project-relative entries do not list legacy flat backups because the old files cannot be attributed safely to one project. Backups and write history store full file contents, so they can contain secrets from your configs.
- **Watcher.** Pushes file changes to the UI over WebSocket and reinitializes when the workspace changes.

## Security

aidit edits files that tell your agents **which commands to run**, so it is locked down:

- **Localhost only.** The server binds to `127.0.0.1` and is never exposed to your LAN.
- **Blocks drive-by and DNS-rebinding attacks.** Requests with a foreign `Host` or `Origin` are rejected, and writes must be `application/json`. A website you visit can't reach your aidit and change your MCP config. WebSocket upgrades get the same checks.
- **Optional token auth.** `aidit start --token` requires a bearer token on every API and WebSocket request. The CLI hands the token to the browser once, via the URL fragment.
- **No telemetry, no outbound requests.** The editor (Monaco) is bundled with the app, not loaded from a CDN.
- **Safe writes.** Every change is validated and backed up first, and can be restored from history. Backups are scoped to canonical target files so project entries do not share backups.
- **Owner-only local state.** Newly created aidit data directories, database files, backups and skill backups use owner-only permissions. Existing directories are left unchanged.
- **Confined file access.** Skills are only read or written inside registered skills folders, and symlinks are resolved before that check. Global skills directories are read-only. Virtual project config entries reject writes to their parent container or glob pattern.

Please report vulnerabilities through a [private security advisory](https://github.com/onurceri/aidit/security/advisories/new), not a public issue. See [SECURITY.md](./.github/SECURITY.md).

## Development

```bash
pnpm install
pnpm dev          # frontend on :3000 (proxied), backend on :3001
pnpm test         # vitest (backend)
pnpm lint         # eslint
pnpm typecheck    # tsc --noEmit for both packages
pnpm format       # prettier
pnpm build        # production build
```

Tests use a temporary `HOME`, `XDG_CONFIG_HOME` and data directory with an in-memory database. `packages/backend/src/test/setup.ts` sets these before modules load.

Running `pnpm dev` reads and writes your real registered agent configs and skills. `AIDIT_DATA_DIR` only moves aidit's own database, backups and token and does not isolate agent files. Use `scripts/demo/run.sh` or a throwaway `HOME`, `XDG_CONFIG_HOME`, `AIDIT_DATA_DIR` and workspace to try changes safely. See [CONTRIBUTING.md](./CONTRIBUTING.md#development-setup) for demo instructions.

The shared scan contract lives in `packages/shared/scan.d.ts`. Backend code specializes it with the known dialect ids and frontend code consumes the shared types.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the project layout, commit conventions and how to add an agent.

## Limitations

- Agent detection is registry-driven. aidit checks the 116 built-in path entries and your custom paths. It does not discover arbitrary installs or undocumented config locations.
- YAML and TOML structured edits rewrite the file from parsed data, so comments and formatting can be lost.
- Skills edits and copy destinations are limited to project skills directories. Global skills directories are read-only. Skill copy transfers one file only, not sibling scripts or assets.
- Diagnostics are offline structural checks. They do not run configured commands, contact URLs, validate credentials or prove that a server works.
- OAuth editing is config-only. aidit does not run login flows or manage tokens.
- Skills are edited in the dashboard only. There is no external editor integration.
- Windows is supported through WSL. Native Windows paths are not supported.
- Backups, write history and `aidit scan` output can contain secrets from your configs. Protect `~/.config/aidit` and treat scan output as private.
- Secret masking in the form, profile redaction and history previews are best effort. Raw config files and backups keep the original values.

## License

The built frontend includes third-party notices at `packages/frontend/dist/assets/THIRD-PARTY-NOTICES.txt`.

[MIT](./LICENSE) © 2026 Onur Ceri and aidit contributors
