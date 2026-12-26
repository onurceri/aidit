# Contributing to aidit

Thanks for helping out. This guide covers setup, project layout, the checks CI runs, and the most common contribution: adding support for a new AI agent.

For non-trivial changes, open an issue first so we can agree on the approach before you write code.

## Development setup

Requirements:

- **Node.js 22.13+** (aidit uses the built-in `node:sqlite` module, so there are no native dependencies to compile)
- **pnpm 9** (`corepack enable` picks up the version pinned in `package.json`)

```bash
git clone https://github.com/onurceri/aidit.git
cd aidit
pnpm install
pnpm dev        # backend on 127.0.0.1:3001, frontend on :3000 (proxies /api and /ws)
```

Open <http://localhost:3000>. The backend must be running for the UI to work.

### Working without touching real agent files

`AIDIT_DATA_DIR` only relocates aidit's own database, backups and token file. It does **not** isolate agent config or skill files. `pnpm dev` still reads and writes the real files resolved from `HOME`, `XDG_CONFIG_HOME`, the active workspace and the current directory.

Use the demo harness to seed a throwaway home directory and run aidit with `HOME`, `XDG_CONFIG_HOME`, `AIDIT_DATA_DIR` and the working directory all pointing inside it.

```bash
pnpm build
scripts/demo/run.sh 4511   # demo instance on http://127.0.0.1:4511
```

