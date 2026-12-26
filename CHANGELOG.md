# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries under [Unreleased] describe the `main` branch and are not on npm yet.

## [Unreleased]

## [0.4.2] - 2026-12-26

### Changed

- The README on npm shows a cover image for the intro video. It opens the video on GitHub. The app itself is the same as 0.4.1.

## [0.4.1] - 2026-12-26

### Changed

- On the Prompts page, the words you fill in are shown in green in the prompt preview. The copied text stays plain.

### Fixed

- A notice with a long file path no longer pushes its buttons outside the box.

## [0.4.0] - 2026-12-26

### Added

- **History** page. Every confirmed change aidit makes to MCP servers, skills, instructions, prompts, commands and scan paths is one entry, even when it touches several files, and is kept across restarts. Compare the versions, revert the whole change or restore one file. A revert is an entry of its own, so it can be reverted too.
- Reverting checks every file first. If one was changed since, nothing is written and the file is named. Only files and folders that the change created are removed.
- A change that was interrupted halfway is listed at the top of History, with what happened to each file.
- Binary files and permissions of replaced skill files can be restored from History. Values that look like keys are hidden in History, but stored versions hold them.
- **Settings → History** sets how much is kept, 100 changes and 256 MB by default, and shows what a cleanup deletes before it runs.
- **Instructions** page for `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md` and `CLAUDE.local.md` in the selected project, and the global files of Claude Code and Codex. It shows where each file really is, which tools read it according to their documentation, and updates live.
- Instruction files can be edited, compared side by side, copied to another file, created in documented places and restored from backups. Global files ask for confirmation.
- **Prompts** page with a library of Markdown prompts, global or per project. Fill in `{{variables}}` and copy the result. The values are not saved.
- The slash commands of Claude Code and Gemini CLI, with the name that starts each one, where it comes from and which one is used when names clash. Command files can be edited in place.
- Commands with plain text and one argument can be converted between Claude Code and Gemini CLI. Anything that can't be carried over, such as shell commands or tool permissions, blocks the conversion with a reason.
- **Tools → Security** lists MCP env values, headers and URL parameters that may hold a key in plain text. It shows names and places, never values, and does not test or send anything.
- Copying MCP servers names the fields that may hold a plain text key, and the file they would go to.
- `secret://` references are recognised in MCP settings and never counted as plain text keys. Compare, copy and profile export keep them unchanged, and aidit says that they are not verified and need support in the target tool. aidit never looks them up.
- A new skill or text file can be undone after it was created, also after a restart, as long as nobody edited it.
- Copying an MCP server can give it another name in the destination.
- Copy dialogs list the tools and files that can't be a destination, with the reason, and say whether a copy is direct or converted.
- The skill copy preview shows a diff, which files are already the same, and settings that another tool may ignore.

### Changed

- **Tools → Diagnostics** lists servers with errors first, then warnings.
- Copying several MCP servers at once, applying a template and importing a profile are written as one change. If a target file changed since the preview, none of them is written.
- The dashboard now needs a browser from 2023 or later: Chrome 111, Safari 16.4 or Firefox 128.
- Upgraded to React 19, Tailwind CSS 4, Vite 8, Express 5, react-markdown 10 and lucide-react 1.

### Fixed

