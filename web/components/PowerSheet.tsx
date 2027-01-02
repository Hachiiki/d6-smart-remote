'use client';

import { useEffect, useRef } from 'react';
import { Lock, Menu, Moon, Sun, Usb, X } from 'lucide-react';
import { RemoteButton } from './RemoteButton';

interface PowerSheetProps {
  open: boolean;
  disabled: boolean;
  onClose: () => void;
  onWake: () => void;
  onOpenPowerMenu: () => void;
}

/**
 * D6-stick power control — deliberately scoped to the HDMI stick itself.
 * Nothing here touches the ACE television: the app never sends HDMI-CEC
 * commands, so the TV stays powered on whatever the D6 does.
 *
 * What a normal APK can honestly do on the D6:
 * - WAKE: brighten the stick's screen output (wake lock).
 * - OPEN_POWER_MENU: open Android's own power menu on the D6 via the
 *   enabled accessibility service (GLOBAL_ACTION_POWER_DIALOG). The menu
 *   itself is the confirmation step — nothing sleeps or shuts down until an
 *   option is picked on the TV screen with the remote.
 * - Direct sleep / shutdown are system-only on Android (DEVICE_POWER and
 *   SHUTDOWN permissions); they stay honestly locked below instead of being
 *   faked.
 */
export function PowerSheet({
  open,
  disabled,
  onClose,
  onWake,
  onOpenPowerMenu,
}: PowerSheetProps) {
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
        className="glass panel-sheen sheet-in w-full max-w-md rounded-3xl p-5 sm:p-6"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Usb className="h-5 w-5 text-accent" aria-hidden />
            <h2 id="power-title" className="text-lg font-semibold tracking-tight text-fg">
              D6 stick power
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close D6 power options"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-muted transition hover:bg-panel-2 hover:text-fg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-1 text-xs leading-relaxed text-muted">
          These controls affect only the D6 Android TV stick — not the ACE
          television. The app never sends HDMI-CEC commands, so the TV stays
          powered on.
        </p>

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
            Turns the D6&apos;s screen output on (wake lock). It cannot wake the
            stick from a full power-off — that needs the power button.
          </p>

          <RemoteButton
            icon={<Menu className="h-5 w-5" />}
            size="md"
            className="w-full"
            disabled={disabled}
            onClick={onOpenPowerMenu}
          >
            Open the D6 power menu
          </RemoteButton>
          <p className="px-1 text-xs leading-relaxed text-muted">
            Opens Android&apos;s own power menu on the D6 through the enabled
            accessibility service. Nothing happens until you pick an option on
            the TV screen (whatever this firmware offers — e.g. sleep, restart,
            power off) — the menu itself is the confirmation step. Pick{' '}
            <span className="font-medium">Cancel</span> there, or press Back,
            to dismiss it. The menu is drawn by the stick over HDMI; no
            HDMI-CEC command is sent.
          </p>

          <div className="glass flex items-start gap-3 rounded-2xl p-4">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-fg">
                <Moon className="h-4 w-4 text-muted" />
                Direct sleep / shut down
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Not available to a third-party APK: Android reserves sleep for
                the system-only <span className="font-mono text-fg/80">DEVICE_POWER</span>{' '}
                permission and shutdown for privileged system apps. Use the D6
                power menu above instead — the stick&apos;s own menu can offer
                both, confirmed on the TV screen.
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
