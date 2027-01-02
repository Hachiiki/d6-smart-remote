/**
 * D6 Smart Remote wire protocol, version 1.
 *
 * Every WebSocket frame is a JSON envelope:
 *   { "v": 1, "type": "COMMAND", "id": "cmd_123", "payload": { ... } }
 *
 * The protocol is deliberately small and closed: unknown types, actions, or
 * payload fields are rejected instead of silently ignored. That keeps a paired
 * browser from being able to probe undocumented device behaviour.
 */

export const PROTOCOL_VERSION = 1 as const;
export const PAIRING_CODE_LENGTH = 6;
export const COMMAND_TIMEOUT_MS = 8_000;

/** How many browsers may be paired to one device at the same time. */
export const MAX_CLIENT_SESSIONS = 3;

export const DEVICE_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
export const CLIENT_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;

export const ACTIONS = [
  'VOLUME_UP',
  'VOLUME_DOWN',
  'SET_VOLUME',
  'MUTE',
  'UNMUTE',
  'GET_VOLUME',
  'NAV_UP',
  'NAV_DOWN',
  'NAV_LEFT',
  'NAV_RIGHT',
  'NAV_OK',
  'NAV_BACK',
  'NAV_HOME',
  'GET_APPS',
  'LAUNCH_APP',
  'GET_STATE',
  'WAKE',
  'SLEEP',
  'POWER_OFF',
  'SHOW_NOTIFICATION',
  'OPEN_POWER_MENU',
  'GET_MESSAGE_HISTORY',
  'CLEAR_MESSAGE_HISTORY',
] as const;

export type ActionType = (typeof ACTIONS)[number];

export const MESSAGE_TYPES = [
  // device -> relay
  'HELLO',
  'PAIR_REQUEST',
  'COMMAND_RESULT',
  'STATE',
  'HEARTBEAT',
  // relay -> device
  'PAIR_PENDING',
  'PAIRED',
  'WELCOME',
  'COMMAND',
  'HEARTBEAT_ACK',
  'ERROR',
  // relay -> browser
  'DEVICE_STATUS',
] as const;

export type MessageType = (typeof MESSAGE_TYPES)[number];

export interface Envelope<T = Record<string, unknown>> {
  v: number;
  type: MessageType;
  id?: string;
  payload?: T;
}

export interface PairRequestPayload {
  deviceId: string;
  deviceName: string;
  appVersion: string;
  protocolVersion: number;
}

export interface HelloPayload {
  deviceId: string;
  deviceName: string;
  appVersion: string;
  protocolVersion: number;
  deviceToken: string;
}

export interface PairPendingPayload {
  code: string;
  expiresAt: number;
}

export interface PairedPayload {
  deviceToken: string;
  expiresAt: number;
}

export interface WelcomePayload {
  serverTime: number;
}

export interface CommandPayload {
  action: ActionType;
  payload?: Record<string, unknown>;
}

export interface CommandResultPayload {
  success: boolean;
  message: string;
  code?: string;
  data?: Record<string, unknown>;
}

export interface VolumeState {
  level: number;
  max: number;
  percent: number;
  muted: boolean;
}

export interface DeviceInfo {
  model: string;
  manufacturer?: string | null;
  androidVersion: string;
  sdkInt: number;
  appVersion: string;
  protocolVersion: number;
  deviceId: string;
  connectionState: string;
  lastCommunicationAt?: number | null;
  /** When true, TV messages pop up as an on-screen banner (overlay allowed). */
  canDrawOverlays?: boolean | null;
  /**
   * When true, the enabled accessibility service verified that
   * TYPE_ACCESSIBILITY_OVERLAY windows work on this firmware, so messages
   * pop up on screen even without the "Display over other apps" grant.
   */
  accessibilityOverlayAvailable?: boolean | null;
}

export interface StatePayload {
  volume: VolumeState;
  connection: {
    state: string;
    lastCommunicationAt?: number | null;
  };
  timestamp: number;
  /** Present when the device supports activity reporting (app v1.1+). */
  activity?: ActivityState;
}

export interface GetStateData extends StatePayload {
  device: DeviceInfo;
}

export interface AppInfo {
  packageName: string;
  label: string;
  icon?: string;
}

export interface AppsData {
  apps: AppInfo[];
}

/** The app currently in the foreground on the TV, when detectable. */
export interface ForegroundApp {
  packageName: string;
  label?: string | null;
}

