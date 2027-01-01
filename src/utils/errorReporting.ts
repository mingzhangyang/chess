export interface ErrorReport {
  name: string;
  message: string;
  stack?: string;
  page: string;
  build: string;
}

interface ErrorReporterOptions {
  build: string;
  page: () => string;
  send: (report: ErrorReport) => void;
}

const MAX_REPORTS = 5;
// Together below the 8 KB the Worker accepts, even at 3 bytes per character.
const MAX_MESSAGE_LENGTH = 500;
const MAX_STACK_LENGTH = 1_800;

/** A room id is all it takes to join a room, so it must not end up in a log. */
function withoutRoomIds(text: string): string {
  return text.replace(/([?&]room=|\/ws\/)[\w-]+/gi, '$1…');
}

export function createErrorReporter({ build, page, send }: ErrorReporterOptions) {
  const seen = new Set<string>();

  return (name: string, error: unknown): void => {
    const message = withoutRoomIds(String(error)).slice(0, MAX_MESSAGE_LENGTH);
    const key = `${name}\n${message}`;
    if (seen.has(key) || seen.size >= MAX_REPORTS) {
      return;
    }
    seen.add(key);
    const stack = error instanceof Error && error.stack
      ? withoutRoomIds(error.stack).slice(0, MAX_STACK_LENGTH)
      : undefined;
    send({ name, message, ...(stack && { stack }), page: page(), build });
  };
}

const MAX_RECENT = 5;
const MAX_RECENT_LENGTH = 320;
let recent: string[] = [];

/** The last errors on this page, for feedback. Without room ids. */
export function recentErrors(): readonly string[] {
  return recent;
}

let report: ReturnType<typeof createErrorReporter> | null = null;

/** Reports go nowhere until `installErrorReporting` has run. */
export function reportError(name: string, error: unknown): void {
  const line = withoutRoomIds(`${name}: ${String(error)}`).slice(0, MAX_RECENT_LENGTH);
  recent = [...recent.filter((other) => other !== line), line].slice(-MAX_RECENT);
  report?.(name, error);
}

export function installErrorReporting(build: string): void {
  report = createErrorReporter({
    build,
    // The path only: the query can hold a room id.
    page: () => window.location.pathname,
    send: (item) => {
      // `keepalive` lets the report outlive a page that is closing.
      void fetch('/api/client-errors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item),
        keepalive: true,
        credentials: 'omit',
      }).catch(() => undefined);
    },
  });
  window.addEventListener('error', (event) => {
    // Resources that fail to load also fire this event, without an error.
    if (event.error) reportError('uncaught-error', event.error);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportError('unhandled-rejection', event.reason);
  });
}
