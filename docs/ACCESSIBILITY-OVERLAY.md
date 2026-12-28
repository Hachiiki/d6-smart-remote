# TV message banners via the accessibility overlay

How messages from the web remote appear on the TV screen even on firmware
that has no "Display over other apps" settings screen at all — without any
new permission.

## The problem

The D6 Android 12 stick (build `D6_Android12_20240814-1740`) reports
**"Overlay settings are not available on this device"** when the app opens
Android's overlay-permission screen, and `Settings.canDrawOverlays()`
returns `false` forever. The regular banner path
(`TYPE_APPLICATION_OVERLAY`, requires `SYSTEM_ALERT_WINDOW` + the user
grant) therefore can never run on this firmware.

The remaining option used to be a system heads-up notification — but many
uncertified Android TV builds ship a SystemUI that never renders heads-up
notifications: Android accepts the notification and nothing is drawn on
screen.

## How the accessibility overlay works

Android offers a second overlay mechanism for accessibility services:
`WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY` (window type 2032,
available since API 22). A *connected* `AccessibilityService` may add
windows of this type through **its own** `WindowManager`; they are drawn
above every application window.

D6 Remote already ships `RemoteAccessibilityService` (required for D-pad,
Back and Home commands), and it is already enabled. The feature reuses that
service — no second service, no manifest change, no new permission. The
user's consent is the existing toggle in **Settings > Accessibility**, which
the app already requires for navigation.

Every `SHOW_NOTIFICATION` message from the web remote now travels the
existing path (relay WebSocket → `RelayClient` → `CommandExecutor` →
`TvNotifier`) and is displayed by the first of these that works:

1. **Application overlay banner** — `TYPE_APPLICATION_OVERLAY` via `TvBanner`
   when "Display over other apps" is granted (the D6 cannot grant it).
2. **Accessibility overlay banner** — `TYPE_ACCESSIBILITY_OVERLAY` via
   `RemoteAccessibilityService` when the service is connected. No extra
   permission, no settings screen needed.
3. **System notification** — the unchanged fallback; honest failure codes
   (`NOTIFICATION_BLOCKED`) when Android would silently drop it.

A success at any step stops the chain — a successfully displayed banner
never also posts a duplicate notification.

## Differences from the regular application overlay

| | `TYPE_APPLICATION_OVERLAY` | `TYPE_ACCESSIBILITY_OVERLAY` |
| --- | --- | --- |
| Permission | `SYSTEM_ALERT_WINDOW` + user grant in a special settings screen | None — being an enabled, connected accessibility service is the privilege |
| Settings screen | "Display over other apps" (missing on D6 firmware) | Settings > Accessibility (already used for navigation) |
| Who may add the window | Any app with the grant, any context | Only the accessibility service itself, through its own `WindowManager` |
| Z-order | Above apps, below system critical windows | Above all application windows |
| Availability | Universal where the grant exists | Depends on the firmware accepting the window from a third-party service |

## What is required on the device

- **RemoteAccessibilityService enabled** in Settings > Accessibility. Without
  it, `isOverlayAvailable` is false and messages fall back to notifications.
- **Screen on.** Overlays are skipped while the screen is off (a banner over
  a dark screen would be invisible); the message is posted as a notification
  instead, and `WAKE` can be sent first if needed.
- The banner window is **non-focusable and non-touchable**: it never steals
  D-pad focus, never swallows remote-control presses, and never blocks the
  app underneath. It auto-dismisses after 8 seconds (configurable in code,
  clamped to 1–30 s).

## Verify, do not assume

An enabled accessibility service does **not** guarantee the firmware accepts
`TYPE_ACCESSIBILITY_OVERLAY` windows — some OEM builds reject the `addView`
call. The app therefore never reports success merely because a message was
received: every display is an actual window attach that either succeeded or
failed, and a failure falls through to the next method and is recorded.

Two ways to check a device:

- **In the app:** the **Message delivery** card on the TV app's main screen
  shows, live: accessibility service connected, accessibility overlay
  available, last delivery method (with time), and the last overlay error.
