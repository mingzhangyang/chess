import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { AGENT_AWAY_MS, AGENT_QUIET_MS } from '../../worker/src/AgentSeat';
import type { RoomDurableObject } from '../../worker/src/RoomDurableObject';
import type { AgentRoomRequest } from '../../worker/src/mcp';
import { createRoom, findLastMessage, flushAsyncWork, joinRoom, seatOf, sendTo, type TestSession } from './roomHarness';

const TOKEN_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const TOKEN_B = 'bbbbbbbb-0000-4000-8000-000000000002';

const freezeTime = (t: { mock: { timers: any } }) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return (ms: number) => t.mock.timers.tick(ms);
};

type State = Record<string, any>;

async function agentCall(room: RoomDurableObject, request: AgentRoomRequest) {
  return await room.handleAgentRequest(request) as { error?: string; state?: State };
}

async function inviteAgent(room: RoomDurableObject, host: TestSession) {
  await sendTo(room, host, 'create-agent-invite');
  const invite = findLastMessage(host.client.incoming, 'agent-invite')?.payload as { secret: string; color: string } | undefined;
  assert.ok(invite, 'no invite');
  return invite;
}

async function humanMove(room: RoomDurableObject, player: TestSession, san: string) {
  const fen = (findLastMessage(player.client.incoming, 'room-state')?.payload as { fen: string }).fen;
  const latest = findLastMessage(player.client.incoming, 'chess-move')?.payload as { fen: string } | undefined;
  const game = new Chess(latest?.fen ?? fen);
  game.move(san);
  await sendTo(room, player, 'chess-move', { requestId: crypto.randomUUID(), fen: game.fen() });
}

async function seatedAgent() {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A, supportsAbandonment: true });
  const { secret, color } = await inviteAgent(room, host);
  const joined = await agentCall(room, { op: 'join', secret, name: 'My Claude' });
  return { room, state, host, secret, color, joined };
}

function usersOf(session: TestSession) {
  return (findLastMessage(session.client.incoming, 'room-state')?.payload as { users: { name: string; agent?: boolean; color: string }[] }).users;
}

test('a player reserves the other seat for an agent, and asking again gives the same code', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  const first = await inviteAgent(room, host);
  assert.equal(first.color, 'b');
  assert.match(first.secret, /^[A-Za-z0-9]{32}$/);
  assert.deepEqual(await inviteAgent(room, host), first);

  // A friend arriving by link watches: the seat is the agent's.
  const friend = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  assert.equal(seatOf(friend), 'spectator/null');
});

test('no invite in timed rooms, matched rooms, for spectators, or with the seat taken', async () => {
  const cases: [string, (room: RoomDurableObject) => Promise<TestSession>][] = [
    ['timed', (room) => joinRoom(room, 'Alice', { resumeToken: TOKEN_A, timeControl: { initialMs: 300_000, incrementMs: 0 } })],
    ['matched', (room) => joinRoom(room, 'Alice', { resumeToken: TOKEN_A, color: 'w' })],
    ['spectator', async (room) => {
      await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
      await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
      return joinRoom(room, 'Carol');
    }],
    ['seat taken', async (room) => {
      const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
      await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
      return host;
    }],
  ];
  for (const [label, setup] of cases) {
    const { room } = await createRoom();
    const asker = await setup(room);
    await sendTo(room, asker, 'create-agent-invite');
    assert.equal(findLastMessage(asker.client.incoming, 'agent-invite'), undefined, label);
    assert.deepEqual(findLastMessage(asker.client.incoming, 'error')?.payload, { code: 'agent-invite-unavailable' }, label);
  }
});

test('only the right secret works, and only after joining', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  const { secret } = await inviteAgent(room, host);
  assert.deepEqual(await agentCall(room, { op: 'state', secret: 'B'.repeat(32) }), { error: 'invalid-code' });
  assert.equal((await agentCall(room, { op: 'state', secret })).error, 'not-joined');
  assert.deepEqual(await agentCall(room, null as never), { error: 'invalid-code' });
});

