import type { Diagnostics, Feedback, FeedbackKind } from '../../shared/feedback';
import { recentErrors } from './errorReporting';

export const CONTACT_EMAIL = 'contact@orangely.xyz';
const SEND_TIMEOUT_MS = 15_000;
/** Windows opens no link of more than 2048 characters. */
const MAX_MAIL_LINK_LENGTH = 2_000;

/** What goes along with the feedback if the visitor agrees. The address without its query, which can hold a room id. */
export function collectDiagnostics(language: string): Diagnostics {
  return {
    version: __APP_BUILD_ID__,
    page: window.location.pathname,
    browser: navigator.userAgent,
    language,
    screen: describeScreen(window),
    errors: recentErrors().join('\n'),
  };
}

export function describeScreen({ screen, innerWidth, innerHeight, devicePixelRatio }: {
  screen: { width: number; height: number }; innerWidth: number; innerHeight: number; devicePixelRatio: number;
}): string {
  return `${screen.width} × ${screen.height} @${devicePixelRatio}x, window ${innerWidth} × ${innerHeight}`;
}

/** Whether the feedback has arrived. `website` is the trap for bots. */
export async function sendFeedback(feedback: Feedback & { website: string }): Promise<boolean> {
  try {
    const response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(feedback),
      credentials: 'omit',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Opens a mail with the feedback in it, or an empty one if it is too long for a link. */
export function feedbackMailLink({ kind, text, diagnostics }: { kind: FeedbackKind; text: string; diagnostics?: Diagnostics }): string {
  const link = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Cloud Chess Room: ${kind}`)}`;
  const details = Object.entries(diagnostics ?? {}).map(([name, value]) => `${name}: ${value}`);
  const withBody = `${link}&body=${encodeURIComponent([text, '', ...details].join('\n'))}`;
  return withBody.length <= MAX_MAIL_LINK_LENGTH ? withBody : link;
}
