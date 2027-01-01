import { DIAGNOSTIC_FIELDS, type StoredFeedback } from '../shared/feedback';
import { COMPUTER_LEVELS, ROOM_GAME_KINDS, dayOf, mondayOf, type UsageCounter, type UsageTotals } from '../shared/usage';

const DAY_MS = 86_400_000;

export interface ReportedWeek {
  from: string;
  to: string;
  lastFrom: string;
  lastTo: string;
  isComplete: boolean;
}

/** The week of a day such as "2027-01-06", the current one for "now", or else the last complete one. In UTC. */
export function reportedWeek(asked: string | undefined, now: Date): ReportedWeek {
  const day = asked === undefined ? new Date(now.getTime() - 7 * DAY_MS) : asked === 'now' ? now : new Date(`${asked}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) {
    throw new Error(`Not a day: "${asked}". Write it like 2027-01-06, or "now" for the current week.`);
  }
  const monday = Date.parse(mondayOf(day));
  const daysAfter = (days: number) => dayOf(new Date(monday + days * DAY_MS));
  return { from: daysAfter(0), to: daysAfter(6), lastFrom: daysAfter(-7), lastTo: daysAfter(-1), isComplete: daysAfter(6) < dayOf(now) };
}

function totalsOf(days: Record<string, UsageTotals>, from: string, to: string): UsageTotals {
  const totals: UsageTotals = {};
  for (const [day, counts] of Object.entries(days)) {
    if (day < from || day > to) continue;
    for (const [counter, count] of Object.entries(counts) as [UsageCounter, number][]) {
      totals[counter] = (totals[counter] ?? 0) + count;
    }
  }
  return totals;
}

type GameKind = (typeof ROOM_GAME_KINDS | typeof COMPUTER_LEVELS)[number];

const LABEL_WIDTH = 42;

/** Sets the two weeks side by side. A label with "*" stands for what browsers report. */
export function formatUsage(days: Record<string, UsageTotals>, week: ReportedWeek): string {
  const weeks = [totalsOf(days, week.from, week.to), totalsOf(days, week.lastFrom, week.lastTo)];
  const sum = (counters: readonly UsageCounter[]) => weeks.map((totals) => counters.reduce((all, counter) => all + (totals[counter] ?? 0), 0));
  const lines: string[] = [];
  const write = (label: string, cells: string[]) => lines.push(`  ${label.padEnd(LABEL_WIDTH)}${cells.join('')}`.trimEnd());

  /** With `whole`, also the share of that. */
  const row = (label: string, counters: readonly UsageCounter[], whole?: readonly UsageCounter[]) => {
    const wholes = whole && sum(whole);
    write(label, sum(counters).map((count, index) => {
      const share = !wholes ? '' : wholes[index] === 0 ? '–' : `${Math.round((100 * count) / wholes[index])}%`;
      return String(count).padStart(6) + share.padStart(6) + '    ';
    }));
  };
  const title = (text: string) => lines.push('', text);
  const part = (text: string) => lines.push(` ${text}`);

  /** The sum, and below it each name that occurred in one of the weeks. */
  const errors = (label: string, group: string) => {
    const counters = [...new Set(weeks.flatMap((totals) => Object.keys(totals)))].filter((counter) => counter.startsWith(group)) as UsageCounter[];
    row(label, counters);
    for (const counter of counters.sort()) row(`  ${counter.slice(group.length)}`, [counter]);
  };

  const agentKinds = ['agent-opponent', 'agent-coach', 'agent-watch'] as const;
  const started = (kinds: readonly GameKind[]) => kinds.map((kind) => `game-started/${kind}` as const);
  const finished = (kinds: readonly GameKind[]) => kinds.map((kind) => `game-finished/${kind}` as const);

  lines.push(`Week of ${week.from} to ${week.to}${week.isComplete ? '' : ', not over yet'}, and the week before. Days in UTC.`);
  write('', ['this week'.padStart(12), '    ', 'before'.padStart(12)]);

  title('1. Where do people get stuck?');
  part('AI agents, as a share of the invites');
  row('invited', ['agent/invited']);
  row('message copied *', ['agent/copied'], ['agent/invited']);
  row('joined', ['agent/joined'], ['agent/invited']);
  row('played ten moves each', ['agent/ten-moves'], ['agent/invited']);
  row('finished the game', finished(agentKinds), ['agent/invited']);
  part('Random opponents');
  row('entered the queue', ['match/entered']);
  row('matched', ['match/matched'], ['match/entered']);
  row('gave up waiting', ['match/cancelled'], ['match/entered']);
  row('closed the page or lost the connection', ['match/dropped'], ['match/entered']);
  part('Games. The others were broken off or still go on');
  for (const [label, kinds] of [
    ['friends', ['friends']], ['random opponent', ['random']], ['AI agent', agentKinds], ['computer *', COMPUTER_LEVELS],
  ] as const) {
    row(`${label}, started`, started(kinds));
    row(`${label}, finished`, finished(kinds), started(kinds));
  }

  title('2. What goes wrong?');
  errors('browser errors', 'client-error/');
  errors('failed calls of AI agents', 'agent-error/');
  row('built-in engine instead of Stockfish *', ['stockfish/fallback']);
  part('Players in the middle of an online game');
  row('left the room', ['connection/left']);
  row('closed the page or lost the connection', ['connection/dropped']);
  row('came back', ['connection/returned']);

  title('3. What is used?');
  part('Games started');
  row('friends', ['game-started/friends']);
  row('random opponent', ['game-started/random']);
  row('AI agent as opponent', ['game-started/agent-opponent']);
  row('AI agent as coach', ['game-started/agent-coach']);
  row('two AI agents', ['game-started/agent-watch']);
  for (const level of COMPUTER_LEVELS) row(`${level === 'rated' ? 'level test' : `computer, ${level}`} *`, [`game-started/${level}`]);
  part('Other features');
  row('video calls', ['feature/video-call']);
  row('famous games, watched *', ['feature/famous-watch']);
  row('famous games, practiced *', ['feature/famous-practice']);
  row('position setup *', ['feature/position-setup']);
  row('2.5D board *', ['feature/tilted-board']);

  title('4. Who comes? Each browser once a week');
  const shares = (group: 'visit' | 'device' | 'language', names: Record<string, UsageCounter>) => {
    for (const [label, counter] of Object.entries(names)) row(`${label} *`, [counter], Object.values(names));
  };
  shares('visit', { new: 'visit/new', returning: 'visit/returning' });
  shares('device', { phone: 'device/phone', 'desktop or tablet': 'device/desktop' });
  shares('language', { English: 'language/en', Chinese: 'language/zh', French: 'language/fr', Spanish: 'language/es', Japanese: 'language/ja' });

  lines.push('', '* Reported by browsers. Those with Global Privacy Control or Do Not Track are missing.');
  return lines.join('\n');
}

export function formatFeedback(items: readonly StoredFeedback[]): string {
  if (items.length === 0) {
    return 'No feedback.';
  }
  return items.map(({ id, createdAt, kind, text, email, diagnostics, handled }) => [
    `${id}  ${createdAt.slice(0, 16).replace('T', ' ')} UTC  ${kind}${handled ? '  handled' : ''}`,
    ...text.split('\n').map((line) => `  ${line}`),
    ...(email ? [`  Answer to: ${email}`] : []),
    ...DIAGNOSTIC_FIELDS.filter((field) => diagnostics?.[field])
      .map((field) => `    ${field}: ${diagnostics![field].replaceAll('\n', '\n      ')}`),
  ].join('\n')).join('\n\n');
}
