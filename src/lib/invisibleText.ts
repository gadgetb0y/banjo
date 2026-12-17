/**
 * Characters that show as nothing but that a model still reads: Unicode tag
 * characters, zero-width and direction marks, variation selectors, control
 * characters (tab and line breaks aside). Text hidden in them would reach a
 * call without the owner seeing it in the approval.
 *
 * Group 1 is the one place they're ordinary: the selector and joiner inside an
 * emoji, at most one of each per symbol.
 */
const EMOJI_OR_INVISIBLE =
  /(\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?(?:\u200D(?=\p{Extended_Pictographic}))?|[0-9#*]\uFE0F\u20E3)|[\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB]|(?![\t\n\r\u0085])\p{Cc}/gu;

export function withoutInvisibleText(text: string): string {
  return text.replace(EMOJI_OR_INVISIBLE, (_match, emoji: string | undefined) => emoji ?? '');
}

/** The first field holding invisible characters, as a path ("constraints.notes"), or undefined if there's none. */
export function findInvisibleText(value: unknown, path = ''): string | undefined {
  if (typeof value === 'string') return withoutInvisibleText(value) === value ? undefined : path;
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    const found = findInvisibleText(inner, path ? `${path}.${key}` : key);
    if (found !== undefined) return found;
  }
  return undefined;
}
