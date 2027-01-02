# Message history

Every message the web remote sends to the TV is recorded in a persistent,
on-device history that survives app restarts, browser refreshes, and relay
restarts. This page documents how it works, how to view and clear it, and
its synchronization limits.

## Architecture

```
 browser                     relay                        D6 stick
 ────────                    ─────                        ────────
 SHOW_NOTIFICATION ────────▶ validate ──────▶ COMMAND ──▶ CommandExecutor
 (id: cmd_x)                (closed schema)              │  notifier.show()
                                                            │  banner / notification
                                     GET_MESSAGE_HISTORY ◀│  record entry
 ◀────── entries (newest first) ── forward ◀──────────────┘  (+ dedupe by cmd_x)
```

- **Recording point.** `CommandExecutor.showNotification()` records one entry
  per `SHOW_NOTIFICATION` command, after delivery, with the *honest outcome*:
  which path showed the message (application overlay, accessibility overlay,
  or system notification) or that delivery failed.
- **Source of truth.** The D6 itself. The relay keeps **no** copy — it stays
  the stateless, in-memory broker it always was. The browser asks the device
  via `GET_MESSAGE_HISTORY` and the device answers from its store.
- **Association with the device.** Because the store lives on the stick,
  history is bound to the physical D6 automatically. Pairing a second or
  third browser to the same stick shows the same history; `Reset pairing`
  (which rotates the device identity) intentionally keeps history — it
  records what the stick received, regardless of which browser was paired.

## Storage

- `FileHistoryPersistence` writes one JSON document,
  `filesDir/message_history.json`, with an atomic temp-file-then-rename
  write so a crash can never corrupt the previous history.
- Format: `{ "version": 1, "entries": [...], "recentKeys": [...] }` —
  `entries` newest first, `recentKeys` a bounded list of recently seen relay
  command ids used for dedupe.
- **Ring buffer:** the last 200 entries are kept
  (`MESSAGE_HISTORY_LIMIT` in `shared/protocol`, `MessageHistoryStore.MAX_ENTRIES`
  on the device). Older messages fall off.
- **Only message content is stored.** No tokens, cookies, relay URLs, or any
  other authentication material ever enters the history file. The sender is
  recorded as the literal label `Web remote` — today the protocol carries no
  per-browser identity, so history cannot distinguish which of the up-to-3
  paired remotes sent a message.
- No database, no external service — the same storage philosophy as the
  rest of the project (`SharedPreferences` / plain files on the device).

### Entry shape

| Field | Meaning |
| --- | --- |
| `id` | UUID generated on the device when the message arrived |
| `title` / `message` | The message as sent from the browser |
| `sender` | `Web remote` (see note above) |
| `receivedAt` | Epoch ms on the device |
| `delivered` | Whether the `SHOW_NOTIFICATION` command succeeded |
| `deliveryMethod` | `app_overlay`, `accessibility_overlay`, or `notification`; `null` when delivery failed |

## Duplicate protection

Every relay `COMMAND` carries a correlation id. The device remembers the
most recent 512 ids (persisted with the history, so dedupe survives
restarts) and silently skips recording a command id it has already recorded.
Consequences:

- A socket reconnect or a re-delivered command cannot double-record one
  delivery.
- A *genuinely retried* send (the browser sends a new command with a new id)
  is a real second delivery — the banner really shows twice — so it is
  correctly recorded as two entries.

## Viewing and clearing

- **View:** the dashboard's **History** tab lists entries newest first with
  title, message, sender, delivery badge, and a relative timestamp. The list
  refreshes on connect, when the device comes online, after each message you
  send, and via the Refresh button.
- **Clear:** the **Clear history** button in the History tab asks for an
  inline confirmation, then sends `CLEAR_MESSAGE_HISTORY`, which wipes the
  store **on the D6** (not just in the browser). Every paired browser sees
  the cleared state on its next refresh.
- **Empty state:** with no entries the tab shows a "No messages yet" card.

## Synchronization limits (documented honestly)

- **While the D6 is offline, history cannot be read.** The browser has no
  local copy beyond the last fetched list, which stays on screen and is
  marked stale by the offline notice. Nothing is lost — the full history is
  still on the stick and loads as soon as it reconnects. This is the
  deliberate cost of keeping the relay stateless.
- **Browser refresh:** history reloads from the device on the next
  connection (device online required).
- **App restart / relay restart / re-pairing:** history survives (it is on
  the stick).
- **App uninstall** (or Android clearing app data) deletes the file — that
  is the only way to lose history besides Clear.
- **Old app versions:** devices running app < 1.4.0 do not know the new
  actions; the History tab will show a failure toast until the TV app is
  updated (the device answers `UNKNOWN_ACTION`).

## Testing

Automated (all pass):

- `MessageHistoryStoreTest` (Android JVM unit tests): newest-first ordering,
  dedupe by command id, fresh-id retry = new entry, 200-entry cap,
  clear-empties-persistence, restart round-trip (entries *and* dedupe keys
  survive), failed-delivery recording, corrupt-file recovery, unknown
  document version, every record persists.
- `CommandValidatorTest`: new actions accepted without payload, rejected
  with one.
- `web/tests/relay.test.ts`: `GET_MESSAGE_HISTORY` / `CLEAR_MESSAGE_HISTORY` /
  `OPEN_POWER_MENU` routing round-trips, closed-schema payload rejection
  without contacting the device, honest failure pass-through.

On-device checklist for the D6 (Android 12, `D6_Android12_20240814-1740`) —
run after installing the CI-built APK:

1. Send a message from the web remote → verify the banner on the TV **and**
   a new entry in the History tab.
2. Refresh the browser → history still listed.
3. Force-stop the D6 Remote app on the TV (or reboot the stick) → history
   still listed once it reconnects.
4. Send several messages rapidly → one entry per message, no duplicates.
5. Clear history → empty state on every paired browser after refresh.
6. Send a message while the D6 is offline → browser reports the send
   failure; no entry appears once the stick is back (the message never
   reached the device).
