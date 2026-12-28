# Accessibility overlay message banners

How the D6 Remote TV app draws messages from the paired browser as a real
banner over whatever is playing — including on D6-class firmware where the
standard "Display over other apps" route does not exist.

## The problem

Messages from the web remote should pop up on the TV screen over the current
app. There are two ways to draw over other apps:

1. **App overlay** (`TYPE_APPLICATION_OVERLAY`) — the standard mechanism. It
   needs the `SYSTEM_ALERT_WINDOW` permission and the user granting
   "Display over other apps" for D6 Remote in Settings.
2. **Accessibility overlay** (`TYPE_ACCESSIBILITY_OVERLAY`) — available only
   to an enabled `AccessibilityService`. No extra permission is needed: the
   user's consent is enabling the service, which D6 Remote requires anyway
   for D-pad, Back and Home navigation.

The D6 stick (Android 12) this project targets reports **"Overlay settings
are not available on this device"**: the "Display over other apps" screen
does not exist, `Settings.canDrawOverlays()` is permanently `false`, and the
app-overlay path can never be granted. The system notification fallback is
unreliable on uncertified sticks whose SystemUI never renders heads-up
notifications. The accessibility overlay is therefore the only delivery
path that is guaranteed to be visible on that firmware.

## How it works

```
web remote ──ws──> relay ──ws──> RemoteService / CommandExecutor
                                          │
                                          ▼
                                      TvNotifier
                                          │  MessageDeliveryPolicy picks the
                                          │  first usable path:
              ┌───────────────────────────┼───────────────────────────┐
              ▼                           ▼                           ▼
        APP_OVERLAY               ACCESSIBILITY_OVERLAY          NOTIFICATION
   TYPE_APPLICATION_OVERLAY    TYPE_ACCESSIBILITY_OVERLAY      system heads-up
   (needs "Display over        (needs the accessibility        (always possible,
    other apps" granted)        service enabled — no            may render nowhere
                                extra permission)               on uncertified
                                                                firmware)
```

- The order is **app overlay → accessibility overlay → notification**: the
  standard, less privileged mechanism first; the accessibility overlay only
  when the app overlay is not (or cannot be) granted; the notification as
  the always-possible last resort. A path is only reported as used when its
  window really attached — no false success.
- While the screen is off, banners are skipped entirely and the message is
  posted as a notification (a banner over a dark screen cannot be seen).
- A banner path that succeeds **never** also posts a notification, so a
  delivered message is never duplicated.
- The banner window is **never focusable and never touchable**
  (`FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE`, enforced by
  `OverlayWindowRules` and its unit test): it cannot steal D-pad focus,
  intercept the remote, or block the app underneath. It sits top-centre in
  a dark translucent rounded card, fades in, auto-dismisses after 7 s, and
  a new message replaces whatever banner is currently showing (rapid
  messages never stack and never dismiss each other's successor).
- The accessibility service inspects the focus tree of the active window
  only; it never reads or stores screen text. Banner windows are removed in
  `onUnbind` and `onDestroy`, so no view outlives the service.
- The `SHOW_NOTIFICATION` wire command, its payload format
  (`{ title, message }`), and the auth/session handling are unchanged —
  the feature only changes how the message reaches the screen.

## Diagnostics

- The TV app's **Message delivery** card shows, live: whether the
  accessibility banner is ready, whether the app overlay is allowed, and
  which path delivered the last message (and when).
- Result messages from `SHOW_NOTIFICATION` state which path was taken.
- logcat, filter `D6Accessibility`:
  - `Service connected; accessibility overlay banner ready`
  - `Accessibility overlay attached for 7000 ms`
  - `Accessibility overlay attach failed: …` (with the reason the window
    was refused, when it was)
  - `Service disconnected (unbind); removing any banner window`
- `OverlayDiagnostics` (the card's data source) keeps the last 20 overlay
  errors in memory for the session; nothing is persisted or sent anywhere.

## Unit tests

`testDebugUnitTest` covers the pure-JVM half of the feature:

- `BannerControllerTest` — attach success/refusal, auto-dismiss after the
  duration, replacement of a still-showing banner, rapid messages, stale
  dismissals never removing a newer banner (with a scheduler that ignores
  cancellation), manual dismiss, duration within the 5–10 s spec.
- `MessageDeliveryPolicyTest` — the fallback order for every combination of
  screen state and granted paths; notification always last; no duplicates.
- `OverlayDiagnosticsTest` — service state, error recording, delivery
  recording, reset.
- `OverlayWindowRulesTest` — window flags (never focusable, never
  touchable), window type per path, duration bounds.

## Device test procedure (physical D6 — not yet run)

This is the acceptance test for the feature. **None of it has been run on
physical hardware yet**; the results below must be filled in on the first
real test. Everything hardware-dependent is marked accordingly in
[LIMITATIONS.md](LIMITATIONS.md).

Prerequisites: D6 stick on Android 12, D6 Remote installed, paired with the
web remote, the accessibility service enabled (Settings → Accessibility →
D6 Remote Control).

1. **Banner over another app (the critical acceptance test).** Open any
   other app (e.g. YouTube) and start playing something. From the web
   remote, send a message. Expected: the banner appears top-centre over the
   video within a second, playback does not pause, and the banner
   auto-dismisses after ~7 s. Record: appeared yes/no, playback interrupted
   yes/no.
2. **D-pad non-interference.** While the banner is showing, press the
   D-pad's arrows and OK on the physical remote. Expected: the app
   underneath reacts normally; the banner never takes focus and is not
   clickable. Record: any anomaly.
3. **Rapid messages.** Send three messages two seconds apart. Expected:
   each replaces the previous banner immediately; only the last one stays
   and dismisses on its own schedule; no stacked banners, no flicker beyond
   the fade. Record: behaviour.
4. **Screen off.** Turn the TV/stick screen off, send a message, turn the
   screen on. Expected: no banner attempt while the screen is off; the
   result says "posted as a notification"; the notification is in the tray
   (whether a heads-up appeared depends on the firmware — record which).
5. **Service teardown cleanup.** While a banner is showing, disable the
   accessibility service in Settings. Expected: the banner disappears
   immediately (no window outlives the service); logcat shows the unbind
   line. Record: leftover banners yes/no.
6. **Fallback honesty.** With the accessibility service disabled and
   "Display over other apps" unavailable: send a message. Expected: result
   says it was sent as a system notification and the Message delivery card
   shows no banner path as ready.
7. **Message delivery card.** After each of the steps above, check the card
   in the D6 Remote app: it should report the path used for the last
   message with a plausible time.

Report each result back into this file and the verification table in
[LIMITATIONS.md](LIMITATIONS.md) — including failures; the project's policy
is honest reporting, not green checkboxes.