- **Over adb:**
  ```bash
  adb logcat -s D6Accessibility D6Notify D6Banner
  ```
  `D6Accessibility` logs service connect/disconnect, overlay init, and
  overlay attach/detach success; `D6Notify` logs message received, each
  fallback decision with its reason, and which method delivered; `D6Banner`
  and `D6Accessibility` also log when a banner is dismissed after its
  duration. Message content is never logged.

## Test procedure on the D6 stick

Prerequisites: the new APK installed (CI artifact from the pull request),
the accessibility service enabled, the web remote paired.

| # | Scenario | Steps | Expected |
| --- | --- | --- | --- |
| 1 | D6 Remote open | Send a message from the web remote while the D6 Remote app is in the foreground | Banner appears top-center for ~8 s; web result says "Message shown on the TV (accessibility overlay)" (the app overlay cannot be granted on this firmware) |
| 2 | Another application open | Launch any other app (e.g. a launcher or settings), send a message | Banner appears **over** that app; the app keeps running; D-pad still controls the app underneath |
| 3 | Video playing | Play a video in another app, send a message | Banner appears over the video without pausing it; playback audio and controls unaffected |
| 4 | Multiple consecutive messages | Send 3–5 messages quickly | Each new message **replaces** the previous banner (no stacking); the last one stays ~8 s and dismisses; no stale banner re-appears afterwards |
| 5 | Accessibility service disabled | Turn D6 Remote Control off in Settings > Accessibility, send a message | No banner; message falls back to the system notification; the Message delivery card shows the service as disconnected; the web result message says a notification was sent |
| 6 | Service re-enabled | Turn the service back on, send a message | The Message delivery card flips to connected/available; the banner works again |
| 7 | Regular overlay permission unavailable | Press "Allow display over other apps" in the app | The D6 still reports "Overlay settings are not available on this device" — and messages still work via the accessibility overlay |

**Acceptance test (the critical one):** with another application open on the
D6, send a message from the web remote and verify it appears over that
application's screen without interrupting the app's operation.

**If the firmware blocks accessibility overlays:** the banner attach fails,
`D6Notify` logs `accessibility overlay failed: ...`, the Message delivery
card records the error under "Last overlay error", and the message is
delivered as a system notification. Report the exact logcat error and the
card text in the pull request — do not mark the feature as working.

## Known limitations

- The accessibility overlay requires the service to stay enabled; the
  "Message delivery" card is the source of truth for its live state.
- The banner is display-only: it is deliberately non-touchable, so it cannot
  be dismissed by tapping (a remote press cannot interact with it either).
- Banner duration is fixed at the app level (default 8 s); the wire protocol
  intentionally carries only `title` and `message`, so it is not per-message
  configurable from the web remote.
- Overlays are skipped while the screen is off — send `WAKE` first if the
  message must be visible immediately.
- If the main thread is frozen for more than 2 s during attach, the attempt
  is reported as failed and the notification fallback runs; the banner may
  still appear once the thread un-freezes (same behaviour as the previous
  implementation).
- Not yet verified on physical D6 hardware — see
  [LIMITATIONS.md](LIMITATIONS.md) for the verification status of every
  hardware-dependent behaviour.

## Where the code lives

| File | Role |
| --- | --- |
| `BannerController.kt` | Single-slot banner lifecycle: replacement, token-guarded auto-dismiss, honest synchronous result (pure Kotlin, unit tested) |
| `WindowBannerHost.kt` | Android glue: window params (`OverlayWindows`), main-thread scheduler, shared banner visuals (`BannerViewBuilder`) |
| `RemoteAccessibilityService.kt` | Hosts the accessibility overlay; removes windows on unbind/destroy |
| `TvBanner.kt` | Regular application overlay path (unchanged public API) |
| `MessageDelivery.kt` | Pure fallback policy: app overlay → accessibility overlay → notification (unit tested) |
| `TvNotifier.kt` | Wires the policy into the existing command path; result messages and logging |
| `OverlayDiagnostics.kt` | In-memory diagnostics for the Message delivery card |
