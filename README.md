<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/onurceri/aidit/main/docs/logo.png" />
    <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/logo-light.png" alt="aidit" width="200" />
  </picture>
</h1>

<p align="center">
  <strong>One local dashboard for every AI agent's MCP servers and skills.</strong><br />
  Claude Code, Codex, Cursor, Copilot, Zed, Goose and 29 more, each edited in its own format.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/aidit"><img src="https://img.shields.io/npm/v/aidit?style=flat-square&color=18181b&labelColor=52525b" alt="npm version" /></a>
  <a href="https://github.com/onurceri/aidit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/onurceri/aidit/ci.yml?branch=main&style=flat-square&label=CI&labelColor=52525b" alt="CI status" /></a>
  <a href="#quick-start"><img src="https://img.shields.io/badge/node-%E2%89%A5%2022.13-18181b?style=flat-square&labelColor=52525b" alt="Node.js 22.13 or later" /></a>
  <a href="https://github.com/onurceri/aidit/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/aidit?style=flat-square&color=18181b&labelColor=52525b" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-do">Features</a> ·
  <a href="#supported-agents">Supported agents</a> ·
  <a href="#security">Security</a> ·
  <a href="https://github.com/onurceri/aidit/blob/main/CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/onurceri/aidit#readme">Watch aidit in action on GitHub</a>
</p>

<video src="https://github.com/user-attachments/assets/062bb40c-5047-4853-a9cb-ce16b1dde83c" controls width="880">
  <a href="https://github.com/onurceri/aidit#readme"><img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/video-cover.jpg" alt="Play the aidit video on GitHub" width="880" /></a>
</video>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/overview.png" />
    <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/overview-light.png" alt="The aidit overview, listing detected agents with their servers, skills and config files" width="880" />
  </picture>
</p>

## Quick start

```bash
npx aidit start
```

Your browser opens with the agents already on your machine. There is no account and nothing to configure. You need **Node.js 22.13+** on macOS, Linux or WSL.

## Why aidit

The same MCP server is written differently for almost every agent:

| Agent       | File                          | Where the server goes        |
| ----------- | ----------------------------- | ---------------------------- |
| Claude Code | `~/.claude.json`              | `mcpServers` in JSON         |
| Codex       | `~/.codex/config.toml`        | `[mcp_servers.name]` in TOML |
| VS Code     | `.vscode/mcp.json`            | `servers` in JSONC           |
| Zed         | `~/.config/zed/settings.json` | `context_servers` in JSONC   |
| Goose       | `~/.config/goose/config.yaml` | `extensions` in YAML         |

Skills are scattered the same way. aidit puts all of it in one window and writes every change back the way each agent expects.

## What you can do

### Edit MCP servers without learning each format

Add, change, rename or delete a server from one place, and switch it off where the agent supports that. aidit writes only the entry you touched, so the comments and formatting around it stay, in JSON, TOML and YAML alike. A raw editor is there when you want it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/mcp.png" />
    <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/mcp-light.png" alt="Editing the MCP servers of Claude Code" width="880" />
  </picture>
</p>

### Compare two agents and copy across

See which servers differ, then copy one or all of them. Cursor's JSON becomes Codex's TOML for you, and aidit warns you first when the target cannot hold something, such as a header or an SSE server.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/diff.png" />
    <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/diff-light.png" alt="Comparing the MCP servers of Cursor and Codex" width="880" />
  </picture>
</p>

### Keep your skills in one place

Read, edit, create and copy skills in global and project folders, including the scripts and assets next to them. Skills shared through symlinks are recognised, and edits go to the real file.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/skills.png" />
    <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/skills-light.png" alt="Browsing and previewing skills" width="880" />
  </picture>
</p>

### Compare and edit instruction files

