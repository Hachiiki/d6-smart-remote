'use client';

import { useState, type FormEvent } from 'react';
import { BellRing, CircleCheck, Loader2, Send, TriangleAlert } from 'lucide-react';
import { Panel } from './Panel';
import { RemoteButton } from './RemoteButton';

interface NotifyCardProps {
  disabled: boolean;
  sending: boolean;
  onSend: (title: string, message: string) => void;
  /** TV reports this via device info: overlay allowed = banner will show. */
  bannerReady: boolean | null;
}

const PRESETS = [
  { title: 'D6 Remote', message: 'Dinner is ready — pause the TV and come over!' },
  { title: 'D6 Remote', message: 'Time for a break. You have been watching for a while.' },
  { title: 'D6 Remote', message: 'The remote is right here when you need it.' },
];

const MAX_TITLE = 80;
const MAX_MESSAGE = 200;

/**
 * Sends a custom message straight to the TV screen — the browser's way of
 * talking back to the living room. The TV app draws it as an on-screen
 * banner over whatever is playing, either through the regular overlay
 * permission ("Display over other apps") or — on sticks like the D6 whose
 * firmware has no such setting — through the enabled accessibility
 * service (TYPE_ACCESSIBILITY_OVERLAY); a system notification is the last
 * resort fallback.
 */
export function NotifyCard({ disabled, sending, onSend, bannerReady }: NotifyCardProps) {
  const [title, setTitle] = useState('Message from your remote');
  const [message, setMessage] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || sending) return;
    const trimmedTitle = title.trim() || 'D6 Remote';
    const trimmedMessage = message.trim();
    if (trimmedMessage.length === 0) return;
    onSend(trimmedTitle, trimmedMessage);
  };

  return (
    <Panel
      title="Message the TV"
      icon={<BellRing className="h-3.5 w-3.5" aria-hidden />}
      action={
        bannerReady === null ? (
          <span className="text-[11px] text-muted">on-screen banner</span>
        ) : bannerReady ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-good">
            <CircleCheck className="h-3 w-3" aria-hidden />
            banner ready
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warn">
            <TriangleAlert className="h-3 w-3" aria-hidden />
            needs setup
          </span>
        )
      }
    >
      <form onSubmit={submit} className="space-y-2.5">
        <label htmlFor="notify-title" className="sr-only">
          Notification title
        </label>
        <input
          id="notify-title"
          value={title}
          maxLength={MAX_TITLE}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Title"
          disabled={disabled}
          className="w-full rounded-xl border border-line/80 bg-ink/60 px-3.5 py-2.5 text-sm text-fg placeholder:text-muted/70 backdrop-blur transition focus:border-accent/60 focus:outline-none disabled:opacity-40"
        />
        <label htmlFor="notify-message" className="sr-only">
          Notification message
        </label>
        <textarea
          id="notify-message"
          value={message}
          maxLength={MAX_MESSAGE}
          rows={2}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              (event.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
            }
          }}
          placeholder="Type the message that will pop up on the TV…"
          disabled={disabled}
          className="w-full resize-none rounded-xl border border-line/80 bg-ink/60 px-3.5 py-2.5 text-sm leading-relaxed text-fg placeholder:text-muted/70 backdrop-blur transition focus:border-accent/60 focus:outline-none disabled:opacity-40"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] tabular-nums text-muted">
            {message.trim().length}/{MAX_MESSAGE}
          </span>
          <RemoteButton
            icon={
              sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )
            }
            size="sm"
            variant="accent"
            type="submit"
            disabled={disabled || sending || message.trim().length === 0}
          >
            {sending ? 'Sending…' : 'Send to TV'}
          </RemoteButton>
        </div>
      </form>

      <div className="mt-3 border-t border-line/60 pt-3">
        <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-muted">
          Quick messages
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.message}
              type="button"
              disabled={disabled || sending}
              onClick={() => {
                setTitle(preset.title);
                setMessage(preset.message);
              }}
              className="max-w-full rounded-2xl border border-line/80 bg-panel-2/60 px-3 py-1.5 text-left text-[11px] leading-snug text-muted transition hover:border-accent/50 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
            >
              <span className="line-clamp-2">{preset.message}</span>
            </button>
          ))}
        </div>
      </div>

      {bannerReady === false && (
        <p className="mt-3 rounded-xl border border-warn/25 bg-warn/5 px-3 py-2.5 text-[11px] leading-relaxed text-warn/90">
          One-time setup so messages pop up over anything playing: on the TV,
          open the D6 Remote app and either press{' '}
          <span className="font-medium">Allow display over other apps</span>{' '}
          in the <span className="font-medium">Display over other apps</span>{' '}
          card, or turn on{' '}
          <span className="font-medium">D6 Remote Control</span> in Android TV
          Settings → Accessibility (works even on sticks without the overlay
          permission screen). Until then, messages are sent as system
          notifications, which some TV sticks never display.
        </p>
      )}
    </Panel>
  );
}
