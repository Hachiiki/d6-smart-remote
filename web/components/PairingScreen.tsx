'use client';

import { useState, type FormEvent } from 'react';
import { Loader2, ShieldCheck, Tv } from 'lucide-react';

interface PairingScreenProps {
  onPair: (code: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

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
          <div className="glass flex h-11 w-11 items-center justify-center rounded-2xl">
            <Tv className="h-5 w-5 text-accent" aria-hidden />
          </div>
          <div>
            <div className="text-sm font-semibold text-fg">D6 Smart Remote</div>
            <div className="text-xs text-muted">Android TV Stick remote</div>
          </div>
        </div>

        <section className="glass relative overflow-hidden rounded-3xl p-6 shadow-[0_40px_120px_-50px_rgba(62,198,255,0.35)] sm:p-8">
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
              className="w-full rounded-2xl border border-line bg-ink/70 px-4 py-4 text-center font-mono text-3xl font-semibold tracking-[0.35em] text-accent shadow-[0_0_40px_-18px_rgba(62,198,255,0.8)] placeholder:text-muted/40 backdrop-blur transition focus:border-accent/70 focus:shadow-[0_0_50px_-14px_rgba(62,198,255,0.9)] focus:outline-none"
            />

            {error && (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={code.length !== 6 || submitting}
              className="mt-4 inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#6fd8ff] via-[#3ea8ff] to-[#7c6cf6] px-6 text-base font-semibold text-[#041018] transition hover:brightness-110 hover:shadow-[0_0_40px_-10px_rgba(62,198,255,0.8)] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-5 w-5 animate-spin" />}
              {submitting ? 'Pairing…' : 'Pair this browser'}
            </button>
          </form>

          <div className="relative mt-6 space-y-2 text-xs leading-relaxed text-muted">
            <p>1. Open D6 Remote on the D6 Android TV Stick.</p>
            <p>2. Wait until it shows a code and &ldquo;Waiting for pairing&rdquo;.</p>
            <p>3. Enter that code here. This browser is then paired to the D6.</p>
          </div>

          <p className="relative mt-6 border-t border-line/70 pt-4 text-[11px] leading-relaxed text-muted">
            Pairing uses a one-time code and an HttpOnly cookie. The D6 stores its
            device token in the Android Keystore. No TV network configuration is
            required.
          </p>
        </section>
      </div>
    </main>
  );
}