test('a joined agent shows in the room as an agent player', async () => {
  const { host, joined } = await seatedAgent();
  assert.equal(joined.error, undefined);
  assert.equal(joined.state?.your_color, 'black');
  assert.equal(joined.state?.status, 'opponent_turn');
  assert.deepEqual(joined.state?.opponent, { name: 'Alice', present: true });
  assert.deepEqual(
    usersOf(host).map(({ name, agent, color }) => ({ name, agent: !!agent, color })),
    [{ name: 'Alice', agent: false, color: 'w' }, { name: 'My Claude', agent: true, color: 'b' }],
  );
});

test('the agent and the person play moves in turn', async () => {
  const { room, host, secret } = await seatedAgent();
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'e5' })).error, 'not-your-turn');

  await humanMove(room, host, 'e4');
  const turn = await agentCall(room, { op: 'state', secret });
  assert.equal(turn.state?.status, 'your_turn');
  assert.equal(turn.state?.last_move, 'e4');
  assert.ok(turn.state?.legal_moves.includes('e5'));

  const illegal = await agentCall(room, { op: 'move', secret, move: 'e4' });
  assert.equal(illegal.error, 'illegal-move');
  assert.ok(illegal.state?.legal_moves, 'the agent gets the legal moves back');

  const played = await agentCall(room, { op: 'move', secret, move: 'e7e5' });
  assert.equal(played.error, undefined);
  assert.equal(played.state?.status, 'opponent_turn');
  assert.equal(played.state?.moves, '1. e4 e5');
  const broadcast = findLastMessage(host.client.incoming, 'chess-move')?.payload as { actorId: string; fen: string };
  assert.equal(broadcast.actorId, 'agent');
  assert.equal(broadcast.fen, played.state?.fen);
});

test('wait_for_turn returns as soon as the person moves', async () => {
  const { room, host, secret } = await seatedAgent();
  const waiting = agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await humanMove(room, host, 'd4');
  const answer = await waiting;
  assert.equal(answer.state?.status, 'your_turn');
  assert.equal(answer.state?.last_move, 'd4');

  // Already its turn: no wait at all.
  assert.equal((await agentCall(room, { op: 'wait', secret })).state?.status, 'your_turn');
});

test('the game result reaches the agent', async () => {
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'f4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'g4');
  const mate = await agentCall(room, { op: 'move', secret, move: 'Qh4#' });
  assert.equal(mate.state?.status, 'game_over');
  assert.deepEqual(mate.state?.result, { winner: 'black', reason: 'checkmate', you: 'won' });
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'e4' })).error, 'game-over');
});

test('an agent that resigns loses', async () => {
  const { room, host, secret } = await seatedAgent();
  assert.equal((await agentCall(room, { op: 'resign', secret })).error, 'game-not-running');
  await humanMove(room, host, 'e4');
  const resigned = await agentCall(room, { op: 'resign', secret });
  assert.deepEqual(resigned.state?.result, { winner: 'white', reason: 'resignation', you: 'lost' });
  const result = (findLastMessage(host.client.incoming, 'room-state')?.payload as { result: unknown }).result;
  assert.deepEqual(result, { winner: 'w', reason: 'resignation' });
});

test('an agent that goes quiet mid-game can be claimed against', async (t) => {
  const tick = freezeTime(t);
  const { room, state, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'Nf3');
  assert.equal(state.storage.alarmAt, Date.now() + AGENT_QUIET_MS);
  tick(AGENT_QUIET_MS);
  await room.alarm();
  assert.equal(state.storage.alarmAt, Date.now() + AGENT_AWAY_MS - AGENT_QUIET_MS);

  tick(AGENT_AWAY_MS - AGENT_QUIET_MS);
  await room.alarm();
  const roomState = findLastMessage(host.client.incoming, 'room-state')?.payload as { claimInMs: number; users: unknown[] };
  assert.equal(roomState.claimInMs, 0);
  assert.equal(roomState.users.length, 1, 'the agent no longer shows as present');

  await sendTo(room, host, 'claim-win');
  const result = (findLastMessage(host.client.incoming, 'room-state')?.payload as { result: unknown }).result;
  assert.deepEqual(result, { winner: 'w', reason: 'abandonment' });
});

