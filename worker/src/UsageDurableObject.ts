import { dayOf, type UsageCounter, type UsageTotals } from '../../shared/usage';

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Adds up how often things happen on the site. There is one for the whole site,
 * and all it keeps is a total per counter and day.
 */
export class UsageDurableObject {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST') {
      await this.add(await request.json() as UsageCounter[]);
      return new Response(null, { status: 204 });
    }
    const { searchParams } = new URL(request.url);
    const from = searchParams.get('from') ?? '';
    const to = searchParams.get('to') ?? '';
    if (!DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) {
      return Response.json({ error: 'invalid-range' }, { status: 400 });
    }
    // The end is not included, and no day sorts after "~".
    const stored = await this.state.storage.list<UsageTotals>({ prefix: 'day:', start: `day:${from}`, end: `day:${to}~` });
    return Response.json({ days: Object.fromEntries([...stored].map(([key, totals]) => [key.slice('day:'.length), totals])) });
  }

  private async add(counters: UsageCounter[]): Promise<void> {
    const key = `day:${dayOf(new Date())}`;
    const totals = await this.state.storage.get<UsageTotals>(key) ?? {};
    for (const counter of counters) {
      totals[counter] = (totals[counter] ?? 0) + 1;
    }
    await this.state.storage.put(key, totals);
  }
}
