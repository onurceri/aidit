# Instruction files

Which instruction files aidit lists, and what the agents' own documentation says about them.
Checked on **2026-12-26**. The same rules live in `packages/backend/src/instructions/locations.ts`.
Update both together.

| Agent                    | Global                                                        | Project                                                                                                                            | Folders below the start folder           | Source                                                                                |
| ------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------- |
| Claude Code              | `~/.claude/CLAUDE.md`                                         | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` in the start folder and every folder above it                                  | Loaded when Claude works on a file there | [Claude Code memory](https://code.claude.com/docs/en/memory)                          |
| Claude Code, `AGENTS.md` | not listed by aidit                                           | From 2.1.277. By default only when no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` exists in the start folder or above it | See the source                           | [Claude Code memory](https://code.claude.com/docs/en/memory)                          |
| Codex                    | `~/.codex/AGENTS.override.md`, otherwise `~/.codex/AGENTS.md` | One file per folder from the project root to the start folder. `AGENTS.override.md` wins over `AGENTS.md`                          | Not loaded                               | [Codex AGENTS.md guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md) |
| Other tools              | not verified                                                  | `AGENTS.md`. The site says the closest file wins                                                                                   | Not verified per tool                    | [agents.md](https://agents.md)                                                        |

## What aidit does not claim

- A listed file is not proof that an agent read it in a given session. That depends on the agent's
  version, its settings and the folder it was started in.
- aidit does not know the folder rules of the other tools that say they support `AGENTS.md`.
- `@path` imports, `.claude/rules/`, managed policy files, Codex fallback file names and a changed
  `CODEX_HOME` are not listed.
- `GEMINI.md`, Cursor rules and Copilot instructions are not listed. Their formats have not been
  checked yet.

## Search limits

The search covers the selected workspace, up to 8 folders deep, 5,000 folders and 500 files. It
skips hidden, dependency and build folders and does not enter linked folders. If the workspace is
the home folder or a folder above it, only its top level is read. aidit says so when a limit cut
the search short.
