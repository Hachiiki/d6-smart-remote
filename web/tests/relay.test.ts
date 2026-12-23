import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { parseEnvelope, serializeEnvelope, type Envelope } from '@d6/protocol';
import { createRelay, type Relay } from '../relay/relay';

const silent = {
  log() {},
  warn() {},
  error() {},
};

interface Waiter {
  type: string;
  resolve: (envelope: Envelope) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

class Reader {
  private queue: Envelope[] = [];
  private waiters: Waiter[] = [];

  constructor(private readonly ws: WebSocket) {
    ws.on('message', (data) => {
      let envelope: Envelope;
      try {
        envelope = parseEnvelope(data.toString());
      } catch {
        return;
      }
      const index = this.waiters.findIndex((waiter) => waiter.type === envelope.type);
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(envelope);
      } else {
        this.queue.push(envelope);
      }
    });
    ws.on('close', () => {
      for (const waiter of this.waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`Socket closed while waiting for ${waiter.type}`));
      }
      this.waiters = [];
    });
  }

  waitFor(type: string, timeoutMs = 3_000): Promise<Envelope> {
    const index = this.queue.findIndex((envelope) => envelope.type === type);
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = {
        type,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((candidate) => candidate !== waiter);
          reject(new Error(`Timed out waiting for ${type}`));
        }, timeoutMs),
      } as Waiter;
      this.waiters.push(waiter);
    });
  }
}

let relay: Relay;
let server: Server;
let baseUrl: string;
let now: number;
let sockets: WebSocket[] = [];

function openSocket(
  url: string,
  options?: { headers?: Record<string, string> },
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    sockets.push(ws);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (_request, response) => {
      reject(new Error(`HTTP ${response.statusCode ?? 'error'}`));
    });
  });
}

function wsUrl(path: string): string {
  return baseUrl.replace('http://', 'ws://') + path;
}

async function connectDevice() {
  const ws = await openSocket(wsUrl('/ws/device'));
  const reader = new Reader(ws);
  const deviceId = randomUUID();
  ws.send(
    serializeEnvelope('PAIR_REQUEST', {
      deviceId,
      deviceName: 'D6',
      appVersion: '1.0.0',
      protocolVersion: 1,
    }),
  );
  const pending = await reader.waitFor('PAIR_PENDING');
  const code = pending.payload?.code;
  if (typeof code !== 'string') throw new Error('Relay did not issue a pairing code');
  return { ws, reader, deviceId, code };
}

async function pair(code: string, origin?: string) {
  const response = await fetch(`${baseUrl}/api/pair`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify({ code }),
  });
  const body = (await response.json()) as {
    device?: { deviceName?: string };
    error?: { code?: string; message?: string };
  };
  const setCookie = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie');
  return { response, body, cookie: setCookie ?? null };
}

async function connectClient(cookie: string, origin?: string) {
  const ws = new WebSocket(wsUrl('/ws/client'), {
    headers: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) },
  });
  sockets.push(ws);
  const reader = new Reader(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    ws.once('unexpected-response', (_request, response) => {
      reject(new Error(`HTTP ${response.statusCode ?? 'error'}`));
    });
  });
  const status = await reader.waitFor('DEVICE_STATUS');
  return { ws, reader, status };
}

