import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  assertCommandPayload,
  assertCommandResultPayload,
  assertErrorPayload,
  assertHeartbeatPayload,
  assertHelloPayload,
  assertPairRequestPayload,
  assertStatePayload,
  CLIENT_TOKEN_TTL_SECONDS,
  COMMAND_TIMEOUT_MS,
  DEVICE_TOKEN_TTL_SECONDS,
  isRecord,
  MAX_CLIENT_SESSIONS,
  parseEnvelope,
  ProtocolError,
  serializeEnvelope,
  type ActivityState,
  type DeviceStatusPayload,
  type Envelope,
  type TokenClaims,
} from '@d6/protocol';
import { RateLimiter } from './rate-limit';
import { lookupLatestRelease } from './release';
import { TokenService } from './tokens';

export interface RelayLogger {
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface RelayOptions {
  secret: Buffer;
  /** Public origin, e.g. https://remote.example.com. Required in production. */
  publicOrigin?: string;
  /** Reject browser requests whose Origin is not the public/same host origin. */
  enforceOrigin?: boolean;
  /** Trust X-Forwarded-For/X-Forwarded-Proto from a reverse proxy. */
  trustProxy?: boolean;
  logger?: RelayLogger;
  clock?: () => number;
  pairingTtlMs?: number;
  maxPayloadBytes?: number;
}

interface DeviceConn {
  ws: WebSocket;
  deviceId: string;
  deviceName: string;
  appVersion: string;
  epoch: string;
  authenticated: boolean;
  paired: boolean;
  alive: boolean;
  lastSeen: number;
  badMessages: number;
  limiter: RateLimiter;
  authTimer: NodeJS.Timeout | null;
  /** Latest activity snapshot reported via STATE (screen state, usage). */
  activity: ActivityState | null;
}

interface ClientConn {
  ws: WebSocket;
  deviceId: string;
  deviceName: string;
  epoch: string;
  /** Browser session slot this socket belongs to (from the client token). */
  sid: string;
  alive: boolean;
  limiter: RateLimiter;
  pending: Map<string, { timer: NodeJS.Timeout; action: string }>;
}

/** One paired browser: a session slot on a device, identified by token sid. */
interface ClientSession {
  sid: string;
  epoch: string;
  pairedAt: number;
}

interface PendingPairing {
  code: string;
  deviceId: string;
  deviceName: string;
  appVersion: string;
  conn: DeviceConn;
  expiresAt: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const COOKIE_NAME = 'd6_client';
const DEFAULT_MAX_PAYLOAD = 2 * 1024 * 1024;
const DEVICE_AUTH_TIMEOUT_MS = 10_000;

export class Relay {
  private readonly tokens: TokenService;
  private readonly logger: RelayLogger;
  private readonly now: () => number;
  private readonly publicOrigin?: string;
  private readonly enforceOrigin: boolean;
  private readonly trustProxy: boolean;
  private readonly pairingTtlMs: number;

  private readonly devices = new Map<string, DeviceConn>();
  private readonly deviceSockets = new Set<DeviceConn>();
  private readonly clients = new Set<ClientConn>();
  /** Paired browser sessions per device: deviceId -> sid -> session. */
  private readonly sessions = new Map<string, Map<string, ClientSession>>();
  private readonly pendingByCode = new Map<string, PendingPairing>();
  private readonly pendingByDevice = new Map<string, string>();
  private readonly pairingLimiter = new RateLimiter(10, 60_000);
  private readonly globalPairingLimiter = new RateLimiter(200, 60_000);
  /** Forced (?refresh=1) release lookups bypass the cache; keep them rare. */
  private readonly releaseRefreshLimiter = new RateLimiter(5, 60_000);

  private readonly wss: WebSocketServer;
  private readonly sweepTimer: NodeJS.Timeout;
  private readonly pingTimer: NodeJS.Timeout;
  private closed = false;

  constructor(options: RelayOptions) {
    this.tokens = new TokenService(options.secret);
    this.logger = options.logger ?? console;
    this.now = options.clock ?? Date.now;
    this.publicOrigin = normalizeOrigin(options.publicOrigin);
    this.enforceOrigin = options.enforceOrigin ?? false;
    this.trustProxy = options.trustProxy ?? false;
    this.pairingTtlMs = options.pairingTtlMs ?? 5 * 60_000;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD,
      perMessageDeflate: false,
    });

    this.sweepTimer = setInterval(() => this.sweep(), 10_000);
    this.sweepTimer.unref();
    this.pingTimer = setInterval(() => this.pingAll(), 20_000);
    this.pingTimer.unref();
  }

