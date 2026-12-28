'use client';

import { useEffect, useRef } from 'react';
import { Lock, Moon, Sun, X } from 'lucide-react';
import { RemoteButton } from './RemoteButton';

interface PowerSheetProps {
  open: boolean;
  disabled: boolean;
  onClose: () => void;
  onWake: () => void;
}

export function PowerSheet({ open, disabled, onClose, onWake }: PowerSheetProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-md sm:items-center"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="power-title"
        className="glass panel-sheen sheet-in w-full max-w-md rounded-3xl p-5 shadow-[0_50px_140px_-40px_rgba(0,0,0,1)] sm:p-6"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="power-title" className="text-lg font-semibold tracking-tight text-fg">
            Power
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close power options"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-muted transition hover:bg-panel-2 hover:text-fg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          <RemoteButton
            icon={<Sun className="h-5 w-5" />}
            size="md"
            variant="accent"
            className="w-full"
            disabled={disabled}
            onClick={onWake}
          >
            Wake the D6 screen
          </RemoteButton>
          <p className="px-1 text-xs leading-relaxed text-muted">
            Turns the D6&apos;s screen output on. It does not power on the ACE
            television and does not send HDMI-CEC commands.
          </p>

          <div className="glass flex items-start gap-3 rounded-2xl p-4">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-fg">
                <Moon className="h-4 w-4 text-muted" />
                Sleep / power off
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Not available to a third-party APK. Android requires the
                system-only <span className="font-mono text-fg/80">DEVICE_POWER</span>{' '}
                permission, and HDMI-CEC control requires a signature permission.
                Use the television remote or the D6&apos;s physical power button.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <RemoteButton size="sm" variant="ghost" onClick={onClose}>
            Close
          </RemoteButton>
        </div>
      </div>
    </div>
  );
}
