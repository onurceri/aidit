# AGENTS.md

## Project

**aidit** — local web dashboard for managing AI agent MCP configs and skills across 35 tools (Claude Code, Codex, Cursor, Copilot, Antigravity, Kiro, opencode, Goose, Zed, …). Runs entirely on localhost, no cloud. Requires **Node.js 22.13+** (uses built-in `node:sqlite`).

User-facing docs: `README.md`. Contributor guide: `CONTRIBUTING.md`. Release notes: `CHANGELOG.md` (update `[Unreleased]` with user-visible changes).

## Commands

```bash
pnpm dev          # Start both packages in parallel (frontend :3000, backend :3001)
pnpm build        # Build both packages
pnpm test         # Backend and frontend Vitest suites (run once)
pnpm lint         # ESLint on .ts/.tsx files
pnpm format       # Prettier write
pnpm typecheck    # TypeScript --noEmit across all packages
```

Run a single package:

```bash
pnpm --filter @aidit/backend dev        # tsx watch src/index.ts
pnpm --filter @aidit/backend exec vitest run   # Vitest
pnpm --filter @aidit/backend typecheck  # tsc --noEmit
pnpm --filter @aidit/frontend dev       # Vite dev server with proxy to backend
pnpm --filter @aidit/frontend test      # Vitest (lib unit tests)
```

Production entry points:

```bash
node bin/aidit.js start                 # CLI (sets AIDIT_CLI=true; opens browser)
node packages/backend/dist/index.js     # Direct backend (only auto-starts if AIDIT_CLI not set)
```

## Architecture

- **pnpm workspace monorepo**: `packages/backend` + `packages/frontend`
- **Backend** (`@aidit/backend`): Express 5 on `127.0.0.1:3001`. Scanner reads agent config files from local filesystem. SQLite via built-in `node:sqlite` (`db/db.ts` wraps it with typed `prepare()` / `transaction()`). WebSocket push via `ws` attached to the same HTTP server.
- **Frontend** (`@aidit/frontend`): React 19 + Vite + Tailwind. Dev server on `:3000` proxies `/api` → `http://127.0.0.1:3001` and `/ws` → `ws://127.0.0.1:3001`.
- **Data directory**: `~/.config/aidit/` — stores `aidit.db` (SQLite, all persistent state including the path registry, settings, scan history, write log) and `backups/<pathEntryId>/<targetHash>/*.bak` (per-target config backups, with skill backups under `backups/skills/`). `token` is written here only when `aidit start --token` is used.

## Key conventions

- **ESM throughout** — both packages use `"type": "module"`. Backend imports must use `.js` extensions (e.g. `import { x } from './server.js'`).
- **Backend dev**: `tsx watch src/index.ts` (not ts-node/nodemon).
- **Frontend build**: `tsc -b && vite build` — typecheck runs before Vite bundles.
- **TypeScript strict mode** — inherited from `tsconfig.base.json`. No `any`.
- **ESLint** ignores `dist/`, `node_modules/`, `*.js`. Extends `@typescript-eslint/recommended` + `prettier`.
- **Prettier**: semi, single quotes, trailing commas, printWidth 100, tabWidth 2.
- **Test runner**: Vitest (not Jest). `packages/frontend/vitest.config.ts` runs `src/**/*.test.ts` in the Node environment (no DOM; stub browser globals). `packages/backend/vitest.config.ts` loads `src/test/setup.ts`, which sets `AIDIT_DATA_DIR` to a temp dir and `AIDIT_DB_PATH=:memory:` — never let tests touch the real `~/.config/aidit`. Env is read at import time, so set env before importing modules.
- **Backend must bind to `127.0.0.1` only** — never `0.0.0.0`. `security.ts` also enforces Host/Origin checks (DNS rebinding / drive-by protection) — keep them.
- **DB migrations** live in `db/migrations.ts` as an ordered array applied via `PRAGMA user_version`. Never edit a shipped migration; append a new one.
- **`AIDIT_CLI` env var**: Set to `'true'` by `bin/aidit.js`. The backend's `dist/index.js` only auto-starts when this is NOT set. The CLI explicitly calls `startServer({port, token, frontendDistPath})` after importing.
- **Vite dev proxy**: Frontend dev on `:3000` proxies `/api` → `http://127.0.0.1:3001` and `/ws` → `ws://127.0.0.1:3001` (the actual WS endpoint is `/ws/watch`). Backend must be running first for UI to work in dev.
- **Path resolver env vars**: `~` and `$HOME` expand to the user home; `$XDG_CONFIG_HOME` defaults to `~/.config`. WSL is detected via `WSLENV` env or `/proc/sys/fs/binfmt_misc/WSLInterop`, and supports `{WIN_HOME}` in paths (`scanner/pathResolver.ts`).
- **Workspace**: Relative project paths use `getWorkspaceDir()` in `workspace.ts`, defaulting to the process working directory. Shared scan types live in `packages/shared/scan.d.ts`.

