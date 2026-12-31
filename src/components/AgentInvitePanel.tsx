import { Bot, Copy, X } from 'lucide-react';
import { formatAgentCode } from '../../shared/agentCode';
import { AGENT_ROLES, type AgentInvitePayload, type AgentRole } from '../../shared/realtimeProtocol';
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
  return t(invite.role === 'coach' ? 'agent.coachMessage' : 'agent.message', {
    url: agentServerUrl(origin),
    code: formatAgentCode(roomId, invite.secret),
    guide: agentGuideUrl(origin),
  });
}

interface AgentInvitePanelProps {
  roomId: string;
  invite: AgentInvitePayload | null;
  /** The seat waits for an agent, also when the code is not at hand, as after a reload. */
  isSeatReserved: boolean;
  onRequestInvite: () => void;
  onChooseRole: (role: AgentRole) => void;
  onCancelInvite: () => void;
  onCopy: (text: string, copied: string, failed: string) => void;
}

const BUTTON = 'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors';
const TO_COPY = 'select-all break-all rounded-lg border border-[var(--panel-border)] p-2 font-mono text-xs text-[var(--text-primary)]';

/** Lets a player bring their own AI agent to the empty seat. */
export function AgentInvitePanel({ roomId, invite, isSeatReserved, onRequestInvite, onChooseRole, onCancelInvite, onCopy }: AgentInvitePanelProps) {
  const { t } = useI18n();
  const cancel = isSeatReserved && (
    <button type="button" onClick={onCancelInvite} className={`button-neutral ${BUTTON}`}>
      <X aria-hidden="true" className="h-4 w-4" />
      <span>{t('agent.cancel')}</span>
    </button>
  );
  if (!invite) {
    return (
      <>
        <button type="button" onClick={onRequestInvite} className={`button-neutral ${BUTTON}`}>
          <Bot aria-hidden="true" className="h-4 w-4" />
          <span>{t('agent.invite')}</span>
        </button>
        {cancel}
      </>
    );
  }

  const address = agentServerUrl(window.location.origin);
  const message = agentInviteMessage(t, window.location.origin, roomId, invite);
  return (
    <section aria-labelledby="agent-invite-title" className="flex w-full flex-col gap-2 rounded-xl border border-[var(--panel-border)] p-3 text-sm">
      <h2 id="agent-invite-title" className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
        <Bot aria-hidden="true" className="h-4 w-4" />
        {t('agent.title')}
      </h2>
      <div role="group" aria-label={t('agent.roleLabel')} className="segmented">
        {AGENT_ROLES.map((role) => (
          <button key={role} type="button" onClick={() => onChooseRole(role)} aria-pressed={invite.role === role}>
            {t(`agent.${role}`)}
          </button>
        ))}
      </div>
      <p className="text-[var(--text-muted)]">{t(`agent.${invite.role}Help`)}</p>
      <p className="text-[var(--text-muted)]">1. {t('agent.connectStep')}</p>
      <div className="flex items-center gap-2">
        <code className={`min-w-0 flex-1 ${TO_COPY}`}>{address}</code>
        <button
          type="button"
          onClick={() => onCopy(address, t('agent.addressCopied'), t('agent.copyFailed'))}
          className="icon-button shrink-0"
          title={t('agent.copyAddress')}
          aria-label={t('agent.copyAddress')}
        >
          <Copy aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
      <p className="text-[var(--text-muted)]">2. {t('agent.sendStep')}</p>
      <p data-testid="agent-invite-message" className={TO_COPY}>{message}</p>
      <button
        type="button"
        onClick={() => onCopy(message, t('agent.copied'), t('agent.copyFailed'))}
        className={`button-accent ${BUTTON}`}
      >
        <Copy aria-hidden="true" className="h-4 w-4" />
        <span>{t('agent.copy')}</span>
      </button>
      {cancel}
      <p className="text-xs text-[var(--text-muted)]">
        {t('agent.swapHint')} {t('agent.oneGame')}{' '}
        <a href="/agents/" target="_blank" rel="noopener" className="underline">{t('agent.guide')}</a>
      </p>
    </section>
  );
}
