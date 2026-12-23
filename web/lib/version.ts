/**
 * Dotted-version comparison shared by the dashboard's update card.
 * Mirrors the Android Updater.isNewer() semantics exactly so both ends
 * agree on whether a release is newer than the installed APK.
 */

export function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '');
}

function numericParts(value: string): number[] | null {
  const cleaned = normalizeVersion(value);
  if (!cleaned) return null;
  const parts = cleaned.split('.');
  const numbers: number[] = [];
  for (const part of parts) {
    if (part.length === 0 || !/^\d+$/.test(part)) return null;
    numbers.push(Number(part));
  }
  return numbers;
}

/**
 * True when `candidate` is a strictly newer dotted version than `current`.
 * Non-numeric parts make the comparison conservative (returns false), so a
 * garbage version string can never trigger an "update available" banner.
 */
export function isNewer(current: string, candidate: string): boolean {
  const left = numericParts(current);
  const right = numericParts(candidate);
  if (!left || !right) return false;
  const size = Math.max(left.length, right.length);
  for (let index = 0; index < size; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return r > l;
  }
  return false;
}
