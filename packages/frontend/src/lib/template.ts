/** `{{name}}` in a prompt. Names may use letters of any alphabet, digits, `_` and `-`. */
const VARIABLE = /\{\{\s*([\p{L}_][\p{L}\p{N}_-]*)\s*\}\}/gu;

/** Each name once, in the order it first appears. */
export function templateVariables(text: string): string[] {
  return [...new Set([...text.matchAll(VARIABLE)].map((match) => match[1]))];
}

export function missingVariables(text: string, values: Record<string, string>): string[] {
  return templateVariables(text).filter((name) => !values[name]?.trim());
}

/**
 * Fills every occurrence in one pass, so a value that itself contains `{{x}}` stays as
 * typed. A variable without a value keeps its placeholder.
 */
export function fillTemplate(text: string, values: Record<string, string>): string {
  return text.replace(VARIABLE, (placeholder: string, name: string) =>
    values[name]?.trim() ? values[name] : placeholder,
  );
}