See every `AGENTS.md` and `CLAUDE.md` in the project next to the global ones, with the tools that read each file according to their documentation. Compare two of them, copy the text across after a preview, and restore the old version if you change your mind. [Which files are listed and why](https://github.com/onurceri/aidit/blob/main/docs/instruction-files.md).

### Reuse prompts and slash commands

Keep prompts as plain Markdown files, fill in `{{branch}}` or any other variable, and copy the result. See the slash commands of Claude Code and Gemini CLI in one list, and convert a simple one between these two. aidit tells you when something can't be carried over. [Folders, names and limits](https://github.com/onurceri/aidit/blob/main/docs/prompts.md).

### Check, set up and share from one page

The **Tools** page finds missing commands, missing environment variables, keys left empty and malformed URLs without running anything or touching the network. Its **Security** tab names the settings that may hold a key in plain text, without showing the key. It also walks you through first-time setup, puts a template or an existing server into many configs at once with a preview, and exports a set of servers as a profile with recognised secrets replaced by placeholders.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/tools.png" />
    <img src="https://raw.githubusercontent.com/onurceri/aidit/main/docs/screenshots/tools-light.png" alt="Offline diagnostics for every configured MCP server" width="880" />
  </picture>
</p>

### And the details

| Feature             | What it does                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| **Live updates**    | Changes made by an agent or another editor appear on their own. Your unsaved edits are kept.    |
| **History**         | Every change made in aidit can be compared, reverted or restored, also after a restart.         |
| **Workspaces**      | Switch between project folders in Settings. Project configs and skills follow the one you pick. |
| **Custom paths**    | Add, disable or restore the locations aidit scans under **Settings → Paths**.                   |
| **OAuth settings**  | Edit the OAuth fields of remote servers for Claude Code and opencode.                           |
| **Command palette** | Press <kbd>⌘K</kbd> or <kbd>Ctrl K</kbd> to jump anywhere.                                      |

## Supported agents

aidit knows the config files or skills folders of **35 tools**. Not every feature covers all of them:

| Feature                                   | Tools                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| MCP servers: edit, compare, copy          | 34 of the 35, all except OpenClaw                                             |
| Skills: read, edit, copy                  | 22 of the 35, plus the shared `.agents/skills` folders                        |
| Instructions: `AGENTS.md` and `CLAUDE.md` | Claude Code and Codex. For other tools, only `AGENTS.md` files in the project |
| Slash commands: list, edit, convert       | Claude Code and Gemini CLI                                                    |

The tests check that aidit writes each format and reads it back. They do not start the tools, so they can't show that a copied server or a converted command behaves the same in every tool. [What was checked](https://github.com/onurceri/aidit/blob/main/docs/transfer-support.md).

The tools:

Claude Code · Claude Desktop · OpenAI Codex · Google Antigravity · Gemini CLI · GitHub Copilot CLI · VS Code · Cursor · Devin Desktop (Windsurf) · Kiro · Amazon Q · Cline · Roo Code · Kilo Code · Continue · Zed · opencode · Crush · Amp · Goose · Qwen Code · Factory Droid · Augment · JetBrains Junie · Warp · Mistral Vibe · Kimi Code · Grok Build · Trae · LM Studio · Pi · Hermes Agent · Qoder CLI · Tencent CodeBuddy · OpenClaw

<details>
<summary><strong>Config files, formats and skills folders for each tool</strong></summary>

<br />

| Agent                                                                                     | MCP config                                                                                                    | Format / key                    | Skills                                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [Claude Code](https://code.claude.com/docs)                                               | `~/.claude.json` (global + `projects[...]`), `.mcp.json`                                                      | JSON `mcpServers`               | `~/.claude/skills`, `.claude/skills`                                                                 |
| [Claude Desktop](https://claude.ai/download)                                              | `claude_desktop_config.json` (macOS, Windows via WSL)                                                         | JSON `mcpServers`               | —                                                                                                    |
| [OpenAI Codex](https://developers.openai.com/codex)                                       | `~/.codex/config.toml`, `.codex/config.toml`                                                                  | TOML `mcp_servers`              | `~/.codex/skills` (legacy)                                                                           |
| [Google Antigravity](https://antigravity.google)                                          | `~/.gemini/config/mcp_config.json`, legacy `~/.gemini/antigravity/mcp_config.json`, `.agents/mcp_config.json` | JSON `mcpServers` (`serverUrl`) | `~/.gemini/config/skills`, `~/.gemini/antigravity-cli/skills`, legacy `~/.gemini/antigravity/skills` |
| [Gemini CLI (legacy)](https://geminicli.com)                                              | `~/.gemini/settings.json`, `.gemini/settings.json`                                                            | JSON `mcpServers` (`httpUrl`)   | `~/.gemini/skills`, `.gemini/skills`                                                                 |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli)              | `~/.copilot/mcp-config.json`, `.github/mcp.json`                                                              | JSON `mcpServers`               | `~/.copilot/skills`, `.github/skills`                                                                |
| [VS Code (Copilot)](https://code.visualstudio.com/docs/copilot/customization/mcp-servers) | user `mcp.json`, `.vscode/mcp.json`                                                                           | JSONC `servers`                 | —                                                                                                    |
| [Cursor](https://cursor.com/docs)                                                         | `~/.cursor/mcp.json`, `.cursor/mcp.json`                                                                      | JSONC `mcpServers`              | `~/.cursor/skills`, `.cursor/skills`                                                                 |
| [Devin Desktop (Windsurf)](https://docs.devin.ai/desktop)                                 | `~/.config/devin/mcp_config.json`, legacy `~/.codeium/windsurf/mcp_config.json`                               | JSON `mcpServers` (`serverUrl`) | `~/.config/devin/skills`, `.devin/skills`, legacy `~/.codeium/windsurf/skills`, `.windsurf/skills`   |
| [Kiro](https://kiro.dev/docs)                                                             | `~/.kiro/settings/mcp.json`, `.kiro/settings/mcp.json`                                                        | JSON `mcpServers`               | `~/.kiro/skills`, `.kiro/skills`                                                                     |
| [Amazon Q Developer](https://aws.amazon.com/q/developer/)                                 | `~/.aws/amazonq/mcp.json`, `.amazonq/mcp.json`                                                                | JSON `mcpServers`               | —                                                                                                    |
| [Cline](https://docs.cline.bot)                                                           | `~/.cline/data/settings/cline_mcp_settings.json`, VS Code extension settings                                  | JSON `mcpServers`               | `~/.cline/skills`, `.cline/skills`                                                                   |
| [Roo Code (archived)](https://github.com/RooCodeInc/Roo-Code)                             | VS Code extension settings, `.roo/mcp.json`                                                                   | JSON `mcpServers`               | `~/.roo/skills`, `.roo/skills`                                                                       |
| [Kilo Code](https://kilo.ai/docs)                                                         | `~/.config/kilo/kilo.jsonc`, `.kilo/kilo.jsonc`                                                               | JSONC `mcp`                     | —                                                                                                    |
| [Continue](https://docs.continue.dev)                                                     | `~/.continue/config.yaml`, `.continue/config.yaml`, `.continue/mcpServers/*.yaml`                             | YAML `mcpServers` list          | —                                                                                                    |
| [Zed](https://zed.dev/docs/ai/mcp)                                                        | `~/.config/zed/settings.json`, legacy `~/Library/Application Support/Zed/settings.json`                       | JSONC `context_servers`         | —                                                                                                    |
| [opencode](https://opencode.ai/docs)                                                      | `~/.config/opencode/opencode.json[c]`, `opencode.json`                                                        | JSON/JSONC `mcp`                | `~/.config/opencode/skills`, `.opencode/skills`                                                      |
| [Crush](https://github.com/charmbracelet/crush)                                           | `~/.config/crush/crush.json`, `.crush.json` (legacy JSON)                                                     | JSON `mcp`                      | `~/.config/crush/skills`, `.crush/skills`                                                            |
| [Amp](https://ampcode.com/manual)                                                         | `~/.config/amp/settings.json`, `.amp/settings.json`                                                           | JSONC `amp.mcpServers`          | `~/.config/amp/skills`                                                                               |
| [Goose](https://goose-docs.ai)                                                            | `~/.config/goose/config.yaml`                                                                                 | YAML `extensions`               | `.goose/skills`                                                                                      |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/)                                     | `~/.qwen/settings.json`, `.qwen/settings.json`                                                                | JSONC `mcpServers`              | —                                                                                                    |
| [Factory Droid](https://docs.factory.com)                                                 | `~/.factory/mcp.json`, `.factory/mcp.json`                                                                    | JSON `mcpServers`               | `~/.factory/skills`, `.factory/skills`                                                               |
| [Augment (Auggie)](https://docs.augmentcode.com)                                          | `~/.augment/settings.json`                                                                                    | JSONC `mcpServers`              | —                                                                                                    |
| [JetBrains Junie](https://junie.jetbrains.com/docs/)                                      | `~/.junie/mcp/mcp.json`, `.junie/mcp/mcp.json`                                                                | JSON `mcpServers`               | —                                                                                                    |
| [Warp](https://docs.warp.dev)                                                             | `~/.warp/.mcp.json`, `.warp/.mcp.json`                                                                        | JSON `mcpServers`               | —                                                                                                    |
| [Mistral Vibe](https://github.com/mistralai/mistral-vibe)                                 | `~/.vibe/config.toml`, `.vibe/config.toml`                                                                    | TOML `[[mcp_servers]]`          | `~/.vibe/skills`, `.vibe/skills`                                                                     |
| [Kimi Code](https://moonshotai.github.io/kimi-cli/)                                       | `~/.kimi/mcp.json`                                                                                            | JSON `mcpServers`               | —                                                                                                    |
| [Grok Build](https://docs.x.ai)                                                           | `~/.grok/config.toml`, `.grok/config.toml`                                                                    | TOML `mcp_servers`              | `~/.grok/skills`                                                                                     |
| [Trae](https://trae.ai)                                                                   | `~/Library/Application Support/Trae/User/mcp.json`, `.trae/mcp.json`                                          | JSON `mcpServers`               | —                                                                                                    |
| [LM Studio](https://lmstudio.ai/docs/app/mcp)                                             | `~/.lmstudio/mcp.json`                                                                                        | JSON `mcpServers`               | —                                                                                                    |
| [Pi](https://docs.pi.dev/latest/mcp)                                                      | `~/.pi/agent/mcp.json`, `.pi/mcp.json`                                                                        | JSON `mcpServers`               | `~/.pi/agent/skills`, `.pi/skills`                                                                   |
| [Hermes Agent](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/)       | `~/.hermes/config.yaml`                                                                                       | YAML `mcp_servers`              | `~/.hermes/skills`, `.hermes/skills`                                                                 |
| [Qoder CLI](https://docs.qoder.com/cli/mcp-reference)                                     | `~/.qoder/settings.json`, `.qoder/settings.json`, `.qoder/settings.local.json`                                | JSON/JSONC `mcpServers`         | `~/.qoder/skills`, `.qoder/skills`                                                                   |
| [Tencent CodeBuddy](https://www.codebuddy.ai/docs/cli/mcp)                                | `~/.codebuddy/.mcp.json`                                                                                      | JSONC `mcpServers`              | `~/.codebuddy/skills`, `.codebuddy/skills`                                                           |
| [OpenClaw](https://docs.openclaw.ai/concepts/agent)                                       | —                                                                                                             | —                               | `~/.openclaw/skills`, `~/.openclaw/workspace/skills`                                                 |
| [Shared Agent Skills](https://agentskills.io)                                             | —                                                                                                             | —                               | `~/.agents/skills`, `~/.config/agents/skills`, `.agents/skills`                                      |

Project paths are relative to the active workspace, which is the folder you start aidit from unless you pick another in Settings.

</details>

Missing an agent? [Open an issue](https://github.com/onurceri/aidit/issues/new?template=agent_support.yml) or [add it yourself](https://github.com/onurceri/aidit/blob/main/CONTRIBUTING.md#adding-a-new-agent), usually in a few small edits.

## Security

These files decide **which commands your agents run**, so aidit is careful with them.

- **It stays on your machine.** The server listens on `127.0.0.1` only. There is no telemetry, and aidit makes no outbound requests.
- **Websites can't reach it.** Requests from a foreign host or origin are refused. `aidit start --token` adds a token on top; use it on a shared computer, where other accounts can otherwise reach the port.
- **Writes are checked.** Content is validated, backed up and replaced atomically. If the file changed since you opened it, aidit stops instead of overwriting it.
- **Global skills ask first.** They affect every project, so each write shows the exact file and waits for your confirmation.

Backups, stored History versions and `aidit scan` output contain your configs as they are, **including any secrets in them**. Profile redaction is best effort, so read a profile before you share it. The History page hides values that look like keys, also best effort.

References such as `secret://OPENAI_API_KEY` are kept as they are when you compare, copy or export servers. aidit only recognises the notation: it does not look the key up or check that it exists. The tool that reads the file, or the program that starts it, has to replace the reference at runtime.

Found a vulnerability? Please [report it privately](https://github.com/onurceri/aidit/security/advisories/new).

## Good to know

- Windows works through WSL. Native Windows paths are not supported.
- Diagnostics are offline. They cannot tell you that a server responds or that a token is valid.
- aidit can write OAuth settings for Claude Code and opencode, but it does not sign you in.
- Deleting a TOML or YAML server leaves a comment directly above it in place.
- History covers changes made in aidit from this version on. Edits made in other programs are not recorded, and older backups stay under each config's own history.

## Install and run

```bash
npm install -g aidit         # or keep using npx

aidit start                  # open the dashboard
aidit start --port 4000      # use another port (default 3001)
aidit start --no-open        # don't open a browser
aidit start --token          # require an auth token
aidit scan                   # print everything found as JSON, secrets included
```

<details>
<summary><strong>Run from source</strong></summary>

<br />

```bash
git clone https://github.com/onurceri/aidit.git
cd aidit
pnpm install --frozen-lockfile
pnpm build
node bin/aidit.js start
```

</details>

<details>
<summary><strong>Where aidit keeps its data</strong></summary>

<br />

Everything lives in `~/.config/aidit`: `aidit.db` (settings, paths and History), `backups/`, and `token` when you use `--token`. New files there are readable only by you.

| Variable          | Purpose                                                               |
| ----------------- | --------------------------------------------------------------------- |
| `AIDIT_DATA_DIR`  | Moves aidit's own data. Agent configs and skills stay where they are. |
| `XDG_CONFIG_HOME` | Base folder for agents that follow it (default `~/.config`)           |

</details>

## Contributing

Bug reports, new agents and fixes are welcome. [CONTRIBUTING.md](https://github.com/onurceri/aidit/blob/main/CONTRIBUTING.md) covers the setup, how aidit works inside, and a demo mode that never touches your real configs.

## License

[MIT](https://github.com/onurceri/aidit/blob/main/LICENSE) © 2026 Onur Ceri and aidit contributors. Third-party notices ship with the built app.

aidit is an independent project and is not affiliated with or endorsed by any of the tools it supports. Product names, logos and trademarks belong to their respective owners.
