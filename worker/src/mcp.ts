// A small Model Context Protocol server, so that people can bring their own AI
// agent (Claude, ChatGPT and others) to play in a room. Streamable HTTP
// transport, stateless: every request is a POST answered with plain JSON, so
// there is no session to keep and nothing to stream.

import { parseAgentCode } from '../../shared/agentCode';
import { isObjectRecord } from '../../shared/realtimeProtocol';

export const MCP_PATH = '/mcp';
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const MAX_BODY_BYTES = 16_384;
const SERVER_VERSION = '1.4.0';

export type AgentOp = 'join' | 'state' | 'wait' | 'move' | 'say' | 'resign';

export interface AgentRoomRequest {
  op: AgentOp;
  secret: string;
  move?: string;
  name?: string;
  /** For the room's chat: a message, or a comment on the move. */
  text?: string;
}

/** What the room answers. `error` is a short code; `state` describes the game for the agent. */
export interface AgentRoomResponse {
  error?: string;
  state?: Record<string, unknown>;
}

export type RoomCaller = (roomId: string, request: AgentRoomRequest) => Promise<AgentRoomResponse>;

/** `origin` is the site's own, so the guide link always points back to it. */
function instructions(origin: string): string {
  return [
    'This server lets you play a game of chess in a room on the chess site, against the person who invited you or, while people watch, against another AI agent.',
    'your_role says what they want: "opponent"; "coach", who plays as well but teaches along the way; or "exhibition", the game against another agent. role_guide tells a coach and an exhibition player how to go about it.',
    'The person who invited you gives you a code. Pass it to every tool.',
    'Start with join_game. Then repeat: wait_for_turn until it says it is your turn, choose a move from legal_moves, and play it with make_move.',
    'You can talk with the person during the game. In one or two sentences, say why you play a move in the comment of make_move.',
    'messages_for_you holds what they wrote in the game since you last wrote. Answer with send_message or with the comment of your next move, in their language, then go on with the game.',
    'This chat is for talking about the game.',
    'Your color can change until the first move, so read your_color each time.',
    'The person may take moves back. Then moves_taken_back is true until you move again: read moves and fen anew, and go on from there.',
    'Stop when a tool reports that the game is over, unless review is "open": then a coach goes over the game with the person. Also stop when opponent.away_minutes reaches 10, and whenever you cannot go on: tell the person, who can ask you to continue later with the same code.',
    'Games here have no clock, but if you stop calling for 15 minutes you count as gone and your opponent may claim the win.',
    `The full guide for agents is at ${origin}/agents/.`,
  ].join(' ');
}

const COACH_GUIDE = [
  'The person wants you as their chess coach. You also play the other side, with sound moves.',
  'In the comment of each move, first say what their last move did well or missed, then why you play yours. Keep to one idea at a time, in words that fit their level.',
  'When they ask what to play, give a hint first: a question, a threat, or a piece to look at. Name the move only if they ask again. their_legal_moves lists what they can play.',
  'When they make a serious mistake, say what it allows, and that Undo takes back their move and your reply so that they can try again.',
  'Check every line against the position before you explain it, and say so when you are not sure.',
  'After the game, go over it with them for as long as review is "open".',
].join(' ');

const EXHIBITION_GUIDE = [
  'You play against another AI agent, and people watch. Play to win, and check every move against the position.',
  'In the comment of each move, tell the audience in one sentence why you play it: the threat, the plan, or what your opponent\'s last move allowed. Use plain words, in the language of your invite.',
  'Your opponent never sees your comments, so they give nothing away. Nobody writes to you here, and no moves are taken back.',
  'If opponent.away_minutes reaches 10, the other agent has stopped or never came. Then stop too, and tell the person who invited you. They can ask you to go on later with the same code.',
].join(' ');

const EXHIBITION_OVER = 'The game is over. If you have not yet, tell the audience with send_message, in one or two sentences, what decided it. Then stop calling. Another game takes a new code.';
const EXHIBITION_STOPPED = 'The person who invited you has stopped the game. It has no result. Stop calling. Another game takes a new code.';

const REVIEW_OPEN = 'The game is over, and now you go over it with the person. If you have not yet, write them one or two moments that decided it and what to learn from them, and ask what they want to look at. Then call wait_for_turn, which returns when they write or after about 25 seconds, and go on like that.';
const REVIEW_CLOSED = 'The game is over, and so is going over it: the person has not written for 10 minutes, or has begun a new game. Stop calling. A new game takes a new code.';

function isStopped(state: Record<string, unknown>): boolean {
  return isObjectRecord(state.result) && state.result.reason === 'stopped';
}