`scripts/demo/seed.mjs <dir>` creates the same demo files without starting aidit. See [Updating README screenshots](#updating-readme-screenshots) for the screenshot workflow.

## Project layout

```
aidit/
├── bin/aidit.js                # CLI entry point (start | scan)
├── packages/
│   ├── shared/
│   │   └── scan.d.ts           # shared scan result contract for backend and frontend
│   ├── backend/                # Express API, scanner, safe writer, file watcher, SQLite
│   │   └── src/
│   │       ├── registry/       # agent catalog (agents.ts) + built-in paths (builtins.ts)
│   │       ├── scanner/        # path resolution, parsing, virtual configs, MCP/skills extraction
│   │       ├── writer/         # safe writer, backups, skill writes, MCP mutations and OAuth
│   │       ├── watcher/        # chokidar + WebSocket push
│   │       ├── validation/     # dialect-aware config validation
│   │       ├── diagnostics/    # offline MCP readiness checks
│   │       ├── workspace.ts    # active workspace and project directory settings
│   │       ├── db/             # node:sqlite tables and migrations
│   │       └── routes/         # HTTP API
│   └── frontend/               # React 19 + Vite + Tailwind + Lucide
│       └── src/
│           ├── routes/         # Overview, MCP, Skills, Tools, Diff & Sync, Settings, Paths
│           ├── components/
│           ├── context/
│           ├── hooks/
│           └── lib/            # icons.ts (agent → icon), time helpers, …
└── docs/                       # README logo and screenshots
```

[`AGENTS.md`](./AGENTS.md) documents codebase conventions in more detail (ESM imports with `.js` extensions, strict TypeScript, no UI component library, no date library, localhost-only binding).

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
                                ├── aidit.db    # settings, path registry, scan metadata, history and stored versions
                                ├── backups/    # per-file config, skill and path-registry backups
                                └── token       # only with --token
```

- **Shared contract.** `packages/shared/scan.d.ts` defines the scan result types used by both backend and frontend.
- **Scanner.** Resolves the path registry for the active workspace, then parses each file (JSON, JSONC, YAML or TOML). Claude Code local project servers and Continue project files are exposed as virtual config entries.
- **Dialects** (`packages/backend/src/scanner/dialects.ts`). The backend defines 12 dialect ids. Each dialect decodes one agent's MCP layout into a common server model and encodes it back. One mutation API (`POST /api/config/:id/servers`) works for every registered MCP layout.
- **Safe writer.** Validates config content, backs up the previous file, writes to a temp file next to the canonical target and renames it into place. The original file mode is preserved when replacing an existing file and every config write is logged. Config and skill writes check expected target paths and modification times or content hashes before replacing files.
- **History.** Every write to a user file goes through `runOperation` in `writer/operations.ts`, which stores the versions before and after in SQLite before it touches a file. New write features must use it too. `history/` turns those records into previews, reverts and restores, and `history/redact.ts` hides keys before anything leaves the backend.
- **Backups.** Config backups live under `backups/<pathEntryId>/<sha256 of canonical target>/`. Skill backups live under `backups/skills/<sha256 prefix of file path>/`. Backups created by older versions directly in `backups/<pathEntryId>/` use the legacy flat layout. They remain available for entries with stable paths. Project-relative entries do not list legacy flat backups because the old files cannot be attributed safely to one project. Backups and write history store full file contents, so they can contain secrets from your configs.
- **Watcher.** Pushes file changes to the UI over WebSocket and reinitializes when the workspace changes.

## Checks

CI runs all of these on every pull request. Run them locally before pushing:

```bash
pnpm format:check   # Prettier (pnpm format to fix)
pnpm lint           # ESLint (flat config in eslint.config.js)
pnpm typecheck      # tsc --noEmit in both packages
pnpm test           # Vitest (backend and frontend)
pnpm build          # production build of both packages
```

CI also runs a `pack-smoke` job that installs the packed tarball in isolation and smoke tests `aidit --help`, `aidit --version`, `aidit scan` and the server health endpoint.

Tests live next to the code as `*.test.ts`. `packages/backend/src/test/setup.ts` sets a temporary `HOME`, `XDG_CONFIG_HOME`, `AIDIT_DATA_DIR` and `AIDIT_DB_PATH=:memory:` before modules load. Keep new tests on temporary directories and never read or write real agent configs. Frontend tests run in the Node environment without a DOM, so stub browser globals with `vi.stubGlobal`.

Scan result types shared by both packages live in `packages/shared/scan.d.ts`. Update that contract when scan output changes. The backend specializes it with the dialect id union and the frontend uses the general string form.

## Adding a new agent

Most agent requests boil down to three edits:

1. **Agent catalog** — `packages/backend/src/registry/agents.ts`
   Add an entry with the agent's `id` (kebab-case, stable — it is stored in users' databases), display `label`, vendor `homepage`, and the MCP **dialect** its config file uses. Current dialects are `mcp-servers`, `vscode`, `opencode`, `crush`, `codex`, `zed`, `amp`, `goose`, `continue`, `vibe`, `pi` and `hermes` (see `packages/backend/src/scanner/dialects.ts`). Some agents share a dialect with per-agent options. If the agent uses a layout no existing dialect covers, add one in the scanner and include tests for reading _and_ writing it.

2. **Built-in paths** — `packages/backend/src/registry/builtins.ts`
   Add one entry per config file or skills directory, per OS where paths differ. Use `~`, `$HOME`, `$XDG_CONFIG_HOME`, or `{WIN_HOME}` (WSL) rather than hard-coded home directories. Each entry is a tuple `[agent, id, label, path, type, scope]`; relative paths must use scope `'project'`. Never rename an existing id — retired ids are removed from users' registries on startup. Only add paths that are documented by the agent's vendor — link the docs in your PR.

3. **Icon** — `packages/frontend/src/lib/icons.ts`
   Map the agent id to a Lucide icon (and a family, if it belongs to one).

Then update the supported-agents table in `README.md` (link the agent name to the vendor `homepage`) and add a line to `CHANGELOG.md` under `[Unreleased]`. Built-in paths that are virtual containers or glob patterns must reject direct writes and resolve discovered subconfigs through `packages/backend/src/scanner/virtualConfigs.ts`.

## Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(registry): add Kiro MCP and steering paths
fix(writer): preserve JSONC comments when toggling a server
docs: clarify WSL path resolution
```

Common types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`, `build`. Breaking changes get a `!` after the type (`feat!: …`) and a `BREAKING CHANGE:` footer.

## Pull requests

- Branch from `main` and keep PRs focused on one change.
- Fill in the PR template, including how you tested.
- Include before/after screenshots for UI changes.
- Use demo data from `scripts/demo/run.sh` for screenshots and test fixtures. Never include real configs or secrets.
- Do not add outbound network calls or telemetry — aidit is local-only by design.
- New runtime dependencies need a justification in the PR description.

## Updating README screenshots

Screenshots are taken against **demo data**, never your own configs or secrets.
`scripts/demo/run.sh` seeds a throwaway home directory (`scripts/demo/seed.mjs`) and starts
aidit with `HOME`, `XDG_CONFIG_HOME`, `AIDIT_DATA_DIR` and the working directory inside it:

```bash
pnpm build
scripts/demo/run.sh 4511 &            # demo instance on :4511
pip install playwright                # uses installed Chrome if Playwright's browser is missing
python3 scripts/take-screenshots.py   # writes docs/logo*.png and docs/screenshots/*.png
```

Every image has a dark version (`mcp.png`) and a light one (`mcp-light.png`). The README picks one to match the reader's theme.

The demo instance is also handy for trying built UI changes without touching your real setup. Rebuild before rerunning it to include frontend changes.

## Security issues

Do not open public issues for vulnerabilities. See [SECURITY.md](./.github/SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](./LICENSE).
