/**
 * Reads and converts prompt text between Claude Code commands, Gemini CLI commands and
 * library prompts. Works on text only: nothing in a prompt is run, opened or expanded.
 *
 * Only plain text and one free argument carry over. Anything else blocks a conversion, and
 * so does text that would turn into syntax the destination acts on.
 */
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { parse as parseYaml } from 'yaml';
import type {
  CommandTool,
  CopyPlan,
  CopyTargetKind,
  PromptDetails,
} from '../../../shared/prompts.js';

export type PromptFormat = CommandTool | 'library';

export interface ParsedPrompt {
  format: PromptFormat;
  prompt: string;
  /** The description of a command, the title of a library prompt. */
  description: string;
  argumentHint: string;
  parameters: string[];
  /** Why the file can't be read as this format, or null. */
  error: string | null;
  /** False when the file says that only the model may start it. */
  userInvocable: boolean;
  /** Claude Code: whether the model may start it by itself. */
  modelInvocable: boolean;
  /** The text around the one free argument. One piece means there is no argument. */
  pieces: string[];
  /** Features that no other format has. */
  blockers: string[];
}

const LABELS: Record<CommandTool, string> = {
  'claude-code': 'Claude Code',
  'gemini-cli': 'Gemini CLI',
};

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;
const VARIABLE = /\{\{\s*([\p{L}_][\p{L}\p{N}_-]*)\s*\}\}/gu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const asText = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.join(', ')}]`
    : typeof value === 'string'
      ? value
      : value === undefined || value === null || typeof value === 'object'
        ? ''
        : String(value);
const unique = (values: string[]) => [...new Set(values)];
/** One blank line after the frontmatter is only a separator. Any more belong to the prompt. */
const dropSeparator = (text: string) => text.replace(/^[ \t]*\r?\n/, '');

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
  present: boolean;
  error: string | null;
}

export function splitFrontmatter(content: string): Frontmatter {
  const match = FRONTMATTER.exec(content);
  if (!match)
    return { data: {}, body: content.replace(/^\uFEFF/, ''), present: false, error: null };
  const body = dropSeparator(content.slice(match[0].length));
  // Hints such as `[pr] [priority]` are common and documented, but not valid YAML.
  const yaml = (match[1] ?? '').replace(
    /^(argument-hint:[ \t]*)([^'"\s|>].*?)[ \t]*$/m,
    (_all, key: string, value: string) => key + JSON.stringify(value),
  );
  try {
    const data: unknown = parseYaml(yaml) ?? {};
    if (isRecord(data)) return { data, body, present: true, error: null };
  } catch {
    /* reported below */
  }
  return { data: {}, body, present: true, error: 'Its frontmatter is not valid YAML.' };
}

// ── Syntax a tool acts on ───────────────────────────────────────────────────

/** Claude Code syntax beyond a plain `$ARGUMENTS`. */
function claudeFeatures(text: string): string[] {
  const found: string[] = [];
  if (/!`|```!/.test(text)) found.push('It runs shell commands (!`…`).');
  if (/\$\d|\$ARGUMENTS\[/.test(text)) {
    found.push('It has numbered arguments ($1, $ARGUMENTS[0]).');
  }
  if (/\$\{CLAUDE_/.test(text)) found.push('It uses Claude Code variables (${CLAUDE_…}).');
  if (/\$ARGUMENTS\w/.test(text) || /\\\$(?:ARGUMENTS|\d)/.test(text)) {
    found.push('It has escaped or unclear $ARGUMENTS placeholders.');
  }
  if (/(?:^|[\s("'`])@[\w~./]/.test(text)) {
    found.push('It has @ references, which a tool may read as attached files.');
  }
  return found;
}

