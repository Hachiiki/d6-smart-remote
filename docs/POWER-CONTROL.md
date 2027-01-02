# D6 power control

The dashboard has a dedicated **D6 stick power** section (the power sheet,
keyboard shortcut `P`). It controls the power state of the **D6 Android TV
stick itself** — never the ACE television. This page records what was
investigated, what is actually possible for a normal Android APK on this
firmware, and how each piece is implemented.

## Four different operations — do not confuse them

| # | Operation | What it means | Possible for this app? |
| --- | --- | --- | --- |
| 1 | **Open the Android power menu** | The D6 draws Android's own power dialog over HDMI; the user picks an option on the TV screen | ✅ Yes — `GLOBAL_ACTION_POWER_DIALOG` via the enabled accessibility service (`OPEN_POWER_MENU`) |
| 2 | **Put the D6 into standby/sleep** | The stick suspends itself (screen off, SoC idle), TV keeps running | ❌ Not directly — see below; offered *by the firmware's own menu* if the firmware supports it |
| 3 | **Shut the D6 down completely** | The stick powers off; TV shows "no signal" | ❌ Not directly — see below; offered *by the firmware's own menu* if the firmware supports it |
| 4 | **Turn off the ACE television** | A television power command over HDMI-CEC | ❌ Deliberately not implemented — out of scope and not wanted |

## Investigation (D6, Android 12, API 31, build `D6_Android12_20240814-1740`)

What Android 12 allows an ordinary third-party APK to do, without root,
without system privileges, without hidden APIs:

- **Sleep / suspend.** `PowerManager.goToSleep()` is a hidden API guarded by
  `android.permission.DEVICE_POWER` (signature · system). A regular app
  cannot hold it, and no manufacturer SDK or public power interface exists
  for this stick. **Conclusion: impossible for a normal APK.** The existing
  `SLEEP` action therefore keeps failing honestly with
  `SLEEP_REQUIRES_SYSTEM`.
- **Shutdown.** The shutdown intent (`android.intent.action.ACTION_REQUEST_SHUTDOWN`)
  is restricted to privileged/system components (`android.permission.SHUTDOWN`).
  **Conclusion: impossible for a normal APK.** The existing `POWER_OFF`
  action keeps failing honestly with `POWER_OFF_REQUIRES_SYSTEM`.
- **Power menu.** `AccessibilityService.GLOBAL_ACTION_POWER_DIALOG` is a
  *public* API (since Android 5 / API 21). An enabled accessibility service —
  which this app already requires for navigation, and which is already
  working on the D6 for the message overlay — can ask the system to show its
  own power menu. `performGlobalAction()` returns whether Android accepted
  the action, so success/failure is reported honestly. **Conclusion: the one
  supported app-level power action, implemented as `OPEN_POWER_MENU`.**
- **Wake.** Already implemented (`WAKE`, screen wake lock). Works while the
  stick is powered on; it cannot resurrect a fully powered-off stick.
- **HDMI-CEC.** Never used, anywhere. `HdmiControlManager` is not even
  accessible to third-party apps, and CEC volume/standby would require
  signature permissions. More importantly, the user explicitly does not want
  television power commands — so the app sends none.

### What the power menu does and does not promise

- Success of `OPEN_POWER_MENU` means exactly: *Android accepted the global
  action and is showing the system power menu on the D6's HDMI output.* It
  does **not** mean anything has been slept or shut down — the menu is
  itself the confirmation step; nothing happens until an option is picked
  with the D-pad (web remote arrows work in the system dialog via the
  accessibility node tree) or dismissed with Back.
- What options the D6 firmware's menu offers (sleep / restart / power off)
  is up to the firmware. The UI copy deliberately does not promise specific
  items. If the firmware rejects the action outright, the browser gets an
  honest `POWER_MENU_UNSUPPORTED` failure instead of a fake success.
- If the firmware menu is used to sleep/restart/power-off the stick, the
  stick stops outputting HDMI signal. **The ACE TV receives no command
  whatsoever** — it stays powered on and shows its own "no signal" state,
  unless the *television's own* settings (some TVs have an "auto standby
  when no signal" option) react on their own. That reaction is the TV's
  firmware, not anything this app sends.

## Implementation

| Piece | Where |
| --- | --- |
| New wire action `OPEN_POWER_MENU` (no payload, closed schema) | `shared/protocol/src/index.ts`, mirrored in `android-tv/.../Protocol.kt` |
| Execution | `CommandExecutor.openPowerMenu()` → `RemoteAccessibilityService.performGlobal(GLOBAL_ACTION_POWER_DIALOG)` |
| Honest failure codes | `ACCESSIBILITY_NOT_ENABLED` (service off), `POWER_MENU_UNSUPPORTED` (firmware refused) |
| Web UI | `web/components/PowerSheet.tsx` — a D6-scoped sheet: Wake, Open the D6 power menu (with the confirmation-step explanation), and a locked card explaining why direct sleep/shutdown are system-only |
| Unchanged | `WAKE` (works), `SLEEP` / `POWER_OFF` (still honest failures), accessibility overlay message banner, all navigation |

The sheet closes when the power menu opens on purpose: the user needs the
D-pad (or keyboard arrows) back to pick an option in the on-screen menu,
and the sheet's keyboard handler would otherwise swallow the arrow keys.

## Testing

Automated (all pass):

- `web/tests/relay.test.ts`: `OPEN_POWER_MENU` round-trip (forwarded with no
  invented payload; honest success/failure results reach the browser,
  including `POWER_MENU_UNSUPPORTED`); payload rejection without contacting
  the device; `SLEEP`/`POWER_OFF` still carry their documented system-only
  failure codes.
- `CommandValidatorTest`: `OPEN_POWER_MENU` accepted without payload,
  rejected with one.

On-device checklist for the D6 (Android 12, `D6_Android12_20240814-1740`) —
run after installing the CI-built APK, and record the actual results here:

1. Open the power sheet (`P` or the power button) → verify the three
   sections and that labels target the *D6 stick*, not the TV.
2. **Open the D6 power menu** → verify the Android power menu appears on the
   TV screen (over HDMI) and the browser reports success.
3. Dismiss the menu with Back → nothing slept or shut down.
4. Open it again and navigate the menu options with the web remote's D-pad →
   focus moves inside the system dialog (accessibility node navigation).
5. Pick whatever sleep/restart option the firmware offers, if any → the D6
   does it; the ACE TV **stays powered on** (it may show "no signal").
6. Verify no HDMI-CEC command is sent: the TV's own CEC log (if available)
   shows nothing from the stick; the TV does not switch off.
7. Disable the D6 Remote Control accessibility service → **Open the D6 power
   menu** reports `ACCESSIBILITY_NOT_ENABLED` (honest failure, no fake
   success).

### Actual device results

**Pending hardware run** — the automated tests above pass, but
`GLOBAL_ACTION_POWER_DIALOG` acceptance and the menu's contents are
firmware behaviour that must be verified on the physical D6 with the
checklist above. Until then, treat the power-menu button as
*expected to work, not yet confirmed on hardware* — the same verification
status as the accessibility overlay banner (see
[LIMITATIONS.md](LIMITATIONS.md)).
