import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpRequest, type AgentRoomRequest, type RoomCaller } from '../../worker/src/mcp';

const SECRET = 'A'.repeat(32);
const CODE = `ROOM123456.${SECRET}`;

function post(body: unknown): Request {
  return new Request('https://chess.test/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function recordingRoom(answer: Awaited<ReturnType<RoomCaller>> = { state: { status: 'your_turn' } }) {
  const calls: { roomId: string; request: AgentRoomRequest }[] = [];
  const callRoom: RoomCaller = async (roomId, request) => {
    calls.push({ roomId, request });
    return answer;
  };
  return { calls, callRoom };
}

async function rpc(body: unknown, callRoom: RoomCaller = recordingRoom().callRoom) {
  const response = await handleMcpRequest(post(body), callRoom);
  return { status: response.status, body: response.status === 202 ? null : await response.json() as any };
}

test('initialize answers with the tools capability and agreed protocol version', async () => {
  const { status, body } = await rpc({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  });
  assert.equal(status, 200);
  assert.equal(body.id, 1);
  assert.equal(body.result.protocolVersion, '2025-06-18');
  assert.deepEqual(body.result.capabilities, { tools: {} });
  assert.match(body.result.instructions, /join_game/);
  assert.match(body.result.instructions, /https:\/\/chess\.test\/agents\//);

  const unknown = await rpc({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(unknown.body.result.protocolVersion, '2025-06-18');
});

test('notifications are accepted without a body', async () => {
  const { status, body } = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(status, 202);
  assert.equal(body, null);
});

test('the six tools are listed with schemas that ask for the code', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 'a', method: 'tools/list' });
  const tools = body.result.tools as { name: string; inputSchema: { required: string[] } }[];
  assert.deepEqual(tools.map((tool) => tool.name), ['join_game', 'get_state', 'wait_for_turn', 'make_move', 'send_message', 'resign']);
  for (const tool of tools) {
    assert.ok(tool.inputSchema.required.includes('code'), tool.name);
  }
});

test('a tool call goes to the room named in the code', async () => {
  const room = recordingRoom({ state: { status: 'opponent_turn', fen: 'x' } });
  const { body } = await rpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'make_move', arguments: { code: ` room123456.${SECRET} `, move: 'e4' } },
  }, room.callRoom);
  assert.deepEqual(room.calls, [{ roomId: 'ROOM123456', request: { op: 'move', secret: SECRET, move: 'e4' } }]);
  assert.equal(body.result.isError, undefined);
  assert.deepEqual(body.result.structuredContent, { status: 'opponent_turn', fen: 'x' });
  assert.match(body.result.content[0].text, /opponent_turn/);
});

test('join_game passes the name; other tools map to their room operations', async () => {
  const room = recordingRoom();
  const names = { join_game: 'join', get_state: 'state', wait_for_turn: 'wait', resign: 'resign' } as const;
  for (const name of Object.keys(names)) {
    await rpc({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: { code: CODE, name: 'Claude' } } }, room.callRoom);
  }
  assert.deepEqual(room.calls.map((call) => call.request), [
    { op: 'join', secret: SECRET, name: 'Claude' },
    { op: 'state', secret: SECRET },
    { op: 'wait', secret: SECRET },
    { op: 'resign', secret: SECRET },
  ]);
});

test('what the agent writes goes along with a move or on its own', async () => {
  const room = recordingRoom();
  const call = (name: string, args: object) => rpc({
    jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: { code: CODE, ...args } },
  }, room.callRoom);
  await call('make_move', { move: 'e5', comment: 'For the center.' });
  await call('make_move', { move: 'e5', comment: 7 });
  await call('send_message', { text: 'Hello' });
  await call('send_message', {});
  assert.deepEqual(room.calls.map((entry) => entry.request), [
    { op: 'move', secret: SECRET, move: 'e5', text: 'For the center.' },
    { op: 'move', secret: SECRET, move: 'e5' },
    { op: 'say', secret: SECRET, text: 'Hello' },
    { op: 'say', secret: SECRET },
  ]);
});

