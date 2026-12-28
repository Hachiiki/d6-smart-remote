# Security notes

## Threat model

- **Goal**: let the owner's browser control the owner's TV stick over the
  internet, without opening inbound ports on the home network, while
  tolerating a malicious or mispaired browser.
- **Non-goals**: multi-tenant hosting, protection against a device running
  attacker-controlled firmware, and protection against the relay operator
  themselves (they could in principle forge tokens — they hold the HMAC key).

## Pairing

- 6-digit code, **1,000,000 possibilities**, valid **5 minutes**, one
  outstanding code per device.
- Attempts to redeem a code are rate-limited: **10 per minute per IP** and
  **200 per minute globally**. Ten wrong codes in a minute and the IP is
  paused; the keyspace plus the time window plus the rate limit makes
  blind guessing impractical.
- **Up to 3 browsers may be paired to one device at the same time.** An
  already-paired device can offer an *additional* code (the TV's
  “New code” button); pairing with it joins the newcomer to the device's
  current epoch, so the browsers already paired keep working. A 4th
  pairing is refused with `TOO_MANY_CLIENTS`.
- A **fresh** pair (unpaired device — first setup, token loss, or
  “Reset pairing” on the TV) mints a fresh **epoch**. Every browser paired
  under an old epoch is logged out immediately, so resetting pairing on
  the TV is a one-step “log everyone out”.

## Tokens

- Tokens are HMAC-signed claims: `{ sub, kind, exp, iat, epoch, sid? }`. The
  relay keeps **no database** — verifying is a single keyed hash. No token
  revocation list exists, by design; the epoch mechanism is the revocation
  mechanism.
- Each paired browser gets a unique `sid` (session id) claim. The relay
  tracks at most 3 live sessions per device (an in-memory registry,
  rebuilt from connecting tokens after a restart) to enforce the cap.
- Device token: 365-day TTL, kept in the **Android Keystore**. The browser
  token: 90-day TTL, inside an **HttpOnly, Secure, SameSite=Strict** cookie
  named `d6_client` — not readable to JavaScript, not attached to cross-site
  requests, and therefore not replayable by another site.
- The cookie is the browser's only credential. Logout deletes it **and frees
  the device's session slot** (its other tabs are disconnected too); rotation
  is re-pairing.

## Transport and origin

- Production enforces **TLS**: the relay is meant to sit behind an HTTPS
  terminator (Railway/Render/Fly/nginx/Caddy). `wss://` for both peers.
- In production the relay **rejects cross-origin requests** (`ORIGIN_DENIED`)
  unless the `Origin` matches the deployment origin (`PUBLIC_APP_URL`).
- The D6 app connects **outbound only**. No listening socket exists on the
  stick; the home network needs no inbound firewall changes.

## Abuse limits

| Limit | Value |
| --- | --- |
| Pairing attempts | 10 / min / IP, 200 / min global |
| Paired browsers per device | 3 (`TOO_MANY_CLIENTS` beyond that) |
| Per-connection messages | sliding window per socket (relay config) |
| Frame size | 2 MB (`maxPayload` on the WS server) |
| Command round-trip | 8 s hard timeout, so a stuck device cannot pin browser UI |
| Device auth window | 10 s, then `AUTH_TIMEOUT` close |

## Protocol hygiene

- Closed protocol: unknown message types, unknown actions, and **unknown
  payload fields** are rejected with `BAD_PAYLOAD`/`UNKNOWN_*` instead of
  being ignored — a paired browser cannot smuggle extra parameters.
- Control characters rejected in every string field; ids, device ids, and
  package names are format-checked.
- The browser cannot send free-form messages at all: it may only send
  `COMMAND` and `HEARTBEAT`; the relay validates the action against the
  allow-list before forwarding.

## What could still go wrong (honest list)

1. `RELAY_SECRET` weak or leaked → all tokens forgeable. Generate with
   `openssl rand -hex 32`; store in the host's secret store, never in git.
2. APK signing key: since v1.1.2 release APKs are signed with a dedicated
   key committed to the repository
   (`android-tv/keystore/d6-release.keystore.b64`, base64) so CI can sign
   every release consistently without a secret store — a release signed with
   a random per-runner debug key could never be updated in place, which is
   exactly what happened before v1.1.2. Trade-off: anyone with repository
   access could build and sign an APK that Android would accept as an update
   to D6 Remote. For a personal side-loaded project this is accepted; if it
   ever matters, move the key to a secret store, rotate it, and
   uninstall/reinstall the app once.
3. The relay is a single Node process: no horizontal scaling, no sticky
   sessions. One instance serves all devices (fine for personal use).
4. No transport pinning on the device side beyond standard TLS validation.
   A hostile network can block but not silently command the device.

## Recommendations for deployment

- HTTPS everywhere; set `PUBLIC_APP_URL` and `TRUST_PROXY=true` behind the
  host's proxy so origin checks and rate limits see real client IPs.
- Don't reuse the `RELAY_SECRET` between deployments.
- Keep the relay URL private-ish: it is not a secret, but a public demo relay
  will accumulate pairing attempts.
