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

interface DeviceHandle {
  ws: WebSocket;
  reader: Reader;
  deviceId: string;
  code: string;
}

/** A paired device asks the relay for an additional code (add-remote flow). */
async function requestAdditionalCode(device: Pick<DeviceHandle, 'ws' | 'reader' | 'deviceId'>): Promise<string> {
  device.ws.send(
    serializeEnvelope('PAIR_REQUEST', {
      deviceId: device.deviceId,
      deviceName: 'D6',
      appVersion: '1.0.0',
      protocolVersion: 1,
    }),
  );
  const pending = await device.reader.waitFor('PAIR_PENDING');
  const code = pending.payload?.code;
  if (typeof code !== 'string') throw new Error('Relay did not issue an additional code');
  return code;
}

/** Waits for the next DEVICE_STATUS whose payload satisfies `match`. */
async function waitForStatus(
  reader: Reader,
  match: (payload: Record<string, unknown>) => boolean,
  timeoutMs = 3_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await reader.waitFor('DEVICE_STATUS', deadline - Date.now());
    if (match(status.payload ?? {})) return status.payload as Record<string, unknown>;
  }
  throw new Error('No matching DEVICE_STATUS arrived in time');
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

describe('multi-browser remotes (up to 3 paired)', () => {
  it('pairs a second browser without kicking the first', async () => {
    const device = await connectDevice();
    const first = await pair(device.code);
    expect(first.response.status).toBe(200);
    const cookie1 = first.cookie!.split(';')[0];
    const client1 = await connectClient(cookie1);
    await device.reader.waitFor('PAIRED');

    // The paired device offers an additional code (the TV's "New code").
    const secondCode = await requestAdditionalCode(device);
    const second = await pair(secondCode);
    expect(second.response.status).toBe(200);
    expect(second.body.device?.deviceName).toBe('D6');
    await device.reader.waitFor('PAIRED');

    // The first browser was NOT closed: it sees the session count rise.
    const status = await waitForStatus(
      client1.reader,
      (payload) => {
        const clients = payload.clients as { paired?: number } | undefined;
        return clients?.paired === 2;
      },
    );
    expect((status.clients as { max: number }).max).toBe(3);

    // The second browser connects and both receive the same live STATE.
    const cookie2 = second.cookie!.split(';')[0];
    const client2 = await connectClient(cookie2);
    const at = Date.now();
    device.ws.send(
      serializeEnvelope('STATE', {
        volume: { level: 5, max: 15, percent: 33, muted: false },
        connection: { state: 'connected', lastCommunicationAt: at },
        activity: {
          screenOn: true,
          foreground: { packageName: 'com.netflix.mediaclient', label: 'Netflix' },
          usage: { dayStart: at - 3_600_000, onMs: 60_000, restMs: 0, sessionStartedAt: at },
        },
        timestamp: at,
      }),
    );
    const state1 = await client1.reader.waitFor('STATE');
    const state2 = await client2.reader.waitFor('STATE');
    expect(state1.payload?.volume).toEqual({ level: 5, max: 15, percent: 33, muted: false });
    expect(state2.payload?.volume).toEqual({ level: 5, max: 15, percent: 33, muted: false });
  });

  it('rejects a fourth browser with TOO_MANY_CLIENTS', async () => {
    const device = await connectDevice();
    const cookies: string[] = [];
    let result = await pair(device.code);
    expect(result.response.status).toBe(200);
    cookies.push(result.cookie!.split(';')[0]);
    await device.reader.waitFor('PAIRED');

    for (let index = 1; index <= 2; index += 1) {
      const code = await requestAdditionalCode(device);
      result = await pair(code);
      expect(result.response.status).toBe(200);
      cookies.push(result.cookie!.split(';')[0]);
      await device.reader.waitFor('PAIRED');
    }

    const fourthCode = await requestAdditionalCode(device);
    const fourth = await pair(fourthCode);
    expect(fourth.response.status).toBe(409);
    expect(fourth.body.error?.code).toBe('TOO_MANY_CLIENTS');
  });

  it('frees a slot when a browser logs out', async () => {
    const device = await connectDevice();
    const cookies: string[] = [];
    let result = await pair(device.code);
    cookies.push(result.cookie!.split(';')[0]);
    await device.reader.waitFor('PAIRED');
    for (let index = 0; index < 2; index += 1) {
      const code = await requestAdditionalCode(device);
      result = await pair(code);
      expect(result.response.status).toBe(200);
      cookies.push(result.cookie!.split(';')[0]);
      await device.reader.waitFor('PAIRED');
    }

    // All three slots are taken.
    let blockedCode = await requestAdditionalCode(device);
    let blocked = await pair(blockedCode);
    expect(blocked.response.status).toBe(409);

    // The first browser connects, then logs out: its socket is kicked and
    // its slot is released.
    const client1 = await connectClient(cookies[0]);
    const closed = new Promise<number>((resolve) => {
      client1.ws.once('close', (code) => resolve(code));
    });
    const logout = await fetch(`${baseUrl}/api/logout`, {
      method: 'POST',
      headers: { Cookie: cookies[0] },
    });
    expect(logout.status).toBe(200);
    await expect(closed).resolves.toBe(1008);

    // The freed slot lets a new browser pair.
    blockedCode = await requestAdditionalCode(device);
    blocked = await pair(blockedCode);
    expect(blocked.response.status).toBe(200);
  });

  it('re-registers sessions after a restart and keeps the cap at pairing time', async () => {
    const device = await connectDevice();
    const cookies: string[] = [];
    let result = await pair(device.code);
    cookies.push(result.cookie!.split(';')[0]);
    const firstPaired = await device.reader.waitFor('PAIRED');
    const deviceToken = firstPaired.payload?.deviceToken as string;
    for (let index = 0; index < 2; index += 1) {
      const code = await requestAdditionalCode(device);
      result = await pair(code);
      cookies.push(result.cookie!.split(';')[0]);
      await device.reader.waitFor('PAIRED');
    }

    // Restart the relay with the same secret (tokens stay valid, the
    // in-memory session registry is lost) and reconnect the device.
    relay.close();
    relay = createRelay({
      secret: Buffer.alloc(32, 7),
      logger: silent,
      clock: () => now,
    });
    const reconnected = await openSocket(wsUrl('/ws/device'));
    const deviceReader = new Reader(reconnected);
    reconnected.send(
      serializeEnvelope('HELLO', {
        deviceId: device.deviceId,
        deviceName: 'D6',
        appVersion: '1.0.0',
        protocolVersion: 1,
        deviceToken,
      }),
    );
    await deviceReader.waitFor('WELCOME');

    // All three browsers reconnect; each session re-registers on connect.
    await connectClient(cookies[0]);
    await connectClient(cookies[1]);
    await connectClient(cookies[2]);

    // The cap still holds at pairing time: no fourth browser may join even
    // though the relay restarted in between.
    const fourthCode = await requestAdditionalCode({
      ws: reconnected,
      reader: deviceReader,
      deviceId: device.deviceId,
    });
    const fourth = await pair(fourthCode);
    expect(fourth.response.status).toBe(409);
    expect(fourth.body.error?.code).toBe('TOO_MANY_CLIENTS');
  });

  it('device re-pair still closes every previously paired browser', async () => {
    const device = await connectDevice();
    const first = await pair(device.code);
    const cookie1 = first.cookie!.split(';')[0];
    await connectClient(cookie1);
    await device.reader.waitFor('PAIRED');
    const secondCode = await requestAdditionalCode(device);
    const second = await pair(secondCode);
    const client2 = await connectClient(second.cookie!.split(';')[0]);
    await device.reader.waitFor('PAIRED');

    // The device resets pairing: a fresh PAIR_REQUEST rotates the epoch and
    // every old browser session is invalidated.
    device.ws.terminate();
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
    const rePaired = await pair(pending.payload?.code as string);
    expect(rePaired.response.status).toBe(200);
    await reader.waitFor('PAIRED');

    const closeCode = await new Promise<number>((resolve) => {
      client2.ws.once('close', (code) => resolve(code));
    });
    expect(closeCode).toBe(1008);
  });
});