- Dropdowns look the same on every page. Checkboxes, date fields and open dropdowns follow the dark theme.
- Diagnostics no longer counts an empty environment value as an error. It is listed as left empty, and is a warning only when the name looks like it holds a key.
- Unavailable buttons look the same everywhere instead of turning a faded shade of their own colour.
- Diagnostics no longer lists the missing environment variables twice.
- Long names, fields and file paths no longer break words apart or squeeze buttons and badges, and Path registry labels are shown in full.
- **Re-scan** and **Re-run checks** say when they finished and what they found. Both are so fast that they seemed to do nothing.
- Changing a TOML server between local and remote no longer removes the comments of the whole file when its `env` or header table goes away too.
- Adding or deleting a server in a JSON config no longer reformats the entries next to it.
- Switching a server from a command to a URL removes the command's old `args`.
- An empty list such as `"mcpServers": []` counts as no servers for tools that need an object. Adding the first server replaces it with an object instead of filling the list.
- The template of a new skill takes the name typed for its folder.
- The command palette opens with an empty search.
- Previews and the compare page also cover keys inside arguments, URLs and ordinary fields.
- On Linux, config files and skills folders that are created while aidit runs now show up on their own, also when their parent folder is new.
- Restoring a config from a backup or the history is refused if the file changed since it was loaded.
- "Overwrite with mine" replaces only the version the conflict showed, not a still newer one.
- A skill can no longer be written to another project than the selected one through the API.
- Compare & sync warns about settings it does not copy, such as OAuth or timeouts.
- The raw editor and the history view no longer underline comments and trailing commas in JSONC files as errors.
- Opening a second editor no longer fills the browser console with Monaco `UNKNOWN service` errors.
- Adding a server under a name that is already used is refused instead of silently replacing that server.
- Saving while aidit is not running says that it can't be reached.
- Settings say when a port or backup retention value is out of range and was not saved.
- The new skill form says which folder name a skill will get when the typed name can't be used.
- Importing a paths file shows the paths it adds and asks before importing them.
- Writing a skill outside the workspace asks for confirmation even if its path is marked as project-scoped.
- Exported profiles redact values named like `OPENAI_KEY`, `GITHUB_PAT`, `BEARER` or a session id.

## [0.3.0] - 2026-12-25

### Added

- Third-party notices ship with the frontend bundle. CI checks the npm package contents before release.
- New agents: Pi (JSON `mcpServers`), Hermes Agent (YAML `mcp_servers`), Qoder CLI, Tencent CodeBuddy and OpenClaw (skills only, with global and workspace skills directories).
- **Tools** page with guided onboarding, offline MCP diagnostics, MCP templates and bulk add/copy, and portable profiles.
- **Workspace selection** in Settings. One active project directory is shared by scanning, the file watcher, skills and config writes, and a saved list of project directories can be switched. Settings validates directories, ports and retention and rejects unknown keys.
- **Structured OAuth fields** for Claude Code HTTP/SSE servers (`clientId`, `callbackPort`) and opencode remote servers (`client_id`, `scope`, `oauth: false`). This edits config only and does not run OAuth login flows or manage tokens.
- **Virtual project config entries** for Claude Code local project servers in `~/.claude.json` `projects[...]` and Continue `.continue/mcpServers/*.yaml` files. Direct writes to parent containers and glob patterns are rejected.
- **Skill copy** to global and project skills folders with preview, overwrite confirmation, backups and conflict checks. Scripts and assets next to the skill can be included, up to 500 files and 50 MB.
- **Global skills** can be edited, created, restored and used as a copy destination. Each write shows the affected file and asks for confirmation.
- **Linked skills** open and save. Edits go to the real file and keep the link, a "Linked" badge shows the real path, and totals count a shared skill once.
- **Offline diagnostics** route and UI. Checks cover command availability on PATH, executable absolute or `~` paths, missing environment values, placeholder env values and URL syntax. Commands are not run and URLs are not contacted.
- **Portable MCP profiles** with JSON import/export, browser-local storage and bulk apply. Sensitive fields are redacted to environment placeholders.
- **Per-file skill backups** and restore with conflict checks.
- **Shared scan contract** in `packages/shared/scan.d.ts` used by backend and frontend.
- **Packed CLI smoke test** in CI covering the installed `--help`, `--version`, `scan` and server health.
- Tests for workspace settings, diagnostics, OAuth config, file permissions, conflict checks, virtual configs, parsing and write scoping.

### Changed

