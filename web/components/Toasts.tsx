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
            ? 'border-good/40 text-good shadow-[0_0_30px_-10px_rgba(52,211,153,0.6)]'
            : toast.tone === 'bad'
              ? 'border-bad/40 text-bad shadow-[0_0_30px_-10px_rgba(255,114,114,0.6)]'
              : 'border-accent/40 text-accent shadow-[0_0_30px_-10px_rgba(69,200,255,0.6)]';
        return (
          <div
            key={toast.id}
            className={`glass toast-in pointer-events-auto flex w-full max-w-md items-start gap-2.5 rounded-2xl px-4 py-3 text-sm ${tone}`}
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