test('the agent is told how to talk with the person', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.match(body.result.instructions, /messages_for_you/);
  assert.match(body.result.instructions, /send_message/);
  const refused = await rpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { code: CODE } },
  }, recordingRoom({ error: 'empty-message', state: {} }).callRoom);
  assert.equal(refused.body.result.isError, true);
  assert.match(refused.body.result.content[0].text, /text/);
});

test('the agent is told that the person may take moves back', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.match(body.result.instructions, /moves_taken_back/);
  const refused = await rpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'make_move', arguments: { code: CODE, move: 'e5' } },
  }, recordingRoom({ error: 'moves-taken-back', state: { status: 'your_turn' } }).callRoom);
  assert.equal(refused.body.result.isError, true);
  assert.match(refused.body.result.content[0].text, /took a move back/);
  assert.equal(refused.body.result.structuredContent.status, 'your_turn');
});

/** What a tool returns when the room answers with `state`. */
async function answerTo(name: string, state: Record<string, unknown>, error?: string) {
  const { body } = await rpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { code: CODE } },
  }, recordingRoom({ state, ...(error && { error }) }).callRoom);
  return body.result.structuredContent as Record<string, string | undefined>;
}

test('a coach is told how to teach when it joins or looks, but not with every move', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.match(body.result.instructions, /your_role/);
  assert.match(body.result.instructions, /review is "open"/);

  const playing = { status: 'opponent_turn', your_role: 'coach' };
  for (const name of ['join_game', 'get_state']) {
    const { role_guide: guide } = await answerTo(name, playing);
    assert.match(guide!, /hint/, name);
    assert.match(guide!, /Undo/, name);
  }
  assert.equal((await answerTo('wait_for_turn', playing)).role_guide, undefined);
  assert.equal((await answerTo('join_game', { ...playing, your_role: 'opponent' })).role_guide, undefined);
});

test('after the game a coach is told whether to go on talking or to stop', async () => {
  const over = { status: 'game_over', your_role: 'coach' };
  for (const name of ['wait_for_turn', 'make_move', 'send_message']) {
    assert.match((await answerTo(name, { ...over, review: 'open' })).next_step!, /wait_for_turn/, name);
  }
  // The player resigned while the coach was thinking.
  assert.match((await answerTo('make_move', { ...over, review: 'open' }, 'game-over')).next_step!, /wait_for_turn/);
  assert.match((await answerTo('wait_for_turn', { ...over, review: 'closed' })).next_step!, /Stop calling/);
  // The player has begun a new game.
  assert.match((await answerTo('wait_for_turn', over)).next_step!, /Stop calling/);
  assert.equal((await answerTo('wait_for_turn', { ...over, your_role: 'opponent' })).next_step, undefined);
  assert.equal((await answerTo('wait_for_turn', { ...over, status: 'your_turn' })).next_step, undefined);
});

test('an agent that plays another agent is told about the audience', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.match(body.result.instructions, /"exhibition"/);

  const playing = { status: 'opponent_turn', your_role: 'exhibition' };
  for (const name of ['join_game', 'get_state']) {
    const { role_guide: guide } = await answerTo(name, playing);
    assert.match(guide!, /another AI agent/, name);
    assert.match(guide!, /one sentence/, name);
    assert.match(guide!, /away_minutes reaches 10/, name);
  }
  const waiting = await answerTo('wait_for_turn', playing);
  assert.equal(waiting.role_guide, undefined);
  assert.equal(waiting.next_step, undefined);
});

test('the tools say who reads what the agent writes, whether it plays a person or another agent', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  type Tool = { name: string; title: string; description: string; inputSchema: { properties: Record<string, { description: string }> } };
  const tool = (name: string) => (body.result.tools as Tool[]).find((entry) => entry.name === name)!;
  for (const text of [tool('make_move').inputSchema.properties.comment.description, tool('send_message').description]) {
    assert.match(text, /person you play and anyone watching can read it/);
    assert.match(text, /another AI agent you play never sees it/);
    assert.doesNotMatch(text, /opponent/);
  }
  assert.doesNotMatch(tool('send_message').title, /opponent/);
  // Only a person's messages reach the agent.
  assert.doesNotMatch(tool('wait_for_turn').description, /opponent to move or write/);
});

