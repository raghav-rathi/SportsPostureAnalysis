/**
 * Some quantities are computed by two modules under two keys (an older one and the one the action guide uses).
 * The metric dictionary marks the older key with `superseded_by`. Lists show one row per quantity.
 */

interface DictEntryLike {
  key: string;
  superseded_by?: string | null;
}

/**
 * Drops an older key when its replacement is in the same list. The older item is kept when it is the only one
 * of the pair with data, so a number is never hidden in favour of a refusal.
 *
 * @param keyOf  the item's metric key
 * @param hasData  true when the item carries a measured value
 */
export function dropSuperseded<T>(items: T[], dict: DictEntryLike[] | undefined, keyOf: (item: T) => string, hasData: (item: T) => boolean): T[] {
  if (!dict?.length) return items;
  const replacedBy = new Map<string, string>();
  for (const e of dict) if (e.superseded_by) replacedBy.set(e.key, e.superseded_by);
  if (replacedBy.size === 0) return items;
  const byKey = new Map(items.map((m) => [keyOf(m), m]));
  return items.filter((m) => {
    const newer = byKey.get(replacedBy.get(keyOf(m)) ?? "");
    if (newer === undefined) return true;
    return hasData(m) && !hasData(newer);
  });
}