beforeEach(async () => {
  now = Date.now();
  relay = createRelay({
    secret: Buffer.alloc(32, 7),
    logger: silent,
    clock: () => now,
  });
  server = createServer((req, res) => {
    if (!relay.handleRequest(req, res)) {
      res.statusCode = 404;
      res.end('Not found');
    }
  });
  server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  for (const ws of sockets) ws.terminate();
  sockets = [];
  relay.close();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('relay pairing and routing', () => {
  it('pairs a browser, routes a command, and returns the result', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    expect(paired.response.status).toBe(200);
    expect(paired.body.device?.deviceName).toBe('D6');
    expect(paired.cookie).toContain('d6_client=');

    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    expect(client.status.payload?.online).toBe(true);

    const pairedMessage = await device.reader.waitFor('PAIRED');
    expect(typeof pairedMessage.payload?.deviceToken).toBe('string');

    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'GET_STATE', payload: {} }, 'cmd-1'),
    );
    const command = await device.reader.waitFor('COMMAND');
    expect(command.id).toBe('cmd-1');
    expect(command.payload?.action).toBe('GET_STATE');

    device.ws.send(
      serializeEnvelope(
        'COMMAND_RESULT',
        {
          success: true,
          message: 'State',
          data: { volume: { level: 5, max: 15, percent: 33, muted: false } },
        },
        'cmd-1',
      ),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.id).toBe('cmd-1');
    expect(result.payload?.success).toBe(true);
  });

  it('rejects an unknown pairing code', async () => {
    await connectDevice();
    const result = await pair('999999');
    expect(result.response.status).toBe(404);
    expect(result.body.error?.code).toBe('PAIR_NOT_FOUND');
  });

  it('rejects an expired pairing code', async () => {
    const device = await connectDevice();
    now += 5 * 60_000 + 1;
    const result = await pair(device.code);
    expect(result.response.status).toBe(410);
    expect(result.body.error?.code).toBe('PAIR_EXPIRED');
  });

  it('rejects a browser without a valid cookie', async () => {
    await expect(openSocket(wsUrl('/ws/client'))).rejects.toThrow('HTTP 401');
  });

  it('rejects a disallowed origin when enforcement is on', async () => {
    relay.close();
    relay = createRelay({
      secret: Buffer.alloc(32, 7),
      logger: silent,
      clock: () => now,
      enforceOrigin: true,
      publicOrigin: 'https://remote.example',
    });
    const response = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ code: '123456' }),
    });
    expect(response.status).toBe(403);
  });

  it('rate limits repeated bad pairing attempts', async () => {
    await connectDevice();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const result = await pair('000000');
      expect(result.response.status).toBe(404);
    }
    const blocked = await pair('000000');
    expect(blocked.response.status).toBe(429);
    expect(blocked.body.error?.code).toBe('RATE_LIMITED');
  });

  it('reports the paired session and health', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const sessionResponse = await fetch(`${baseUrl}/api/session`, {
      headers: { Cookie: cookie },
    });
    const session = (await sessionResponse.json()) as {
      paired?: boolean;
      device?: { deviceName?: string; online?: boolean };
    };
    expect(session.paired).toBe(true);
    expect(session.device?.deviceName).toBe('D6');
    expect(session.device?.online).toBe(true);

    const healthResponse = await fetch(`${baseUrl}/api/health`);
    expect(healthResponse.status).toBe(200);
    const health = (await healthResponse.json()) as { ok?: boolean };
    expect(health.ok).toBe(true);
  });

  it('rejects an unknown action without contacting the device', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    client.ws.send(
      JSON.stringify({
        v: 1,
        type: 'COMMAND',
        id: 'cmd-bad',
        payload: { action: 'TELEPORT' },
      }),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.id).toBe('cmd-bad');
    expect(result.payload?.success).toBe(false);
    expect(result.payload?.code).toBe('UNKNOWN_ACTION');
  });

  it('fails a command while the device is offline', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    device.ws.terminate();
    await client.reader.waitFor('DEVICE_STATUS');
    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'GET_VOLUME', payload: {} }, 'cmd-off'),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(false);
    expect(result.payload?.code).toBe('DEVICE_OFFLINE');
  });

  it('rejects malformed messages', async () => {
    const device = await connectDevice();
    device.ws.send('not json');
    const error = await device.reader.waitFor('ERROR');
    expect(error.payload?.code).toBe('BAD_JSON');
  });
});

