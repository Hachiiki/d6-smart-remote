# Install and pairing guide

## Prerequisites

- **Web/relay**: Node.js >= 20.9 (22 recommended), npm. No database.
- **Android build**: JDK 17 and the Android SDK (platform 36). Either
  Android Studio or the command line — `scripts/setup-android-linux.sh`
  installs the whole CLI toolchain on Linux without Android Studio.

## Run the dashboard + relay

```bash
# at the repository root
npm install
npm run dev        # development mode, http://localhost:3000
```

Development mode needs no configuration: without `RELAY_SECRET` the server
uses an ephemeral secret and warns that pairings won't survive a restart.

Production:

```bash
npm run build
RELAY_SECRET=$(openssl rand -hex 32) \
PUBLIC_APP_URL=https://your-host.example.com \
TRUST_PROXY=true \
npm start
```

In production (`NODE_ENV=production`) `RELAY_SECRET` is **required** and must
be at least 32 characters. See [DEPLOYMENT.md](DEPLOYMENT.md) for hosted
options and the meaning of every variable.

## Try it without hardware (mock device)

```bash
node scripts/d6-demo-device.js
```

The mock device connects as a fake D6, prints `PAIRING_CODE 123456`, and
responds to every command the dashboard sends (volume, navigation, app list,
launch, power attempts). Open http://localhost:3000, enter the code, and the
full remote UI works against it.

Point the mock at a hosted relay with:

```bash
RELAY_URL=wss://your-host.example.com/ws/device node scripts/d6-demo-device.js
```

## Build and install the Android app

1. Build the APK:
   ```bash
   cd android-tv
   ./gradlew assembleDebug
   ```
   Output: `android-tv/app/build/outputs/apk/debug/app-debug.apk`.
   On a machine without the wrapper's Gradle yet, `./gradlew` downloads
   Gradle 8.14.4 automatically; you still need JDK 17 + Android SDK.

   For a build you intend to keep updating on the TV, use the **signed
   release** APK instead (one stable signature since v1.1.2, so future
   in-app updates install over it):
   ```bash
   ./gradlew assembleRelease
   # -> app/build/outputs/apk/release/app-release.apk
   ```

   Optional: bake a default relay URL at compile time (the in-app setting
   still overrides it):
   ```bash
   ./gradlew assembleDebug -PrelayWsUrl="wss://your-host.example.com/ws/device"
   ```

2. Sideload onto the D6 stick:
   ```bash
   adb install app/build/outputs/apk/debug/app-debug.apk
   ```
   or copy the APK onto a USB stick / cloud drive and open it with a file
   manager on the TV. If the TV refuses sideloaded APKs, enable
   *Settings → Device → Preferences → Security & Restrictions → Unknown
   sources* first.

3. First launch on the TV:
   - Grant the notification permission when asked (needed for the
     foreground service).
   - In the app's **Display over other apps** card (right below Pairing),
     press **Allow display over other apps** and turn the permission on —
     this makes dashboard messages pop up as an on-screen banner over
     whatever is playing, and lets apps be launched while D6 Remote is in
     the background.
   - The app shows connection status, the pairing code, volume, and device
     info.
   - If you did not bake a relay URL, scroll to the **Relay server** section,
     enter the full device endpoint — `wss://your-host.example.com/ws/device` —
     in the *Relay WebSocket URL* field, then choose **Save and reconnect**.
     The value must start with `ws://` or `wss://`; plain `https://` is
     rejected, and the app does not append `/ws/device` itself.

## Enable D-pad navigation (Accessibility)

Arrow keys are sent through an Android `AccessibilityService`; Back and Home
are global actions. On Android 13+ directions are injected as system key
events; OK is always the accessibility **click** on the focused item — the
injected `GLOBAL_ACTION_DPAD_CENTER` key is deliberately not used, because
several TV launchers read it as a long press (it opened an app's options menu
instead of the app). On older firmware (Android 9–11, typical for D6-class
sticks) the service moves focus through the on-screen items of the active
window and clicks the focused item — this is the same mechanism TalkBack
uses, so it works wherever D-pad focus is supported (launchers, settings,
standard TV apps) and reports an honest `NAV_NO_FOCUS` in apps that draw their
own controls (games, video surfaces). Android requires the *user* to enable
the service:

**Settings → Device Preferences → Accessibility → D6 Remote Control → On**

Until it is enabled, every navigation command fails honestly with
`ACCESSIBILITY_NOT_ENABLED` and the dashboard shows the hint telling the user
where to enable it. Volume control works without it.

## Pairing walkthrough

1. TV: open the D6 Remote app → it connects out to the relay and requests a
   pairing session.
2. TV screen shows a 6-digit code, valid for 5 minutes.
3. Browser: open the dashboard URL, type the code, press Pair.
4. The relay sets an HttpOnly `SameSite=Strict` cookie (`d6_client`) and the
   dashboard switches to the full remote. The device receives a signed token
   valid for a year and stores it in the Android Keystore.
5. Re-pairing later (e.g. after a factory reset of the browser) rotates the
   *epoch*, which immediately logs out browsers paired under the old epoch.

## Troubleshooting

| Symptom | Meaning / fix |
| --- | --- |
| `ACCESSIBILITY_NOT_ENABLED` | Enable the service in Settings → Accessibility (see above). |
| `NAV_NO_FOCUS` | The screen on the D6 has no focused item — video players, games and camera surfaces do not support D-pad focus navigation. |
| `NAV_NO_WINDOW` | There is no navigable window (screen off, lock screen, or a full-screen video overlay). |
| `ACTION_FAILED` on a D-pad press | The app on screen rejected the focus move or click. Some vendor apps ignore accessibility focus. |
| `VOLUME_UNAVAILABLE` | The stick did not change media volume — it probably uses fixed volume over HDMI-CEC. Volume on such sticks is owned by the TV. |
| `LAUNCH_NOT_CONFIRMED` | Android blocked a background launch (Android 10+ restriction). The accessibility service usually satisfies it; keep it enabled. |
| "App not installed" during an in-app update | Happens when the installed copy was signed with a different key (all releases before v1.1.2 were, plus any locally built debug APK). One-time fix: download the new APK from the releases page, uninstall D6 Remote (Settings → Apps), install the downloaded file, then pair the web remote again. From v1.1.2 on, releases share one stable key and updates install in place. |
| `NOTIFICATION_BLOCKED` | The TV blocks notifications for D6 Remote — grant the notification permission (Android 13+) or re-enable notifications in app info. Allowing **Display over other apps** makes the on-screen banner the primary path instead. |
| `SLEEP_REQUIRES_SYSTEM` / `POWER_OFF_REQUIRES_SYSTEM` | A normal APK cannot deep-sleep or power off the device/TV. Use the TV remote or HDMI-CEC. WAKE still works (screen wake). |
| `DEVICE_OFFLINE` / offline banner | The D6 app is not running or lost its network. Open the app on the TV and check the relay URL. |
| `AUTH_FAILED` on the TV | Device token invalid/expired (or relay `RELAY_SECRET` changed). The app automatically falls back to fresh pairing. |
| Pairing code "expired" | Codes live 5 minutes. Request a new one from the TV app. |

More background: [PROTOCOL.md](PROTOCOL.md), [SECURITY.md](SECURITY.md),
[LIMITATIONS.md](LIMITATIONS.md).
