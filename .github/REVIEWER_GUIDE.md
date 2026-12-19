# Reviewer guide

Notes for maintainers reviewing pull requests to aidit.

## What to check on every PR

- **CI is green** — format, lint, typecheck, tests, build and CLI smoke tests on Node 22 and 24, Linux and macOS. The package contents check runs on Ubuntu with Node 22, and the pack-smoke job installs the packed tarball in isolation on Ubuntu with Node 24.
- **Local-only stays local** — no outbound network requests, telemetry or analytics. The server must bind to `127.0.0.1` only.
- **Writes go through the safe writers** — config writes must use `packages/backend/src/writer/safeWriter.ts` and skill writes must use `packages/backend/src/writer/skillsWriter.ts`. Both back up the previous file when one exists, write atomically and support conflict checks. Direct `writeFileSync` on user config or skill files is a blocker.
- **Security-sensitive surfaces** — changes to request handling (`server.ts`), the WebSocket server, path resolution, the skills routes, or helper processes (`bin/aidit.js` browser launch, the backup-folder opener in `routes/settings.ts`, and WSL path probes in `scanner/pathResolver.ts`) need extra scrutiny for path traversal, command injection, and Host/Origin bypasses. See [SECURITY.md](./SECURITY.md).
- **Format preservation** — structured JSON/JSONC edits must keep comments and key order. YAML and TOML files are re-serialized from parsed data, so tests should cover round-tripping and expected data changes rather than comment preservation.
- **Changelog** — user-facing changes have an entry under `[Unreleased]`.

## Agent support PRs

- Every new path is backed by a link to the vendor's documentation, and the catalog `homepage` points to the vendor docs.
- Agent ids are kebab-case and stable — renaming one orphans users' registry rows, so it needs a migration.
- Per-OS variants use `~`, `$HOME`, `$XDG_CONFIG_HOME`, or `{WIN_HOME}`, never hard-coded usernames.
- The MCP dialect matches the real file format (key name, field names, how a server is disabled), and there is a test fixture for any new dialect. Dialect ids are defined in `packages/backend/src/scanner/dialects.ts` and currently include `mcp-servers`, `vscode`, `opencode`, `crush`, `codex`, `zed`, `amp`, `goose`, `continue`, `vibe`, `pi` and `hermes`.
- An icon mapping exists in `packages/frontend/src/lib/icons.ts`, and the README table is updated with the vendor docs link.
- A `CHANGELOG.md` entry exists under `[Unreleased]` for new agents or paths.

## Releasing

1. Move `[Unreleased]` entries in `CHANGELOG.md` to a new version section, update the compare links and avoid linking tags that were never pushed. Only `v0.2.0` is tagged publicly, and `0.1.0` links to the root commit `27e1ee64f4eee9652e0e517860cac91f44669bd3`.
2. Bump `version` in `package.json` and update release references in the README and changelog. `bin/aidit.js` reads `VERSION` from `package.json`, so there is no separate constant to update.
3. Commit (`chore(release): vX.Y.Z`), tag `vX.Y.Z`, and push the tag. The release workflow verifies that the tag matches `package.json` and that `CHANGELOG.md` has notes for the version, then builds, tests, publishes to npm with provenance and creates the GitHub Release. Prereleases use the npm `next` tag.
4. Update `homebrew/aidit.rb` with the new tarball URL and its `sha256`.

## Useful links

- [README.md](../README.md) — install, usage, development
- [CONTRIBUTING.md](../CONTRIBUTING.md) — setup and how to add an agent
- [CHANGELOG.md](../CHANGELOG.md) — release notes and version history
- [AGENTS.md](../AGENTS.md) — codebase conventions for AI agents and humans
