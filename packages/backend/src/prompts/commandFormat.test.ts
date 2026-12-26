import { describe, expect, it } from 'vitest';
import { parse as parseToml } from 'smol-toml';
import { describePrompt, parsePrompt, splitFrontmatter, writeLibrary } from './commandFormat.js';

const plan = (from: 'claude-code' | 'gemini-cli' | 'library', text: string) =>
  describePrompt(from, text, 'aidit-review').copies;

/** What the tools' documentation says happens to typed text. */
const typeInClaude = (file: string, input: string) =>
  splitFrontmatter(file).body.split('$ARGUMENTS').join(input);
const typeInGemini = (file: string, input: string) =>
  String(parseToml(file).prompt).split('{{args}}').join(input);

const CLAUDE = '---\ndescription: Review one topic\n---\n\nReview $ARGUMENTS\n';

describe('Claude Code and Gemini CLI round trip', () => {
  it('carries plain text and the free argument both ways', () => {
    const gemini = plan('claude-code', CLAUDE)['gemini-cli'];
    expect(gemini.problems).toEqual([]);
    expect(parseToml(gemini.text!)).toEqual({
      description: 'Review one topic',
      prompt: 'Review {{args}}\n',
    });
    const back = plan('gemini-cli', gemini.text!)['claude-code'];
    expect(back.text).toBe(
      '---\ndescription: "Review one topic"\ndisable-model-invocation: true\n---\n\nReview $ARGUMENTS\n',
    );
    // A second trip changes nothing any more.
    expect(plan('claude-code', back.text!)['gemini-cli'].text).toBe(gemini.text);

    for (const input of ['two words', 'hata yönetimi ığüşöç', `it's "quoted" $& \\n`]) {
      expect(typeInGemini(gemini.text!, input)).toBe(typeInClaude(CLAUDE, input));
      expect(typeInClaude(back.text!, input)).toBe(typeInClaude(CLAUDE, input));
    }
  });

  it('keeps multi-line text exact, whatever it contains', () => {
    for (const text of [
      "One\n\n  Two \"three\" \\d+ ''' four\n",
      "ends with a quote'",
      "line\nends with a quote'",
      'Windows\r\nlines\r\n',
      'tab\tand türkçe\n\n',
    ]) {
      const gemini = plan('claude-code', text)['gemini-cli'].text!;
      expect(parseToml(gemini).prompt).toBe(text);
      expect(splitFrontmatter(plan('gemini-cli', gemini)['claude-code'].text!).body).toBe(text);
    }
  });

  it('keeps blank lines at the start and end of the prompt', () => {
    for (const text of [
      '\n\nReview {{args}}\n\n',
      '\nReview',
      '  \n\t\n  Review\n',
      '\r\n\r\nReview',
    ]) {
      const gemini = `prompt = ${JSON.stringify(text)}\n`;
      const claude = plan('gemini-cli', gemini)['claude-code'].text!;
      expect(parseToml(plan('claude-code', claude)['gemini-cli'].text!).prompt).toBe(text);
      const library = plan('gemini-cli', gemini).library.text!;
      expect(parseToml(plan('library', library)['gemini-cli'].text!).prompt).toBe(text);
    }
    // One blank line after the frontmatter is a separator, with or without it the text is the same.
    for (const gap of ['', '\n', '\r\n']) {
      expect(splitFrontmatter(`---\ndescription: x\n---\n${gap}Review`).body).toBe('Review');
    }
  });

  it('says who may start the command and what happens without an argument', () => {
    const gemini = plan('claude-code', 'Plain')['gemini-cli'].notes.join(' ');
    expect(gemini).toContain('may start this command by itself');
    expect(gemini).toContain('whole typed command');
    const claude = plan('gemini-cli', 'prompt = "Plain"')['claude-code'].notes.join(' ');
    expect(claude).toContain('disable-model-invocation');
  });
});