test('after an exhibition the agents close it for the audience, unless the host stopped it', async () => {
  const over = { status: 'game_over', your_role: 'exhibition' };
  const ended = await answerTo('make_move', { ...over, result: { winner: 'white', reason: 'checkmate', you: 'won' } });
  assert.match(ended.next_step!, /send_message[\s\S]*stop calling/i);
  const stopped = await answerTo('wait_for_turn', { ...over, result: { winner: null, reason: 'stopped', you: null } });
  assert.match(stopped.next_step!, /no result[\s\S]*stop calling/i);
  assert.doesNotMatch(stopped.next_step!, /send_message/);
});

test('a bad code never reaches a room', async () => {
  const room = recordingRoom();
  for (const code of ['', 'ROOM123456', `ROOM123456.${SECRET}.x`, `BAD.${SECRET}`, 'ROOM123456.short', 42]) {
    const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_state', arguments: { code } } }, room.callRoom);
    assert.equal(body.result.isError, true, String(code));
    assert.match(body.result.content[0].text, /not valid/);
  }
  assert.equal(room.calls.length, 0);
});

test('room errors come back as tool errors the agent can read', async () => {
  const room = recordingRoom({ error: 'illegal-move', state: { status: 'your_turn', legal_moves: ['e4'] } });
  const { body } = await rpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'make_move', arguments: { code: CODE, move: 'e5' } },
  }, room.callRoom);
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /not legal/);
  assert.match(body.result.content[0].text, /legal_moves/);
});

test('unknown tools and methods are protocol errors', async () => {
  const tool = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'teleport', arguments: {} } });
  assert.equal(tool.body.error.code, -32602);
  const method = await rpc({ jsonrpc: '2.0', id: 2, method: 'resources/list' });
  assert.equal(method.body.error.code, -32601);
  const ping = await rpc({ jsonrpc: '2.0', id: 3, method: 'ping' });
  assert.deepEqual(ping.body.result, {});
});

test('malformed and oversized requests are refused', async () => {
  assert.equal((await rpc('{not json')).status, 400);
  assert.equal((await rpc({ hello: 'world' })).body.error.code, -32600);
  assert.equal((await rpc([])).status, 400);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(20_000) } })).status, 413);
  const get = await handleMcpRequest(new Request('https://chess.test/mcp'), recordingRoom().callRoom);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST');
});

test('a batch is answered in one array', async () => {
  const { body } = await rpc([
    { jsonrpc: '2.0', id: 1, method: 'ping' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ]);
  assert.deepEqual(body.map((entry: { id: number }) => entry.id), [1, 2]);
});

test('tools say which of them only look and which cannot be undone', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const tools = body.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint?: boolean } }[];
  const named = (test: (tool: typeof tools[number]) => boolean) => tools.filter(test).map((tool) => tool.name);
  assert.deepEqual(named((tool) => tool.annotations.readOnlyHint), ['get_state', 'wait_for_turn']);
  assert.deepEqual(named((tool) => !tool.annotations.readOnlyHint && tool.annotations.destructiveHint !== false), ['resign']);
});

test('a room that fails is reported as a tool error the agent can act on', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const { status, body } = await rpc({
    jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'make_move', arguments: { code: CODE, move: 'e4' } },
  }, async () => { throw new Error('Durable Object reset because its code was updated.'); });
  assert.equal(status, 200);
  assert.equal(body.id, 7);
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /get_state/);
  assert.equal(logged.mock.callCount(), 1);
  assert.doesNotMatch(String(logged.mock.calls[0].arguments[0]), /ROOM123456|AAAA/, 'the log names no room or code');
});

test('a body of unknown length is not read past the limit', async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1;
      if (pulled > 1_000) controller.close();
      else controller.enqueue(new Uint8Array(4_096).fill(32));
    },
  });
  const request = new Request('https://chess.test/mcp', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  assert.equal((await handleMcpRequest(request, recordingRoom().callRoom)).status, 413);
  assert.ok(pulled < 10, `${pulled} chunks`);
});

test('a body sent in pieces is put back together', async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id: 'é', method: 'ping' }));
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
  const request = new Request('https://chess.test/mcp', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  assert.deepEqual(await (await handleMcpRequest(request, recordingRoom().callRoom)).json(), { jsonrpc: '2.0', id: 'é', result: {} });
});
