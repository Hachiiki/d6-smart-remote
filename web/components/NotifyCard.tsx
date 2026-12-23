'use client';

import { useState, type FormEvent } from 'react';
import { BellRing, Loader2, Send } from 'lucide-react';
import { Panel } from './Panel';
import { RemoteButton } from './RemoteButton';

interface NotifyCardProps {
  disabled: boolean;
  sending: boolean;
  onSend: (title: string, message: string) => void;
}

const PRESETS = [
  { title: 'D6 Remote', message: 'Dinner is ready — pause the TV and come over!' },
  { title: 'D6 Remote', message: 'Time for a break. You have been watching for a while.' },
  { title: 'D6 Remote', message: 'The remote is right here when you need it.' },
];

const MAX_TITLE = 80;
const MAX_MESSAGE = 200;

/**
 * Sends a custom heads-up notification straight to the TV screen — the
 * browser's way of talking back to the living room.
 */
export function NotifyCard({ disabled, sending, onSend }: NotifyCardProps) {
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
        <span className="text-[11px] text-muted">heads-up notification</span>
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
              className="rounded-full border border-line/80 bg-panel-2/60 px-3 py-1.5 text-[11px] text-muted transition hover:border-accent/50 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
            >
              {preset.message.length > 34
                ? `${preset.message.slice(0, 34)}…`
                : preset.message}
            </button>
          ))}
        </div>
      </div>
    </Panel>
  );
}
