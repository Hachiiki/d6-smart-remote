'use client';

import { useState, type FormEvent } from 'react';
import {
  Loader2,
  MonitorSmartphone,
  ShieldCheck,
  Tv,
  Users,
  Wifi,
} from 'lucide-react';

interface PairingScreenProps {
  onPair: (code: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

const STEPS = [
  {
    icon: <Tv className="h-4 w-4" aria-hidden />,
    title: 'Open D6 Remote on the TV',
    detail: 'The stick shows a 6-digit code as soon as it connects.',
  },
  {
    icon: <Wifi className="h-4 w-4" aria-hidden />,
    title: 'Any browser, anywhere',
    detail: 'Phone, laptop, or desktop — same Wi-Fi or across the world.',
  },
  {
    icon: <Users className="h-4 w-4" aria-hidden />,
    title: 'Add up to 3 remotes',
    detail: 'Pair another browser any time with a fresh code from the TV.',
  },
];

export function PairingScreen({ onPair }: PairingScreenProps) {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== 6 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await onPair(code);
      if (!result.ok) setError(result.error);
    } catch {
      setError('Could not reach the relay. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <div className="glow-breathe flex h-11 w-11 items-center justify-center rounded-2xl border border-accent/30 bg-gradient-to-br from-accent/20 to-violet/20">
            <Tv className="h-5 w-5 text-accent" aria-hidden />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-fg">
              D6 <span className="text-gradient">Smart Remote</span>
            </div>
            <div className="text-xs text-muted">Android TV Stick remote</div>
          </div>
        </div>

        <section className="glass panel-sheen rise-in relative overflow-hidden rounded-3xl p-6 shadow-[0_40px_120px_-50px_rgba(69,200,255,0.35)] sm:p-8">
          <div
            className="pointer-events-none absolute -top-24 left-1/2 h-56 w-56 -translate-x-1/2 rounded-full bg-accent/15 blur-3xl"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute -bottom-28 -right-16 h-56 w-56 rounded-full bg-violet/15 blur-3xl"
            aria-hidden
          />

          <div className="relative mb-5 flex items-center gap-2 text-accent">
            <ShieldCheck className="h-5 w-5" aria-hidden />
            <span className="text-xs font-semibold uppercase tracking-[0.22em]">
              Pair your D6
            </span>
          </div>

          <h1 className="relative text-2xl font-semibold tracking-tight text-fg">
            Enter the code on your TV
          </h1>
          <p className="relative mt-2 text-sm leading-relaxed text-muted">
            Open the <span className="text-fg">D6 Remote</span> app on the D6. It
            shows a 6-digit pairing code. The code expires after 5 minutes and can
            be used once.
          </p>

          <form onSubmit={submit} className="relative mt-6">
            <label htmlFor="pairing-code" className="sr-only">
              6-digit pairing code
            </label>
            <input
              id="pairing-code"
              value={code}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                setError(null);
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              autoFocus
              placeholder="000000"
              className="stat-value w-full rounded-2xl border border-line bg-ink/70 px-4 py-4 text-center font-mono text-3xl font-semibold tracking-[0.35em] text-accent shadow-[0_0_40px_-18px_rgba(69,200,255,0.8)] placeholder:text-muted/40 backdrop-blur transition focus:border-accent/70 focus:shadow-[0_0_50px_-14px_rgba(69,200,255,0.9)] focus:outline-none"
            />

            {error && (
              <p
                role="alert"
                className="toast-in mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-sm leading-relaxed text-bad"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={code.length !== 6 || submitting}
              className="mt-4 inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#6fd8ff] via-[#3ea8ff] to-[#7c6cf6] px-6 text-base font-semibold text-[#041018] transition hover:brightness-110 hover:shadow-[0_0_40px_-10px_rgba(69,200,255,0.8)] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-5 w-5 animate-spin" />}
              {submitting ? 'Pairing…' : 'Pair this browser'}
            </button>
          </form>

          <ol className="relative mt-6 space-y-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent-soft/60 text-[11px] font-bold text-accent">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                    {step.icon}
                    {step.title}
                  </div>
                  <div className="mt-0.5 text-xs leading-relaxed text-muted">
                    {step.detail}
                  </div>
                </div>
              </li>
            ))}
          </ol>

          <p className="relative mt-6 border-t border-line/70 pt-4 text-[11px] leading-relaxed text-muted">
            Pairing uses a one-time code and an HttpOnly cookie. The D6 stores its
            device token in the Android Keystore. No TV network configuration is
            required.
          </p>
        </section>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted">
          <MonitorSmartphone className="h-3.5 w-3.5" aria-hidden />
          One TV, up to three paired browsers — installable as an app on your phone.
        </p>
      </div>
    </main>
  );
}
