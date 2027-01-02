# Wire protocol, version 1

The single source of truth is [`shared/protocol/src/index.ts`](../shared/protocol/src/index.ts),
which both the web relay and the tests import. The Android app mirrors the same
definitions in `android-tv/app/src/main/java/com/d6/remote/Protocol.kt`.

## Envelope

Every WebSocket frame is JSON:

```json
{ "v": 1, "type": "COMMAND", "id": "cmd_1234", "payload": { } }
```

- `v` — protocol version, always `1`. Anything else: `UNSUPPORTED_VERSION`.
- `type` — one of the message types below; unknown types: `UNKNOWN_TYPE`.
- `id` — optional correlation id, `[A-Za-z0-9._:-]{1,64}`. Required for
  `COMMAND` and `COMMAND_RESULT`.
- `payload` — optional object, validated per message type.

The protocol is **closed**: unknown types, unknown actions, and unknown payload
fields are rejected (not ignored), so a paired browser cannot probe
undocumented device behaviour.

## Transport endpoints

| Endpoint | Consumer | Auth |
| --- | --- | --- |
| `POST /api/pair` | browser | pairing code from the TV (JSON `{ "code": "123456" }`) |
| `GET /api/session` | browser | `d6_client` cookie — which device am I paired with |
| `POST /api/logout` | browser | `d6_client` cookie — forget this browser |
| `GET /api/health` | monitoring | none — always `{ "status": "ok" }` |
| `WS /ws/device` | D6 app | first frame must be `PAIR_REQUEST` or `HELLO` (within 10 s) |
| `WS /ws/client` | browser | valid `d6_client` cookie at upgrade time |

## Message types

| Type | Direction | Payload |
| --- | --- | --- |
| `PAIR_REQUEST` | device → relay | `{ deviceId, deviceName, appVersion, protocolVersion }` — also valid from an already-paired device to offer an *additional* code (add-remote flow) |
| `PAIR_PENDING` | relay → device | `{ code, expiresAt }` — the code to show on the TV |
| `PAIRED` | relay → device | `{ deviceToken, expiresAt }` |
| `HELLO` | device → relay | `{ deviceId, deviceName, appVersion, protocolVersion, deviceToken }` — reconnect with an existing token |
| `WELCOME` | relay → device | `{ serverTime }` — authenticated, connection accepted |
| `COMMAND` | relay → device | `{ action, payload? }` (correlated by `id`) |
| `COMMAND_RESULT` | device → relay | `{ success, message, code?, data? }` (same `id`) |
| `STATE` | device → relay | `{ volume, connection, timestamp, activity? }` — pushed state updates; `activity` (app v1.1+) carries `{ screenOn, foreground: { packageName, label? } | null, usage: { dayStart, onMs, restMs, sessionStartedAt } }` |
| `HEARTBEAT` | both ways | `{ ts }` every ~20 s |
| `HEARTBEAT_ACK` | both ways | `{ ts }` |
| `DEVICE_STATUS` | relay → browser | `{ online, deviceId, deviceName?, lastSeen?, appVersion?, screenOn?, clients? }` — `clients` (relay v1.2+) is `{ paired, connected, max }` for the multi-remote indicator |
| `ERROR` | relay → device/browser | `{ code, message, fatal? }` |

## Commands (browser → device)

| Action | Payload | Notes |
| --- | --- | --- |
| `VOLUME_UP`, `VOLUME_DOWN` | – | one step on media (music) stream |
| `SET_VOLUME` | `{ percent: 0..100 }` | integer only |
| `MUTE`, `UNMUTE`, `GET_VOLUME` | – | |
| `NAV_UP/DOWN/LEFT/RIGHT/OK/BACK/HOME` | – | D-pad via `AccessibilityService` |
| `GET_APPS` | – | leanback/launcher apps with icons (base64 WebP) |
| `LAUNCH_APP` | `{ packageName }` | verifies the launch; honest failure codes |
| `GET_STATE` | – | volume + connection + device info snapshot, plus the `activity` block |
| `SHOW_NOTIFICATION` | `{ title: 1–80, message: 1–200 }` | shows the message on the TV as an on-screen banner over any app — via "Display over other apps" when allowed, else via the enabled accessibility service (`TYPE_ACCESSIBILITY_OVERLAY`, no permission needed); otherwise posts a heads-up notification (Android 13+ needs the notification permission) — fails with `NOTIFICATION_BLOCKED` when notifications are disabled. Every delivery is recorded in the on-device message history (app v1.4+). See [ACCESSIBILITY-OVERLAY.md](ACCESSIBILITY-OVERLAY.md) and [MESSAGE-HISTORY.md](MESSAGE-HISTORY.md) |
| `GET_MESSAGE_HISTORY` | – | app v1.4+: returns the messages the D6 has received, newest first — see below |
| `CLEAR_MESSAGE_HISTORY` | – | app v1.4+: wipes the stored history **on the device** |
| `OPEN_POWER_MENU` | – | app v1.4+: opens Android's own power menu on the D6 via `GLOBAL_ACTION_POWER_DIALOG` (accessibility service). The menu is the confirmation step — nothing sleeps or shuts down until an option is picked on the TV screen. No HDMI-CEC command is ever sent. See [POWER-CONTROL.md](POWER-CONTROL.md) |
| `WAKE` | – | screen/CPU wake via wake lock |
| `SLEEP`, `POWER_OFF` | – | **always fail** with `SLEEP_REQUIRES_SYSTEM` / `POWER_OFF_REQUIRES_SYSTEM` — a normal APK cannot do these |