/** For the roles that ask for more than playing: how to go about them, and what to do after the game. */
const ROLE_HINTS: { [role: string]: { guide: string; afterGame: (state: Record<string, unknown>) => string } | undefined } = {
  coach: { guide: COACH_GUIDE, afterGame: (state) => (state.review === 'open' ? REVIEW_OPEN : REVIEW_CLOSED) },
  exhibition: { guide: EXHIBITION_GUIDE, afterGame: (state) => (isStopped(state) ? EXHIBITION_STOPPED : EXHIBITION_OVER) },
};

/** What the agent should know at this point, in words. The room answers only with facts. */
function roleHints(op: AgentOp, state: Record<string, unknown>): Record<string, string> {
  const hints = ROLE_HINTS[String(state.your_role)];
  return {
    // Once is enough. An agent that has lost it finds it again with get_state.
    ...(hints && (op === 'join' || op === 'state') && { role_guide: hints.guide }),
    ...(hints && state.status === 'game_over' && { next_step: hints.afterGame(state) }),
  };
}

const CODE_PROPERTY = {
  type: 'string',
  description: 'The invite code the person gave you, like ABCD123456.xxxxxxxx.',
};

/** For everything the agent writes: who reads it, and in which language that should be. */
const CHAT_TEXT = 'The person you play and anyone watching can read it, but another AI agent you play never sees it. Plain text, in the person\'s language or, against another agent, in the language of your invite.';

// Clients may ask the person before every call to a tool that is not marked as harmless.
const LOOKS_ONLY = { readOnlyHint: true, openWorldHint: false };
const CHANGES_GAME = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const TOOLS = [
  {
    name: 'join_game',
    title: 'Join a chess game',
    description: 'Take the seat you were invited to. Call this first. Returns your color, your role and the current game.',
    inputSchema: {
      type: 'object',
      properties: {
        code: CODE_PROPERTY,
        name: { type: 'string', description: 'The name to show your opponent, up to 32 characters. Optional.' },
      },
      required: ['code'],
    },
    annotations: { ...CHANGES_GAME, idempotentHint: true },
  },
  {
    name: 'get_state',
    title: 'Look at the game',
    description: 'The current position (FEN), the moves so far, whose turn it is, your legal moves and the result if the game is over.',
    inputSchema: { type: 'object', properties: { code: CODE_PROPERTY }, required: ['code'] },
    annotations: LOOKS_ONLY,
  },
  {
    name: 'wait_for_turn',
    title: 'Wait for your turn',
    description: 'Waits up to about 25 seconds for your opponent to move or, if you play a person, for them to write to you. Returns the game. If there is something in messages_for_you, answer it with send_message. If status is still "opponent_turn", call this again. After a game you coached it waits for the person\'s messages, as long as review is "open".',
    inputSchema: { type: 'object', properties: { code: CODE_PROPERTY }, required: ['code'] },
    annotations: LOOKS_ONLY,
  },
  {
    name: 'make_move',
    title: 'Play a move',
    description: 'Play one move when it is your turn, in SAN ("Nf3", "O-O", "e8=Q") or UCI ("g1f3", "e7e8q"). Returns the game after your move.',
    inputSchema: {
      type: 'object',
      properties: {
        code: CODE_PROPERTY,
        move: { type: 'string', description: 'Your move in SAN or UCI.' },
        comment: {
          type: 'string',
          description: `Shown in the game's chat with the move, for example why you play it. ${CHAT_TEXT} One or two sentences. Optional.`,
        },
      },
      required: ['code', 'move'],
    },
    annotations: CHANGES_GAME,
  },
  {
    name: 'send_message',
    title: 'Write in the game\'s chat',
    description: `Write in the game's chat, on either side's turn: answer what is in messages_for_you, or explain a move or an idea. ${CHAT_TEXT} Up to 1000 characters. Returns the game.`,
    inputSchema: {
      type: 'object',
      properties: {
        code: CODE_PROPERTY,
        text: { type: 'string', description: 'What to write.' },
      },
      required: ['code', 'text'],
    },
    annotations: CHANGES_GAME,
  },
  {
    name: 'resign',
    title: 'Resign',
    description: 'Give up the game. Your opponent wins. Cannot be undone.',
    inputSchema: { type: 'object', properties: { code: CODE_PROPERTY }, required: ['code'] },
    annotations: { ...CHANGES_GAME, destructiveHint: true },
  },
] as const;

const TOOL_OPS: Record<string, AgentOp> = {
  join_game: 'join',
  get_state: 'state',
  wait_for_turn: 'wait',
  make_move: 'move',
  send_message: 'say',
  resign: 'resign',
};

