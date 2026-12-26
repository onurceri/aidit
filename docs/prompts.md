# Prompts and slash commands

A prompt is a text you reuse. A slash command is a way to start one by typing `/name` in a tool.
The **Prompts** page keeps the two apart. Checked against the tools' documentation on
**2026-12-26**.

## Prompt library

| Scope   | Folder                                                                        |
| ------- | ----------------------------------------------------------------------------- |
| Global  | `~/.config/aidit/prompts` (or `prompts` in the folder `AIDIT_DATA_DIR` names) |
| Project | `.aidit/prompts` in the selected workspace                                    |

- Each prompt is one Markdown file directly in the folder. The file is the only copy.
- The title comes from `title:` in the frontmatter, otherwise from the file name.
- A folder is created when you save the first prompt in it. The project folder can end up in Git.
  aidit does not change `.gitignore`.
- `{{name}}` marks a part to fill in before copying. Filled-in values are not saved anywhere.
- Links are not followed, neither for a folder nor for a file in it.
- Deleting keeps a backup. It can be undone from the message, or later from **History**.

## Commands

| Tool                                                          | Files                                                        | Name                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------- |
| [Claude Code](https://code.claude.com/docs/en/skills)         | `~/.claude/commands/**/*.md`, `.claude/commands/**/*.md`     | `git/status.md` is `/git:status`         |
| [Claude Code](https://code.claude.com/docs/en/skills), skills | The enabled Claude Code skills folders                       | `name` in `SKILL.md`, or the folder name |
| [Gemini CLI](https://geminicli.com/docs/cli/custom-commands/) | `~/.gemini/commands/**/*.toml`, `.gemini/commands/**/*.toml` | `git/commit.toml` is `/git:commit`       |

Gemini CLI's documentation says that Antigravity CLI replaced it on June 18, 2026. aidit reads and
writes the documented Gemini CLI file format and makes no claim about Antigravity CLI.

Which one is used when names clash:

- Claude Code: a skill comes before a command file, and a personal skill before a project skill.
  The documentation does not say which of two command files is used.
- Gemini CLI: a project command comes before a global one.

Not listed: built-in commands, commands from plugins and MCP servers, and skills or commands with
`user-invocable: false`. aidit starts no tool and no server to find commands.

## Converting between Claude Code and Gemini CLI

Plain text and one free argument carry over: `$ARGUMENTS` becomes `{{args}}` and back. A library
prompt with at most one variable can be installed as a command, and that variable becomes the
argument.

Everything else blocks the conversion, and the page lists the reasons: shell commands, attached
files, numbered or named arguments, tool permissions and other settings, and text that would turn
into syntax the other tool acts on. Such a prompt can still be saved to the library as text.

The prompt text itself is kept exactly, blank lines included. One blank line between the
frontmatter and the text counts as a separator, not as part of the prompt.

What stays different:

- Claude Code may start a command by itself. aidit adds `disable-model-invocation: true` to
  commands it converts for Claude Code, so they run only when you type them.
- Without a placeholder, Claude Code adds typed text as `ARGUMENTS: …`, and Gemini CLI adds the
  whole typed command.
- Gemini CLI has no argument hint.

Claude Code 2.1.358 listed commands that aidit had written, in a test folder and without an account.
No command was run in a tool, and Gemini CLI was not available for a test.
