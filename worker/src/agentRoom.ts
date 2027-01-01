import type { AgentRoomRequest, AgentRoomResponse } from './mcp';

/** The path the Worker uses for an agent's calls. Public requests never carry it. */
export const AGENT_REQUEST_PATH = '/agent';
/** How long wait_for_turn holds a call open before the agent has to ask again. */
export const AGENT_WAIT_MS = 25_000;

/** Passes an agent's call on to its room. */
export async function callAgentRoom(room: Fetcher, request: AgentRoomRequest): Promise<AgentRoomResponse> {
  const answer = await room.fetch(new Request(`https://room${AGENT_REQUEST_PATH}`, {
    method: 'POST',
    body: JSON.stringify(request),
  }));
  return answer.json() as Promise<AgentRoomResponse>;
}
