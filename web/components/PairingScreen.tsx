'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { ArrowRight, Check, Delete, TriangleAlert } from 'lucide-react';
import { ThemeToggle } from './ThemeToggle';

interface PairingScreenProps {
  onPair: (code: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

const EMPTY_DIGITS: string[] = ['', '', '', '', '', ''];
const FALLBACK_ERROR =
  'Could not reach the relay. Check your connection and try again.';

/**
 * Pairing screen — "Keypad Arcade".
 *
 * A neo-brutalist pair station: a chunky TV whose six LCD cells mirror the
 * 6-digit code, an on-screen keypad for touch devices, and full physical
 * keyboard support (type, arrows, backspace, paste, Enter).
 */
export function PairingScreen({ onPair }: PairingScreenProps) {
  const [digits, setDigits] = useState<string[]>([...EMPTY_DIGITS]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [pressedKey, setPressedKey] = useState<string | null>(null);

  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  const shakeTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const code = digits.join('');
  const filled = digits.filter(Boolean).length;
  const complete = filled === 6;
  const firstEmpty = digits.findIndex((digit) => !digit);

  useEffect(() => {
    aliveRef.current = true;
    inputsRef.current[0]?.focus();
    return () => {
      aliveRef.current = false;
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const focusCell = useCallback((index: number) => {
    const input = inputsRef.current[Math.max(0, Math.min(5, index))];
    input?.focus();
    input?.select();
  }, []);

  const flashKey = useCallback((key: string) => {
    setPressedKey(key);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setPressedKey(null), 120);
  }, []);

  const fail = useCallback(
    (message: string) => {
      busyRef.current = false;
      setSubmitting(false);
      setError(message);
      setShaking(false);
      window.requestAnimationFrame(() => setShaking(true));
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = window.setTimeout(() => setShaking(false), 460);
      focusCell(5);
    },
    [focusCell],
  );

  const submit = useCallback(async () => {
    const value = digits.join('');
    if (value.length !== 6 || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setError(null);
    setShaking(false);
    try {
      const result = await onPair(value);
      if (!result.ok) {
        if (aliveRef.current) fail(result.error);
        return;
      }
      // On success RemoteApp swaps this screen for the paired dashboard, so
      // the button simply stays in its loading state until this unmounts.
    } catch {
      if (aliveRef.current) fail(FALLBACK_ERROR);
    }
  }, [digits, fail, onPair]);

  const press = useCallback(
    (key: string) => {
      if (busyRef.current) return;
      const hasEmpty = digits.some((digit) => !digit);
      if (key === 'back' || key === 'clear' || hasEmpty) setError(null);
      setDigits((previous) => {
        if (key === 'clear') {
          return previous.every((digit) => !digit) ? previous : [...EMPTY_DIGITS];
        }
        if (key === 'back') {
          const next = [...previous];
          for (let i = 5; i >= 0; i -= 1) {
            if (next[i]) {
              next[i] = '';
              return next;
            }
          }
          return previous;
        }
        const index = previous.findIndex((digit) => !digit);
        if (index === -1) return previous;
        const next = [...previous];
        next[index] = key;
        return next;
      });
    },
    [digits],
  );

  const setDigit = useCallback((index: number, value: string) => {
    setDigits((previous) => {
      const next = [...previous];
      next[index] = value;
      return next;
    });
  }, []);

  const handleKeypad = (key: string) => {
    press(key);
    flashKey(key);
  };

  const handleChange = (index: number, event: ChangeEvent<HTMLInputElement>) => {
    if (busyRef.current) return;
    const raw = event.target.value.replace(/\D/g, '');
    setError(null);
    if (!raw) {
      setDigit(index, '');
      return;
    }
    let incoming = raw;
    // Typing into a filled cell without selecting it first: keep only the new
    // digit instead of appending it to the old one.
    if (raw.length === 2 && digits[index] && raw[0] === digits[index]) {
      incoming = raw.slice(1);
    }
    if (incoming.length > 1) {
      setDigits((previous) => {
        const next = [...previous];
        let cursor = index;
        for (const character of incoming) {
          if (cursor > 5) break;
          next[cursor] = character;
          cursor += 1;
        }
        return next;
      });
      focusCell(Math.min(index + incoming.length, 5));
      return;
    }
    setDigit(index, incoming);
    flashKey(incoming);
    if (index < 5) focusCell(index + 1);
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault();
      setError(null);
      setDigit(index - 1, '');
      flashKey('back');
      focusCell(index - 1);
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      focusCell(index - 1);
    } else if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault();
      focusCell(index + 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    const raw = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!raw) return;
    setError(null);
    setDigits(() => {
      const next = [...EMPTY_DIGITS];
      raw.split('').forEach((character, index) => {
        next[index] = character;
      });
      return next;
    });
    focusCell(Math.min(raw.length, 5));
  };

  // Physical keyboard works everywhere on the screen, even when no cell is
  // focused (for example right after tapping an on-screen keypad button).
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || busyRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
        if (tag === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        press(event.key);
        flashKey(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        press('back');
        flashKey('back');
      } else if (event.key === 'Escape') {
        press('clear');
        flashKey('clear');
      } else if (event.key === 'Enter') {
        event.preventDefault();
        void submit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flashKey, press, submit]);

  const statusText = submitting
    ? 'Pairing…'
    : complete
      ? 'Ready ✓'
      : `Code ${filled}/6`;
  const footText = submitting
    ? 'Linking this browser…'
    : complete
      ? 'Press PAIR THIS BROWSER or hit Enter'
      : 'Enter the code shown on your TV';

  return (
    <main className="pair-screen">
      <header className="pair-topbar">
        <div className="pair-brand">
          <div className="pair-brand-mark" aria-hidden="true">
            D6
          </div>
          <div>
            <div className="pair-brand-name">D6 Smart Remote</div>
            <span className="pair-brand-sub">Pair your TV</span>
          </div>
        </div>
        <div className="pair-tools">
          <ThemeToggle className="pair-theme-btn" />
        </div>
      </header>

      <div className="pair-page">
        <section className="pair-hero">
          <div className="pair-sticker">Pair station · Step 2 of 3</div>
          <h1 className="pair-title">
            Enter the <span className="pair-hl">code</span> on your{' '}
            <span className="pair-out">TV</span>
          </h1>
          <p className="pair-lede">
            Your D6 is showing a 6-digit pairing code on the TV.{' '}
            <b>Type it on your keyboard</b> or tap the keypad — the screen
            lights up digit by digit.
          </p>

          <div className="pair-steps" aria-label="How pairing works">
            <span className="pair-step pair-step-done">
              <i aria-hidden="true">
                <Check size={14} strokeWidth={3.2} />
              </i>
              Open D6 Remote on TV
            </span>
            <span className="pair-step pair-step-now">
              <i aria-hidden="true">2</i>
              Type in the code
            </span>
            <span className="pair-step">
              <i aria-hidden="true">3</i>
              Take control
            </span>
          </div>

          <div className="pair-facts">
            <div>
              <b>6 digits</b>
              <span>One-time code</span>
            </div>
            <div>
              <b>5 minutes</b>
              <span>Until it expires</span>
            </div>
            <div>
              <b>3 browsers</b>
              <span>Per TV, max</span>
            </div>
          </div>
        </section>

        <section className="pair-station" aria-label="Pair station">
          <div className="pair-st-head">
            <span>D6 // Pair Station</span>
            <span className="pair-leds" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>

          <div className="pair-tv-area">
            <div className="pair-antenna" aria-hidden="true">
              <i />
              <i />
            </div>
            <div className="pair-tv-set">
              <div className="pair-tv-screen">
                <div className="pair-scr-head">
                  <span className="pair-scr-brand">
                    <i className="pair-scr-dot" aria-hidden="true" /> D6 Remote
                  </span>
                  <span aria-live="polite">{statusText}</span>
                </div>

                <div
                  className={`pair-otp${shaking ? ' pair-shake' : ''}`}
                  role="group"
                  aria-label="6-digit pairing code"
                >
                  {digits.map((digit, index) => {
                    const classes = ['pair-cell'];
                    if (digit) classes.push('pair-cell-filled');
                    if (!digit && index === firstEmpty && !submitting) {
                      classes.push('pair-cell-next');
                    }
                    if (error) classes.push('pair-cell-error');
                    return (
                      <div key={index} className={classes.join(' ')}>
                        <input
                          ref={(element) => {
                            inputsRef.current[index] = element;
                          }}
                          value={digit}
                          onChange={(event) => handleChange(index, event)}
                          onKeyDown={(event) => handleKeyDown(index, event)}
                          onPaste={handlePaste}
                          onFocus={(event) => event.currentTarget.select()}
                          inputMode="numeric"
                          autoComplete={index === 0 ? 'one-time-code' : 'off'}
                          pattern="[0-9]*"
                          maxLength={6}
                          readOnly={submitting}
                          aria-label={`Digit ${index + 1} of 6`}
                          aria-invalid={error ? true : undefined}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="pair-scr-foot">{footText}</div>
              </div>

              <div className="pair-knobs" aria-hidden="true">
                <i />
                <span className="pair-grill" />
                <i />
              </div>
            </div>
          </div>

          {error && (
            <div className="pair-error" role="alert">
              <TriangleAlert
                className="pair-error-icon"
                size={18}
                strokeWidth={2.4}
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          <div className="pair-keypad" role="group" aria-label="On-screen keypad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => (
              <button
                key={key}
                type="button"
                className={`pair-key${pressedKey === key ? ' pair-key-pressed' : ''}`}
                onClick={() => handleKeypad(key)}
              >
                {key}
              </button>
            ))}
            <button
              type="button"
              className={`pair-key pair-key-fn pair-k-clear${pressedKey === 'clear' ? ' pair-key-pressed' : ''}`}
              onClick={() => handleKeypad('clear')}
            >
              CLR
            </button>
            <button
              type="button"
              className={`pair-key${pressedKey === '0' ? ' pair-key-pressed' : ''}`}
              onClick={() => handleKeypad('0')}
            >
              0
            </button>
            <button
              type="button"
              className={`pair-key pair-key-fn pair-k-back${pressedKey === 'back' ? ' pair-key-pressed' : ''}`}
              aria-label="Backspace"
              onClick={() => handleKeypad('back')}
            >
              <Delete size={20} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className={`pair-cta${submitting ? ' pair-cta-loading' : ''}`}
            disabled={!complete || submitting}
            onClick={() => void submit()}
          >
            {submitting && <span className="pair-spinner" aria-hidden="true" />}
            <span>{submitting ? 'Pairing…' : 'Pair this browser'}</span>
            {!submitting && (
              <ArrowRight
                className="pair-arrow"
                size={20}
                strokeWidth={2.6}
                aria-hidden="true"
              />
            )}
          </button>

          <p className="pair-hint">
            One-time code · expires after 5 minutes · up to 3 browsers per TV.
            <span>Secured with an HttpOnly cookie and the Android Keystore.</span>
          </p>
        </section>
      </div>
    </main>
  );
}
