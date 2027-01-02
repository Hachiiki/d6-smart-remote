# Persistent message history + D6 power control (v1.4.0)

Two features on one branch, both built on the existing architecture without
touching the working accessibility-overlay banner chain or any existing
remote-control behaviour.

## Feature 1 — Message history

Every message the web remote sends to the TV is now recorded in a persistent,
on-device history and shown in a new **History** tab.

- **Storage:** the D6 itself is the source of truth —
  `filesDir/message_history.json`, atomic (temp+rename) writes, a 200-entry
  ring buffer, and no database or external service, matching the project's
  storage philosophy. The relay stays stateless.
- **Each entry:** UUID, title, message, sender (`Web remote` today — the
  protocol carries no per-browser identity), received-at timestamp, and the
  **honest delivery outcome** (`app_overlay` / `accessibility_overlay` /
  `notification`, or not-delivered). Failed deliveries are recorded too.
- **Duplicate protection:** the store remembers the last 512 relay command
  ids (persisted), so reconnects or re-delivered commands can never create a
  double entry. A genuinely retried send (new command id) is a real second
  delivery and is correctly recorded as one.
- **Privacy:** only message content is stored — no tokens, cookies, relay
  URLs, or any other authentication material ever enters the history file.
- **UI:** newest first, delivery badges, relative timestamps, clear-history
  with inline confirmation (clears it on the stick for every paired remote),
  friendly empty state, and an honest offline state — history is unreadable
  while the stick is offline because the browser intentionally holds no copy.
- **Survives:** app restarts, browser refreshes, relay restarts, and
  re-pairing (the stick is the stick). Only uninstall/clear-data deletes it.

## Feature 2 — D6 power control

The power sheet is now a dedicated **D6 stick power** section — it never
touches the ACE television and never sends HDMI-CEC commands.

Investigation on the D6 (Android 12, API 31, `D6_Android12_20240814-1740`):

| Operation | Possible for a normal APK? | Why |
| --- | --- | --- |
| Open Android's power menu on the D6 | ✅ implemented (`OPEN_POWER_MENU`) | `GLOBAL_ACTION_POWER_DIALOG` — public API, performed by the already-required accessibility service |
| Direct sleep/standby of the D6 | ❌ honest failure (`SLEEP_REQUIRES_SYSTEM`) | `PowerManager.goToSleep()` is hidden + system-only `DEVICE_POWER` permission |
| Direct shutdown of the D6 | ❌ honest failure (`POWER_OFF_REQUIRES_SYSTEM`) | shutdown intent is privileged/system-only |
| Turn off the ACE TV | ❌ deliberately not implemented | out of scope; no HDMI-CEC anywhere in the app |

- `OPEN_POWER_MENU` opens the stick's **own** power menu over HDMI; the menu
  itself is the confirmation step — nothing sleeps or shuts down until an
  option is picked on the TV screen (D-pad works in the system dialog via
  the accessibility tree). Dismiss with Back.
- Success means exactly "Android accepted the action and the menu is shown";
  a firmware that refuses it gets an honest `POWER_MENU_UNSUPPORTED` instead
  of a fake success. Nothing ever claims a shutdown that has not happened.
- Documented nuance: if the stick powers off via its own menu, the TV stays
  on and shows "no signal" — unless the *television's own* auto-standby
  setting reacts to signal loss, which is the TV's firmware, not a command
  from this app.

## Protocol changes (closed schema, mirrored in TS + Kotlin)

New no-payload actions: `GET_MESSAGE_HISTORY`, `CLEAR_MESSAGE_HISTORY`,
`OPEN_POWER_MENU`. New `MessageHistoryEntry` wire type. `SHOW_NOTIFICATION`
is unchanged on the wire. Older devices answer the new actions with
`UNKNOWN_ACTION` gracefully.

## Testing

Automated (all green on this exact tree):

- **Web:** `tsc --noEmit`, 33 vitest tests (5 new: history/power-menu
  routing round-trips, closed-schema payload rejection without contacting
  the device, honest failure pass-through, SLEEP/POWER_OFF unchanged),
  `next build` production build.
- **Android JVM (local standalone Kotlin 2.2.21):** 31 tests pass — new
  `MessageHistoryStoreTest` (ordering, dedupe, cap, restart round-trip,
  corrupt-file recovery, clear semantics), extended `CommandValidatorTest`,
  and the existing `OverlayDeliveryTest` suite still green after the
  `DeliveryMethod.wireName` addition.
- **CI on this PR:** `web-tests.yml` and `android-build.yml` run
  automatically; the Android workflow builds debug + signed release APKs and
  runs the unit tests.

On-device checklists (to run after installing the CI-built APK) are written
into [docs/MESSAGE-HISTORY.md](docs/MESSAGE-HISTORY.md) and
[docs/POWER-CONTROL.md](docs/POWER-CONTROL.md) — including verifying the ACE
TV stays powered on and that no CEC command is sent. Hardware results are
recorded separately from automated results; the docs mark them as
"pending hardware run" honestly.

## Documentation

- New: `docs/MESSAGE-HISTORY.md`, `docs/POWER-CONTROL.md`
  (four-way distinction: power menu vs standby vs shutdown vs TV power,
  firmware findings, no-CEC scope, hardware checklists)
- Updated: `README.md` (features, test counts), `docs/PROTOCOL.md`
  (new actions + result data + `POWER_MENU_UNSUPPORTED` code),
  `docs/LIMITATIONS.md` (verification status, system-only power findings)
- App version `1.4.0` (versionCode 9)

## Review notes

- The accessibility overlay banner chain is untouched except for
  `TvNotifier.show()` now returning the `DeliveryOutcome` it already
  computed (the executor builds the same result message as before).
- `SLEEP` / `POWER_OFF` keep their documented honest failures.
- History is intentionally *not* stored in the relay: a stateless relay is
  an architectural decision documented in LIMITATIONS.md, and the offline
  limitation is documented in MESSAGE-HISTORY.md.

🤖 Generated with [Z CLI](https://app.z.ai)
