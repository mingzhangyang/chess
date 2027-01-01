interface Fetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface DurableObjectId {}

interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): Fetcher;
}

interface DurableObjectListOptions {
  prefix?: string;
  /** Included. */
  start?: string;
  /** Not included. */
  end?: string;
  limit?: number;
  reverse?: boolean;
}

interface DurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
  list<T = unknown>(options?: DurableObjectListOptions): Promise<Map<string, T>>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  deleteAlarm(): Promise<void>;
}

interface DurableObjectState {
  readonly storage: DurableObjectStorage;
  acceptWebSocket(webSocket: WebSocket): void;
  getWebSockets(): WebSocket[];
  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

interface WebSocket {
  /** Starts a socket that the Worker itself opened. */
  accept(): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

interface ResponseInit {
  webSocket?: WebSocket | null;
}

interface Response {
  readonly webSocket?: WebSocket | null;
}

declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
}

declare var WebSocketPair: {
  new (): {
    0: WebSocket;
    1: WebSocket;
  };
};

type ExportedHandler<Env = unknown> = {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>;
  scheduled?(controller: ScheduledController, env: Env, ctx: ExecutionContext): void | Promise<void>;
};

interface ScheduledController {
  /** In milliseconds. */
  readonly scheduledTime: number;
  readonly cron: string;
}

interface SendEmail {
  send(mail: { from: string; to: string; subject: string; text: string; html?: string }): Promise<unknown>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}
