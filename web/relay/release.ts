/**
 * Server-side lookup of the project's latest GitHub release. The dashboard
 * asks this proxy instead of calling api.github.com from the browser, so it
 * works even when the browser cannot reach GitHub directly, and every
 * dashboard visitor shares the server's single rate-limited request.
 *
 * Positive results are cached for an hour; failures for five minutes so a
 * transient GitHub hiccup does not stick around all day.
 */

import { normalizeVersion } from '../lib/version';

const LATEST_URL = 'https://api.github.com/repos/Hachiiki/d6-smart-remote/releases/latest';
const PAGE_URL = 'https://github.com/Hachiiki/d6-smart-remote/releases';
const POSITIVE_TTL_MS = 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_NOTES_CHARS = 600;

export interface LatestRelease {
  version: string;
  name: string;
  apkName: string;
  apkUrl: string;
  sizeBytes: number;
  pageUrl: string;
  notes: string;
}

export type ReleaseLookup =
  | { available: true; latest: LatestRelease }
  | {
      available: false;
      reason: 'no_releases' | 'no_apk' | 'rate_limited' | 'github_unreachable';
    };

let cache: { expiresAt: number; value: ReleaseLookup } | null = null;

export async function lookupLatestRelease(force = false): Promise<ReleaseLookup> {
  if (!force && cache && Date.now() < cache.expiresAt) {
    return cache.value;
  }

  try {
    const response = await fetch(LATEST_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'd6-smart-remote-relay',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    });

    if (response.status === 404) {
      // The repository has no published releases yet.
      return remember({ available: false, reason: 'no_releases' }, NEGATIVE_TTL_MS);
    }
    if (response.status === 403 || response.status === 429) {
      // Unauthenticated GitHub requests are limited per IP; shared hosting
      // IPs can exhaust the quota.
      return remember({ available: false, reason: 'rate_limited' }, NEGATIVE_TTL_MS);
    }
    if (!response.ok) {
      return remember({ available: false, reason: 'github_unreachable' }, NEGATIVE_TTL_MS);
    }

    const body = (await response.json()) as {
      tag_name?: string;
      name?: string;
      html_url?: string;
      body?: string;
      assets?: Array<{
        name?: string;
        size?: number;
        browser_download_url?: string;
      }>;
    };

    const tag = body.tag_name;
    const apk = (body.assets ?? []).find((asset) =>
      asset.name?.toLowerCase().endsWith('.apk'),
    );
    if (!tag || !apk?.browser_download_url) {
      return remember({ available: false, reason: 'no_apk' }, NEGATIVE_TTL_MS);
    }

    return remember(
      {
        available: true,
        latest: {
          version: normalizeVersion(tag),
          name: body.name ?? tag,
          apkName: apk.name ?? 'app-debug.apk',
          apkUrl: apk.browser_download_url,
          sizeBytes: apk.size ?? 0,
          pageUrl: body.html_url ?? PAGE_URL,
          notes: (body.body ?? '').trim().slice(0, MAX_NOTES_CHARS),
        },
      },
      POSITIVE_TTL_MS,
    );
  } catch {
    return remember({ available: false, reason: 'github_unreachable' }, NEGATIVE_TTL_MS);
  }
}

function remember(value: ReleaseLookup, ttlMs: number): ReleaseLookup {
  cache = { expiresAt: Date.now() + ttlMs, value };
  return value;
}
