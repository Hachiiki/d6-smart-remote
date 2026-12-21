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
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-panel">
            <Tv className="h-5 w-5 text-accent" />
          </div>
          <div>
            <div className="text-sm font-semibold text-fg">D6 Remote</div>
            <div className="text-xs text-muted">Android TV Stick remote</div>
          </div>
        </div>

        <section className="rounded-3xl border border-line bg-panel/95 p-6 shadow-[0_30px_80px_-50px_rgba(0,0,0,1)] sm:p-8">
          <div className="mb-5 flex items-center gap-2 text-accent">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-[0.2em]">
              Pair your D6
            </span>
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            Enter the code on your TV
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Open the <span className="text-fg">D6 Remote</span> app on the D6. It
            shows a 6-digit pairing code. The code expires after 5 minutes and can
            be used once.
          </p>

          <form onSubmit={submit} className="mt-6">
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
              className="w-full rounded-2xl border border-line bg-ink px-4 py-4 text-center font-mono text-3xl font-semibold tracking-[0.35em] text-accent placeholder:text-panel-2 focus:border-accent focus:outline-none"
            />

            {error && (
              <p role="alert" className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={code.length !== 6 || submitting}
              className="mt-4 inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-accent px-6 text-base font-semibold text-ink transition hover:bg-[#6fd3ff] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-5 w-5 animate-spin" />}
              {submitting ? 'Pairing…' : 'Pair this browser'}
            </button>
          </form>

          <div className="mt-6 space-y-2 text-xs leading-relaxed text-muted">
            <p>1. Open D6 Remote on the D6 Android TV Stick.</p>
            <p>2. Wait until it shows a code and &ldquo;Waiting for pairing&rdquo;.</p>
            <p>3. Enter that code here. This browser is then paired to the D6.</p>
          </div>

          <p className="mt-6 border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
            Pairing uses a one-time code and an HttpOnly cookie. The D6 stores its
            device token in the Android Keystore. No TV network configuration is
            required.
          </p>
        </section>
      </div>
    </main>
  );
}
