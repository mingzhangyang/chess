import type { AgentInvitePayload } from '../../shared/realtimeProtocol';

/** Adds an invite from the room. An exhibition has one for each color, which come one by one. Any other is the only one. */
export function addAgentInvite(invites: readonly AgentInvitePayload[], invite: AgentInvitePayload): AgentInvitePayload[] {
  return invite.role === 'exhibition'
    ? [...invites.filter(({ role, color }) => role === 'exhibition' && color !== invite.color), invite]
    : [invite];
}
