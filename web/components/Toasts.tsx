'use client';

import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export interface Toast {
  id: number;
  message: string;
  tone: 'good' | 'bad' | 'info';
}

export function Toasts({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-6"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'good' ? CheckCircle2 : toast.tone === 'bad' ? AlertTriangle : Info;
        const tone =
          toast.tone === 'good'
            ? 'border-good/40 text-good'
            : toast.tone === 'bad'
              ? 'border-bad/40 text-bad'
              : 'border-accent/40 text-accent';
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex w-full max-w-md items-start gap-2.5 rounded-2xl border bg-panel/95 px-4 py-3 text-sm shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)] backdrop-blur ${tone}`}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="min-w-0 flex-1 leading-relaxed text-fg">{toast.message}</p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss message"
              className="shrink-0 rounded-md p-0.5 text-muted transition hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
