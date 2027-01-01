import type { Feedback, StoredFeedback } from '../../shared/feedback';
import { lastPathSegment } from './requestPath';

export const FEEDBACK_TTL_MS = 180 * 24 * 60 * 60 * 1_000;
/** The limit per address does not stop a flood from many of them. */
export const MAX_FEEDBACK_PER_DAY = 200;
const DAY_MS = 24 * 60 * 60 * 1_000;
/** The owner reads the newest. Older ones show up as these are deleted. */
const MAX_LISTED = 500;
const PREFIX = 'feedback:';

const keyOf = (id: string) => `${PREFIX}${id}`;
/** Nine digits of this last until the year 5188, so IDs sort by time. */
const timePart = (time: number) => time.toString(36).padStart(9, '0');
const expiryOf = ({ createdAt }: StoredFeedback) => Date.parse(createdAt) + FEEDBACK_TTL_MS;

/** Keeps what visitors wrote to the owner, for 180 days. There is one for the whole site. */
export class FeedbackDurableObject {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    switch (request.method) {
      case 'POST':
        return this.add(await request.json() as Feedback);
      case 'PATCH':
      case 'DELETE':
        return this.settle(lastPathSegment(new URL(request.url).pathname), request.method === 'DELETE');
      default: {
        const newest = await this.state.storage.list<StoredFeedback>({ prefix: PREFIX, reverse: true, limit: MAX_LISTED });
        return Response.json({ feedback: [...newest.values()] });
      }
    }
  }

  async alarm(): Promise<void> {
    for (;;) {
      const oldest = await this.oldest();
      if (!oldest) {
        return;
      }
      if (expiryOf(oldest) > Date.now()) {
        await this.state.storage.setAlarm(expiryOf(oldest));
        return;
      }
      await this.state.storage.delete(keyOf(oldest.id));
    }
  }

  private async oldest(): Promise<StoredFeedback | undefined> {
    return [...(await this.state.storage.list<StoredFeedback>({ prefix: PREFIX, limit: 1 })).values()][0];
  }

  private async add(feedback: Feedback): Promise<Response> {
    const now = Date.now();
    const today = await this.state.storage.list({ prefix: PREFIX, start: keyOf(timePart(now - DAY_MS + 1)), limit: MAX_FEEDBACK_PER_DAY });
    if (today.size >= MAX_FEEDBACK_PER_DAY) {
      return Response.json({ error: 'too-much-feedback' }, { status: 503 });
    }
    const id = `${timePart(now)}-${crypto.randomUUID().slice(0, 8)}`;
    const stored: StoredFeedback = { id, createdAt: new Date(now).toISOString(), ...feedback };
    await this.state.storage.put(keyOf(id), stored);
    await this.state.storage.setAlarm(expiryOf(await this.oldest() ?? stored));
    return new Response(null, { status: 204 });
  }

  private async settle(id: string, isDeleted: boolean): Promise<Response> {
    const feedback = await this.state.storage.get<StoredFeedback>(keyOf(id));
    if (!feedback) {
      return Response.json({ error: 'not-found' }, { status: 404 });
    }
    if (isDeleted) {
      await this.state.storage.delete(keyOf(id));
    } else {
      await this.state.storage.put<StoredFeedback>(keyOf(id), { ...feedback, handled: true });
    }
    return new Response(null, { status: 204 });
  }
}
