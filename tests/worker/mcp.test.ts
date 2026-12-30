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

test('the five tools are listed with schemas that ask for the code', async () => {
  const { body } = await rpc({ jsonrpc: '2.0', id: 'a', method: 'tools/list' });
  const tools = body.result.tools as { name: string; inputSchema: { required: string[] } }[];
  assert.deepEqual(tools.map((tool) => tool.name), ['join_game', 'get_state', 'wait_for_turn', 'make_move', 'resign']);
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