describe('commands and activity state', () => {
  async function pairAndConnect() {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    return { device, client };
  }

  it('routes a SHOW_NOTIFICATION command with a validated payload', async () => {
    const { device, client } = await pairAndConnect();
    client.ws.send(
      serializeEnvelope(
        'COMMAND',
        { action: 'SHOW_NOTIFICATION', payload: { title: 'Dinner time', message: 'Come eat!' } },
        'cmd-note',
      ),
    );
    const command = await device.reader.waitFor('COMMAND');
    expect(command.id).toBe('cmd-note');
    expect(command.payload?.action).toBe('SHOW_NOTIFICATION');
    expect(command.payload?.payload).toEqual({
      title: 'Dinner time',
      message: 'Come eat!',
    });
    device.ws.send(
      serializeEnvelope(
        'COMMAND_RESULT',
        { success: true, message: 'Message shown on the TV' },
        'cmd-note',
      ),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(true);
  });

  it('rejects a SHOW_NOTIFICATION with a missing message without touching the device', async () => {
    const { device, client } = await pairAndConnect();
    client.ws.send(
      serializeEnvelope(
        'COMMAND',
        { action: 'SHOW_NOTIFICATION', payload: { title: 'No message' } },
        'cmd-bad-note',
      ),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(false);
    expect(result.payload?.code).toBe('BAD_PAYLOAD');
    await expect(device.reader.waitFor('COMMAND', 500)).rejects.toThrow();
  });

  it('forwards a STATE with an activity snapshot to the browser', async () => {
    const { device, client } = await pairAndConnect();
    const now = Date.now();
    device.ws.send(
      serializeEnvelope('STATE', {
        volume: { level: 5, max: 15, percent: 33, muted: false },
        connection: { state: 'connected', lastCommunicationAt: now },
        activity: {
          screenOn: true,
          foreground: { packageName: 'com.netflix.mediaclient', label: 'Netflix' },
          usage: { dayStart: now - 3600_000, onMs: 123_000, restMs: 45_000, sessionStartedAt: now - 60_000 },
        },
        timestamp: now,
      }),
    );
    const state = await client.reader.waitFor('STATE');
    const activity = state.payload?.activity as {
      screenOn: boolean;
      foreground: { label: string };
      usage: { onMs: number };
    } | undefined;
    expect(activity?.screenOn).toBe(true);
    expect(activity?.foreground?.label).toBe('Netflix');
    expect(activity?.usage?.onMs).toBe(123_000);
  });

  it('rejects a malformed activity snapshot', async () => {
    const { device } = await pairAndConnect();
    const now = Date.now();
    device.ws.send(
      serializeEnvelope('STATE', {
        volume: { level: 5, max: 15, percent: 33, muted: false },
        connection: { state: 'connected', lastCommunicationAt: now },
        activity: { screenOn: 'yes', usage: null },
        timestamp: now,
      }),
    );
    const error = await device.reader.waitFor('ERROR');
    expect(error.payload?.code).toBe('BAD_PAYLOAD');
  });
});

describe('reconnection and pairing epochs', () => {
  it('reconnects a device with its token and keeps the browser session', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    const pairedMessage = await device.reader.waitFor('PAIRED');
    const token = pairedMessage.payload?.deviceToken;
    expect(typeof token).toBe('string');

    device.ws.terminate();
    const offline = await client.reader.waitFor('DEVICE_STATUS');
    expect(offline.payload?.online).toBe(false);

    const reconnected = await openSocket(wsUrl('/ws/device'));
    const reader = new Reader(reconnected);
    reconnected.send(
      serializeEnvelope('HELLO', {
        deviceId: device.deviceId,
        deviceName: 'D6',
        appVersion: '1.0.0',
        protocolVersion: 1,
        deviceToken: token as string,
      }),
    );
    await reader.waitFor('WELCOME');
    const online = await client.reader.waitFor('DEVICE_STATUS');
    expect(online.payload?.online).toBe(true);

    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'GET_VOLUME', payload: {} }, 'cmd-2'),
    );
    const command = await reader.waitFor('COMMAND');
    expect(command.id).toBe('cmd-2');
    reconnected.send(
      serializeEnvelope('COMMAND_RESULT', { success: true, message: 'ok' }, 'cmd-2'),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(true);
  });

  it('supersedes a half-open stale socket instead of rejecting the live one', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    const pairedMessage = await device.reader.waitFor('PAIRED');
    const token = pairedMessage.payload?.deviceToken as string;

    // Simulate a half-open connection: the relay still believes the old
    // socket is alive (no close event fired), and the device reconnects.
    const staleClose = new Promise<number>((resolve) => {
      device.ws.once('close', (code) => resolve(code));
    });

    const reconnected = await openSocket(wsUrl('/ws/device'));
    const reader = new Reader(reconnected);
    reconnected.send(
      serializeEnvelope('HELLO', {
        deviceId: device.deviceId,
        deviceName: 'D6',
        appVersion: '1.0.0',
        protocolVersion: 1,
        deviceToken: token,
      }),
    );

    // The fresh, authenticated connection is accepted...
    await reader.waitFor('WELCOME');
    // ...and the stale socket is kicked with 4000 — never the live one.
    await expect(staleClose).resolves.toBe(4000);

    // The browser session survives and commands route to the new socket.
    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'GET_VOLUME', payload: {} }, 'cmd-sup'),
    );
    const command = await reader.waitFor('COMMAND');
    expect(command.id).toBe('cmd-sup');
    reconnected.send(
      serializeEnvelope('COMMAND_RESULT', { success: true, message: 'ok' }, 'cmd-sup'),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(true);
  });

  it('closes stale browsers after the device re-pairs', async () => {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    await device.reader.waitFor('PAIRED');

    device.ws.terminate();
    await client.reader.waitFor('DEVICE_STATUS');

    const reconnected = await openSocket(wsUrl('/ws/device'));
    const reader = new Reader(reconnected);
    reconnected.send(
      serializeEnvelope('PAIR_REQUEST', {
        deviceId: device.deviceId,
        deviceName: 'D6',
        appVersion: '1.0.0',
        protocolVersion: 1,
      }),
    );
    const pending = await reader.waitFor('PAIR_PENDING');
    const code = pending.payload?.code as string;
    const rePaired = await pair(code);
    expect(rePaired.response.status).toBe(200);
    await reader.waitFor('PAIRED');

    const closeCode = await new Promise<number>((resolve) => {
      client.ws.once('close', (code) => resolve(code));
    });
    expect(closeCode).toBe(1008);
  });

  it('sets a Secure, HttpOnly, SameSite=Strict cookie behind HTTPS', async () => {
    relay.close();
    relay = createRelay({
      secret: Buffer.alloc(32, 7),
      logger: silent,
      clock: () => now,
      enforceOrigin: true,
      publicOrigin: 'https://remote.example',
    });
    const device = await connectDevice();
    const response = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://remote.example',
      },
      body: JSON.stringify({ code: device.code }),
    });
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });
});
