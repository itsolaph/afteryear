/**
 * Validates untrusted external URLs from third-party APIs before rendering in <a href>.
 * Strictly allows http: and https: schemes only (blocks data:, javascript:, vbscript:, blob:, and relative paths).
 */
export function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
