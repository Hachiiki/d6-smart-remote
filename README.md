# D6 Smart Remote

Control a D6 Android TV stick from any browser — on the same Wi-Fi or from the
other side of the world. The stick runs a small Android TV app, the browser
runs a PWA dashboard, and a hosted relay carries authenticated WebSocket
traffic between them.

## What you get

- **Live status hero cards** — what app is currently running on the TV
  (with a glowing "On" badge in the launcher), whether the screen is on or
  resting — and for how long in this session — plus a usage report: time on
  versus rested today, ticking live from counters the TV app accumulates
  (persisted across reboots, rolled over at the TV's local midnight).
- **Up to 3 remotes at once** — pair a second (and third) browser with an
  additional code from the TV's **New code** button; every paired remote
  sees the same live state and the dashboard shows how many slots are in
  use. A 4th browser is refused with a clear message, logging out frees
  the slot, and **Reset pairing** on the TV still kicks everyone.
- **Message the TV** — compose a custom heads-up notification (title + text,
  or one-tap quick messages) that pops up on the TV screen. The banner is
  drawn over whatever is playing via the "Display over other apps" overlay
  when the firmware allows it, or via the enabled **D6 Remote Control
  accessibility service** (`TYPE_ACCESSIBILITY_OVERLAY`) on sticks like the
  D6 that have no overlay-permission screen at all; a system notification is
  the last-resort fallback. See
  [docs/ACCESSIBILITY-OVERLAY.md](docs/ACCESSIBILITY-OVERLAY.md).
- **Message history** — every delivered message is recorded on the D6 itself
  (last 200, deduped by command id) and listed in the dashboard's History
  tab, newest first, with sender, delivery badge and timestamp. Survives TV
  app restarts, browser refreshes and relay restarts; one tap clears it on
  the stick for every paired remote. See
  [docs/MESSAGE-HISTORY.md](docs/MESSAGE-HISTORY.md).
- **D6 power control** — a dedicated D6-stick power sheet: **Wake** the
  stick's screen, and **Open the D6 power menu** — Android's own power menu
  drawn on the stick over HDMI via the accessibility service, with the
  actual choice confirmed on the TV screen. Direct sleep/shutdown are
  system-only on Android and fail honestly instead of being faked; the app
  never sends HDMI-CEC commands, so the television stays powered on. See
  [docs/POWER-CONTROL.md](docs/POWER-CONTROL.md).
- **Auto-update from GitHub Releases** — the TV app checks
  [github.com/Hachiiki/d6-smart-remote/releases](https://github.com/Hachiiki/d6-smart-remote/releases)
  once a day, shows an "Update available" card, downloads the new APK and
  hands it to Android's installer (one-time "Install unknown apps" grant on
  the TV). The dashboard shows the same update state. Since v1.1.2 releases
  are signed with one stable key, so updates install over the old version
  (updating from v1.1.1 or older needs one manual reinstall — the UI walks
  you through it).
- **Remote control UI** — circular D-pad on a gradient halo with dial ticks,
  Back/Home, power sheet, volume slider with mute, app launcher with icons and
  filter, device info, keyboard shortcuts (arrows, Enter, Esc, H, M, +/-, P).
  Premium aurora-glass design with a mobile status strip and desktop two-column
  layout, installable PWA.
- **Outbound-only device connection** — the D6 app connects out via
  `wss://`, so no port forwarding, static IP, or inbound firewall rules are
  ever needed on the stick's network.
- **6-digit pairing** — the TV shows a code (5-minute TTL); entering it in the
  browser sets an HttpOnly `SameSite=Strict` cookie. The device token is
  HMAC-signed and stored in the Android Keystore. Up to 3 browsers can stay
  paired; a full re-pair rotates the epoch and invalidates them all.
- **Honest failures** — when Android blocks something (deep sleep, power off,
  fixed-volume HDMI, background app launches, notifications turned off), the
  UI says exactly what happened instead of pretending it worked.
- **Reconnect that survives real networks** — exponential backoff with jitter,
  heartbeats with ack timeouts, boot receiver, foreground service with a
  status notification.

## Architecture

```
                wss:// (outbound)              wss://
  ┌───────────┐                 ┌──────────────────┐              ┌────────────┐
  │     D6    │ ──────────────▶ │      Relay       │ ◀──────────── │  Browser   │
  │  Android  │                 │  Next.js + ws    │              │  dashboard │
  │ TV app    │ ◀────────────── │  (one origin)   │ ────────────▶ │  (PWA)     │
  └───────────┘   commands      └──────────────────┘   state      └────────────┘
```

Both the dashboard and the two WebSocket endpoints (`/ws/device`, `/ws/client`)
are served by the same Node process (`web/server.ts`), so pairing, cookies,
and the relay share one origin.

**Why not control the stick directly over the LAN?** An HTTPS dashboard cannot
open `ws://` to a private IP address — browsers block it as mixed content — and
home networks block unsolicited inbound connections anyway. The hosted relay
avoids both problems and adds authentication, rate limits, and a single
auditable surface for what a paired browser may do.

## Repository layout

| Path | What it is |
| --- | --- |
| `web/` | Next.js 16 dashboard + the WebSocket relay (`web/relay/`), served by `web/server.ts` |
| `android-tv/` | Kotlin app (minSdk 26, targetSdk 33, foreground service, OkHttp WebSocket client) |
| `shared/protocol/` | Single source of truth for the wire protocol, used by both web and tests |
| `scripts/` | `d6-demo-device.js` (mock device, no hardware needed), `setup-android-linux.sh` (CLI toolchain) |
| `docs/` | Install guide, protocol spec, security notes, deployment guide, known limitations, message history, D6 power control |
| `.github/workflows/` | CI: Android build + tests, web tests, auto-release of version bumps |

## Quick start (2 minutes, no hardware)

```bash
npm install
npm run dev            # relay + dashboard on http://localhost:3000
```

In a second terminal:

```bash
node scripts/d6-demo-device.js
```

It connects as a fake D6 and prints a 6-digit pairing code. Open
http://localhost:3000, type the code, and you get the full working remote —
volume slider, app launcher, D-pad — against the mock device. The mock also
simulates v1.1 activity reporting: a rotating foreground app, screen on/off
naps, and ticking usage counters.

## Installing on a real D6 stick

1. Build the APK (or grab the signed one from CI — see below):
   ```bash
   cd android-tv
   ./gradlew assembleDebug      # JDK 17 required
   ./gradlew assembleRelease    # signed with the repo's stable key
   ```
   The debug APK lands in `app/build/outputs/apk/debug/app-debug.apk`; the
   signed release APK in `app/build/outputs/apk/release/app-release.apk`
   (signed with `keystore/d6-release.keystore`, decoded from the committed
   `.b64` on first use — one stable signature since v1.1.2, so updates
   install over an already-installed version).
2. Sideload it onto the stick (`adb install app-release.apk`, or copy the file
   and open it with a file manager).
3. On the TV: open **D6 Remote** and set the *Relay WebSocket URL* to your
   deployment's full device endpoint, e.g.
   `wss://d6remote.onrender.com/ws/device` (editable in-app).
4. For D-pad navigation, enable the app in **Settings → Accessibility**.
5. Pair from the browser with the code shown on the TV.

Full walkthrough: [docs/INSTALL.md](docs/INSTALL.md).

## Continuous integration

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `web-tests.yml` | push/PR touching `web/**` or `shared/**` | `npm ci`, typecheck, vitest (33 relay/protocol/security tests), `next build` |
| `android-build.yml` | push/PR touching `android-tv/**` | `./gradlew assembleDebug assembleRelease testDebugUnitTest`, uploads `app-debug.apk` as an artifact |
| `android-release.yml` | a push to main that bumps `versionName`, or a `v*` tag | builds the **signed** APK and attaches it to a public GitHub Release |

After your first push, the APK is available under **Actions → (run) → Artifacts**
(downloads require a GitHub account). To publish a public Release anyone can
download, bump `versionName` in `android-tv/app/build.gradle.kts` and push to
main (or push a `v*` tag) — the TV app's **Updates** card picks the release up
automatically within a day.

## Publishing this repository to GitHub

```bash
cd d6-smart-remote
git init
git add .
git commit -m "D6 Smart Remote: Android app, web dashboard, relay"
git branch -M main
git remote add origin https://github.com/<you>/d6-smart-remote.git
git push -u origin main
# later, to publish a downloadable APK: bump versionName in
# android-tv/app/build.gradle.kts and push to main (or push a v* tag)
```

## Deployment

The dashboard + relay need **one Node host that allows a long-running process
and inbound WebSocket connections** (Railway, Render, Fly.io, or any VPS). It
cannot run on Vercel as-is — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for
the step-by-step guide, the environment variables, and the full Vercel
explanation with alternatives.

## Security summary

6-digit one-time pairing codes (rate-limited, 5-minute TTL), HMAC-signed
tokens with kinds and expiry (`device` 365 d, `client` 90 d), epoch rotation
on a full re-pair, up to 3 paired browsers per device (`TOO_MANY_CLIENTS`
beyond that, logout frees the slot), per-browser session ids, HttpOnly
`SameSite=Strict` cookie, origin enforcement in production, per-connection
and global rate limits, a closed protocol that rejects unknown
types/actions/fields, 2 MB payload cap, and 8-second command timeouts.
Details and threat model: [docs/SECURITY.md](docs/SECURITY.md).

## Verification status

- Web dashboard, relay, and protocol: typechecked, production-built, and
  covered by 33 unit tests (pairing, epochs, rate limits, origin enforcement,
  multi-remote sessions, notification commands, message history routing,
  power-menu routing, activity state, protocol fuzzing). The end-to-end
  flow was exercised against a live relay using the mock device above.
- Android app: compiles (`assembleDebug` + signed `assembleRelease`) and
  passes its unit tests
  (protocol, command validator, pairing code, backoff, message history
  store). **It has not yet been
  run on physical D6 hardware** — every hardware-dependent behaviour is marked
  "requires verification on a physical D6" in
  [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## License

None yet — add a LICENSE file of your choice before making the repo public.
