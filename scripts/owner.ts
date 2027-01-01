// Reads the counts and the feedback of the live site. `npm run usage` and `npm run feedback`.
import type { StoredFeedback } from '../shared/feedback';
import { formatUsage, reportedWeek } from '../shared/usageReport';
import { formatFeedback } from './feedbackList';

const SITE = 'https://chess.orangely.xyz';
const HELP = `npm run usage                    the last complete week against the one before
npm run usage -- now             the current week so far
npm run usage -- 2027-01-06      the week of that day
npm run feedback                 what is not handled yet
npm run feedback -- all          everything of the last 180 days
npm run feedback -- done <id>…   marks feedback as handled
npm run feedback -- delete <id>  deletes feedback before its 180 days are over

ADMIN_KEY has to be set, for example in .env.local. CHESS_URL reads another site than ${SITE}.`;

async function callSite(path: string, init: RequestInit = {}): Promise<Response> {
  const { ADMIN_KEY, CHESS_URL = SITE } = process.env;
  if (!ADMIN_KEY) {
    throw new Error(`ADMIN_KEY is not set.\n\n${HELP}`);
  }
  const response = await fetch(new URL(`/api/admin/${path}`, CHESS_URL), { ...init, headers: { Authorization: `Bearer ${ADMIN_KEY}` } });
  if (!response.ok) {
    const hint = { 401: 'ADMIN_KEY is not the one of the site.', 404: 'The site has no ADMIN_KEY yet, or no feedback with this ID.' }[response.status];
    throw new Error(`${response.status} from ${response.url}. ${hint ?? 'Try again later.'}`);
  }
  return response;
}

async function usage(asked: string | undefined): Promise<void> {
  const week = reportedWeek(asked, new Date());
  const { days } = await (await callSite(`usage?from=${week.lastFrom}&to=${week.to}`)).json();
  console.log(formatUsage(days, week));
}

async function feedback(command: string | undefined, ids: string[]): Promise<void> {
  if (command === 'done' || command === 'delete') {
    for (const id of ids) {
      await callSite('feedback', { method: command === 'done' ? 'POST' : 'DELETE', body: JSON.stringify({ id }) });
      console.log(`${id} is ${command === 'done' ? 'marked as handled' : 'deleted'}.`);
    }
    return;
  }
  const { feedback: items } = await (await callSite('feedback')).json() as { feedback: StoredFeedback[] };
  console.log(formatFeedback(items.filter(({ handled }) => command === 'all' || !handled)));
}

const [topic, command, ...rest] = process.argv.slice(2);
try {
  if (topic === 'usage') await usage(command);
  else if (topic === 'feedback' && (rest.length > 0 ? ['done', 'delete'] : [undefined, 'all']).includes(command)) await feedback(command, rest);
  else throw new Error(HELP);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
