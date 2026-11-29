/**
 * Small fuzzy matcher for the command palette and comboboxes. Scores subsequence matches, rewarding
 * word starts and consecutive characters. Returns null when the query is not a subsequence.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct + (direct === 0 || /\W/.test(t[direct - 1] ?? " ") ? 200 : 0);
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === " ") continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    score += found === prev + 1 ? 15 : 1;
    if (found === 0 || /\W/.test(t[found - 1])) score += 10;
    prev = found;
    ti = found + 1;
  }
  return score - t.length * 0.05;
}

/** Filter and sort items by fuzzy score over one or more text fields. */
export function fuzzyFilter<T>(items: T[], query: string, fields: (item: T) => string[], limit = 50): T[] {
  if (!query.trim()) return items.slice(0, limit);
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    let best: number | null = null;
    for (const f of fields(item)) {
      const s = fuzzyScore(query, f);
      if (s !== null && (best === null || s > best)) best = s;
    }
    if (best !== null) scored.push({ item, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
