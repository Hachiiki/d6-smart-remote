# Accessibility overlay message banners

How the D6 Remote app shows messages from the web remote **on the TV screen,
over whatever app is playing**, on firmware where the normal overlay
permission does not even exist.

Target device for this feature: the D6 Android TV stick, Android 12, build
`D6_Android12_20240814-1740`. On that stick the "Display over other apps"
settings screen is missing — the TV app shows *"Overlay settings are not
available on this device"* when trying to open it — so the regular
`SYSTEM_ALERT_WINDOW` route can never be granted. The accessibility overlay
route below needs no permission screen at all.

## The two overlay mechanisms, and how they differ

| | Regular application overlay | Accessibility overlay |
| --- | --- | --- |
| Window type | `TYPE_APPLICATION_OVERLAY` (2038) | `TYPE_ACCESSIBILITY_OVERLAY` (2032) |
| Requirement | User must grant **SYSTEM_ALERT_WINDOW** ("Display over other apps") per app | An **enabled, connected accessibility service** owned by the app; nothing else |
| Who may create it | Any app with the grant | Only the process of a connected accessibility service — the system rejects everyone else |
| Settings UI needed | Yes (often missing on D6-class sticks) | No |
| Extra permissions in the manifest | `SYSTEM_ALERT_WINDOW` (already declared) | None |
| Window lifetime | Tied to the grant | Tied to the service: disabling the service makes the system remove these windows |

Both windows are created with `FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE` and a
translucent pixel format, so a banner:

- never steals D-pad focus or intercepts remote-control input,
- never blocks touches or playback controls in the app underneath,
- sits at the top-center of the screen and removes itself after a timeout.

The banner view itself is shared code (`OverlayBannerController` +
`TvBannerPresenter`): dark translucent rounded card, optional bold title,
white wrapping message text, small accent footer, quick fade in/out only.

## How it works

```
Web remote ──SHOW_NOTIFICATION──▶ relay ──COMMAND──▶ RemoteService (worker thread)
                                                                │
                                                    CommandExecutor.execute
                                                                │
                                                        TvNotifier.show()
                                                                │
                                      ┌─────────────────────────┴───────────────────┐
                                      │ OverlayDelivery (priority chain)            │
                                      │ 1. TvBanner      TYPE_APPLICATION_OVERLAY    │
                                      │ 2. RemoteAccessibilityService banner       │
                                      │    TYPE_ACCESSIBILITY_OVERLAY               │
                                      │ 3. System notification                      │
                                      └─────────────────────────────────────────────┘
```

- The **existing** `RemoteAccessibilityService` (the one that already powers
  D-pad, Back and Home) is extended — no second accessibility service is
  created. When the service connects, it builds one
  `OverlayBannerController` for `TYPE_ACCESSIBILITY_OVERLAY` windows.
- **Availability is proven, not assumed.** An enabled accessibility service
  does *not* guarantee the OEM firmware allows accessibility overlay windows.
  At `onServiceConnected()` the service therefore runs a silent probe: it
  attaches a 1 px, fully transparent, non-touchable
  `TYPE_ACCESSIBILITY_OVERLAY` window and removes it immediately. The probe
  result is stored (`overlayAvailable` / `lastOverlayError`) and shown in the
  app's settings and in the web dashboard. Even after a failed probe, a real
  message still attempts the overlay (the failure may have been transient)
  and falls back honestly on failure.
- Every message attach is verified synchronously: `tryShow` blocks (max 2 s)
  until the window was really added to the WindowManager. The command result
  only says "shown on the TV" when the attach succeeded.
- A new message **replaces** the current banner (banners never stack).
  Dismissal timers are token-checked, so a stale auto-dismiss callback can
  never remove a newer message.
- On service `onUnbind`/`onDestroy`, any attached banner is removed — no
  window outlives the service, no leaks, no duplicate attachments.
- Banner duration is configurable in code (`OverlayBannerController`
  `defaultDurationMs`); the accessibility banner defaults to **8 s**, the
  legacy application-overlay banner keeps its historical 10 s. Both are
  within the 5–10 s target.

## Required accessibility service state

1. The D6 Remote Control accessibility service must be **enabled** in
   Android TV Settings → Accessibility. (It is the same service already
   required for navigation; no extra step.)
2. The service being *enabled* is necessary but **not sufficient**: the
   connect-time probe must confirm the firmware accepts
   `TYPE_ACCESSIBILITY_OVERLAY` windows. Check the TV app's settings screen
   (Accessibility service card → "On-screen banners: …") or `adb logcat`.
3. No overlay permission, no root, no system privileges, and no hidden APIs
   are used. Android 13+ devices additionally enforce "restricted settings"
   for sideloaded accessibility services (one extra confirm flow when
   enabling), which does not apply to this Android 12 stick.

## Diagnostics

**On the TV app** (settings screen, inside the existing *Accessibility
service* card):

- On-screen banner availability (probe result, refreshed whenever the
  service (re)connects),
- which method delivered the last message and when,
- the last overlay error, if any.

**Via adb** — the whole delivery story is one tag:

```
adb logcat -s D6Overlay
```

