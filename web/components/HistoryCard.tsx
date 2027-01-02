'use client';

import { useState } from 'react';
import {
  BellRing,
  CircleCheck,
  CircleSlash,
  History as HistoryIcon,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { MessageHistoryEntry } from '@d6/protocol';
import { formatRelativeTime } from '@/lib/format';
import { Panel } from './Panel';
import { RemoteButton } from './RemoteButton';

interface HistoryCardProps {
  entries: MessageHistoryEntry[] | null;
  loading: boolean;
  disabled: boolean;
  /** Ticking clock so relative timestamps stay fresh. */
  now: number;
  onRefresh: () => void;
  onClear: () => Promise<{ ok: boolean; message: string }>;
}

function deliveryBadge(entry: MessageHistoryEntry) {
  if (!entry.delivered) {
    return {
      label: 'not delivered',
      className: 'border-warn/30 bg-warn/10 text-warn',
      Icon: CircleSlash,
    };
  }
  if (entry.deliveryMethod === 'app_overlay' || entry.deliveryMethod === 'accessibility_overlay') {
    return {
      label: 'shown on TV',
      className: 'border-good/30 bg-good/10 text-good',
      Icon: CircleCheck,
    };
  }
  return {
    label: 'notification',
    className: 'border-line/70 bg-panel-2/80 text-muted',
    Icon: BellRing,
  };
}

/**
 * Every message the D6 has received from the web remote, newest first,
 * straight from the stick's own persistent history (GET_MESSAGE_HISTORY).
 * The relay keeps no copy, so the list is live only while the D6 is online —
 * the card says so instead of pretending otherwise.
 */
export function HistoryCard({
  entries,
  loading,
  disabled,
  now,
  onRefresh,
  onClear,
}: HistoryCardProps) {
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);

  const list = entries ?? [];
  const count = list.length;

  const handleClear = async () => {
    if (clearing) return;
    setClearing(true);
    const result = await onClear();
    setClearing(false);
    if (result.ok) setConfirming(false);
  };

  return (
    <Panel
      title="Message history"
      icon={<HistoryIcon className="h-3.5 w-3.5" aria-hidden />}
      action={
        <div className="flex items-center gap-2">
          {count > 0 && (
            <span className="stat-value rounded-md border border-line/70 bg-ink/50 px-1.5 py-0.5 text-sm font-medium text-muted">
              {count} message{count === 1 ? '' : 's'}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={disabled || loading}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-muted transition hover:bg-panel-2 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      }
    >
      {disabled && entries !== null && count > 0 && (
        <p className="mb-3 rounded-xl border border-warn/25 bg-warn/5 px-3 py-2.5 text-sm leading-relaxed text-warn/90">
          The D6 is offline. History lives on the stick itself, so this list
          only refreshes while it is online — nothing is lost while it is away.
        </p>
      )}

      {count === 0 && disabled && entries === null ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line/70 px-4 py-10 text-center">
          <HistoryIcon className="h-6 w-6 text-muted/60" aria-hidden />
          <div className="text-sm font-medium text-fg">
            History unavailable while the D6 is offline
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-muted">
            The list is stored on the stick itself and loads as soon as it
            reconnects — nothing is lost while it is away.
          </p>
        </div>
      ) : count === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line/70 px-4 py-10 text-center">
          <HistoryIcon className="h-6 w-6 text-muted/60" aria-hidden />
          <div className="text-sm font-medium text-fg">No messages yet</div>
          <p className="max-w-sm text-sm leading-relaxed text-muted">
            Messages sent to the TV from the Message tab are recorded here —
            newest first — and stay listed even after the TV app or this
            browser restarts.
          </p>
        </div>
      ) : (
        <ol className="space-y-2.5">
          {list.map((entry) => {
            const badge = deliveryBadge(entry);
            return (
              <li
                key={entry.id}
                className="rounded-2xl border border-line/70 bg-panel-2/50 p-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="break-words text-sm font-semibold text-fg">
                      {entry.title}
                    </div>
                    <p className="mt-1 break-words text-sm leading-relaxed text-muted">
                      {entry.message}
                    </p>
                  </div>
                  <time
                    dateTime={new Date(entry.receivedAt).toISOString()}
                    title={new Date(entry.receivedAt).toLocaleString()}
                    className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted/80"
                  >
                    {formatRelativeTime(entry.receivedAt, now)}
                  </time>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {entry.sender && (
                    <span className="rounded-md border border-line/70 bg-ink/50 px-1.5 py-0.5 text-xs text-muted">
                      {entry.sender}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium ${badge.className}`}
                  >
                    <badge.Icon className="h-3 w-3" aria-hidden />
                    {badge.label}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/60 pt-3">
        {confirming ? (
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-warn">
              Clear all {count} message{count === 1 ? '' : 's'} on the D6?
            </span>
            <span className="flex items-center gap-2">
              <RemoteButton
                size="sm"
                variant="danger"
                icon={
                  clearing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />
                }
                disabled={disabled || clearing}
                onClick={() => void handleClear()}
              >
                {clearing ? 'Clearing…' : 'Yes, clear history'}
              </RemoteButton>
              <RemoteButton
                size="sm"
                variant="ghost"
                disabled={clearing}
                onClick={() => setConfirming(false)}
              >
                Cancel
              </RemoteButton>
            </span>
          </div>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-muted">
              Stored on the D6 itself — survives TV-app restarts and browser
              refreshes. Newest first; the stick keeps the last 200.
            </p>
            <RemoteButton
              size="sm"
              variant="ghost"
              icon={<Trash2 className="h-4 w-4" />}
              disabled={disabled || count === 0}
              onClick={() => setConfirming(true)}
            >
              Clear history
            </RemoteButton>
          </>
        )}
      </div>
    </Panel>
  );
}
