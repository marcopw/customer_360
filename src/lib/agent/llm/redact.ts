/**
 * Keeps personal values away from language models. Before a tool result goes to a model,
 * every personal value in it (names, emails, phones, postcodes, ages, masked or not) is
 * replaced by a placeholder such as [[personal_3]]. The model can still refer to "the
 * customer" or "their email", and the server swaps the placeholders back into its wording
 * afterwards, with the values the user's role is allowed to see.
 */
const TOKEN_RE = /\[\[personal_(\d+)\]\]/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class Redactor {
  private byValue = new Map<string, string>();
  private byToken = new Map<string, string>();

  token(value: string): string {
    let t = this.byValue.get(value);
    if (!t) {
      t = `[[personal_${this.byValue.size + 1}]]`;
      this.byValue.set(value, t);
      this.byToken.set(t, value);
    }
    return t;
  }

  /** Replaces the given personal values inside any strings of a JSON-like value. */
  redact<T>(data: T, values: Iterable<string>): T {
    const list = [...new Set(values)].filter((v) => v && v.trim()).sort((a, b) => b.length - a.length);
    if (!list.length) return data;
    const exact = new Set(list);
    // short values (ages, initials) only as whole words, so numbers like 1234 are not touched
    const patterns = list.map((v) => ({ v, re: new RegExp(v.length < 4 ? `(?<![\\w•])${escape(v)}(?![\\w•])` : escape(v), "g") }));
    const walk = (x: unknown): unknown => {
      if (typeof x === "string") {
        if (exact.has(x)) return this.token(x);
        let out = x;
        for (const { v, re } of patterns) out = out.replace(re, () => this.token(v));
        return out;
      }
      if (Array.isArray(x)) return x.map(walk);
      if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)]));
      return x;
    };
    return walk(data) as T;
  }

  /** Puts the values back into the model's wording. */
  restore(text: string): string {
    return text.replace(TOKEN_RE, (t) => this.byToken.get(t) ?? t);
  }

  get size() {
    return this.byValue.size;
  }
}
