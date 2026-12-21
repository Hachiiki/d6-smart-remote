import {
  COMMAND_TIMEOUT_MS,
  parseEnvelope,
  serializeEnvelope,
  type ActionType,
  type CommandResultPayload,
  type DeviceStatusPayload,
  type Envelope,
  type ErrorPayload,
  type StatePayload,
} from '@d6/protocol';

export type RelayState = 'connecting' | 'open' | 'closed';

export interface RemoteConnectionHandlers {
  onOpen: () => void;
  onClose: (event: { code: number; reason: string }) => void;
  onStatus: (payload: DeviceStatusPayload) => void;
  onState: (payload: StatePayload) => void;
  onError: (payload: ErrorPayload) => void;
}

interface PendingCommand {
  resolve: (result: CommandResultPayload) => void;
  reject: (error: Error) => void;
  timer: number;
}

/**
 * Browser-side WebSocket client. It owns reconnection, heartbeats, and the
 * pending-command map. The relay is the only peer; the browser never connects
 * to the TV directly.
 */
export class RemoteConnection {
  private ws: WebSocket | null = null;
  private readonly pending = new Map<string, PendingCommand>();
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private stopped = false;
  private attempt = 0;
  private lastAck = 0;
  private commandCounter = 0;

  constructor(
    private readonly url: string,
    private readonly handlers: RemoteConnectionHandlers,
  ) {}

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect(): void {
    if (this.stopped) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.clearReconnectTimer();

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    socket.onopen = () => {
      this.attempt = 0;
      this.lastAck = Date.now();
      this.startHeartbeat();
      this.handlers.onOpen();
    };
    socket.onmessage = (event: MessageEvent<string>) => {
      if (typeof event.data === 'string') this.onMessage(event.data);
    };
    socket.onerror = () => {
      // The close event follows and drives reconnection.
    };
    socket.onclose = (event: CloseEvent) => {
      this.stopHeartbeat();
      this.rejectPending(new Error('Connection closed'));
      this.handlers.onClose({ code: event.code, reason: event.reason });
      if (event.code === 1008) {
        // Policy rejection (expired pairing): do not retry with a dead cookie.
        this.stopped = true;
        return;
      }
      this.scheduleReconnect();
    };
  }

  close(): void {
    this.stopped = true;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.rejectPending(new Error('Connection closed'));
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client closed');
      } catch {
        // Already closed.
      }
      this.ws = null;
    }
  }

  async command(
    action: ActionType,
    payload: Record<string, unknown> = {},
  ): Promise<CommandResultPayload> {
    if (!this.isOpen) throw new Error('Not connected to the relay');

    const id = this.nextId();
    return new Promise<CommandResultPayload>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The D6 did not respond in time'));
      }, COMMAND_TIMEOUT_MS + 1_500);

      this.pending.set(id, { resolve, reject, timer });
      const sent = this.send(
        serializeEnvelope('COMMAND', { action, payload }, id),
      );
      if (!sent) {
        window.clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('Not connected to the relay'));
      }
    });
  }

  private onMessage(raw: string): void {
    let envelope: Envelope;
    try {
      envelope = parseEnvelope(raw);
    } catch {
      return;
    }

    switch (envelope.type) {
      case 'COMMAND_RESULT': {
        if (!envelope.id) return;
        const pending = this.pending.get(envelope.id);
        if (!pending) return;
        window.clearTimeout(pending.timer);
        this.pending.delete(envelope.id);
        pending.resolve(envelope.payload as unknown as CommandResultPayload);
        break;
      }
      case 'STATE':
        this.handlers.onState(envelope.payload as unknown as StatePayload);
        break;
      case 'DEVICE_STATUS':
        this.handlers.onStatus(envelope.payload as unknown as DeviceStatusPayload);
        break;
      case 'ERROR':
        this.handlers.onError(envelope.payload as unknown as ErrorPayload);
        break;
      case 'HEARTBEAT_ACK':
        this.lastAck = Date.now();
        break;
      default:
        break;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastAck = Date.now();
    this.heartbeatTimer = window.setInterval(() => {
      if (Date.now() - this.lastAck > 45_000) {
        try {
          this.ws?.close(4000, 'Heartbeat timeout');
        } catch {
          // Ignore.
        }
        return;
      }
      this.send(serializeEnvelope('HEARTBEAT', { ts: Date.now() }));
    }, 20_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    const base = Math.min(30_000, 1_000 * 2 ** Math.min(this.attempt, 5));
    const delay = base + Math.random() * 500;
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private send(text: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(text);
      return true;
    } catch {
      return false;
    }
  }

  private nextId(): string {
    this.commandCounter += 1;
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `cmd_${crypto.randomUUID()}`;
    }
    return `cmd_${Date.now()}_${this.commandCounter}`;
  }
}