describe('what can not be carried over', () => {
  it.each([
    ['Do $1 then $2', 'numbered'],
    ['Do $ARGUMENTS[0]', 'numbered'],
    ['Diff: !`git diff`', 'shell'],
    ['```!\ngit diff\n```', 'shell'],
    ['Read @src/index.ts', '@ references'],
    ['See ${CLAUDE_SKILL_DIR}/x', 'variables'],
    ['Costs \\$1.00', 'numbered'],
    ['---\nallowed-tools: Bash(git *)\n---\nDo it', 'allowed-tools'],
    ['---\narguments: [branch, focus]\n---\nDo $branch', '"arguments"'],
    ['---\ndescription: a: b\n---\nDo it', 'YAML'],
    ['---\nuser-invocable: false\n---\nDo it', 'can’t start'],
    ['Literal {{args}}', 'already contains'],
    ['Literal !{ls}', 'another meaning'],
    ['Literal @{file}', 'another meaning'],
    ['Alert !$ARGUMENTS', 'another meaning'],
    ['At @$ARGUMENTS', 'another meaning'],
    ['Braces {$ARGUMENTS}', 'already contains'],
    ['', 'no prompt text'],
  ])('Claude Code %j is not installed in Gemini CLI', (text, reason) => {
    const { text: result, problems } = plan('claude-code', text)['gemini-cli'];
    expect(result).toBeNull();
    expect(problems.join(' ')).toContain(reason);
  });

  it.each([
    ['prompt = "Log: !{git log}"', 'shell'],
    ['prompt = "Read @{a.md}"', 'attaches'],
    ['prompt = "x"\nmodel = "y"', '"model"'],
    ['prompt = "Costs $5"', 'another meaning'],
    ['prompt = "Literal $ARGUMENTS"', 'already contains'],
    ['prompt = "Run !`ls`"', 'another meaning'],
    ['prompt = "{{args}}[0]"', 'another meaning'],
    ['prompt = "{{args}}s"', 'another meaning'],
    ["prompt = '\\{{args}}'", 'another meaning'],
    ['description = "x"', 'no "prompt"'],
    ['prompt = ', 'TOML'],
  ])('Gemini CLI %j is not installed in Claude Code', (text, reason) => {
    const { text: result, problems } = plan('gemini-cli', text)['claude-code'];
    expect(result).toBeNull();
    expect(problems.join(' ')).toContain(reason);
  });

  it('keeps such a command as text on request, unchanged', () => {
    const { text, kind } = plan('claude-code', 'Diff: !`git diff` for $1').library;
    expect(kind).toBe('text_only');
    expect(parsePrompt('library', text!)).toMatchObject({
      prompt: 'Diff: !`git diff` for $1',
      description: 'aidit-review',
    });
    // From the library it still can't become a command that runs something.
    const again = plan('library', text!);
    expect(again['claude-code'].text).toBeNull();
    expect(again['gemini-cli'].notes.join(' ')).toContain('takes it as plain text');
  });
});

describe('library prompts', () => {
  it('turns the argument into a variable and back', () => {
    const library = plan('claude-code', CLAUDE).library.text!;
    expect(parsePrompt('library', library).prompt).toBe('Review {{args}}\n');
    expect(plan('library', library)['claude-code'].text).toContain('Review $ARGUMENTS');
  });

  it('uses one variable as the argument, however often and however it is written', () => {
    const text = writeLibrary('T', 'Check {{ focus }} and {{focus}}');
    expect(parsePrompt('gemini-cli', plan('library', text)['gemini-cli'].text!).prompt).toBe(
      'Check {{args}} and {{args}}',
    );
  });

  it('does not install a template with two variables', () => {
    const { problems } = plan('library', '{{branch}} {{focus}}')['claude-code'];
    expect(problems.join(' ')).toContain('branch, focus');
  });

  it('reads any Markdown file, also one that starts with a rule', () => {
    expect(parsePrompt('library', '---\nNot settings\n---\nText').prompt).toBe(
      '---\nNot settings\n---\nText',
    );
    expect(parsePrompt('library', '---\ntitle: "Ağaç: iki"\n---\n\nText').description).toBe(
      'Ağaç: iki',
    );
  });
});

it('reads hints that are not valid YAML', () => {
  const parsed = parsePrompt(
    'claude-code',
    '---\nargument-hint: [pr] [priority]\ndescription: d\n---\nx',
  );
  expect(parsed).toMatchObject({ argumentHint: '[pr] [priority]', description: 'd', error: null });
});
