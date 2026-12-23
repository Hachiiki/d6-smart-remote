'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Download, Sparkles } from 'lucide-react';
import { Panel } from './Panel';

const RELEASES_API = 'https://api.github.com/repos/Hachiiki/d6-smart-remote/releases/latest';
const RELEASES_PAGE = 'https://github.com/Hachiiki/d6-smart-remote/releases';

interface LatestRelease {
  tag: string;
  name: string;
  apkName: string;
  sizeBytes: number;
  pageUrl: string;
  notes: string;
}

type UpdateState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'uptodate'; latest: string }
  | { kind: 'available'; release: LatestRelease }
  | { kind: 'unavailable' };

function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '');
}

/** Conservative numeric compare: [1,0,2] < [1,1,0]; junk → false. */
function isNewer(current: string, candidate: string): boolean {
  const a = normalizeVersion(current).split('.');
  const b = normalizeVersion(candidate).split('.');
  const numeric = (parts: string[]) =>
    parts.every((part) => /^\d+$/.test(part)) ? parts.map(Number) : null;
  const left = numeric(a);
  const right = numeric(b);
  if (!left || !right) return false;
  const size = Math.max(left.length, right.length);
  for (let index = 0; index < size; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return r > l;
  }
  return false;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} kB`;
  return `${bytes} B`;
}

/**
 * Compares the app version reported by the TV with the project's latest
 * GitHub release, so the dashboard nags you to update the TV app.
 */
export function UpdateCard({ appVersion }: { appVersion: string | null }) {
  const [state, setState] = useState<UpdateState>({ kind: 'loading' });

  const check = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const response = await fetch(RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',
      });
      if (!response.ok) {
        setState({ kind: 'error', message: `GitHub returned HTTP ${response.status}` });
        return;
      }
      const release = (await response.json()) as {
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
      const tag = release.tag_name;
      const apk = (release.assets ?? []).find((asset) =>
        asset.name?.toLowerCase().endsWith('.apk'),
      );
      if (!tag || !apk?.browser_download_url) {
        setState({ kind: 'unavailable' });
        return;
      }
      const latest: LatestRelease = {
        tag: normalizeVersion(tag),
        name: release.name ?? tag,
        apkName: apk.name ?? 'app-debug.apk',
        sizeBytes: apk.size ?? 0,
        pageUrl: release.html_url ?? RELEASES_PAGE,
        notes: (release.body ?? '').trim(),
      };
      if (appVersion && isNewer(appVersion, latest.tag)) {
        setState({ kind: 'available', release: latest });
      } else {
        setState({ kind: 'uptodate', latest: latest.tag });
      }
    } catch {
      setState({ kind: 'error', message: 'Could not reach GitHub from this browser' });
    }
  }, [appVersion]);

  useEffect(() => {
    void check();
  }, [check]);

  return (
    <Panel
      title="App update"
      icon={<Sparkles className="h-3.5 w-3.5" aria-hidden />}
      action={
        <button
          type="button"
          onClick={() => void check()}
          className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-panel-2 hover:text-fg"
        >
          Recheck
        </button>
      }
    >
      {state.kind === 'loading' && (
        <p className="text-sm text-muted">Checking GitHub releases…</p>
      )}

      {state.kind === 'error' && (
        <p className="text-sm leading-relaxed text-warn/90">
          {state.message} — the TV app still checks on its own.
        </p>
      )}

      {state.kind === 'unavailable' && (
        <p className="text-sm leading-relaxed text-muted">
          The latest release has no APK attached yet.
        </p>
      )}

      {state.kind === 'uptodate' && (
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-good" aria-hidden />
          <p className="text-sm leading-relaxed text-fg/90">
            The TV app is up to date{appVersion ? ` — v${appVersion}` : ''} (latest
            release: v{state.latest}).
          </p>
        </div>
      )}

      {state.kind === 'available' && (
        <div className="flex items-start gap-2.5">
          <Download className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
          <div className="min-w-0 text-sm leading-relaxed">
            <p className="text-fg">
              <span className="font-semibold text-gradient">
                Update available: {state.release.name}
              </span>
              {appVersion ? ` (the TV runs v${appVersion})` : null}
            </p>
            <p className="mt-1 text-xs text-muted">
              Open D6 Remote on the TV — the Updates card downloads and installs{' '}
              {state.release.apkName} ({formatBytes(state.release.sizeBytes)}) with one
              tap — or{' '}
              <a
                href={state.release.pageUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-accent underline-offset-2 hover:underline"
              >
                grab the APK on GitHub
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              </a>
              .
            </p>
          </div>
        </div>
      )}
    </Panel>
  );
}