/** Screen-power and watch-time counters, reported by the device. */
export interface UsageState {
  /** Local-midnight epoch ms on the device that `onMs`/`restMs` count from. */
  dayStart: number;
  /** Accumulated screen-on time today, in ms. */
  onMs: number;
  /** Accumulated screen-off (rest) time today, in ms. */
  restMs: number;
  /** When the current on/rest session began (epoch ms), or null if unknown. */
  sessionStartedAt: number | null;
}

/** Live activity snapshot: is the TV awake, what is running, how long used. */
export interface ActivityState {
  screenOn: boolean;
  foreground: ForegroundApp | null;
  usage: UsageState;
}

/** Live browser-session counts for a device, sent inside DEVICE_STATUS. */
export interface ClientSessionsPayload {
  /** Paired browser sessions (slots in use, whether connected or not). */
  paired: number;
  /** Browser sockets connected to the relay right now. */
  connected: number;
  /** Maximum paired sessions per device (MAX_CLIENT_SESSIONS). */
  max: number;
}

export interface DeviceStatusPayload {
  online: boolean;
  deviceId: string;
  deviceName?: string;
  lastSeen?: number | null;
  /** Device app version, when connected (e.g. '1.1.0'). */
  appVersion?: string | null;
  /** Latest reported screen state, when known. */
  screenOn?: boolean | null;
  /** Browser session counts for this device (multi-remote support). */
  clients?: ClientSessionsPayload;
}

export interface ErrorPayload {
  code: string;
  message: string;
  fatal?: boolean;
}

export interface HeartbeatPayload {
  ts: number;
}

export interface HeartbeatAckPayload {
  ts: number;
}

export interface TokenClaims {
  sub: string;
  kind: 'device' | 'client';
  epoch: string;
  name?: string;
  /** Browser session id: unique per pairing, used to cap paired browsers. */
  sid?: string;
  iat: number;
  exp: number;
}

export class ProtocolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProtocolError';
    this.code = code;
  }
}

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const PACKAGE_PATTERN = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/;
const ACTION_SET = new Set<string>(ACTIONS);
const MESSAGE_TYPE_SET = new Set<string>(MESSAGE_TYPES);

const NO_PAYLOAD_ACTIONS = new Set<string>([
  'VOLUME_UP',
  'VOLUME_DOWN',
  'MUTE',
  'UNMUTE',
  'GET_VOLUME',
  'NAV_UP',
  'NAV_DOWN',
  'NAV_LEFT',
  'NAV_RIGHT',
  'NAV_OK',
  'NAV_BACK',
  'NAV_HOME',
  'GET_APPS',
  'GET_STATE',
  'WAKE',
  'SLEEP',
  'POWER_OFF',
  'OPEN_POWER_MENU',
  'GET_MESSAGE_HISTORY',
  'CLEAR_MESSAGE_HISTORY',
]);

/** How many message-history entries the device keeps (ring buffer). */
export const MESSAGE_HISTORY_LIMIT = 200;

/** Wire format of one stored message-history entry (newest first). */
export interface MessageHistoryEntry {
  /** Unique id generated on the device when the message was received. */
  id: string;
  title: string;
  message: string;
  /** Who sent it, when known. Today always 'Web remote' (a paired browser). */
  sender: string | null;
  /** Epoch ms when the D6 received the message. */
  receivedAt: number;
  /** Whether the SHOW_NOTIFICATION command succeeded on the device. */
  delivered: boolean;
  /**
   * How the message reached the viewer: 'app_overlay',
   * 'accessibility_overlay' or 'notification'. Null when delivery failed.
   */
  deliveryMethod: string | null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value);
}

function assertOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new ProtocolError('BAD_PAYLOAD', `Unexpected field "${key}" in ${context}`);
    }
  }
}

