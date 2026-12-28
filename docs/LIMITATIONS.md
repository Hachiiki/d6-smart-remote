# Known limitations and verification status

Honesty is a design goal of this project: the UI tells the user when Android
refuses something instead of pretending the action succeeded. This page
extends that to the project itself.

## Verification status

| Part | Status |
| --- | --- |
| Wire protocol (`shared/protocol`) | Unit-tested (validation, fuzzing, closed-schema rejection) |
| Relay (pairing, epochs, rate limits, origin checks, multi-remote sessions) | 23 unit tests pass; production build passes |
| Web dashboard | Typechecked; full remote UI exercised end-to-end against a live relay using `scripts/d6-demo-device.js` (volume, apps, navigation, pairing, TV notifications, live activity cards) |
| Android app build | `assembleDebug` compiles; unit tests pass (protocol, validator, pairing code, backoff, updater parsing/version compare, banner controller lifecycle, message delivery fallback policy, overlay diagnostics, overlay window rules) |
| **Android app on physical D6 hardware** | **Not yet verified.** Everything below marked "requires hardware verification" |

## Things a normal APK cannot do (by design)

These fail with explicit codes; they are not bugs:

- **`POWER_OFF_REQUIRES_SYSTEM`** — powering off the stick or the TV requires
  system permission. Use the TV remote, HDMI-CEC, or the stick's power
  button.
- **`SLEEP_REQUIRES_SYSTEM`** — deep sleep likewise. `WAKE` works (wake lock),
  and only keeps the screen/CPU awake while the device is on; it cannot wake
  the stick from true power-off.

## Requires hardware verification

- **Volume**: the app drives `STREAM_MUSIC` and verifies by reading the
  level back; if the stick exposes fixed volume (HDMI-CEC volume owned by
  the TV), commands return `VOLUME_UNAVAILABLE` instead of lying. Whether a given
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
- **TV messages** (`SHOW_NOTIFICATION`): delivered in three tiers —
  1. application overlay banner ("Display over other apps" granted),
  2. **accessibility overlay banner** (`TYPE_ACCESSIBILITY_OVERLAY` through
     the enabled accessibility service — no extra permission; this is the
     tier that works on firmware like the D6 Android 12 build
     `D6_Android12_20240814-1740`, which reports "Overlay settings are not
     available on this device" and can never grant the app overlay),
  3. system notification (still depends on the firmware's heads-up
     renderer, which many uncertified sticks lack; Android 13+ additionally
     needs the notification runtime permission granted once, otherwise the
     command fails honestly with `NOTIFICATION_BLOCKED`).
  A successfully displayed banner never also posts a notification; every
  step's decision is logged and shown in the TV app's **Message delivery**
  card. Details: [ACCESSIBILITY-OVERLAY.md](ACCESSIBILITY-OVERLAY.md).
- **Accessibility overlay acceptance on real firmware**: an enabled
  accessibility service does not guarantee the OEM build accepts
  `TYPE_ACCESSIBILITY_OVERLAY` windows. Every display attempt is verified
  (window attach succeeded or failed) and falls back to the notification
  with the error recorded — but whether the D6's firmware actually accepts
  the window **must be checked on the real device** using the procedure in
  [ACCESSIBILITY-OVERLAY.md](ACCESSIBILITY-OVERLAY.md). If the firmware
  blocks it, the failure (logcat `D6Accessibility` / `D6Notify`, plus the
  Message delivery card's "Last overlay error") should be documented
  instead of claiming the feature works.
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
- **Banner duration is app-level, not per-message.** The wire protocol
  intentionally carries only `title` and `message` (1–80 / 1–200 chars); the
  banner shows for a fixed default of 8 seconds (clamped 1–30 s in code).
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
- Per-message banner duration from the web remote (would need a protocol
  change).