function geminiFeatures(text: string): string[] {
  const found: string[] = [];
  if (text.includes('!{')) found.push('It runs shell commands (!{…}).');
  if (text.includes('@{')) found.push('It attaches files (@{…}).');
  return found;
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** Settings that are carried over, or whose loss does not change what the command does. */
const CARRIED_SETTINGS = new Set([
  'description',
  'argument-hint',
  'disable-model-invocation',
  'user-invocable',
]);

function parseClaude(content: string): ParsedPrompt {
  const { data, body, error } = splitFrontmatter(content);
  const named = Array.isArray(data.arguments)
    ? data.arguments.map(String)
    : asText(data.arguments).split(/\s+/).filter(Boolean);
  const settings = Object.keys(data).filter((key) => !CARRIED_SETTINGS.has(key));
  return {
    format: 'claude-code',
    prompt: body,
    description: asText(data.description),
    argumentHint: asText(data['argument-hint']),
    parameters: unique([
      ...(body.match(/\$ARGUMENTS(?:\[\d+\])?|\$\d+/g) ?? []),
      ...named.map((name) => `$${name}`),
    ]),
    error,
    userInvocable: data['user-invocable'] !== false,
    modelInvocable: data['disable-model-invocation'] !== true,
    pieces: body.split('$ARGUMENTS'),
    blockers: [
      ...(error ? [error] : []),
      ...settings.map((key) => `Its "${key}" setting only exists in Claude Code.`),
      ...claudeFeatures(body),
    ],
  };
}

function parseGemini(content: string): ParsedPrompt {
  let data: Record<string, unknown> = {};
  let error: string | null = null;
  try {
    data = parseToml(content.replace(/^\uFEFF/, ''));
    if (typeof data.prompt !== 'string') error = 'It has no "prompt" text.';
  } catch {
    error = 'It is not valid TOML.';
  }
  const prompt = typeof data.prompt === 'string' ? data.prompt : '';
  const settings = Object.keys(data).filter((key) => key !== 'prompt' && key !== 'description');
  return {
    format: 'gemini-cli',
    prompt,
    description: asText(data.description),
    argumentHint: '',
    parameters: prompt.includes('{{args}}') ? ['{{args}}'] : [],
    error,
    userInvocable: true,
    modelInvocable: false,
    pieces: prompt.split('{{args}}'),
    blockers: [
      ...(error ? [error] : []),
      ...settings.map((key) => `Its "${key}" setting only exists in this file.`),
      ...geminiFeatures(prompt),
    ],
  };
}

function parseLibrary(content: string): ParsedPrompt {
  const frontmatter = splitFrontmatter(content);
  // A document may simply start with a horizontal rule. Only a title makes it frontmatter.
  const titled = typeof frontmatter.data.title === 'string';
  const body = titled ? frontmatter.body : content;
  const names = unique([...body.matchAll(VARIABLE)].map((match) => match[1]));
  return {
    format: 'library',
    prompt: body,
    description: titled ? String(frontmatter.data.title) : '',
    argumentHint: '',
    parameters: names.map((name) => `{{${name}}}`),
    error: null,
    userInvocable: true,
    modelInvocable: false,
    // Every other item is the captured name.
    pieces:
      names.length === 1 ? body.split(VARIABLE).filter((_piece, index) => index % 2 === 0) : [body],
    blockers:
      names.length > 1
        ? [
            `It has ${names.length} variables (${names.join(', ')}). A command takes one free text, so at most one can be carried over.`,
          ]
        : [],
  };
}

export function parsePrompt(format: PromptFormat, content: string): ParsedPrompt {
  if (format === 'claude-code') return parseClaude(content);
  return format === 'gemini-cli' ? parseGemini(content) : parseLibrary(content);
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** The prompt with the destination's placeholder, and what would go wrong with it there. */
function renderPieces(pieces: string[], tool: CommandTool): { prompt: string; problems: string[] } {
  const placeholder = tool === 'claude-code' ? '$ARGUMENTS' : '{{args}}';
  const prompt = pieces.join(placeholder);
  // Checked on the joined text: `!` before an argument would become `!{{args}}`.
  const features = tool === 'claude-code' ? claudeFeatures(prompt) : geminiFeatures(prompt);
  const problems = features.map(
    (feature) => `In ${LABELS[tool]} the text would get another meaning. ${feature}`,
  );
  const exact =
    prompt.split(placeholder).length === pieces.length &&
    (tool === 'claude-code' || !/\{\{\{args|args\}\}\}/.test(prompt));
  if (!exact) {
    problems.push(`The text already contains ${placeholder}, which ${LABELS[tool]} would replace.`);
  }
  return { prompt, problems };
}

function tomlText(value: string): string {
  const readable = `'''\n${value}'''`;
  // eslint-disable-next-line no-control-regex
  if (value.includes('\n') && !/'''|'$|[\u0000-\u0008\u000B-\u001F\u007F]/.test(value)) {
    return readable;
  }
  return stringifyToml({ value })
    .trim()
    .replace(/^value = /, '');
}

function writeCommand(tool: CommandTool, prompt: string, description: string): string {
  if (tool === 'gemini-cli') {
    const text =
      (description ? `description = ${tomlText(description.replace(/\s+/g, ' ').trim())}\n` : '') +
      `prompt = ${tomlText(prompt)}\n`;
    if (parseGemini(text).prompt !== prompt) throw new Error('The TOML text is not equal');
    return text;
  }
  return [
    '---',
    ...(description ? [`description: ${JSON.stringify(description)}`] : []),
    // Gemini CLI and the library never start a prompt by themselves. Claude Code would.
    'disable-model-invocation: true',
    '---',
    '',
    prompt,
  ].join('\n');
}

export function writeLibrary(title: string, prompt: string): string {
  return `---\ntitle: ${JSON.stringify(title)}\n---\n\n${prompt}`;
}

function planCommand(source: ParsedPrompt, tool: CommandTool): CopyPlan {
  const { prompt, problems: collisions } = renderPieces(source.pieces, tool);
  const problems = [...source.blockers];
  // The source's own features already say why; what they would become is no extra news.
  if (problems.length === 0) problems.push(...collisions);
  if (source.prompt.trim() === '') problems.push('It has no prompt text.');
  if (!source.userInvocable) problems.push('Users can’t start it with a slash command.');

  const notes: string[] = [];
  if (source.pieces.length > 1) {
    const from =
      source.format === 'claude-code' ? '$ARGUMENTS' : (source.parameters[0] ?? '{{args}}');
    notes.push(`${from} becomes ${tool === 'claude-code' ? '$ARGUMENTS' : '{{args}}'}.`);
  } else {
    notes.push(
      tool === 'claude-code'
        ? 'It has no argument. If you type extra text after the command, Claude Code adds it at the end as "ARGUMENTS: …".'
        : 'It has no argument. If you type extra text after the command, Gemini CLI adds the whole typed command at the end.',
    );
  }
  if (tool === 'claude-code') {
    notes.push(
      'Claude Code may start commands by itself, so "disable-model-invocation: true" is added. It then runs only when you type it.',
    );
  } else if (source.format === 'claude-code' && source.modelInvocable) {
    notes.push(
      'Claude Code may start this command by itself. Gemini CLI runs it when you type it.',
    );
  }
  if (source.format === 'library') {
    const foreign = tool === 'claude-code' ? geminiFeatures(prompt) : claudeFeatures(prompt);
    if (foreign.length > 0) {
      const other = LABELS[tool === 'claude-code' ? 'gemini-cli' : 'claude-code'];
      notes.push(`Some of the text is ${other} syntax. ${LABELS[tool]} takes it as plain text.`);
    }
  }
  if (source.argumentHint) {
    notes.push(`The argument hint "${source.argumentHint}" is left out. Gemini CLI has none.`);
  }
  return {
    text: problems.length > 0 ? null : writeCommand(tool, prompt, source.description),
    kind: 'converted',
    problems,
    notes,
  };
}

function planLibrary(source: ParsedPrompt, name: string): CopyPlan {
  const notes = ['Only the prompt text is saved. It is not a command and nothing in it runs.'];
  // Text that already has {{ }} would turn into variables, so it is then kept as written.
  const carried = source.blockers.length === 0 && !source.pieces.some((p) => p.includes('{{'));
  if (!carried) {
    notes.push('Placeholders and other tool syntax stay as they are, as plain text.');
    notes.push(...source.blockers);
  } else if (source.pieces.length > 1) {
    notes.push('The argument becomes the variable {{args}}, which you can fill in before copying.');
  }
  const prompt = carried ? source.pieces.join('{{args}}') : source.prompt;
  return {
    text: source.prompt.trim() === '' ? null : writeLibrary(source.description || name, prompt),
    kind: 'text_only',
    problems: source.prompt.trim() === '' ? ['It has no prompt text.'] : [],
    notes,
  };
}

/** What a file holds and what it would become in every destination. */
export function describePrompt(format: PromptFormat, content: string, name: string): PromptDetails {
  const source = parsePrompt(format, content);
  const direct: CopyPlan = {
    text: content,
    kind: 'direct',
    problems: [],
    notes: ['The file is copied as it is.'],
  };
  const plan = (target: CopyTargetKind): CopyPlan => {
    if (target === format) return direct;
    return target === 'library' ? planLibrary(source, name) : planCommand(source, target);
  };
  return {
    prompt: source.prompt,
    copies: {
      'claude-code': plan('claude-code'),
      'gemini-cli': plan('gemini-cli'),
      library: plan('library'),
    },
  };
}