function requireString(
  value: unknown,
  field: string,
  min: number,
  max: number,
): string {
  if (typeof value !== 'string') {
    throw new ProtocolError('BAD_PAYLOAD', `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new ProtocolError('BAD_PAYLOAD', `${field} must be ${min}-${max} characters`);
  }
  // Reject control characters, including newlines, in identifiers and labels.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: protocol validation
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new ProtocolError('BAD_PAYLOAD', `${field} contains control characters`);
  }
  return trimmed;
}

export function isKnownAction(value: unknown): value is ActionType {
  return typeof value === 'string' && ACTION_SET.has(value);
}

export function parseEnvelope(raw: string): Envelope {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ProtocolError('BAD_JSON', 'Message is not valid JSON');
  }

  if (!isRecord(value)) {
    throw new ProtocolError('BAD_ENVELOPE', 'Envelope must be a JSON object');
  }
  if (value.v !== PROTOCOL_VERSION) {
    throw new ProtocolError(
      'UNSUPPORTED_VERSION',
      `Unsupported protocol version ${String(value.v)}; expected ${PROTOCOL_VERSION}`,
    );
  }
  if (typeof value.type !== 'string' || !MESSAGE_TYPE_SET.has(value.type)) {
    throw new ProtocolError('UNKNOWN_TYPE', 'Unknown message type');
  }
  if (value.id !== undefined) {
    if (typeof value.id !== 'string' || !ID_PATTERN.test(value.id)) {
      throw new ProtocolError('BAD_ENVELOPE', 'Invalid message id');
    }
  }
  if (value.payload !== undefined && !isRecord(value.payload)) {
    throw new ProtocolError('BAD_ENVELOPE', 'payload must be a JSON object');
  }

  return {
    v: PROTOCOL_VERSION,
    type: value.type as MessageType,
    id: value.id as string | undefined,
    payload: value.payload as Record<string, unknown> | undefined,
  };
}

export function serializeEnvelope(
  type: MessageType,
  payload?: Record<string, unknown>,
  id?: string,
): string {
  const envelope: Envelope = { v: PROTOCOL_VERSION, type };
  if (id !== undefined) envelope.id = id;
  if (payload !== undefined) envelope.payload = payload;
  return JSON.stringify(envelope);
}

export function assertPairRequestPayload(payload: unknown): PairRequestPayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'PAIR_REQUEST payload must be an object');
  }
  assertOnlyKeys(
    payload,
    ['deviceId', 'deviceName', 'appVersion', 'protocolVersion'],
    'PAIR_REQUEST',
  );
  const deviceId = requireString(payload.deviceId, 'deviceId', 8, 64);
  if (!DEVICE_ID_PATTERN.test(deviceId)) {
    throw new ProtocolError('BAD_PAYLOAD', 'deviceId has an invalid format');
  }
  if (payload.protocolVersion !== PROTOCOL_VERSION) {
    throw new ProtocolError('UNSUPPORTED_VERSION', 'Unsupported protocolVersion');
  }
  return {
    deviceId,
    deviceName: requireString(payload.deviceName, 'deviceName', 1, 64),
    appVersion: requireString(payload.appVersion, 'appVersion', 1, 32),
    protocolVersion: PROTOCOL_VERSION,
  };
}

export function assertHelloPayload(payload: unknown): HelloPayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'HELLO payload must be an object');
  }
  assertOnlyKeys(
    payload,
    ['deviceId', 'deviceName', 'appVersion', 'protocolVersion', 'deviceToken'],
    'HELLO',
  );
  const deviceId = requireString(payload.deviceId, 'deviceId', 8, 64);
  if (!DEVICE_ID_PATTERN.test(deviceId)) {
    throw new ProtocolError('BAD_PAYLOAD', 'deviceId has an invalid format');
  }
  if (payload.protocolVersion !== PROTOCOL_VERSION) {
    throw new ProtocolError('UNSUPPORTED_VERSION', 'Unsupported protocolVersion');
  }
  return {
    deviceId,
    deviceName: requireString(payload.deviceName, 'deviceName', 1, 64),
    appVersion: requireString(payload.appVersion, 'appVersion', 1, 32),
    protocolVersion: PROTOCOL_VERSION,
    deviceToken: requireString(payload.deviceToken, 'deviceToken', 1, 4096),
  };
}

export function assertCommandPayload(payload: unknown): CommandPayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'COMMAND payload must be an object');
  }
  assertOnlyKeys(payload, ['action', 'payload'], 'COMMAND');
  if (!isKnownAction(payload.action)) {
    throw new ProtocolError('UNKNOWN_ACTION', 'Unknown action');
  }
  const action = payload.action;
  let commandPayload: Record<string, unknown> | undefined;
  if (payload.payload !== undefined) {
    if (!isRecord(payload.payload)) {
      throw new ProtocolError('BAD_PAYLOAD', 'command payload must be an object');
    }
    commandPayload = validateActionPayload(action, payload.payload);
  } else if (!NO_PAYLOAD_ACTIONS.has(action)) {
    throw new ProtocolError('BAD_PAYLOAD', `${action} requires a payload`);
  }

  return { action, payload: commandPayload };
}

/**
 * Validates and normalises a command action and its payload. The relay calls
 * this before forwarding a browser command; the web client can call it to fail
 * fast without a network round trip.
 */
export function validateActionPayload(
  action: ActionType,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (NO_PAYLOAD_ACTIONS.has(action)) {
    if (Object.keys(payload).length > 0) {
      throw new ProtocolError('BAD_PAYLOAD', `${action} does not accept a payload`);
    }
    return {};
  }

  switch (action) {
    case 'SET_VOLUME': {
      assertOnlyKeys(payload, ['percent'], action);
      if (!isFiniteInteger(payload.percent)) {
        throw new ProtocolError('BAD_PAYLOAD', 'percent must be an integer');
      }
      const percent = payload.percent as number;
      if (percent < 0 || percent > 100) {
        throw new ProtocolError('BAD_PAYLOAD', 'percent must be between 0 and 100');
      }
      return { percent };
    }
    case 'LAUNCH_APP': {
      assertOnlyKeys(payload, ['packageName'], action);
      const packageName = requireString(payload.packageName, 'packageName', 1, 255);
      if (!PACKAGE_PATTERN.test(packageName)) {
        throw new ProtocolError('BAD_PAYLOAD', 'packageName has an invalid format');
      }
      return { packageName };
    }
    case 'SHOW_NOTIFICATION': {
      assertOnlyKeys(payload, ['title', 'message'], action);
      const title = requireString(payload.title, 'title', 1, 80);
      const message = requireString(payload.message, 'message', 1, 200);
      return { title, message };
    }
    default:
      throw new ProtocolError('UNKNOWN_ACTION', `Unknown action ${action}`);
  }
}

export function assertCommandResultPayload(payload: unknown): CommandResultPayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'COMMAND_RESULT payload must be an object');
  }
  assertOnlyKeys(payload, ['success', 'message', 'code', 'data'], 'COMMAND_RESULT');
  if (typeof payload.success !== 'boolean') {
    throw new ProtocolError('BAD_PAYLOAD', 'success must be a boolean');
  }
  const message = requireString(payload.message, 'message', 1, 500);
  const result: CommandResultPayload = { success: payload.success, message };
  if (payload.code !== undefined) {
    result.code = requireString(payload.code, 'code', 1, 64);
  }
  if (payload.data !== undefined) {
    if (!isRecord(payload.data)) {
      throw new ProtocolError('BAD_PAYLOAD', 'data must be an object');
    }
    result.data = payload.data;
  }
  return result;
}

function assertVolume(value: unknown): VolumeState {
  if (!isRecord(value)) {
    throw new ProtocolError('BAD_PAYLOAD', 'volume must be an object');
  }
  assertOnlyKeys(value, ['level', 'max', 'percent', 'muted'], 'volume');
  if (
    !isFiniteInteger(value.level) ||
    !isFiniteInteger(value.max) ||
    !isFiniteInteger(value.percent) ||
    typeof value.muted !== 'boolean'
  ) {
    throw new ProtocolError('BAD_PAYLOAD', 'volume has invalid fields');
  }
  const volume = value as unknown as VolumeState;
  if (volume.level < 0 || volume.max < 0 || volume.percent < 0 || volume.percent > 100) {
    throw new ProtocolError('BAD_PAYLOAD', 'volume values are out of range');
  }
  return volume;
}

function assertUsage(value: unknown): UsageState {
  if (!isRecord(value)) {
    throw new ProtocolError('BAD_PAYLOAD', 'usage must be an object');
  }
  assertOnlyKeys(value, ['dayStart', 'onMs', 'restMs', 'sessionStartedAt'], 'usage');
  if (
    !isFiniteInteger(value.dayStart) ||
    !isFiniteInteger(value.onMs) ||
    !isFiniteInteger(value.restMs)
  ) {
    throw new ProtocolError('BAD_PAYLOAD', 'usage counters must be integers');
  }
  if (value.dayStart < 0 || value.onMs < 0 || value.restMs < 0) {
    throw new ProtocolError('BAD_PAYLOAD', 'usage counters are negative');
  }
  if (
    value.sessionStartedAt !== undefined &&
    value.sessionStartedAt !== null &&
    !isFiniteInteger(value.sessionStartedAt)
  ) {
    throw new ProtocolError('BAD_PAYLOAD', 'sessionStartedAt must be an integer');
  }
  return {
    dayStart: value.dayStart,
    onMs: value.onMs,
    restMs: value.restMs,
    sessionStartedAt:
      value.sessionStartedAt === undefined || value.sessionStartedAt === null
        ? null
        : (value.sessionStartedAt as number),
  };
}

export function assertActivityState(value: unknown): ActivityState {
  if (!isRecord(value)) {
    throw new ProtocolError('BAD_PAYLOAD', 'activity must be an object');
  }
  assertOnlyKeys(value, ['screenOn', 'foreground', 'usage'], 'activity');
  if (typeof value.screenOn !== 'boolean') {
    throw new ProtocolError('BAD_PAYLOAD', 'screenOn must be a boolean');
  }
  let foreground: ForegroundApp | null = null;
  if (value.foreground !== undefined && value.foreground !== null) {
    if (!isRecord(value.foreground)) {
      throw new ProtocolError('BAD_PAYLOAD', 'foreground must be an object');
    }
    assertOnlyKeys(value.foreground, ['packageName', 'label'], 'foreground');
    const packageName = requireString(value.foreground.packageName, 'packageName', 1, 255);
    if (!PACKAGE_PATTERN.test(packageName)) {
      throw new ProtocolError('BAD_PAYLOAD', 'foreground.packageName has an invalid format');
    }
    foreground = { packageName };
    if (value.foreground.label !== undefined && value.foreground.label !== null) {
      foreground.label = requireString(value.foreground.label, 'foreground.label', 1, 80);
    }
  }
  return {
    screenOn: value.screenOn,
    foreground,
    usage: assertUsage(value.usage),
  };
}

export function assertStatePayload(payload: unknown): StatePayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'STATE payload must be an object');
  }
  assertOnlyKeys(payload, ['volume', 'connection', 'timestamp', 'activity'], 'STATE');
  if (!isRecord(payload.connection)) {
    throw new ProtocolError('BAD_PAYLOAD', 'connection must be an object');
  }
  assertOnlyKeys(payload.connection, ['state', 'lastCommunicationAt'], 'connection');
  if (!isFiniteInteger(payload.timestamp)) {
    throw new ProtocolError('BAD_PAYLOAD', 'timestamp must be an integer');
  }
  const lastCommunicationAt = payload.connection.lastCommunicationAt;
  if (
    lastCommunicationAt !== undefined &&
    lastCommunicationAt !== null &&
    !isFiniteInteger(lastCommunicationAt)
  ) {
    throw new ProtocolError('BAD_PAYLOAD', 'lastCommunicationAt must be an integer');
  }
  const state: StatePayload = {
    volume: assertVolume(payload.volume),
    connection: {
      state: requireString(payload.connection.state, 'connection.state', 1, 64),
      lastCommunicationAt:
        lastCommunicationAt === undefined || lastCommunicationAt === null
          ? null
          : (lastCommunicationAt as number),
    },
    timestamp: payload.timestamp as number,
  };
  if (payload.activity !== undefined && payload.activity !== null) {
    state.activity = assertActivityState(payload.activity);
  }
  return state;
}

export function assertHeartbeatPayload(payload: unknown): HeartbeatPayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'HEARTBEAT payload must be an object');
  }
  assertOnlyKeys(payload, ['ts'], 'HEARTBEAT');
  if (!isFiniteInteger(payload.ts)) {
    throw new ProtocolError('BAD_PAYLOAD', 'ts must be an integer');
  }
  return { ts: payload.ts as number };
}

export function assertErrorPayload(payload: unknown): ErrorPayload {
  if (!isRecord(payload)) {
    throw new ProtocolError('BAD_PAYLOAD', 'ERROR payload must be an object');
  }
  assertOnlyKeys(payload, ['code', 'message', 'fatal'], 'ERROR');
  const result: ErrorPayload = {
    code: requireString(payload.code, 'code', 1, 64),
    message: requireString(payload.message, 'message', 1, 500),
  };
  if (payload.fatal !== undefined) {
    if (typeof payload.fatal !== 'boolean') {
      throw new ProtocolError('BAD_PAYLOAD', 'fatal must be a boolean');
    }
    result.fatal = payload.fatal;
  }
  return result;
}
