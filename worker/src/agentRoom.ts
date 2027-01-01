import type { AgentRoomRequest, AgentRoomResponse } from './mcp';

/** The path the Worker uses for an agent's calls. Public requests never carry it. */
export const AGENT_REQUEST_PATH = '/agent';
/** Carries the secret of a waiting agent. Cloudflare leaves headers with such a name out of its logs. */
export const AGENT_SECRET_HEADER = 'X-Agent-Secret';
/** How long wait_for_turn holds a call open before the agent has to ask again. */
export const AGENT_WAIT_MS = 25_000;
/** How long the room may take to answer once the time is up. */
export const LAST_ANSWER_MS = 10_000;

/** Passes an agent's call on to its room. */
export async function callAgentRoom(room: Fetcher, request: AgentRoomRequest): Promise<AgentRoomResponse> {
  if (request.op === 'wait') {
    return waitForRoom(room, request.secret);
  }
  const answer = await room.fetch(new Request(`https://room${AGENT_REQUEST_PATH}`, {
    method: 'POST',
    body: JSON.stringify(request),
  }));
  return answer.json() as Promise<AgentRoomResponse>;
}

/**
 * Waits here and not in the room: a room is billed for as long as it has a request to answer, a
 * Worker only for computing. Unless the room can answer at once, it accepts a socket and may go
 * to sleep. It sends one message, the answer, when there is news or when asked for it at the end.
 */
async function waitForRoom(room: Fetcher, secret: string): Promise<AgentRoomResponse> {
  const deadline = Date.now() + AGENT_WAIT_MS;
  const response = await room.fetch(new Request(`https://room${AGENT_REQUEST_PATH}`, {
    headers: { Upgrade: 'websocket', [AGENT_SECRET_HEADER]: secret },
  }));
  const ws = response.webSocket;
  if (!ws) {
    return response.json() as Promise<AgentRoomResponse>;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<AgentRoomResponse>((resolve, reject) => {
      ws.addEventListener('message', ({ data }) => {
        const answer = JSON.parse(data) as AgentRoomResponse;
        // During a deploy a room of the previous version may greet the socket like a person's.
        return answer.state || answer.error ? resolve(answer) : reject(new Error('room-answer-unknown'));
      });
      // For example a deploy, which drops every socket.
      ws.addEventListener('close', () => reject(new Error('room-closed-wait')));
      ws.addEventListener('error', () => reject(new Error('room-wait-failed')));
      ws.accept();
      timer = setTimeout(() => {
        timer = setTimeout(() => reject(new Error('room-wait-timeout')), LAST_ANSWER_MS);
        try {
          ws.send('time-is-up');
        } catch (error) {
          reject(error);
        }
      }, Math.max(0, deadline - Date.now()));
    });
  } finally {
    clearTimeout(timer);
    try {
      ws.close(1000);
    } catch {
      // Already closed.
    }
  }
}