- Relative project paths resolve against the active workspace, defaulting to the directory aidit was started from. Workspace changes reinitialize the watcher.
- `aidit start` honors the saved API port when `--port` is omitted. `--port` overrides it. The unused UI port setting was removed.
- Config backups are scoped under `backups/<pathEntryId>/<targetHash>/` so project entries do not mix backups. Skill backups live under `backups/skills/`. Legacy flat backups remain listed only for entries with stable paths and are not attributed to project-relative entries. Backup retention accepts 1 to 1000, and write history is bounded.
- Config and skill writes check expected target paths and modification times or content hashes, returning a conflict for stale edits. Symlinked config targets are canonicalized so the real target is replaced and the symlink is kept.
- Structured server edits preserve existing optional fields and unknown OAuth fields. Malformed collection shapes and unsupported or invalid OAuth fields are rejected instead of overwritten. Untouched `disabledMcpServers` lists are not rewritten.
- Structured YAML and TOML edits keep the comments and formatting of everything they did not change. A comment directly above a deleted entry stays in the file.
- Every page updates live, including added and removed skills, and catches up after the connection was lost. Unsaved edits are kept, and saving over a file that changed in the meantime reports a conflict.
- Compare & sync takes what each format can hold from the backend, so its warnings about lost fields match what is written.
- Compare & sync groups servers by what differs, names what is different, copies all in either direction and can swap the two files. Diffs are readable in the dark theme.
- Dialogs move and trap focus, close with Escape and return focus when they close.
- JSONC detection covers Cursor and VS Code `mcp.json` files. Comment-only YAML files parse as empty configs.
- Frontend routes and Monaco load on demand. The built `index.html` has no Monaco preload.
- Newly created aidit data directories, database files, WAL/SHM files, backups and skill backups use owner-only permissions. Existing directories are left unchanged.
- Updated dependencies and lockfile including Vite 6, Vitest 4, React Router 7, TypeScript 5.9 and Express 4.22.

### Fixed

- Demo setup requires an empty directory and screenshot capture checks for demo data.
- Codex and opencode entries no longer get environment or header fields that those tools reject for the server type.
- Editing a YAML entry that uses an anchor no longer changes other entries that share it.
- API errors, including malformed JSON and unknown routes, return JSON without stack traces or local paths.
- Config writes to symlinks replace the canonical target instead of replacing the symlink.
- Successive structured server edits keep existing args, env and headers and only touch `disabledMcpServers` when needed.
- Overlapping registered skills directories resolve to the most specific entry.
- Malformed MCP collections and null config roots are rejected while comment-only YAML files are accepted.
- Workspace and other settings reject nonexistent directories, invalid ranges and non-editable keys.

### Security

- Backups, backup reads and write history are scoped to the canonical file target so a project path cannot restore another project's backup.
- Skill writes and restores enforce registry containment, conflict checks and backups. Writes to global skills require explicit confirmation.
- Profile create, import, preview, save and export redact token, key, auth, sensitive URL and secret-like argument values. Passwords in connection strings, `-e KEY=value` arguments and tokens in URLs that contain `${VAR}` are covered too, while references such as `${env:VAR}` and `${input:id}` are kept. Redaction is best effort, so review profiles before sharing them.
- Path registry backups are readable only by their owner and follow the retention limit.
- DOMPurify is updated to a patched version, including the copy bundled with Monaco.

## [0.2.0] - 2026-10-08

### Added