`COMMAND_RESULT.data` carries per-command extras: `GET_VOLUME`/`SET_VOLUME`
return `{ volume: { level, max, percent, muted } }`; `GET_APPS` returns
`{ apps: [{ packageName, label, icon? }] }`; `GET_STATE` returns
`{ volume, connection, device, activity, timestamp }` where `activity` is the
same live block as in `STATE` and `device` includes `canDrawOverlays?` and
`accessibilityOverlayAvailable?` — true when the corresponding on-screen
banner path was verified to work on this firmware (the dashboard uses them
for the "banner ready" hint). `GET_MESSAGE_HISTORY` returns
`{ entries: [{ id, title, message, sender, receivedAt, delivered, deliveryMethod }] }`
— newest first, at most 200 entries (`deliveryMethod` is `app_overlay`,
`accessibility_overlay` or `notification`, null when delivery failed; the
device dedupes recordings by relay command id so a re-delivered command never
creates a duplicate entry).

The device pushes a `STATE` whenever the volume changes, the screen turns on
or off, the foreground app changes, or every ~30 s so usage counters stay
fresh. Browsers add the still-running session locally, so the numbers tick
without extra traffic.

## Result and error codes

Device-side result codes (in `COMMAND_RESULT.code`):

`ACCESSIBILITY_NOT_ENABLED`, `ACTION_FAILED`, `APP_NOT_FOUND`,
`LAUNCH_NOT_CONFIRMED`, `NAV_NO_WINDOW`, `NAV_NO_FOCUS`, `NOTIFICATION_BLOCKED`,
`PERMISSION_DENIED`, `POWER_MENU_UNSUPPORTED`, `POWER_OFF_REQUIRES_SYSTEM`,
`SLEEP_REQUIRES_SYSTEM`, `UNSUPPORTED`, `VOLUME_UNAVAILABLE`

Relay error codes (in `ERROR.code` and HTTP error bodies):

`AUTH_TIMEOUT`, `AUTH_FAILED`, `ALREADY_AUTHENTICATED`, `NOT_AUTHENTICATED`,
`NOT_PAIRED`, `DEVICE_ALREADY_CONNECTED`, `DEVICE_OFFLINE`, `DUPLICATE_ID`,
`TIMEOUT`, `ORIGIN_DENIED`, `NOT_FOUND`, `UNEXPECTED_TYPE`

Token semantics: a `HELLO` carrying a valid token always supersedes any stale
connection registered for the same device id (the stale socket is closed with
code 4000). `DEVICE_ALREADY_CONNECTED` is only ever sent to an *unpaired*
`PAIR_REQUEST` that collides with a live paired socket. Devices must treat only
`AUTH_FAILED` / `AUTH_TIMEOUT` as "token is dead" — any other error or 1008
close must leave the stored token intact.

Protocol validation codes: `BAD_JSON`, `BAD_ENVELOPE`, `BAD_PAYLOAD`,
`UNKNOWN_TYPE`, `UNKNOWN_ACTION`, `UNSUPPORTED_VERSION`.

## Timing and limits

| Thing | Value |
| --- | --- |
| Command timeout | 8 s (relay gives up and fails the browser's pending command with `TIMEOUT`) |
| Device auth window | 10 s after socket open (`AUTH_TIMEOUT`) |
| Heartbeat | every 20 s; client drops after 45 s without ack |
| Pairing code TTL | 5 minutes, one code per device at a time |
| Pairing attempts | 10 / minute / IP, 200 / minute globally |
| Paired browsers per device | 3 — a 4th pairing gets `TOO_MANY_CLIENTS` (409); logging out frees the slot |
| Device token | 365 days; stored in the Android Keystore |
| Browser (client) cookie | HttpOnly, `SameSite=Strict`, 90-day signed token |
| Max frame payload | 2 MB |

## Auth model

- Tokens are HMAC-signed claims `{ sub, kind: 'device'|'client', epoch, sid?, iat, exp }`.
  The relay is stateless — no database; verifying a token is one HMAC check.
- The **epoch** is a random id minted at each **fresh** pairing. When an
  unpaired device re-pairs, the epoch rotates and every `client` token from
  the old epoch stops working. An already-paired device may instead offer an
  additional code: browsers paired with it join the **current** epoch, so up
  to 3 remotes can coexist.
- **`sid`** is a per-browser session id minted at pairing. The relay uses it
  to count paired browsers per device (cap: 3) and to free the slot on
  logout; after a relay restart the registry is rebuilt lazily from the
  `sid` claims of reconnecting browsers.
- The browser never sees its token — it lives in the HttpOnly cookie. The
  device token is delivered once, over TLS, at pairing time.
- The browser only ever talks to the relay; it cannot open a socket to the TV,
  and the TV never accepts inbound connections.