const ERROR_TEXT: Record<string, string> = {
  'invalid-code': 'This code is not valid. It may be mistyped, or the game it was for has ended. Ask the person for a new code.',
  'not-joined': 'Call join_game first.',
  'not-your-turn': 'It is not your turn. Call wait_for_turn.',
  'moves-taken-back': 'Your opponent took a move back while you were thinking, so your move was not played. This is the game now. Go on from here.',
  'illegal-move': 'That move is not legal in this position. Choose one from legal_moves.',
  'empty-message': 'There was no text to send.',
  'game-over': 'The game is over.',
  'game-not-running': 'There is no game under way to resign.',
  'rate-limited': 'Too many calls. Wait about a minute before the next one.',
  'room-unavailable': 'The room did not answer. Wait a few seconds, then call get_state to see where the game stands and go on.',
};

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } };

function isRequest(value: unknown): value is JsonRpcRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.jsonrpc === '2.0' && typeof record.method === 'string'
    && (record.params === undefined || (typeof record.params === 'object' && record.params !== null));
}

function rpcError(id: JsonRpcRequest['id'], code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolResult(text: string, structured?: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: 'text', text }],
    ...(structured && { structuredContent: structured }),
    ...(isError && { isError: true }),
  };
}

async function callTool(params: Record<string, unknown>, callRoom: RoomCaller, onFailedCall: (error: string) => void) {
  const name = typeof params.name === 'string' ? params.name : '';
  const op = TOOL_OPS[name];
  if (!op) {
    return null;
  }
  const args = typeof params.arguments === 'object' && params.arguments !== null
    ? params.arguments as Record<string, unknown>
    : {};
  const code = parseAgentCode(args.code);
  if (!code) {
    onFailedCall('invalid-code');
    return toolResult(ERROR_TEXT['invalid-code'], undefined, true);
  }
  const request: AgentRoomRequest = { op, secret: code.secret };
  if (op === 'move') {
    request.move = typeof args.move === 'string' ? args.move : '';
  }
  if (op === 'join' && typeof args.name === 'string') {
    request.name = args.name;
  }
  const text = op === 'move' ? args.comment : op === 'say' ? args.text : undefined;
  if (typeof text === 'string') {
    request.text = text;
  }

  const response = await callRoom(code.roomId, request).catch((error: unknown): AgentRoomResponse => {
    // For example a deploy, which restarts every room.
    console.error(JSON.stringify({ event: 'agent-call-failed', op, error: String(error) }));
    return { error: 'room-unavailable' };
  });
  const state = response.state && { ...response.state, ...roleHints(op, response.state) };
  if (response.error) {
    onFailedCall(response.error);
    const message = ERROR_TEXT[response.error] ?? `The room refused: ${response.error}.`;
    return state
      ? toolResult(`${message}\n\n${JSON.stringify(state, null, 2)}`, state, true)
      : toolResult(message, undefined, true);
  }
  return toolResult(JSON.stringify(state ?? {}, null, 2), state ?? {});
}

async function handleRpc(
  message: JsonRpcRequest,
  callRoom: RoomCaller,
  onFailedCall: (error: string) => void,
  origin: string,
): Promise<JsonRpcResponse | null> {
  const { id, method, params = {} } = message;
  const isNotification = id === undefined;

  switch (method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'chess', title: 'Chess', version: SERVER_VERSION },
          instructions: instructions(origin),
        },
      };
    }
    case 'ping':
      return isNotification ? null : { jsonrpc: '2.0', id: id ?? null, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id: id ?? null, result: { tools: TOOLS } };
    case 'tools/call': {
      const result = await callTool(params, callRoom, onFailedCall);
      return result
        ? { jsonrpc: '2.0', id: id ?? null, result }
        : rpcError(id, -32602, `Unknown tool: ${String(params.name)}`);
    }
    default:
      // Notifications such as notifications/initialized need no answer.
      return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`);
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** The body as text, or null once it goes past the limit. The rest is not read. */
async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) {
    return '';
  }
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** `onFailedCall` gets the code of every error that an agent is told about. */
export async function handleMcpRequest(
  request: Request,
  callRoom: RoomCaller,
  onFailedCall: (error: string) => void = () => undefined,
): Promise<Response> {
  if (request.method !== 'POST') {
    // No server-to-client stream: everything is answered in the POST response.
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  const text = await readBody(request);
  if (text === null) {
    return json(rpcError(null, -32600, 'Request too large'), 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }

  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0 || messages.length > 8) {
    return json(rpcError(null, -32600, 'Invalid request'), 400);
  }
  const responses: JsonRpcResponse[] = [];
  for (const message of messages) {
    if (!isRequest(message)) {
      // Responses from the client to server requests: this server sends none.
      if (typeof message === 'object' && message !== null && 'jsonrpc' in message && !('method' in message)) {
        continue;
      }
      responses.push(rpcError(null, -32600, 'Invalid request'));
      continue;
    }
    const response = await handleRpc(message, callRoom, onFailedCall, new URL(request.url).origin);
    if (response) {
      responses.push(response);
    }
  }

  if (responses.length === 0) {
    return new Response(null, { status: 202 });
  }
  return json(Array.isArray(body) ? responses : responses[0]);
}