- MCP **dialect engine**: aidit reads and writes each agent's own layout — `mcpServers` (JSON), VS Code `servers`, opencode/Kilo `mcp`, Crush `mcp`, Codex TOML `mcp_servers`, Mistral Vibe `[[mcp_servers]]`, Zed `context_servers`, Amp `amp.mcpServers`, Goose `extensions` and Continue's YAML list.
- TOML config support (Codex, Mistral Vibe, Grok Build).
- New agents: OpenAI Codex, Google Antigravity, GitHub Copilot CLI, Kiro, Kilo Code, Crush, Amp, Qwen Code, Factory Droid, JetBrains Junie, Warp, Mistral Vibe, Kimi Code, Grok Build, LM Studio, and the shared Agent Skills folders (`~/.agents/skills`, `.agents/skills`).
- Skills paths for Claude Code, Codex, Cursor, Copilot, Antigravity, Gemini CLI, Devin Desktop/Windsurf, Kiro, Cline, Roo, opencode, Crush, Amp, Goose, Factory and Vibe.
- `POST /api/config/:id/servers` for structured add / edit / rename / toggle / delete, translated into the target agent's format.
- Copying servers between agents in Diff & Sync now converts between formats (e.g. Cursor JSON → Codex TOML).
- `aidit start --no-open`, `AIDIT_DATA_DIR` environment variable, graceful shutdown.
- Agent catalog with display names and homepages; scan results now carry the agent's real name.
- Test suite for dialects, mutations, validation, registry sync, end-to-end scan/write and server security.
- OSS project files: contributing guide, code of conduct, issue forms, Dependabot, release workflow, CODEOWNERS.

### Changed

- **Node.js 22.13+ is required.** The database now uses the built-in `node:sqlite`; the native `better-sqlite3` dependency (which failed to build on recent Node versions) is gone.
- JSON/JSONC edits are applied surgically, preserving comments, key order and indentation.
- Built-in paths are re-synced on every start: new ones are added, retired ones removed, and your enabled/disabled choices are kept.
- Enable/disable toggles are only offered for agents that actually honour the flag.
- Validation is dialect-aware (replaces the AJV schema, which only understood `mcpServers`).
- Monaco editor is bundled locally instead of being loaded from a CDN.
- ESLint 10 flat config, Vitest 3, TypeScript 5.9; CI on Node 22 and 24.
- Windsurf is shown as **Devin Desktop (Windsurf)**, Gemini CLI as legacy, Roo Code as archived.

### Fixed

- YAML configs (e.g. Goose) were overwritten with JSON after a structured edit.
- Renaming a server in the form left the old entry behind.
- Project-level configs without an agent were listed twice.
- `--token` mode didn't work because the dashboard never sent the token.
- Schema migrations are versioned with `PRAGMA user_version`.

### Security

- The production server sent `Access-Control-Allow-Origin: *` with no Host/Origin checks, so any website could rewrite MCP configs (and therefore the commands agents execute). Requests with a foreign Host/Origin or a non-JSON body are now rejected, including WebSocket upgrades.
- Backup restore accepted `../` filenames; path entry ids, backup names and skill paths are now validated and confined (symlinks resolved).
- Shell commands are spawned with argument arrays instead of interpolated strings.
- Security headers (nosniff, no-referrer, frame-ancestors 'none').

### Removed

- Built-in entries that never contained MCP servers or pointed to non-existent files: Aider, Supermaven, Tabnine, JetBrains AI Assistant, Void, `~/.claude/mcp.json`, `~/.claude/settings.json`, Copilot `hosts.json`, Warp agent config, Cursor/Windsurf rules folders, `CLAUDE.md` as a "skill".

## [0.1.0] - 2026-06-01

### Added

- Initial release: local dashboard for MCP configs and skills across AI coding agents.
- Agent overview, MCP config editor (form + raw JSON), skills browser and editor.
- Diff & Sync between agents' MCP configs.
- Live file watching over WebSocket.
- Path registry with built-in agent paths and custom entries.
- Safe writes with per-file backups, validation, and atomic replace; config history and restore.
- `aidit start` and `aidit scan` CLI commands.

[Unreleased]: https://github.com/onurceri/aidit/compare/v0.4.2...HEAD
[0.4.2]: https://github.com/onurceri/aidit/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/onurceri/aidit/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/onurceri/aidit/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/onurceri/aidit/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/onurceri/aidit/compare/27e1ee64f4eee9652e0e517860cac91f44669bd3...v0.2.0
[0.1.0]: https://github.com/onurceri/aidit/commit/27e1ee64f4eee9652e0e517860cac91f44669bd3