describe('message history and D6 power control', () => {
  async function pairAndConnect() {
    const device = await connectDevice();
    const paired = await pair(device.code);
    const cookie = paired.cookie!.split(';')[0];
    const client = await connectClient(cookie);
    return { device, client };
  }

  it('routes GET_MESSAGE_HISTORY and returns the stored entries', async () => {
    const { device, client } = await pairAndConnect();
    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'GET_MESSAGE_HISTORY', payload: {} }, 'cmd-hist'),
    );
    const command = await device.reader.waitFor('COMMAND');
    expect(command.id).toBe('cmd-hist');
    expect(command.payload?.action).toBe('GET_MESSAGE_HISTORY');
    // No-payload action: the relay must not invent a payload.
    expect(command.payload?.payload).toBeUndefined();

    const receivedAt = Date.now();
    device.ws.send(
      serializeEnvelope(
        'COMMAND_RESULT',
        {
          success: true,
          message: '2 messages in history',
          data: {
            entries: [
              {
                id: 'entry-2',
                title: 'Dinner',
                message: 'Come eat!',
                sender: 'Web remote',
                receivedAt,
                delivered: true,
                deliveryMethod: 'accessibility_overlay',
              },
              {
                id: 'entry-1',
                title: 'Hello',
                message: 'First message',
                sender: 'Web remote',
                receivedAt: receivedAt - 5_000,
                delivered: false,
                deliveryMethod: null,
              },
            ],
          },
        },
        'cmd-hist',
      ),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(true);
    const entries = (result.payload?.data as { entries: unknown[] }).entries;
    expect(entries).toHaveLength(2);
    expect((entries[0] as { id: string }).id).toBe('entry-2');
  });

  it('routes CLEAR_MESSAGE_HISTORY to the device', async () => {
    const { device, client } = await pairAndConnect();
    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'CLEAR_MESSAGE_HISTORY', payload: {} }, 'cmd-clear'),
    );
    const command = await device.reader.waitFor('COMMAND');
    expect(command.payload?.action).toBe('CLEAR_MESSAGE_HISTORY');
    device.ws.send(
      serializeEnvelope(
        'COMMAND_RESULT',
        { success: true, message: 'Message history cleared' },
        'cmd-clear',
      ),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(true);
  });

  it('rejects a payload on the history actions without touching the device', async () => {
    const { device, client } = await pairAndConnect();
    for (const action of ['GET_MESSAGE_HISTORY', 'CLEAR_MESSAGE_HISTORY', 'OPEN_POWER_MENU']) {
      client.ws.send(
        serializeEnvelope(
          'COMMAND',
          { action, payload: { sneaky: true } },
          `cmd-bad-${action}`,
        ),
      );
      const result = await client.reader.waitFor('COMMAND_RESULT');
      expect(result.payload?.success).toBe(false);
      expect(result.payload?.code).toBe('BAD_PAYLOAD');
    }
    await expect(device.reader.waitFor('COMMAND', 500)).rejects.toThrow();
  });

  it('routes OPEN_POWER_MENU and passes the honest result through', async () => {
    const { device, client } = await pairAndConnect();
    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'OPEN_POWER_MENU', payload: {} }, 'cmd-menu'),
    );
    const command = await device.reader.waitFor('COMMAND');
    expect(command.payload?.action).toBe('OPEN_POWER_MENU');
    expect(command.payload?.payload).toBeUndefined();

    device.ws.send(
      serializeEnvelope(
        'COMMAND_RESULT',
        {
          success: true,
          message: 'Power menu opened on the D6 — choose an option on the TV screen',
        },
        'cmd-menu',
      ),
    );
    const result = await client.reader.waitFor('COMMAND_RESULT');
    expect(result.payload?.success).toBe(true);

    // A firmware that refuses the global action must reach the browser as a
    // failure — never a faked success.
    client.ws.send(
      serializeEnvelope('COMMAND', { action: 'OPEN_POWER_MENU', payload: {} }, 'cmd-menu-2'),
    );
    await device.reader.waitFor('COMMAND');
    device.ws.send(
      serializeEnvelope(
        'COMMAND_RESULT',
        {
          success: false,
          message: 'This firmware did not accept the power-menu action',
          code: 'POWER_MENU_UNSUPPORTED',
        },
        'cmd-menu-2',
      ),
    );
    const failure = await client.reader.waitFor('COMMAND_RESULT');
    expect(failure.payload?.success).toBe(false);
    expect(failure.payload?.code).toBe('POWER_MENU_UNSUPPORTED');
  });

  it('still fails SLEEP and POWER_OFF with the documented system-only codes', async () => {
    const { device, client } = await pairAndConnect();
    for (const [action, code] of [
      ['SLEEP', 'SLEEP_REQUIRES_SYSTEM'],
      ['POWER_OFF', 'POWER_OFF_REQUIRES_SYSTEM'],
    ] as const) {
      client.ws.send(
        serializeEnvelope('COMMAND', { action, payload: {} }, `cmd-${action}`),
      );
      await device.reader.waitFor('COMMAND');
      device.ws.send(
        serializeEnvelope(
          'COMMAND_RESULT',
          { success: false, message: 'Requires system permission', code },
          `cmd-${action}`,
        ),
      );
      const result = await client.reader.waitFor('COMMAND_RESULT');
      expect(result.payload?.success).toBe(false);
      expect(result.payload?.code).toBe(code);
    }
  });
});