## Backend module map

```
src/
  index.ts                # Entry: initializes registry → creates server → attaches WS → starts watcher → listens
  server.ts               # createServer() returns { app, httpServer } — WS needs the httpServer
  routes/                 # scan, config, skills, instructions, prompts, undo, paths, backups, settings, diagnostics; textFiles (shared read/write/backup routes for text files named by id)
  history/                # History API logic: recover (preview, revert, restore), targets (what may be written now), redact, view, retention, registryHistory
  instructions/           # locations (documented places, keep docs/instruction-files.md in step), discover (bounded search, link checks)
  prompts/                # library (Markdown prompts), commands (slash command files, precedence), commandFormat (parse and convert, runs nothing); keep docs/prompts.md in step
  scanner/                # pathResolver, formats (json/jsonc/yaml/toml parse+serialize), dialects (per-agent MCP layouts), tomlEdit/yamlEdit/textEdit (edits that keep comments), mcpExtractor, readConfig, skillsScanner, virtualConfigs, types
  writer/                 # safeWriter (validate → backup → atomic write), mcpMutations (structured server ops), backupManager, skillsWriter, skillAccess, skillFolderCopy, operations (journal: every file write goes through runOperation), fileState
  watcher/                # fileWatcher (chokidar), textWatcher (instructions, prompts, commands), wsServer (WebSocket push, /ws/watch)
  validation/             # dialect-aware validator
  db/                     # SQLite tables: db, settings, pathRegistry, scanRuns, discoveredFiles, writeLog, operations (history and snapshots)
  registry/               # agents (catalog: label, homepage, dialect), builtins (116 paths), pathRegistry (sync on startup)
```

## Frontend module map

```
src/
  main.tsx, App.tsx       # App is the layout shell; routes registered in App.tsx (paths /, /mcp, /skills, /instructions, /prompts, /history, /diff, /tools, /settings, /settings/paths)
  routes/                 # Overview, McpConfig, Skills, Instructions, Prompts, History, DiffSync, Tools, Settings, PathRegistry
  components/             # AgentCard, McpServerForm, JsonEditor, SkillPreview, SkillEditor, DiffView, TextDiff, PathTable, LiveIndicator, ConfirmModal, ConfigHistory, CommandPalette; page parts in mcp/, diff/, skills/, tools/
  context/                # ScanContext, WsContext, ToastContext
  hooks/                  # useScan, useWatcher (event subscription), useEditSession, useUnsavedGuard, useServerCopy, useDialogFocus
  lib/                    # time.ts (relative-time helpers), icons.ts (agent→icon map), mcpPresentation.ts (server badges), profile.ts (key recognition, redaction), exposure.ts (Security report, masking), monaco.ts (bundles Monaco locally — no CDN)
  api/client.ts           # Typed fetch wrappers for all endpoints; uses relative /api/... URLs (Vite proxy in dev, same-origin in prod)
```

## Important constraints

- **No date formatting library** (no `date-fns`, `dayjs`, etc.). Use `lib/time.ts` for relative time.
- **No UI component library** (no shadcn/ui, Radix, Headless UI). Build everything with Tailwind + Lucide icons (`lucide-react`).
- **Scanner behavior**: All agents with enabled registry entries are returned in `ScanResult.agents` with a `found` boolean. The UI typically separates/filters by `found` — agents with no config files or skills dirs on disk show `found: false`.
- **Adding an agent**: catalog entry in `registry/agents.ts`, paths in `registry/builtins.ts`, icon in frontend `lib/icons.ts`, README table, CHANGELOG. Never rename a builtin id.
- **MCP edits go through the backend**: the frontend calls `changeServer()` (`POST /api/config/:id/servers`); it must not mutate config JSON itself. New config layouts = new dialect in `scanner/dialects.ts` + read _and_ write tests in `mcpExtractor.test.ts`.
- **Live updates**: `ScanProvider` is the only place that rescans on watcher events and after a reconnect. Pages read from `useScan()` and never refetch on events themselves.
- **Stale writes**: every write sends the `lastModified` captured when the edit or confirmation was opened, never the latest scanned one. The MCP page does this through `useEditSession`.
- **Dialect capabilities**: each dialect declares `capabilities` (env, headers, SSE). `dialectCapabilities.test.ts` checks them against what `encode` and `decode` keep.
- **Skills**: links are followed only into registered skills folders and writes go to the real file (`writer/skillAccess.ts`). Global writes need `confirmGlobal: true`.
- **Secrets**: `lib/profile.ts` holds the recognition rules, `lib/exposure.ts` reports field names only, never values. `secret://` references are kept and never resolved; aidit must not call a secret manager.
- **Modals** use `useDialogFocus` for focus, Tab and Escape.
- **Startup sequence** (see `index.ts`): `initializeRegistry()` → `createServer()` → `attachWsServer(httpServer)` → `initializeWatcher()` → `listen()`. Order matters — registry must exist before watcher starts.
