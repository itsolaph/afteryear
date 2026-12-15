/**
 * Deterministic sentence extractor for index-verified OpenUI Quote(sourceIdx, sentenceIdx)
 * citations. Supports both English and Chinese punctuation so Bilibili / Xiaohongshu
 * excerpts can be cited by exact zero-based index without model paraphrasing.
 */
export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/(?<=[.!?。！？])\s+|(?<=[。！？])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);
  return parts.length > 0 ? parts : [cleaned];
}

export function getSentenceAt(text: string, index: number): string | null {
  const list = splitSentences(text);
  if (index < 0 || index >= list.length) return null;
  return list[index];
}
