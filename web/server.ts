import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import next from 'next';
import { createRelay } from './relay/relay';

function loadSecret(): Buffer {
  const configured = process.env.RELAY_SECRET;
  if (configured) {
    if (configured.length < 32) {
      throw new Error('RELAY_SECRET must be at least 32 characters');
    }
    return Buffer.from(configured, 'utf8');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'RELAY_SECRET is required in production. Generate one with: openssl rand -hex 32',
    );
  }
  const ephemeral = randomBytes(32).toString('hex');
  console.warn(
    '[d6] RELAY_SECRET is not set; using an ephemeral secret. ' +
      'Pairings and cookies will not survive a server restart.',
  );
  return Buffer.from(ephemeral, 'hex');
}

async function main(): Promise<void> {
  const dev = process.env.NODE_ENV !== 'production';
  const hostname = '0.0.0.0';
  const port = Number(process.env.PORT ?? 3000);

  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();
  await app.prepare();

  const relay = createRelay({
    secret: loadSecret(),
    publicOrigin: process.env.PUBLIC_APP_URL,
    enforceOrigin: process.env.NODE_ENV === 'production',
    trustProxy: process.env.TRUST_PROXY === 'true',
  });

  const server = createServer((req, res) => {
    if (relay.handleRequest(req, res)) return;
    handle(req, res).catch((error) => {
      console.error('[d6] Next.js request failed:', error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Internal Server Error');
      }
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/ws/device' || url.pathname === '/ws/client') {
      relay.handleUpgrade(req, socket, head);
    }
    // Other upgrade requests are left to Next.js (dev HMR).
  });

  server.listen(port, hostname, () => {
    console.log(`[d6] D6 Remote ready on http://${hostname}:${port}`);
    if (process.env.PUBLIC_APP_URL) {
      console.log(`[d6] Public origin: ${process.env.PUBLIC_APP_URL}`);
    }
    if (!process.env.RELAY_SECRET && process.env.NODE_ENV !== 'production') {
      console.warn('[d6] Development mode: pairing tokens are ephemeral.');
    }
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('[d6] Shutting down...');
    relay.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[d6] Failed to start:', error);
  process.exit(1);
});
