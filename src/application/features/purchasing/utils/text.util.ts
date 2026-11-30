/** Trimmed text, or null when empty. */
export const cleanText = (value: string | null | undefined, max = 500): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
};

/** Distinct, trimmed, lower-case tags (at most 20). */
export const cleanTags = (tags: string[] | null | undefined): string[] =>
  [
    ...new Set(
      (tags ?? []).map((t) => (typeof t === 'string' ? t.trim().toLowerCase().slice(0, 40) : '')).filter(Boolean),
    ),
  ].slice(0, 20);
