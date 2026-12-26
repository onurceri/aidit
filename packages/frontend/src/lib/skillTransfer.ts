/** Frontmatter fields only Claude Code documents. Other tools may ignore them. */
const CLAUDE_FIELDS = [
  'allowed-tools',
  'disallowed-tools',
  'argument-hint',
  'disable-model-invocation',
  'user-invocable',
  'model',
  'effort',
  'context',
  'agent',
  'background',
  'hooks',
  'paths',
  'shell',
];

/** What may behave differently once a skill is installed for another tool. */
export function skillTransferNotes(content: string): string[] {
  const notes: string[] = [];
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? '';
  const keys = [...frontmatter.matchAll(/^([A-Za-z_-]+):/gm)].map((match) => match[1]);
  const specific = CLAUDE_FIELDS.filter((field) => keys.includes(field));
  if (specific.length > 0) {
    notes.push(
      `${specific.join(', ')}: Claude Code settings. Another tool may ignore them, including limits on tools or on when the skill runs.`,
    );
  }
  if (keys.includes('compatibility')) {
    notes.push('The skill states requirements in "compatibility". aidit does not install them.');
  }
  if (/(^|\s)!`[^`\n]+`|^```!/m.test(content)) {
    notes.push(
      'It has commands that Claude Code runs while loading the skill. Another tool may show them as plain text.',
    );
  }
  if (/\$ARGUMENTS|\$\{CLAUDE_/.test(content)) {
    notes.push('It uses Claude Code placeholders that another tool may not fill in.');
  }
  return notes;
}
