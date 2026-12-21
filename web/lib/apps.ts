import type { AppInfo } from '@d6/protocol';

/**
 * Packages that get priority placement in the launcher. Nothing is assumed to
 * exist: the device returns only installed apps, and a featured entry is shown
 * only when its package is present in that list.
 */
const FEATURED_PACKAGES = [
  'com.netflix.mediaclient',
  'com.google.android.youtube.tv',
  'com.google.android.youtube',
  'com.google.android.youtube.tv.unplugged',
];

export function sortApps(apps: AppInfo[]): AppInfo[] {
  return [...apps].sort((a, b) => {
    const aIndex = FEATURED_PACKAGES.indexOf(a.packageName);
    const bIndex = FEATURED_PACKAGES.indexOf(b.packageName);
    const aRank = aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex;
    const bRank = bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex;
    if (aRank !== bRank) return aRank - bRank;
    return a.label.localeCompare(b.label);
  });
}

export function isFeatured(app: AppInfo): boolean {
  return FEATURED_PACKAGES.includes(app.packageName);
}