Logged events (message content is never logged):

| Event | Log line (examples) |
| --- | --- |
| Service connected | `Accessibility service connected; TYPE_ACCESSIBILITY_OVERLAY available=true` |
| Probe failed | `TYPE_ACCESSIBILITY_OVERLAY probe failed; on-screen banners will fall back to notifications: <error>` |
| Message received | `Message received (title 5 chars, message 42 chars)` |
| Banner attached | `Accessibility overlay banner attached` |
| Banner dismissed | `Accessibility overlay banner dismissed` |
| Attach failed | `Accessibility overlay attach failed: <error>` |
| Fallback chosen | `Fallback: application overlay path failed` / `Fallback: notification posted (reason=SCREEN_OFF)` |
| Service disconnected | `Accessibility service disconnecting (service unbound); overlay detached` |

**On the web dashboard** — `GET_STATE` reports
`device.accessibilityOverlayAvailable`; the "Message the TV" card shows
*banner ready* when either overlay path was verified to work.

## How fallback delivery works

`OverlayDelivery.deliver()` runs the chain in order:

1. **Application overlay** — only if `Settings.canDrawOverlays()` is true;
   on the D6 this is always false (no settings screen exists).
2. **Accessibility overlay** — only if the accessibility service is
   connected; `tryShow` returns false if the window could not be attached,
   and any unexpected exception is treated as a failure too.
3. **System notification** — the last resort; it can itself fail honestly
   with `NOTIFICATION_BLOCKED`.

A successful overlay at any level **suppresses** the notification (no
duplicates). When the screen is off, overlays are skipped entirely (an
on-screen banner would be invisible) and the notification is posted. The
command result always names the path that was actually used.

## Physical test procedure on the D6 (Android 12)

Prerequisites:

- The feature APK installed (CI builds `app-debug.apk` per PR, or a signed
  release APK from the release workflow).
- The accessibility service enabled: Settings → Accessibility →
  *D6 Remote Control* → on.
- A paired web remote open in a browser on your phone/laptop.
- Optional but recommended: `adb logcat -s D6Overlay` running.

Record for every scenario: the on-screen result, the message shown in the
web UI toast, and the matching `D6Overlay` log lines.

| # | Scenario | Steps | Expected |
| --- | --- | --- | --- |
| 1 | D6 Remote Control app open | Open the D6 Remote app; send a message from the web | Banner appears top-center over the app, dismisses after ~8 s; toast says "shown on the TV (accessibility overlay)" |
| 2 | Another application open | Open any other app (e.g. YouTube); send a message | Banner appears **over that app**; the app keeps running, D-pad keeps controlling the other app |
| 3 | Video playing in another app | Start video playback; send a message | Banner appears over the video, audio/video playback is not interrupted, banner fades out without a glitch |
| 4 | Multiple consecutive messages | Send 3–5 messages quickly back-to-back | Each new message **replaces** the previous banner within a moment; no stacking; ~8 s after the last message only that one is on screen; no crashes |
| 5 | Accessibility service disabled | Settings → Accessibility → turn D6 Remote Control off; send a message | The banner path is refused (service not connected); message falls back to a system notification; the web toast names the notification path; the TV settings card shows "unknown until the accessibility service connects" |
| 6 | Accessibility service re-enabled | Turn the service back on; wait ~2 s; send a message | Banner path works again; `D6Overlay` logs "service connected … available=true" |
| 7 | Regular overlay permission unavailable | Press "Allow display over other apps" in the D6 Remote app settings | "Overlay settings are not available on this device" toast (expected on this firmware); messages still work through the accessibility banner |

**Acceptance test (the critical one):** with another application open (and
ideally a video playing) on the D6, send a message from the web remote and
verify that the message appears over that application's screen without
interrupting its operation — playback continues, D-pad still controls the
other app, and the banner disappears on its own.

**If the D6 firmware blocks accessibility overlays**, do not claim the
feature works. Record instead:

- the exact `D6Overlay` probe/attach error text from `adb logcat`,
- the TV settings card text ("this firmware refused the accessibility
  overlay window (…)"),
- the fact that delivery falls back to system notifications, and whether
  the notification is visible on this firmware at all.

That evidence is the honest deliverable for a blocked firmware; the app will
already behave correctly (fallback + truthful result messages).

## Known limitations

- An accessibility overlay window exists only while the service is enabled;
  the system removes such windows when the service is disabled, so a banner
  can disappear mid-display if the user turns the service off — this is
  inherent to the mechanism, and the next message then falls back to a
  notification.
- Some OEM firmwares reject `TYPE_ACCESSIBILITY_OVERLAY` for third-party
  services even though the service itself runs fine. That is exactly what
  the probe detects; it cannot be worked around without root or system
  privileges, by design.
- Banners need the screen to be on; screen-off delivery is a notification.
- Only one banner is ever on screen (new messages replace the old one).
- The web "banner ready" hint reflects the *verified* state at the last
  `GET_STATE`; toggling the accessibility service updates it on the next
  refresh.
- No full-screen intents are used anywhere (deliberately) — nothing ever
  force-launches over the content the user is watching.
