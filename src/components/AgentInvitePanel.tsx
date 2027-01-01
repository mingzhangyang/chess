import { useEffect, useRef, useState } from 'react';
import { Bot, LoaderCircle, X } from 'lucide-react';
import { formatAgentCode } from '../../shared/agentCode';
import { AGENT_ROLES, type AgentInvitePayload, type AgentRole, type PlayerColor, type RoomUser } from '../../shared/realtimeProtocol';
import { useI18n } from '../i18n/I18nContext';
import { countUsage } from '../utils/usage';
import { CopyButton } from './CopyButton';

/** The address an agent's MCP client connects to. */
export function agentServerUrl(origin: string): string {
  return `${origin}/mcp`;
}

/** The page that explains to agents how to connect and play. */
export function agentGuideUrl(origin: string): string {
  return `${origin}/agents/`;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

const MESSAGE_KEYS: Record<AgentRole, string> = {
  opponent: 'agent.message',
  coach: 'agent.coachMessage',
  exhibition: 'agent.exhibitionMessage',
};

const sideName = (t: Translate, color: PlayerColor) => t(color === 'w' ? 'common.white' : 'common.black');

/** What the player sends to their agent so that it can take its seat. */
export function agentInviteMessage(
  t: Translate,
  origin: string,
  roomId: string,
  invite: AgentInvitePayload,
): string {
  return t(MESSAGE_KEYS[invite.role], {
    side: sideName(t, invite.color),
    url: agentServerUrl(origin),
    code: formatAgentCode(roomId, invite.secret),
    guide: agentGuideUrl(origin),
  });
}

interface AgentInvitePanelProps {
  roomId: string;
  /** Empty until asked for. One for each color if two agents are to play each other. */
  invites: readonly AgentInvitePayload[];
  /** The agents that have come. */
  agents: readonly RoomUser[];
  /** The seat waits for an agent, also when the code is not at hand, as after a reload. */
  isSeatReserved: boolean;
  onRequestInvite: () => void;
  onChooseRole: (role: AgentRole) => void;
  onCancelInvite: () => void;
}

const BUTTON = 'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors';
const TO_COPY = 'select-all break-all rounded-lg border border-[var(--panel-border)] p-2 font-mono text-xs text-[var(--text-primary)]';

const Spinner = () => <LoaderCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--accent)] motion-safe:animate-spin" />;

/** What comes after copying. It stays, for the player is away at their agent for a while. */
function AgentAwaited() {
  const { t } = useI18n();
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // On a phone it appears below what is in view.
    // In braces: newer browsers return a promise here, which React would call as the cleanup.
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <p ref={ref} className="flex items-start gap-2 text-[var(--text-primary)]">
      <span className="flex h-[1lh] items-center"><Spinner /></span>
      {t('agent.sentAwaited')}
    </p>
  );
}

/**
 * Lets a player bring their own AI agent to the empty seat, or two agents to watch.
 * Those two can stop at any time, so for them the panel stays during the game.
 */
