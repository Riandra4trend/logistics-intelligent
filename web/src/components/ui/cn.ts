/** Tiny className joiner: cn('a', cond && 'b', undefined) → "a b". */
export function cn(...parts: (string | false | null | undefined | 0)[]): string {
  return parts.filter(Boolean).join(' ');
}
