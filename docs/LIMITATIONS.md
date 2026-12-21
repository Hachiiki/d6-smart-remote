# Known limitations and verification status

Honesty is a design goal of this project: the UI tells the user when Android
refuses something instead of pretending the action succeeded. This page
extends that to the project itself.

## Verification status

| Part | Status |
| --- | --- |
| Wire protocol (`shared/protocol`) | Unit-tested (validation, fuzzing, closed-schema rejection) |
| Relay (pairing, epochs, rate limits, origin checks) | 13 unit tests pass; production build passes |
| Web dashboard | Typechecked; full remote UI exercised end-to-end against a live relay using `scripts/d6-demo-device.js` (volume, apps, navigation, pairing) |
| Android app build | `assembleDebug` compiles; unit tests pass (protocol, validator, pairing code, backoff) |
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
  level back; if the stick exposes fixed volume (HDMI-CEC volume owned by the
  TV), commands return `VOLUME_UNAVAILABLE` instead of lying. Whether a given
  D6 behaves this way **must be checked on the real device**.
- **Navigation**: D-pad injection goes through an `AccessibilityService`,
  which the user must enable manually. Behaviour inside specific apps
  (Netflix DRM screens, vendor launchers) needs on-device testing.
- **App launcher**: lists LEANBACK_LAUNCHER/LAUNCHER apps; some vendor
  sticks hide sideloaded apps from these intents. `LAUNCH_NOT_CONFIRMED`
  is returned when Android's background-launch restrictions kick in —
  real-world hit rate needs hardware testing.
- **Boot receiver / foreground service persistence** on the D6's firmware:
  OEM battery/stamina managers sometimes kill foreground services.
- **HDMI-CEC side effects** (wake on `WAKE`, volume ownership) vary by TV.

## Architectural limits (accepted trade-offs)

- **One device per relay instance.** The device registry is in process memory;
  a second stick connecting with the same device id is rejected
  (`DEVICE_ALREADY_CONNECTED`).
- **No horizontal scaling.** Single process, no sticky sessions, no Redis. A
  personal deployment is the intended scale.
- **Pairing state is in memory.** A server restart drops in-flight pairing
  codes (devices re-request immediately), but paired devices keep working —
  tokens are stateless HMACs and re-authenticate via `HELLO`.
- **English-only UI** on both the TV app and the dashboard.
- **No release signing setup.** CI builds a debug APK signed with the public
  debug key — fine for personal sideloading, not for distribution. Add a
  release keystore before publishing widely.

## Not implemented (roadmap ideas)

- Text input / keyboard passthrough from the browser.
- Multi-room/multi-stick management (single device today).
- Token revocation UI (re-pairing is the revocation mechanism today).
- Home Screen shortcuts / deep links into specific apps.
