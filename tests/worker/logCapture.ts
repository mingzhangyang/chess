/** Collects what the Worker writes with `logEvent` while the test runs. */
export function captureEvents(t: { mock: { method: any } }): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = [];
  t.mock.method(console, 'log', (line: unknown) => { events.push(JSON.parse(String(line))); });
  return events;
}