  /** Handles /api/* before Next.js. Returns true when the request was handled. */
  handleRequest(req: IncomingMessage, res: ServerResponse): boolean {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return false;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    switch (url.pathname) {
      case '/api/health':
        if (req.method !== 'GET') {
          this.methodNotAllowed(res, 'GET');
          return true;
        }
        this.sendJson(res, 200, {
          ok: true,
          uptimeSeconds: Math.round(process.uptime()),
          devices: this.devices.size,
          clients: this.clients.size,
          clientSessions: this.countAllSessions(),
          protocolVersion: 1,
        });
        return true;
      case '/api/pair':
        if (req.method !== 'POST') {
          this.methodNotAllowed(res, 'POST');
          return true;
        }
        void this.handlePair(req, res);
        return true;
      case '/api/session':
        if (req.method !== 'GET') {
          this.methodNotAllowed(res, 'GET');
          return true;
        }
        this.handleSession(req, res);
        return true;
      case '/api/logout':
        if (req.method !== 'POST') {
          this.methodNotAllowed(res, 'POST');
          return true;
        }
        if (!this.originAllowed(req)) {
          this.sendJson(res, 403, {
            error: { code: 'ORIGIN_DENIED', message: 'Origin is not allowed' },
          });
          return true;
        }
        this.handleLogout(req, res);
        return true;
      case '/api/release': {
        if (req.method !== 'GET') {
          this.methodNotAllowed(res, 'GET');
          return true;
        }
        const refresh =
          url.searchParams.get('refresh') === '1' &&
          this.releaseRefreshLimiter.allow('global');
        res.setHeader(
          'Cache-Control',
          refresh ? 'no-store' : 'public, max-age=300',
        );
        void lookupLatestRelease(refresh).then(
          (result) => {
            if (!res.writableEnded) this.sendJson(res, 200, result);
          },
          () => {
            if (!res.writableEnded) {
              this.sendJson(res, 502, {
                error: { code: 'RELEASE_LOOKUP_FAILED', message: 'Failed to reach GitHub' },
              });
            }
          },
        );
        return true;
      }
      default:
        this.sendJson(res, 404, {
          error: { code: 'NOT_FOUND', message: 'Unknown API route' },
        });
        return true;
    }
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.closed) return;
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/ws/device') {
      this.wss.handleUpgrade(req, socket, head, (ws) => this.onDeviceSocket(ws));
      return;
    }

    if (url.pathname === '/ws/client') {
      if (!this.originAllowed(req)) {
        this.rejectUpgrade(socket, 403, 'Forbidden');
        return;
      }
      const token = this.readCookie(req, COOKIE_NAME);
      const claims = token ? this.tokens.verify(token, 'client', this.now()) : null;
      if (!claims) {
        this.rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }
      const device = this.devices.get(claims.sub);
      if (device && device.epoch !== claims.epoch) {
        this.rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }
      // Multi-browser slots: re-register a known session the relay forgot
      // after a restart, but refuse to resurrect more than the cap.
      const sid = claims.sid ?? legacySid(token ?? '');
      if (!this.sessions.get(claims.sub)?.has(sid)) {
        if (this.countSessions(claims.sub, claims.epoch) >= MAX_CLIENT_SESSIONS) {
          this.rejectUpgrade(socket, 403, 'Too many paired browsers');
          return;
        }
        this.registerSession(claims.sub, sid, claims.epoch);
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.onClientSocket(ws, claims, sid));
      return;
    }

    // Unknown upgrade paths are intentionally left alone so Next.js dev HMR can
    // use the same HTTP server in development.
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.sweepTimer);
    clearInterval(this.pingTimer);

    for (const client of this.clients) {
      for (const pending of client.pending.values()) clearTimeout(pending.timer);
      client.pending.clear();
      this.closeSocket(client.ws, 1001, 'Relay shutting down');
    }
    for (const conn of this.deviceSockets) {
      if (conn.authTimer) clearTimeout(conn.authTimer);
      this.closeSocket(conn.ws, 1001, 'Relay shutting down');
    }
    this.deviceSockets.clear();
    this.devices.clear();
    this.clients.clear();
    this.sessions.clear();
    this.pendingByCode.clear();
    this.pendingByDevice.clear();
    this.wss.close();
  }

  // ---------------------------------------------------------------------------
  // Device socket
  // ---------------------------------------------------------------------------

  private onDeviceSocket(ws: WebSocket): void {
    const conn: DeviceConn = {
      ws,
      deviceId: '',
      deviceName: '',
      appVersion: '',
      epoch: '',
      authenticated: false,
      paired: false,
      alive: true,
      lastSeen: this.now(),
      badMessages: 0,
      limiter: new RateLimiter(120, 10_000),
      authTimer: null,
      activity: null,
    };
    this.deviceSockets.add(conn);

    ws.on('message', (data) => this.onDeviceMessage(conn, data));
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('close', () => this.removeDevice(conn));
    ws.on('error', (error) => {
      this.logger.warn('[relay] device socket error:', error.message);
    });

    conn.authTimer = setTimeout(() => {
      if (conn.authenticated) return;
      this.sendError(ws, 'AUTH_TIMEOUT', 'Device did not authenticate within 10 seconds', true);
      this.closeSocket(ws, 1008, 'Authentication timeout');
    }, DEVICE_AUTH_TIMEOUT_MS);
    conn.authTimer.unref();
  }

  private onDeviceMessage(conn: DeviceConn, data: { toString(): string }): void {
    const now = this.now();
    if (!conn.limiter.allow('messages', now)) {
      this.closeSocket(conn.ws, 1008, 'Rate limit exceeded');
      return;
    }

    let envelope: Envelope;
    try {
      envelope = parseEnvelope(data.toString());
    } catch (error) {
      this.handleProtocolError(conn, error);
      return;
    }

    if (
      !conn.authenticated &&
      envelope.type !== 'HELLO' &&
      envelope.type !== 'PAIR_REQUEST'
    ) {
      this.sendError(conn.ws, 'NOT_AUTHENTICATED', 'Authenticate before sending commands', true);
      this.closeSocket(conn.ws, 1008, 'Not authenticated');
      return;
    }

    switch (envelope.type) {
      case 'HELLO':
        this.handleHello(conn, envelope);
        break;
      case 'PAIR_REQUEST':
        this.handlePairRequest(conn, envelope);
        break;
      case 'COMMAND_RESULT':
        this.handleDeviceCommandResult(conn, envelope);
        break;
      case 'STATE':
        this.handleDeviceState(conn, envelope);
        break;
      case 'HEARTBEAT':
        this.handleDeviceHeartbeat(conn, envelope);
        break;
      case 'ERROR':
        this.handleDeviceError(conn, envelope);
        break;
      default:
        this.sendError(conn.ws, 'UNEXPECTED_TYPE', `Device cannot send ${envelope.type}`);
        this.handleProtocolError(conn, new ProtocolError('UNEXPECTED_TYPE', envelope.type));
        break;
    }
  }

  private handleHello(conn: DeviceConn, envelope: Envelope): void {
    if (conn.authenticated) {
      this.sendError(conn.ws, 'ALREADY_AUTHENTICATED', 'HELLO must be the first message');
      this.closeSocket(conn.ws, 1008, 'Already authenticated');
      return;
    }
    try {
      const payload = assertHelloPayload(envelope.payload);
      const claims = this.tokens.verify(payload.deviceToken, 'device', this.now());
      if (!claims || claims.sub !== payload.deviceId || !validEpoch(claims.epoch)) {
        this.sendError(conn.ws, 'AUTH_FAILED', 'Device token is invalid or expired', true);
        this.closeSocket(conn.ws, 1008, 'Authentication failed');
        return;
      }
      if (this.devices.has(payload.deviceId)) {
        const stale = this.devices.get(payload.deviceId);
        if (stale) {
          // A previous socket is still registered for this device: it died
          // silently (network flap, relay restart, platform sleep) and the
          // sweeper has not collected it yet. The freshly authenticated
          // connection is the live one, so it wins: kick the stale socket
          // and take over instead of rejecting the reconnect.
          this.logger.log(
            `[relay] superseded stale connection for ${payload.deviceName} (${shortId(payload.deviceId)})`,
          );
          this.closeSocket(stale.ws, 4000, 'Superseded by a newer connection');
        }
      }

      conn.deviceId = payload.deviceId;
      conn.deviceName = payload.deviceName;
      conn.appVersion = payload.appVersion;
      conn.epoch = claims.epoch;
      conn.authenticated = true;
      conn.paired = true;
      conn.lastSeen = this.now();
      if (conn.authTimer) clearTimeout(conn.authTimer);
      conn.authTimer = null;

      this.devices.set(conn.deviceId, conn);
      this.send(conn.ws, serializeEnvelope('WELCOME', { serverTime: this.now() }));
      this.closeStaleClients(conn.deviceId, conn.epoch);
      this.sendDeviceStatus(conn.deviceId, true);
      this.logger.log(`[relay] device connected: ${conn.deviceName} (${shortId(conn.deviceId)})`);
    } catch (error) {
      this.handleProtocolError(conn, error);
    }
  }

  private handlePairRequest(conn: DeviceConn, envelope: Envelope): void {
    try {
      const payload = assertPairRequestPayload(envelope.payload);

      // A pending device may request a fresh code, but a paired device may not
      // re-pair on the same socket — except to offer an *additional* code so a
      // second or third browser can join without kicking the paired ones.
      if (conn.authenticated && conn.deviceId !== payload.deviceId) {
        this.sendError(conn.ws, 'ALREADY_AUTHENTICATED', 'Device is already authenticated');
        this.closeSocket(conn.ws, 1008, 'Already authenticated');
        return;
      }
      if (
        conn.authenticated &&
        conn.paired &&
        this.devices.get(payload.deviceId) === conn
      ) {
        // Add-remote flow: the device stays paired and registered; the relay
        // just issues a code that pairs a browser into the current epoch.
        const previousCode = this.pendingByDevice.get(payload.deviceId);
        if (previousCode) this.removePending(previousCode);

        const code = generatePairingCode();
        const expiresAt = this.now() + this.pairingTtlMs;
        conn.lastSeen = this.now();
        this.pendingByCode.set(code, {
          code,
          deviceId: payload.deviceId,
          deviceName: payload.deviceName,
          appVersion: payload.appVersion,
          conn,
          expiresAt,
        });
        this.pendingByDevice.set(payload.deviceId, code);

        this.send(
          conn.ws,
          serializeEnvelope('PAIR_PENDING', { code, expiresAt }),
        );
        this.logger.log(
          `[relay] additional pairing code issued for ${conn.deviceName} (${shortId(conn.deviceId)})`,
        );
        return;
      }
      if (conn.authenticated && conn.paired) {
        this.sendError(conn.ws, 'ALREADY_AUTHENTICATED', 'Device is already authenticated');
        this.closeSocket(conn.ws, 1008, 'Already authenticated');
        return;
      }
      if (this.devices.has(payload.deviceId)) {
        this.sendError(
          conn.ws,
          'DEVICE_ALREADY_CONNECTED',
          'Another connection is already using this device id',
          true,
        );
        this.closeSocket(conn.ws, 1008, 'Duplicate device');
        return;
      }

      const previousCode = this.pendingByDevice.get(payload.deviceId);
      if (previousCode) this.removePending(previousCode);

      const code = generatePairingCode();
      const expiresAt = this.now() + this.pairingTtlMs;
      conn.deviceId = payload.deviceId;
      conn.deviceName = payload.deviceName;
      conn.appVersion = payload.appVersion;
      conn.authenticated = true;
      conn.paired = false;
      conn.epoch = '';
      conn.lastSeen = this.now();
      if (conn.authTimer) clearTimeout(conn.authTimer);
      conn.authTimer = null;

      this.pendingByCode.set(code, {
        code,
        deviceId: payload.deviceId,
        deviceName: payload.deviceName,
        appVersion: payload.appVersion,
        conn,
        expiresAt,
      });
      this.pendingByDevice.set(payload.deviceId, code);

      this.send(
        conn.ws,
        serializeEnvelope('PAIR_PENDING', { code, expiresAt }),
      );
      this.logger.log(
        `[relay] pairing code issued for ${conn.deviceName} (${shortId(conn.deviceId)})`,
      );
    } catch (error) {
      this.handleProtocolError(conn, error);
    }
  }

  private handleDeviceCommandResult(conn: DeviceConn, envelope: Envelope): void {
    if (!conn.paired) {
      this.sendError(conn.ws, 'NOT_PAIRED', 'Device is not paired');
      return;
    }
    if (!envelope.id) {
      this.sendError(conn.ws, 'BAD_ENVELOPE', 'COMMAND_RESULT requires an id');
      return;
    }
    try {
      const payload = assertCommandResultPayload(envelope.payload);
      conn.lastSeen = this.now();
      const text = serializeEnvelope(
        'COMMAND_RESULT',
        payload as unknown as Record<string, unknown>,
        envelope.id,
      );
      for (const client of this.clients) {
        if (client.deviceId !== conn.deviceId || client.epoch !== conn.epoch) continue;
        const pending = client.pending.get(envelope.id);
        if (pending) {
          clearTimeout(pending.timer);
          client.pending.delete(envelope.id);
        }
        this.send(client.ws, text);
      }
      if (!payload.success) {
        this.logger.warn(
          `[relay] command ${envelope.id} failed on ${shortId(conn.deviceId)}: ${payload.code ?? 'UNKNOWN'}`,
        );
      }
    } catch (error) {
      this.handleProtocolError(conn, error);
    }
  }

  private handleDeviceState(conn: DeviceConn, envelope: Envelope): void {
    if (!conn.paired) return;
    try {
      const payload = assertStatePayload(envelope.payload);
      conn.lastSeen = this.now();
      if (payload.activity) conn.activity = payload.activity;
      const text = serializeEnvelope('STATE', payload as unknown as Record<string, unknown>);
      for (const client of this.clients) {
        if (client.deviceId === conn.deviceId && client.epoch === conn.epoch) {
          this.send(client.ws, text);
        }
      }
    } catch (error) {
      this.handleProtocolError(conn, error);
    }
  }

  private handleDeviceHeartbeat(conn: DeviceConn, envelope: Envelope): void {
    if (!conn.paired) return;
    try {
      assertHeartbeatPayload(envelope.payload);
      conn.lastSeen = this.now();
      this.send(
        conn.ws,
        serializeEnvelope('HEARTBEAT_ACK', { ts: this.now() }),
      );
    } catch (error) {
      this.handleProtocolError(conn, error);
    }
  }

  private handleDeviceError(conn: DeviceConn, envelope: Envelope): void {
    try {
      const payload = assertErrorPayload(envelope.payload);
      this.logger.warn(`[relay] device error ${payload.code}: ${payload.message}`);
      for (const client of this.clients) {
        if (client.deviceId === conn.deviceId && client.epoch === conn.epoch) {
          this.send(
            client.ws,
            serializeEnvelope('ERROR', payload as unknown as Record<string, unknown>),
          );
        }
      }
    } catch (error) {
      this.handleProtocolError(conn, error);
    }
  }

  private removeDevice(conn: DeviceConn): void {
    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }
    this.deviceSockets.delete(conn);
    if (!conn.deviceId) return;

    const code = this.pendingByDevice.get(conn.deviceId);
    if (code) {
      const pending = this.pendingByCode.get(code);
      if (pending?.conn === conn) this.removePending(code);
    }

    if (this.devices.get(conn.deviceId) === conn) {
      const epoch = conn.epoch;
      this.devices.delete(conn.deviceId);
      this.sendDeviceStatus(conn.deviceId, false, epoch);
      this.failPending(conn.deviceId, 'DEVICE_OFFLINE', 'The D6 went offline');
      this.logger.log(`[relay] device disconnected: ${shortId(conn.deviceId)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Browser socket
  // ---------------------------------------------------------------------------

  private onClientSocket(ws: WebSocket, claims: TokenClaims, sid: string): void {
    const client: ClientConn = {
      ws,
      deviceId: claims.sub,
      deviceName: claims.name ?? 'D6',
      epoch: claims.epoch,
      sid,
      alive: true,
      limiter: new RateLimiter(240, 10_000),
      pending: new Map(),
    };
    this.clients.add(client);

    ws.on('message', (data) => this.onClientMessage(client, data));
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('close', () => this.removeClient(client));
    ws.on('error', (error) => {
      this.logger.warn('[relay] client socket error:', error.message);
    });

    // The status broadcast doubles as this client's initial DEVICE_STATUS and
    // refreshes the connected-remotes count for everyone else.
    this.sendDeviceStatus(client.deviceId, Boolean(this.devices.get(client.deviceId)));
    this.logger.log(`[relay] browser connected for ${shortId(client.deviceId)}`);
  }

  private onClientMessage(client: ClientConn, data: { toString(): string }): void {
    const now = this.now();
    if (!client.limiter.allow('messages', now)) {
      this.closeSocket(client.ws, 1008, 'Rate limit exceeded');
      return;
    }

    let envelope: Envelope;
    try {
      envelope = parseEnvelope(data.toString());
    } catch (error) {
      if (error instanceof ProtocolError) {
        this.sendError(client.ws, error.code, error.message);
      }
      return;
    }

    switch (envelope.type) {
      case 'COMMAND':
        this.handleClientCommand(client, envelope);
        break;
      case 'HEARTBEAT':
        try {
          assertHeartbeatPayload(envelope.payload);
          this.send(client.ws, serializeEnvelope('HEARTBEAT_ACK', { ts: this.now() }));
        } catch (error) {
          if (error instanceof ProtocolError) {
            this.sendError(client.ws, error.code, error.message);
          }
        }
        break;
      default:
        this.sendError(client.ws, 'UNEXPECTED_TYPE', `Browser cannot send ${envelope.type}`);
        this.closeSocket(client.ws, 1008, 'Unexpected message type');
        break;
    }
  }

  private handleClientCommand(client: ClientConn, envelope: Envelope): void {
    if (!envelope.id) {
      this.sendError(client.ws, 'BAD_ENVELOPE', 'COMMAND requires an id');
      return;
    }
    if (client.pending.has(envelope.id)) {
      this.sendCommandResult(
        client,
        envelope.id,
        false,
        'DUPLICATE_ID',
        'A command with this id is already in flight',
      );
      return;
    }

    let command: ReturnType<typeof assertCommandPayload>;
    try {
      command = assertCommandPayload(envelope.payload);
    } catch (error) {
      if (error instanceof ProtocolError) {
        this.sendCommandResult(client, envelope.id, false, error.code, error.message);
      }
      return;
    }

    const device = this.devices.get(client.deviceId);
    if (!device || device.epoch !== client.epoch) {
      this.sendCommandResult(
        client,
        envelope.id,
        false,
        'DEVICE_OFFLINE',
        'The D6 is not connected to the relay',
      );
      return;
    }

    const forwarded: Record<string, unknown> = { action: command.action };
    if (command.payload && Object.keys(command.payload).length > 0) {
      forwarded.payload = command.payload;
    }
    const accepted = this.send(
      device.ws,
      serializeEnvelope('COMMAND', forwarded, envelope.id),
    );
    if (!accepted) {
      this.sendCommandResult(
        client,
        envelope.id,
        false,
        'DEVICE_OFFLINE',
        'The D6 connection is closing',
      );
      return;
    }

    const timer = setTimeout(() => {
      client.pending.delete(envelope.id!);
      this.sendCommandResult(
        client,
        envelope.id!,
        false,
        'TIMEOUT',
        'The D6 did not respond in time',
      );
    }, COMMAND_TIMEOUT_MS);
    timer.unref();
    client.pending.set(envelope.id, { timer, action: command.action });
  }

  private removeClient(client: ClientConn): void {
    for (const pending of client.pending.values()) clearTimeout(pending.timer);
    client.pending.clear();
    this.clients.delete(client);
    // Refresh the connected-remotes count for the remaining browsers.
    if (!this.closed) {
      this.sendDeviceStatus(
        client.deviceId,
        Boolean(this.devices.get(client.deviceId)),
        client.epoch,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Pairing HTTP endpoint
  // ---------------------------------------------------------------------------

  private async handlePair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!this.originAllowed(req)) {
        this.sendJson(res, 403, {
          error: { code: 'ORIGIN_DENIED', message: 'Origin is not allowed' },
        });
        return;
      }

      const now = this.now();
      const ip = this.clientIp(req);
      if (
        !this.globalPairingLimiter.allow('global', now) ||
        !this.pairingLimiter.allow(ip, now)
      ) {
        this.sendJson(res, 429, {
          error: { code: 'RATE_LIMITED', message: 'Too many pairing attempts' },
        });
        return;
      }

      let body: unknown;
      try {
        body = await this.readJsonBody(req);
      } catch (error) {
        if (error instanceof HttpError) {
          this.sendJson(res, error.status, {
            error: { code: error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_JSON', message: error.message },
          });
          return;
        }
        throw error;
      }

      if (!isRecord(body) || typeof body.code !== 'string') {
        this.sendJson(res, 400, {
          error: { code: 'BAD_REQUEST', message: 'Body must be {"code":"123456"}' },
        });
        return;
      }
      const code = body.code.trim();
      if (!/^\d{6}$/.test(code)) {
        this.sendJson(res, 400, {
          error: { code: 'BAD_CODE', message: 'Pairing code must be 6 digits' },
        });
        return;
      }

      const pending = this.pendingByCode.get(code);
      if (!pending) {
        this.sendJson(res, 404, {
          error: { code: 'PAIR_NOT_FOUND', message: 'No device is waiting with that code' },
        });
        return;
      }
      if (pending.expiresAt <= now) {
        this.removePending(code);
        this.sendJson(res, 410, {
          error: { code: 'PAIR_EXPIRED', message: 'Pairing code expired' },
        });
        return;
      }
      if (pending.conn.ws.readyState !== WebSocket.OPEN) {
        this.removePending(code);
        this.sendJson(res, 410, {
          error: { code: 'DEVICE_OFFLINE', message: 'The D6 disconnected before pairing' },
        });
        return;
      }

      const iat = Math.floor(now / 1000);
      const registered = this.devices.get(pending.deviceId);

      if (registered && registered.epoch) {
        // Additional browser joining an already-paired device: keep the
        // current epoch so the existing browsers stay paired, cap the number
        // of paired sessions, and hand the newcomer its own session id.
        const epoch = registered.epoch;
        if (this.countSessions(pending.deviceId, epoch) >= MAX_CLIENT_SESSIONS) {
          this.sendJson(res, 409, {
            error: {
              code: 'TOO_MANY_CLIENTS',
              message: `This TV already has ${MAX_CLIENT_SESSIONS} paired browsers. Ask one of them to log out, or reset pairing on the TV.`,
            },
          });
          return;
        }

        const sid = randomBytes(8).toString('hex');
        const deviceToken = this.tokens.sign({
          sub: pending.deviceId,
          kind: 'device',
          epoch,
          iat,
          exp: iat + DEVICE_TOKEN_TTL_SECONDS,
        });
        const clientToken = this.tokens.sign({
          sub: pending.deviceId,
          kind: 'client',
          epoch,
          name: pending.deviceName,
          sid,
          iat,
          exp: iat + CLIENT_TOKEN_TTL_SECONDS,
        });

        this.removePending(code);
        this.registerSession(pending.deviceId, sid, epoch);
        this.send(
          registered.ws,
          serializeEnvelope('PAIRED', {
            deviceToken,
            expiresAt: (iat + DEVICE_TOKEN_TTL_SECONDS) * 1000,
          }),
        );
        this.sendDeviceStatus(pending.deviceId, true);

        this.setClientCookie(res, clientToken, this.isSecureRequest(req));
        this.sendJson(res, 200, {
          device: { deviceId: pending.deviceId, deviceName: pending.deviceName },
          expiresAt: (iat + CLIENT_TOKEN_TTL_SECONDS) * 1000,
          clients: this.clientSessionsPayload(pending.deviceId),
        });
        this.logger.log(
          `[relay] additional browser paired with ${pending.deviceName} (${shortId(pending.deviceId)})`,
        );
        return;
      }

      const epoch = randomBytes(8).toString('hex');
      const freshSid = randomBytes(8).toString('hex');
      const deviceToken = this.tokens.sign({
        sub: pending.deviceId,
        kind: 'device',
        epoch,
        iat,
        exp: iat + DEVICE_TOKEN_TTL_SECONDS,
      });
      const clientToken = this.tokens.sign({
        sub: pending.deviceId,
        kind: 'client',
        epoch,
        name: pending.deviceName,
        sid: freshSid,
        iat,
        exp: iat + CLIENT_TOKEN_TTL_SECONDS,
      });

      const conn = pending.conn;
      conn.paired = true;
      conn.epoch = epoch;
      conn.deviceName = pending.deviceName;
      conn.appVersion = pending.appVersion;
      this.devices.set(conn.deviceId, conn);
      this.removePending(code);
      // A fresh pairing rotates the epoch: every previously paired browser
      // session for this device is invalidated.
      this.sessions.delete(conn.deviceId);
      this.registerSession(conn.deviceId, freshSid, epoch);

      this.send(
        conn.ws,
        serializeEnvelope('PAIRED', {
          deviceToken,
          expiresAt: (iat + DEVICE_TOKEN_TTL_SECONDS) * 1000,
        }),
      );
      this.closeStaleClients(conn.deviceId, epoch);
      this.sendDeviceStatus(conn.deviceId, true);

      this.setClientCookie(res, clientToken, this.isSecureRequest(req));
      this.sendJson(res, 200, {
        device: { deviceId: conn.deviceId, deviceName: conn.deviceName },
        expiresAt: (iat + CLIENT_TOKEN_TTL_SECONDS) * 1000,
        clients: this.clientSessionsPayload(conn.deviceId),
      });
      this.logger.log(
        `[relay] paired browser with ${conn.deviceName} (${shortId(conn.deviceId)})`,
      );
    } catch (error) {
      this.logger.error('[relay] pairing failed:', error);
      if (!res.headersSent) {
        this.sendJson(res, 500, {
          error: { code: 'INTERNAL_ERROR', message: 'Pairing failed' },
        });
      }
    }
  }

  private handleSession(req: IncomingMessage, res: ServerResponse): void {
    const token = this.readCookie(req, COOKIE_NAME);
    const claims = token ? this.tokens.verify(token, 'client', this.now()) : null;
    if (!claims) {
      this.clearCookie(res);
      this.sendJson(res, 200, { paired: false });
      return;
    }

    const device = this.devices.get(claims.sub);
    if (device && device.epoch !== claims.epoch) {
      this.clearCookie(res);
      this.sendJson(res, 200, { paired: false, reason: 'PAIRING_EXPIRED' });
      return;
    }

    this.sendJson(res, 200, {
      paired: true,
      device: {
        deviceId: claims.sub,
        deviceName: device?.deviceName ?? claims.name ?? 'D6',
        online: Boolean(device),
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private sendDeviceStatus(deviceId: string, online: boolean, epoch?: string): void {
    const device = this.devices.get(deviceId);
    const effectiveEpoch = epoch ?? device?.epoch;
    const clients = this.clientSessionsPayload(deviceId);
    for (const client of this.clients) {
      if (client.deviceId !== deviceId) continue;
      if (effectiveEpoch && client.epoch !== effectiveEpoch) continue;
      const payload: DeviceStatusPayload = {
        online,
        deviceId,
        deviceName: device?.deviceName ?? client.deviceName,
        lastSeen: device?.lastSeen ?? null,
        appVersion: online ? (device?.appVersion ?? null) : null,
        screenOn: online ? (device?.activity?.screenOn ?? null) : null,
        clients,
      };
      this.send(
        client.ws,
        serializeEnvelope('DEVICE_STATUS', payload as unknown as Record<string, unknown>),
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Browser session slots (multi-remote support)
  // ---------------------------------------------------------------------------

  private registerSession(deviceId: string, sid: string, epoch: string): void {
    let sessions = this.sessions.get(deviceId);
    if (!sessions) {
      sessions = new Map();
      this.sessions.set(deviceId, sessions);
    }
    sessions.set(sid, { sid, epoch, pairedAt: this.now() });
  }

  private countSessions(deviceId: string, epoch: string): number {
    const sessions = this.sessions.get(deviceId);
    if (!sessions) return 0;
    let count = 0;
    for (const session of sessions.values()) {
      if (session.epoch === epoch) count += 1;
    }
    return count;
  }

  private clientSessionsPayload(deviceId: string) {
    const device = this.devices.get(deviceId);
    const epoch = device?.epoch;
    return {
      paired: epoch ? this.countSessions(deviceId, epoch) : 0,
      connected: this.connectedClientCount(deviceId),
      max: MAX_CLIENT_SESSIONS,
    };
  }

  private connectedClientCount(deviceId: string): number {
    let count = 0;
    for (const client of this.clients) {
      if (client.deviceId === deviceId) count += 1;
    }
    return count;
  }

  private countAllSessions(): number {
    let count = 0;
    for (const sessions of this.sessions.values()) count += sessions.size;
    return count;
  }

  /** Frees a browser's session slot and kicks its sockets (all tabs). */
  private releaseSession(deviceId: string, sid: string): void {
    this.sessions.get(deviceId)?.delete(sid);
    for (const client of this.clients) {
      if (client.deviceId === deviceId && client.sid === sid) {
        this.closeSocket(client.ws, 1008, 'Session removed');
      }
    }
  }

  private handleLogout(req: IncomingMessage, res: ServerResponse): void {
    const token = this.readCookie(req, COOKIE_NAME);
    const claims = token ? this.tokens.verify(token, 'client', this.now()) : null;
    if (claims) {
      // Free the slot this browser occupies so another one can pair.
      this.releaseSession(claims.sub, claims.sid ?? legacySid(token ?? ''));
      // The browser usually closes its socket before POSTing here, so the
      // disconnect broadcast already went out with the old count — refresh
      // the paired-remotes count for everyone still connected.
      this.sendDeviceStatus(claims.sub, Boolean(this.devices.get(claims.sub)));
      this.logger.log(`[relay] browser logged out for ${shortId(claims.sub)}`);
    }
    this.clearCookie(res);
    this.sendJson(res, 200, { ok: true });
  }

  private closeStaleClients(deviceId: string, epoch: string): void {
    for (const client of this.clients) {
      if (client.deviceId === deviceId && client.epoch !== epoch) {
        this.closeSocket(client.ws, 1008, 'Pairing expired');
      }
    }
  }

  private failPending(deviceId: string, code: string, message: string): void {
    for (const client of this.clients) {
      if (client.deviceId !== deviceId) continue;
      for (const [id, pending] of client.pending) {
        clearTimeout(pending.timer);
        this.sendCommandResult(client, id, false, code, message);
      }
      client.pending.clear();
    }
  }

  private sendCommandResult(
    client: ClientConn,
    id: string,
    success: boolean,
    code: string,
    message: string,
  ): void {
    this.send(
      client.ws,
      serializeEnvelope('COMMAND_RESULT', { success, code, message }, id),
    );
  }

  private handleProtocolError(conn: DeviceConn, error: unknown): void {
    const code = error instanceof ProtocolError ? error.code : 'BAD_MESSAGE';
    const message = error instanceof Error ? error.message : 'Invalid message';
    conn.badMessages += 1;
    this.sendError(conn.ws, code, message);
    if (conn.badMessages >= 3) {
      this.closeSocket(conn.ws, 1008, 'Too many invalid messages');
    }
  }

  private sendError(ws: WebSocket, code: string, message: string, fatal = false): void {
    const payload: Record<string, unknown> = { code, message };
    if (fatal) payload.fatal = true;
    this.send(ws, serializeEnvelope('ERROR', payload));
  }

  private send(ws: WebSocket, text: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(text);
      return true;
    } catch {
      return false;
    }
  }

  private closeSocket(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Socket already closed.
    }
  }

  private pingAll(): void {
    for (const conn of this.deviceSockets) {
      if (!conn.alive) {
        conn.ws.terminate();
        continue;
      }
      conn.alive = false;
      try {
        conn.ws.ping();
      } catch {
        conn.ws.terminate();
      }
    }
    for (const client of this.clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      try {
        client.ws.ping();
      } catch {
        client.ws.terminate();
      }
    }
  }

  private sweep(): void {
    const now = this.now();
    for (const [code, pending] of this.pendingByCode) {
      if (pending.expiresAt <= now) this.removePending(code);
    }
  }

  private removePending(code: string): void {
    const pending = this.pendingByCode.get(code);
    if (!pending) return;
    this.pendingByCode.delete(code);
    if (this.pendingByDevice.get(pending.deviceId) === code) {
      this.pendingByDevice.delete(pending.deviceId);
    }
  }

  private originAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin || !this.enforceOrigin) return true;
    if (this.publicOrigin && origin === this.publicOrigin) return true;

    const host = req.headers.host;
    if (host) {
      if (origin === `http://${host}` || origin === `https://${host}`) return true;
    }
    return (
      origin === 'http://localhost:3000' ||
      origin === 'http://127.0.0.1:3000' ||
      origin === 'https://localhost:3000'
    );
  }

  private isSecureRequest(req: IncomingMessage): boolean {
    if (this.publicOrigin?.startsWith('https://')) return true;
    const forwarded = req.headers['x-forwarded-proto'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.split(',')[0].trim() === 'https') return true;
    return Boolean((req.socket as { encrypted?: boolean }).encrypted);
  }

  private clientIp(req: IncomingMessage): string {
    if (this.trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.split(',')[0].trim();
      }
    }
    return (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
  }

  private setClientCookie(res: ServerResponse, token: string, secure: boolean): void {
    const parts = [
      `${COOKIE_NAME}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${CLIENT_TOKEN_TTL_SECONDS}`,
    ];
    if (secure) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  private clearCookie(res: ServerResponse): void {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
    );
  }

  private readCookie(req: IncomingMessage, name: string): string | null {
    const header = req.headers.cookie;
    if (!header) return null;
    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index < 0) continue;
      if (part.slice(0, index).trim() !== name) continue;
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
    return null;
  }

  private readJsonBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const limit = 4_096;
      const declared = Number(req.headers['content-length'] ?? 0);
      if (Number.isFinite(declared) && declared > limit) {
        reject(new HttpError(413, 'Payload too large'));
        return;
      }

      let size = 0;
      let tooLarge = false;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) {
          tooLarge = true;
          chunks.length = 0;
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooLarge) {
          reject(new HttpError(413, 'Payload too large'));
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new HttpError(400, 'Invalid JSON'));
        }
      });
      req.on('error', (error) => reject(error));
    });
  }

  private methodNotAllowed(res: ServerResponse, allow: string): void {
    res.setHeader('Allow', allow);
    this.sendJson(res, 405, {
      error: { code: 'METHOD_NOT_ALLOWED', message: `Use ${allow}` },
    });
  }

  private sendJson(res: ServerResponse, status: number, body: unknown): void {
    if (res.headersSent) return;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  }

  private rejectUpgrade(socket: Duplex, status: number, text: string): void {
    try {
      socket.write(
        `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
    } finally {
      socket.destroy();
    }
  }
}

export function createRelay(options: RelayOptions): Relay {
  return new Relay(options);
}

function normalizeOrigin(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

function generatePairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function validEpoch(value: string): boolean {
  return /^[a-f0-9]{16}$/.test(value);
}

/**
 * Stable pseudo session id for client tokens minted before multi-browser
 * support (no sid claim): the same token always maps to the same slot.
 */
function legacySid(token: string): string {
  return `legacy-${createHash('sha256').update(token).digest('hex').slice(0, 12)}`;
}

function shortId(value: string): string {
  return value.length > 8 ? `${value.slice(0, 8)}…` : value;
}
