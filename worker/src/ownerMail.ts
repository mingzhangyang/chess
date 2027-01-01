import { isObjectRecord } from '../../shared/realtimeProtocol';
import type { Env } from './types';

/** An address in the owner's own domain, which has to have Cloudflare Email Routing or Email Sending. */
const MAIL_FROM = 'chess@orangely.xyz';

/** Writes to the site's owner. Does nothing without an address or the mail binding, and never fails. */
export async function mailOwner(env: Env, to: string | undefined, mail: { subject: string; text: string; html?: string }): Promise<void> {
  if (!env.EMAIL || !to) {
    return;
  }
  try {
    await env.EMAIL.send({ from: MAIL_FROM, to, ...mail });
  } catch (error) {
    // Only the code, such as E_RECIPIENT_NOT_ALLOWED. The message can name the address.
    console.error(JSON.stringify({ event: 'owner-mail-failed', subject: mail.subject, code: isObjectRecord(error) ? error.code : undefined }));
  }
}