test('an agent that comes back in time stops the claim', async (t) => {
  const tick = freezeTime(t);
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'Nf3');
  tick(AGENT_AWAY_MS);
  await room.alarm();
  await agentCall(room, { op: 'state', secret });
  const roomState = findLastMessage(host.client.incoming, 'room-state')?.payload as { claimInMs?: number; users: unknown[] };
  assert.equal(roomState.claimInMs, undefined);
  assert.equal(roomState.users.length, 2);
});

test('the person cannot restart mid-game, and a rematch needs a new code', async () => {
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await sendTo(room, host, 'request-reset');
  assert.deepEqual(findLastMessage(host.client.incoming, 'error')?.payload, { code: 'action-requires-opponent' });

  await agentCall(room, { op: 'resign', secret });
  await sendTo(room, host, 'request-reset');
  assert.ok(findLastMessage(host.client.incoming, 'reset-game'));
  assert.equal((await agentCall(room, { op: 'state', secret })).error, 'invalid-code');
  const next = await inviteAgent(room, host);
  assert.notEqual(next.secret, secret);
});

test('the agent survives the room being reloaded from storage', async () => {
  const { state, secret } = await seatedAgent();
  const { room: reloaded } = await createRoom(state);
  assert.equal((await agentCall(reloaded, { op: 'state', secret })).state?.your_color, 'black');
});

test('an agent calling too often is slowed down', async () => {
  const { room, secret } = await seatedAgent();
  const answers = [];
  for (let i = 0; i < 61; i += 1) {
    answers.push((await agentCall(room, { op: 'state', secret })).error);
  }
  assert.equal(answers.at(-1), 'rate-limited');
  assert.equal(answers.filter((error) => error === 'rate-limited').length, 2);
});

/** A room with an idle socket sleeps between messages. The next event builds the object anew. */
async function wakeFromHibernation(state: Awaited<ReturnType<typeof seatedAgent>>['state']) {
  return (await createRoom(state)).room;
}

test('the player learns that the agent is gone although the room slept in the meantime', async (t) => {
  const tick = freezeTime(t);
  const { room, state, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'Nf3');

  tick(AGENT_AWAY_MS);
  const awake = await wakeFromHibernation(state);
  await awake.alarm();
  const roomState = findLastMessage(host.client.incoming, 'room-state')?.payload as { claimInMs: number; users: unknown[] };
  assert.equal(roomState.users.length, 1);
  assert.equal(roomState.claimInMs, 0);
});

test('an agent that stops calling shows as quiet long before it counts as gone', async (t) => {
  const tick = freezeTime(t);
  const { room, state, host, secret } = await seatedAgent();
  const quiet = () => (findLastMessage(host.client.incoming, 'room-state')?.payload as { users: { quiet?: boolean }[] })
    .users.map((user) => !!user.quiet);
  assert.deepEqual(quiet(), [false, false]);

  tick(AGENT_QUIET_MS);
  const awake = await wakeFromHibernation(state);
  await awake.alarm();
  assert.deepEqual(quiet(), [false, true]);

  await agentCall(awake, { op: 'state', secret });
  assert.deepEqual(quiet(), [false, false]);
});

test('an agent that keeps calling causes no room updates', async (t) => {
  const tick = freezeTime(t);
  const { room, host, secret } = await seatedAgent();
  const before = host.client.incoming.length;
  for (let i = 0; i < 10; i += 1) {
    tick(25_000);
    await agentCall(room, { op: 'state', secret });
    await room.alarm();
  }
  assert.equal(host.client.incoming.length, before);
});

test('a room without an agent gets no extra update when it wakes', async () => {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  const awake = await wakeFromHibernation(state);
  const before = host.client.incoming.length;
  await awake.alarm();
  assert.equal(host.client.incoming.length, before);
});
