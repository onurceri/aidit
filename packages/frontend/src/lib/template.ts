/** `{{name}}` in a prompt. Names may use letters of any alphabet, digits, `_` and `-`. */
const VARIABLE = /\{\{\s*([\p{L}_][\p{L}\p{N}_-]*)\s*\}\}/gu;

/** Each name once, in the order it first appears. */
export function templateVariables(text: string): string[] {
  return [...new Set([...text.matchAll(VARIABLE)].map((match) => match[1]))];
}

/** What was typed for a name, or nothing while it is blank. `{{constructor}}` is a name too. */
const typed = (values: Record<string, string>, name: string) =>
  Object.hasOwn(values, name) && values[name].trim() ? values[name] : null;

export function missingVariables(text: string, values: Record<string, string>): string[] {
  return templateVariables(text).filter((name) => typed(values, name) === null);
}

/**
 * The filled text in order, with the typed values marked. Every occurrence is filled in one
 * pass, so a value that itself contains `{{x}}` stays as typed. A variable without a value
 * keeps its placeholder.
 */
export function fillParts(text: string, values: Record<string, string>) {
  const parts: { text: string; filled: boolean }[] = [];
  let end = 0;
  for (const match of text.matchAll(VARIABLE)) {
    const value = typed(values, match[1]);
    parts.push({ text: text.slice(end, match.index), filled: false });
    parts.push({ text: value ?? match[0], filled: value !== null });
    end = match.index + match[0].length;
  }
  parts.push({ text: text.slice(end), filled: false });
  return parts;
}

export function fillTemplate(text: string, values: Record<string, string>): string {
  return fillParts(text, values)
    .map((part) => part.text)
    .join('');
}
