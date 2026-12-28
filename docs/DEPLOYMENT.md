# Deployment guide

The dashboard and the relay are **one Node process** (`web/server.ts`): it
serves the built Next.js app on a port and upgrades WebSocket connections on
the same port. Deploying means running that process on a host that offers:

1. a long-running Node process (not serverless),
2. inbound **WebSocket** support,
3. a public HTTPS origin (so the browser can use `wss://` and cookies).

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `RELAY_SECRET` | **yes in production** | HMAC key for all tokens/cookies. `>= 32` chars; generate with `openssl rand -hex 32`. If missing in production the server refuses to boot. |
| `NODE_ENV` | set to `production` | The hosts below set this automatically for "start" commands. |
| `PUBLIC_APP_URL` | strongly recommended | Your public origin, e.g. `https://d6remote.up.railway.app`. Enables strict Origin enforcement and correct URLs behind proxies. |
| `TRUST_PROXY` | `true` behind Railway/Render/Fly/nginx | Trust `X-Forwarded-*` headers (needed for accurate rate-limit IPs). |
| `PORT` | usually injected | Defaults to 3000. Railway/Render inject it automatically. |

Build command: `npm ci && npm run build`. Start command: `npm start`.

## Can I host this on Vercel?

**Not as-is — and it's worth understanding why.** Vercel runs Next.js in
serverless mode:

- Vercel does not accept inbound WebSocket connections, so `/ws/device` and
  `/ws/client` cannot work there.
- Vercel does not run custom Node servers, but our pairing and session
  endpoints (`/api/pair`, `/api/session`, `/api/logout`) live in
  `web/server.ts`, not in Next.js route handlers — they would 404 on Vercel.

A Vercel deployment would render the dashboard shell but pairing, state, and
every command would fail. This is an architectural constraint of serverless
platforms, not a bug in this repo.

**If you must put the frontend on Vercel**, it becomes a two-origin
architecture and requires code changes (not config changes):

1. add a `NEXT_PUBLIC_RELAY_URL` and make the browser use it instead of
   `window.location` for `/api/*` and `/ws/client`;
2. relax the cookie from `SameSite=Strict` to `SameSite=None; Secure` and add
   CORS with credentials on the relay — a weaker CSRF posture;
3. host `web/` (relay only) on Railway/Render/Fly anyway, and point the
   Vercel frontend at it.

We deliberately chose one-origin (stronger cookies, no CORS surface). If you
want the Vercel hybrid anyway, the changes above are the scope of work.

**Recommended instead**: host everything on one of the platforms below. Then
your dashboard URL *is* the relay URL — no code changes at all.

## Option A: Railway (recommended)

1. Push this repository to GitHub (see README).
2. [railway.app](https://railway.app) → **New Project → Deploy from GitHub
   repo** → pick the repository.
3. Service settings → **Root Directory**: `web`.
4. **Variables**: add `RELAY_SECRET` (`openssl rand -hex 32`),
   `TRUST_PROXY=true`. Railway injects `PORT` and `NODE_ENV` automatically.
5. Settings → **Networking → Generate Domain** → you get
   `https://<name>.up.railway.app`.
6. Optional: add `PUBLIC_APP_URL` set to that exact URL.
7. On the TV: enter `https://<name>.up.railway.app` as the relay URL. Open the
   same URL in any browser and pair.

Cost note: a tiny always-on instance is enough (two idle sockets). Railway's
starter plan covers it.

## Option B: Render

1. [render.com](https://render.com) → **New → Web Service** → connect the repo.
2. Root Directory: `web`. Build: `npm ci && npm run build`. Start: `npm start`.
3. Environment: `RELAY_SECRET`, `TRUST_PROXY=true`,
   `PUBLIC_APP_URL=https://<name>.onrender.com`.
4. Create. Render gives HTTPS + WSS automatically.

Caveat: Render's **free tier spins down** after inactivity. The D6 app will
reconnect (that is what its backoff is for), but the first reconnect after a
sleep can take ~30–60 s. Prefer a paid instance or keep-alive pings.

## Option C: Fly.io / any VPS

Any host that runs a Node process works:

```bash
# on the box
npm ci && npm run build
RELAY_SECRET=$(openssl rand -hex 32) TRUST_PROXY=true PORT=3000 npm start
```

Put nginx or Caddy in front for TLS. Caddy example (auto-HTTPS):

```
d6remote.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Both handle WebSocket upgrades transparently; no special headers needed
beyond passing through the upgrade.

## After deploying

- Health check: `curl https://<host>/api/health` → `{"status":"ok"}`.
- On the TV app, enter the **full device endpoint** in the *Relay WebSocket
  URL* field, e.g. `wss://d6remote.up.railway.app/ws/device`. The value must
  start with `ws://` or `wss://` (plain `https://` is rejected) and the app
  does **not** append `/ws/device` itself — type the whole path.
- Pair once from your phone or laptop browser; the cookie lasts 90 days.
- Scaling: keep it to **one instance**. Device connections live in process
  memory; multiple instances would need sticky sessions and shared state,
  which the relay does not implement (by design, for personal use).
