import { Bot, Copy } from 'lucide-react';
import { formatAgentCode } from '../../shared/agentCode';
import type { AgentInvitePayload } from '../../shared/realtimeProtocol';
import { useI18n } from '../i18n/I18nContext';

/** The address an agent's MCP client connects to. */
export function agentServerUrl(origin: string): string {
  return `${origin}/mcp`;
}

/** The page that explains to agents how to connect and play. */
export function agentGuideUrl(origin: string): string {
  return `${origin}/agents/`;
}

/** What the player sends to their agent so that it can take its seat. */
export function agentInviteMessage(
  t: (key: string, params?: Record<string, string | number>) => string,
  origin: string,
  roomId: string,
  invite: AgentInvitePayload,
): string {
  return t('agent.message', {
    url: agentServerUrl(origin),
    code: formatAgentCode(roomId, invite.secret),
    guide: agentGuideUrl(origin),
  });
}

interface AgentInvitePanelProps {
  roomId: string;
  invite: AgentInvitePayload | null;
  onRequestInvite: () => void;
  onCopy: (text: string, copied: string, failed: string) => void;
}

/** Lets a player bring their own AI agent to the empty seat. */
export function AgentInvitePanel({ roomId, invite, onRequestInvite, onCopy }: AgentInvitePanelProps) {
  const { t } = useI18n();
  if (!invite) {
    return (
      <button
        type="button"
        onClick={onRequestInvite}
        className="button-neutral flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors"
      >
        <Bot aria-hidden="true" className="h-4 w-4" />
        <span>{t('agent.invite')}</span>
      </button>
    );
  }

  const message = agentInviteMessage(t, window.location.origin, roomId, invite);
  return (
    <section aria-labelledby="agent-invite-title" className="flex w-full flex-col gap-2 rounded-xl border border-[var(--panel-border)] p-3 text-sm">
      <h2 id="agent-invite-title" className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
        <Bot aria-hidden="true" className="h-4 w-4" />
        {t('agent.title')}
      </h2>
      <p className="text-[var(--text-muted)]">{t('agent.steps')}</p>
      <p data-testid="agent-invite-message" className="select-all break-all rounded-lg border border-[var(--panel-border)] p-2 font-mono text-xs text-[var(--text-primary)]">
        {message}
      </p>
      <button
        type="button"
        onClick={() => onCopy(message, t('agent.copied'), t('agent.copyFailed'))}
        className="button-accent flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors"
      >
        <Copy aria-hidden="true" className="h-4 w-4" />
        <span>{t('agent.copy')}</span>
      </button>
      <p className="text-xs text-[var(--text-muted)]">
        {t('agent.oneGame')}{' '}
        <a href="/agents/" target="_blank" rel="noopener" className="underline">{t('agent.guide')}</a>
      </p>
    </section>
  );
}