export function AgentInvitePanel({ roomId, invites, agents, isSeatReserved, onRequestInvite, onChooseRole, onCancelInvite }: AgentInvitePanelProps) {
  const { t } = useI18n();
  const [copiedMessages, setCopiedMessages] = useState<readonly string[]>([]);
  const noteCopy = (message: string) => {
    // Once per game: two agents take two messages, and a message can be copied again.
    if (!invites.some(({ secret }) => copiedMessages.some((copied) => copied.includes(secret)))) countUsage('agent/copied');
    setCopiedMessages([...copiedMessages, message]);
  };
  const cancel = isSeatReserved && (
    <button type="button" onClick={onCancelInvite} className={`button-neutral ${BUTTON}`}>
      <X aria-hidden="true" className="h-4 w-4" />
      <span>{t('agent.cancel')}</span>
    </button>
  );
  if (invites.length === 0) {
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
  const { role } = invites[0];
  const isExhibition = role === 'exhibition';
  const agentOf = (color: PlayerColor) => agents.find((agent) => agent.color === color);
  const hasBegun = isExhibition && agents.length > 0;
  const isComplete = isExhibition && invites.every(({ color }) => agentOf(color));

  /** The message for one agent. Once that agent has come, only the button stays. */
  const messageFor = (invite: AgentInvitePayload) => {
    const message = agentInviteMessage(t, window.location.origin, roomId, invite);
    const agent = isExhibition ? agentOf(invite.color) : undefined;
    const side = sideName(t, invite.color);
    const isAwaited = !agent && copiedMessages.includes(message);
    return (
      <div key={invite.color} className="flex flex-col gap-2">
        {isExhibition && (
          <p className="flex items-baseline justify-between gap-2">
            <strong className="min-w-0 truncate text-[var(--text-primary)]">{agent ? `${side} · ${agent.name}` : side}</strong>
            <span className={`flex shrink-0 items-center gap-1 text-xs ${agent?.quiet ? 'font-semibold text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}>
              {isAwaited && <Spinner />}
              {t(!agent ? (isAwaited ? 'agent.seatSent' : 'agent.seatAwaited') : agent.quiet ? 'agent.seatQuiet' : 'agent.seatPlaying')}
            </span>
          </p>
        )}
        {!agent && (
          <p
            data-testid={`agent-invite-message${isExhibition ? `-${invite.color}` : ''}`}
            className={`${TO_COPY} ${isExhibition ? 'max-h-24 overflow-y-auto' : ''}`}
          >{message}</p>
        )}
        <CopyButton
          text={message}
          labels={{
            idle: isExhibition ? t('agent.copySide', { side }) : t('agent.copy'),
            copied: t('agent.copied'),
            failed: t('agent.copyFailed'),
          }}
          onCopied={() => noteCopy(message)}
          className={`${isAwaited || (agent && !agent.quiet) ? 'button-neutral' : 'button-accent'} ${BUTTON}`}
        />
        {isAwaited && !isExhibition && <AgentAwaited />}
      </div>
    );
  };

  return (
    <section aria-labelledby="agent-invite-title" className="flex w-full flex-col gap-2 rounded-xl border border-[var(--panel-border)] p-3 text-sm">
      <h2 id="agent-invite-title" className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
        <Bot aria-hidden="true" className="h-4 w-4" />
        {t(isExhibition ? 'agent.exhibitionTitle' : 'agent.title')}
      </h2>
      {hasBegun ? (
        <p className="text-[var(--text-muted)]">{t('agent.resumeHelp')}</p>
      ) : (
        <>
          {/* Long words get more room than short ones: the panel is narrow on tablets. */}
          <div role="group" aria-label={t('agent.roleLabel')} className="segmented auto-cols-auto!">
            {AGENT_ROLES.map((choice) => (
              <button key={choice} type="button" onClick={() => onChooseRole(choice)} aria-pressed={choice === role}>
                {t(`agent.${choice}`)}
              </button>
            ))}
          </div>
          <p className="text-[var(--text-muted)]">{t(`agent.${role}Help`)}</p>
        </>
      )}
      {!isComplete && (
        <>
          <p className="text-[var(--text-muted)]">1. {t('agent.connectStep')}</p>
          <div className="flex items-center gap-2">
            <code className={`min-w-0 flex-1 ${TO_COPY}`}>{address}</code>
            <CopyButton
              text={address}
              labels={{ idle: t('agent.copyAddress'), copied: t('agent.addressCopied'), failed: t('agent.copyFailed') }}
              isIconOnly
              className="icon-button shrink-0"
            />
          </div>
          <p className="text-[var(--text-muted)]">2. {t(isExhibition ? 'agent.sendBothStep' : 'agent.sendStep')}</p>
        </>
      )}
      {(['w', 'b'] as const).flatMap((color) => invites.filter((invite) => invite.color === color)).map(messageFor)}
      {!hasBegun && cancel}
      <p className="text-xs text-[var(--text-muted)]">
        {!isExhibition && `${t('agent.swapHint')} `}{t('agent.oneGame')}{' '}
        <a href="/agents/" target="_blank" rel="noopener" className="underline">{t('agent.guide')}</a>
      </p>
    </section>
  );
}
