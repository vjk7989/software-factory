const MARK = '[key removed]';

/** `text` must be whole (all chunks joined), so a key that arrived in pieces is found. */
export function redact(text: string, key: string | null): string {
  if (key === null) return text;
  // Also as it looks inside a JSON string.
  return text.replaceAll(key, MARK).replaceAll(JSON.stringify(key).slice(1, -1), MARK);
}
