/*
 * What History may show of a stored version. The rules follow the frontend's
 * lib/profile.ts, but run here so that a real value never leaves the backend. Free
 * text cannot be searched perfectly: this finds known shapes and named secrets.
 */

const SENSITIVE_NAME =
  /(token|secret|passw(or)?d|passwd|passphrase|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie|authorization|bearer|session)|(^|[_\-.])(auth|key|pat|jwt|sig|signature)($|[_\-.])/i;

const REFERENCE = String.raw`\$\{[^}\s]{1,100}\}|\$[A-Z_][A-Z0-9_]*|secret://[A-Za-z0-9_./-]+`;
const ONLY_REFERENCES = new RegExp(
  String.raw`^\s*(?:(?:Bearer|Basic|Token)\s+)?(?:${REFERENCE})\s*$`,
  'i',
);

const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const TOKEN =
  /(?<![A-Za-z0-9_-])(?:(?:sk|pk|rk)[-_](?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{10,}|(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{8,}|glpat-[A-Za-z0-9_-]{16,}|xox[a-z]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]+)?)/g;
const CREDENTIAL = /\b(Bearer|Basic)(\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
const URL_TEXT = /([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^\s"'<>`)]+)/g;
const VALUE = String.raw`("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)`;
/** `NAME=value`, `name: value` and `"name": "value"`. */
const ASSIGNMENT = new RegExp(
  String.raw`(["']?)([A-Za-z_][\w.-]*)\1(\s*[:=]\s*)(?:(Bearer|Basic|Token)\s+)?${VALUE}`,
  'gi',
);
const FLAG = new RegExp(String.raw`(--?[A-Za-z][\w-]*)(\s+|=)(?!-)${VALUE}`, 'g');
/** Long random-looking text without separators that prose or paths would have. */
const OPAQUE =
  /(?<![\w/.-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}(?![\w/.-])/g;

/**
 * Hides values behind numbers. The same value gets the same number within one
 * comparison, so a replaced key still shows as a change.
 */
export class Redactor {
  private numbers = new Map<string, number>();

  hide(value: string): string {
    const known = this.numbers.get(value) ?? this.numbers.size + 1;
    this.numbers.set(value, known);
    return `[hidden ${known}]`;
  }

  /** A value in a place that is meant for secrets. References are safe to show. */
  value(value: string): string {
    return value === '' || ONLY_REFERENCES.test(value) || /^\[hidden \d+\]$/.test(value)
      ? value
      : this.hide(value);
  }

  url(raw: string): string {
    const match = /^([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(raw);
    if (!match) return this.hide(raw);
    const [, base, query, fragment] = match;
    const at = base.lastIndexOf('@');
    const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.exec(base)?.[0] ?? '';
    const user = at < 0 ? '' : base.slice(scheme.length, at);
    const safeBase =
      !user || user === 'git' ? base : `${scheme}${this.hide(user)}${base.slice(at)}`;
    const safeQuery =
      query &&
      `?${query
        .slice(1)
        .split('&')
        .map((pair) => {
          const eq = pair.indexOf('=');
          return eq < 0 ? this.value(pair) : pair.slice(0, eq + 1) + this.value(pair.slice(eq + 1));
        })
        .join('&')}`;
    return (
      this.tokens(safeBase) +
      (safeQuery ?? '') +
      (fragment ? `#${this.value(fragment.slice(1))}` : '')
    );
  }

  private tokens(text: string): string {
    return text
      .replace(TOKEN, (token) => this.hide(token))
      .replace(OPAQUE, (token) => this.hide(token));
  }

  private quoted(value: string): string {
    const quote = /^["']/.test(value) ? value[0] : '';
    return quote ? quote + this.value(value.slice(1, -1)) + quote : this.value(value);
  }

  text(raw: string): string {
    return this.tokens(
      raw
        .replace(PRIVATE_KEY, (key) => this.hide(key))
        .replace(URL_TEXT, (_match, scheme: string, rest: string) => this.url(scheme + rest))
        .replace(
          CREDENTIAL,
          (_match, kind: string, space: string, value: string) => kind + space + this.value(value),
        )
        .replace(
          ASSIGNMENT,
          (match, quote: string, name: string, sep: string, kind: string | undefined, value) =>
            SENSITIVE_NAME.test(name) && !/^\[?hidden/.test(value)
              ? quote + name + quote + sep + (kind ? `${kind} ` : '') + this.quoted(value)
              : match,
        )
        .replace(FLAG, (match, flag: string, sep: string, value: string) =>
          SENSITIVE_NAME.test(flag) && !/^\[?hidden/.test(value)
            ? flag + sep + this.quoted(value)
            : match,
        ),
    );
  }

  args(args: string[]): string[] {
    return args.map((arg, index) => {
      const flag = args[index - 1] ?? '';
      const named = /^--?[A-Za-z]/.test(flag) && !flag.includes('=') && SENSITIVE_NAME.test(flag);
      return named && !arg.startsWith('-') ? this.value(arg) : this.text(arg);
    });
  }

  values(values: Record<string, string> | undefined): Record<string, string> | undefined {
    if (!values) return undefined;
    return Object.fromEntries(
      Object.entries(values).map(([name, value]) => [this.tokens(name), this.value(String(value))]),
    );
  }
}
