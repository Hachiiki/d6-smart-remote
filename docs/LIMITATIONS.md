# Known limitations and verification status

Honesty is a design goal of this project: the UI tells the user when Android
refuses something instead of pretending the action succeeded. This page
extends that to the project itself.

## Verification status

| Part | Status |
| --- | --- |
| Wire protocol (`shared/protocol`) | Unit-tested (validation, fuzzing, closed-schema rejection) |
| Relay (pairing, epochs, rate limits, origin checks, multi-remote sessions, history/power-menu routing) | 28 unit tests pass; production build passes |
| Web dashboard | Typechecked; full remote UI exercised end-to-end against a live relay using `scripts/d6-demo-device.js` (volume, apps, navigation, pairing, TV notifications, live activity cards) |
| Android app build | `assembleDebug` compiles; unit tests pass (protocol, validator, pairing code, backoff, updater parsing/version compare, banner window lifecycle, delivery fallback chain) |
| Accessibility overlay banners (`TYPE_ACCESSIBILITY_OVERLAY`) | Implemented with a connect-time probe that verifies real window support and a full fallback chain; JVM-tested; **requires hardware verification on the D6 (Android 12, `D6_Android12_20240814-1740`) — see [ACCESSIBILITY-OVERLAY.md](ACCESSIBILITY-OVERLAY.md)** |
| Message history (app v1.4+) | Store logic JVM-tested (ordering, dedupe, cap, restart round-trip, corrupt-file recovery); relay routing tested; UI typechecked + production build passes; **on-device behaviour requires the hardware checklist in [MESSAGE-HISTORY.md](MESSAGE-HISTORY.md)** |
| D6 power control / power menu (app v1.4+) | Investigation + honest implementation documented in [POWER-CONTROL.md](POWER-CONTROL.md); relay routing tested incl. honest failure pass-through; **`GLOBAL_ACTION_POWER_DIALOG` acceptance and the firmware menu contents require the hardware checklist there** |
| **Android app on physical D6 hardware** | **Not yet verified.** Everything below marked "requires hardware verification" |

## Things a normal APK cannot do (by design)

These fail with explicit codes; they are not bugs:

- **`POWER_OFF_REQUIRES_SYSTEM`** — powering off the stick directly requires
  the privileged `SHUTDOWN` intent. Since app v1.4 the supported alternative
  is `OPEN_POWER_MENU`: the stick's own Android power menu opens over HDMI
  (no HDMI-CEC command is sent; the TV stays on) and any power-off option is
  confirmed on the TV screen. See [POWER-CONTROL.md](POWER-CONTROL.md).
- **`SLEEP_REQUIRES_SYSTEM`** — sleep likewise (`PowerManager.goToSleep()` is
  system-only). The firmware's own power menu may offer a sleep option; the
  app never pretends to sleep the stick itself. `WAKE` works (wake lock),
  and only keeps the screen/CPU awake while the device is on; it cannot wake
  the stick from true power-off.

## Requires hardware verification

- **Volume**: the app drives `STREAM_MUSIC` and verifies by reading the
  level back; if the stick exposes fixed volume (HDMI-CEC volume owned by the
  TV), commands return `VOLUME_UNAVAILABLE` instead of lying. Whether a given
  D6 behaves this way **must be checked on the real device**.
- **Navigation**: on Android 13+ directions are injected as global actions
  through an `AccessibilityService`; OK is **always** the accessibility
  `ACTION_CLICK` on the focused item (with a short tap-gesture fallback). The
  injected `GLOBAL_ACTION_DPAD_CENTER` key press is deliberately not used:
  several TV launchers read it as a long press, opening an app's options menu
  instead of the app. On older firmware (most D6-class sticks run Android
  9–11) directions are driven through the window's focus tree — find the
  focused item, move focus to the next focusable neighbour, click it for OK.
  This works in D-pad-designed UIs (launchers, settings, standard leanback
  apps); video surfaces and games may honestly fail with `NAV_NO_FOCUS`.
  Behaviour inside specific apps (Netflix DRM screens, vendor launchers)
  needs on-device testing.
- **App launcher**: lists LEANBACK_LAUNCHER/LAUNCHER apps; some vendor
  sticks hide sideloaded apps from these intents. `LAUNCH_NOT_CONFIRMED`
  is returned when Android's background-launch restrictions kick in —
  real-world hit rate needs hardware testing.
- **Boot receiver / foreground service persistence** on the D6's firmware:
  OEM battery/stamina managers sometimes kill foreground services.
- **HDMI-CEC side effects** (wake on `WAKE`, volume ownership) vary by TV.
- **TV notifications** (`SHOW_NOTIFICATION`): delivered overlay-first with a
  three-level chain — (1) the app's own banner over the current app when
  "Display over other apps" is allowed, (2) an accessibility overlay banner
  (`TYPE_ACCESSIBILITY_OVERLAY`) drawn by the enabled D6 Remote Control
  accessibility service — the only overlay path on firmware like the D6
  Android 12 build, whose settings lack the "Display over other apps"
  screen — and (3) the system notification fallback. The overlay paths are
  verified by real window attaches (never assumed from the service being
  enabled), and the system notification still depends on the TV firmware's
  heads-up renderer, which many uncertified sticks lack; Android 13+
  additionally needs the notification runtime permission granted once,
  otherwise the command fails honestly with `NOTIFICATION_BLOCKED`. The
  result message always states which path was taken. Whether the D6's
  firmware actually allows `TYPE_ACCESSIBILITY_OVERLAY` must be confirmed
  with the test procedure in
  [ACCESSIBILITY-OVERLAY.md](ACCESSIBILITY-OVERLAY.md).
- **Usage counters**: screen on/off is tracked from `SCREEN_ON/OFF`
  broadcasts while the foreground service lives; time before the app was
  first installed (or across service kills) is not back-filled, and a session
  spanning midnight is attributed to the new day from midnight onwards.
- **Foreground app detection** needs the accessibility service enabled;
  video-only surfaces (DRM players, games) may not report window changes.
- **Auto-update**: the TV app checks GitHub once a day and downloads the APK,
  but Android always asks for one on-screen confirmation; the TV must grant
  "Install unknown apps" to D6 Remote once (the card walks you through it).

## Architectural limits (accepted trade-offs)

- **One device per relay instance.** The device registry is in process memory.
  If the *same* device id reconnects while a stale half-open socket is still
  registered, the fresh authenticated connection supersedes it (the stale
  socket is closed with code 4000) — this is deliberate, so silent network
  flaps never force a re-pair. A second *physical* stick must use its own
  device id.
- **No horizontal scaling.** Single process, no sticky sessions, no Redis. A
  personal deployment is the intended scale.
- **Pairing state is in memory.** A server restart drops in-flight pairing
  codes (devices re-request immediately), but paired devices keep working —
  tokens are stateless HMACs and re-authenticate via `HELLO`.
- **English-only UI** on both the TV app and the dashboard.
- **Stable release signing since v1.1.2.** Release APKs are signed with a
  dedicated key stored (base64) in the repository so CI can sign
  reproducibly without a secret store. The trade-off — anyone with repo
  access could sign an APK Android would accept as an update — is documented
  in [SECURITY.md](SECURITY.md). Updates crossing the v1.1.2 signing change
  must be installed over a removed app, once.

## Not implemented (roadmap ideas)

- Text input / keyboard passthrough from the browser.
- Multi-room/multi-stick management (single device today).
- Token revocation UI (re-pairing is the revocation mechanism today).
- Home Screen shortcuts / deep links into specific apps.
