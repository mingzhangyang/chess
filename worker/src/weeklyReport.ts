import type { StoredFeedback } from '../../shared/feedback';
import type { UsageTotals } from '../../shared/usage';
import { formatUsage, reportedWeek } from '../../shared/usageReport';
import { feedbackObject } from './feedback';
import { mailOwner } from './ownerMail';
import type { Env } from './types';
import { usageObject } from './usage';

/** Mails the owner the last complete week, as `npm run usage` shows it, and how much feedback there is. */
export async function sendWeeklyReport(env: Env, now: Date): Promise<void> {
  if (!env.WEEKLY_REPORT_TO) {
    return;
  }
  const week = reportedWeek(undefined, now);
  const { days } = await (await usageObject(env).fetch(`https://usage/?from=${week.lastFrom}&to=${week.to}`)).json() as { days: Record<string, UsageTotals> };
  const { feedback } = await (await feedbackObject(env).fetch('https://feedback/')).json() as { feedback: StoredFeedback[] };
  const ofWeek = feedback.filter(({ createdAt }) => createdAt.slice(0, 10) >= week.from && createdAt.slice(0, 10) <= week.to);
  const open = feedback.filter(({ handled }) => !handled);
  // Only the numbers: the feedback itself stays in the Worker, so that it is gone after 180 days.
  const text = `${formatUsage(days, week)}\n\nFeedback: ${ofWeek.length} in that week, ${open.length} not handled yet. Read it with: npm run feedback\n`;
  await mailOwner(env, env.WEEKLY_REPORT_TO, {
    subject: `Cloud Chess Room: week of ${week.from}`,
    text,
    // Mail programs show plain text in a font that breaks the columns.
    html: `<pre style="font-family: monospace">${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</pre>`,
  });
}
