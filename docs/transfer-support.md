# Copying between tools

What aidit can copy from one tool to another, and how each claim is checked. Last run on
**2026-12-26** against made-up files. No agent was started, so this shows what aidit writes and
reads back, not how each agent behaves.

| Item                                        | Source and target                                     | Kind of copy                                                    | Not carried over                                                                                                      | Checked by                                                                     |
| ------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| MCP server, stdio or HTTP                   | Every pair of agents with an MCP config, both ways    | Direct when both files use the same layout, otherwise converted | Fields the target layout lacks. The preview lists them                                                                | `packages/backend/src/writer/transferMatrix.test.ts`                           |
| MCP server, SSE                             | Targets that support it                               | As above                                                        | Codex, opencode, Pi and Hermes have no SSE. Pi and Hermes refuse it, the others store it as HTTP. The preview says so | `packages/backend/src/scanner/dialectCapabilities.test.ts`                     |
| MCP OAuth and other extra settings          | None                                                  | Not copied                                                      | Listed in the preview                                                                                                 | `packages/frontend/src/lib/compare.test.ts`                                    |
| `secret://` reference in an MCP server      | As the server that holds it, also in profiles         | Direct, never resolved                                          | Nothing. aidit does not check whether the target tool can replace it at runtime                                       | `transferMatrix.test.ts`, `packages/frontend/src/lib/profile.test.ts`          |
| Instruction text, `AGENTS.md` ↔ `CLAUDE.md` | Every listed file and documented new place, both ways | Direct, the text is not changed                                 | `@path` imports and other tool-specific rules are copied as plain text. The dialog says so                            | `packages/backend/src/routes/instructions.test.ts`                             |
| Slash command, Claude Code ↔ Gemini CLI     | Global and project folders, both ways                 | Converted                                                       | Only plain text and one free argument carry over. Anything else blocks it with a reason. See [prompts.md](prompts.md) | `packages/backend/src/prompts/commandFormat.test.ts`, `routes/prompts.test.ts` |
| Library prompt → slash command              | Both tools                                            | Converted                                                       | At most one variable. Filled-in values are never carried                                                              | as above                                                                       |
| Slash command → library prompt              | Both tools                                            | Saved as text only                                              | It is no command any more                                                                                             | as above                                                                       |
| Skill, `SKILL.md` only or the whole folder  | Every registered skills folder, both ways             | Direct, the text is not changed                                 | Links that leave the folder. Tool-specific fields are copied, but another tool may ignore them                        | `packages/backend/src/routes/skills.test.ts`, `restoreAndUndo.test.ts`         |

## Rules for every copy

- An existing target is never replaced by default. Choose another name, cancel, or confirm the
  replacement.
- The write is refused if the target changed after the preview was loaded.
- A replaced file has a backup. A new skill can be undone, also after a restart, as long as nobody
  edited it.
- Tools without a config file or a registered skills folder are listed as not available, with the
  reason.
- The source is never changed, and scripts are copied but never run.
