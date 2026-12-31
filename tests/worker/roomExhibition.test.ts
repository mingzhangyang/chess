import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { AGENT_AWAY_MS, AGENT_QUIET_MS } from '../../worker/src/AgentSeat';
import { MAX_ROOM_SESSIONS, type RoomDurableObject } from '../../worker/src/RoomDurableObject';
import type { AgentRoomRequest } from '../../worker/src/mcp';
import type { AgentInvitePayload, RoomChatMessage, RoomStatePayload } from '../../shared/realtimeProtocol';
import { closeSocket, createRoom, findLastMessage, flushAsyncWork, joinRoom, parseMessages, seatOf, sendTo, type TestSession } from './roomHarness';

const HOST = { resumeToken: 'aaaaaaaa-0000-4000-8000-000000000001', supportsAbandonment: true };
const GUEST = { resumeToken: 'bbbbbbbb-0000-4000-8000-000000000002', supportsAbandonment: true };

const freezeTime = (t: { mock: { timers: any } }) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return (ms: number) => t.mock.timers.tick(ms);
};

async function agentCall(room: RoomDurableObject, request: AgentRoomRequest) {
  return await room.handleAgentRequest(request) as { error?: string; state?: Record<string, any> };
}

const roomStateOf = (session: TestSession) => findLastMessage(session.client.incoming, 'room-state')?.payload as RoomStatePayload;
const errorOf = (session: TestSession) => (findLastMessage(session.client.incoming, 'error')?.payload as { code: string } | undefined)?.code;
const invitesOf = (session: TestSession) => parseMessages(session.client.incoming)
  .filter(({ type }) => type === 'agent-invite').map(({ payload }) => payload as AgentInvitePayload);

/** Asks for both seats and returns the secret for each. */
async function openExhibition(room: RoomDurableObject, host: TestSession): Promise<{ w: string; b: string }> {
  await sendTo(room, host, 'create-agent-invite', { role: 'exhibition' });
  return latestCodes(host);
}

function latestCodes(host: TestSession): { w: string; b: string } {
  const [white, black] = invitesOf(host).slice(-2);
  assert.deepEqual([white?.color, black?.color], ['w', 'b']);
  assert.deepEqual([white.role, black.role], ['exhibition', 'exhibition']);
  assert.notEqual(white.secret, black.secret);
  return { w: white.secret, b: black.secret };
}

async function runningExhibition() {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  const codes = await openExhibition(room, host);
  await agentCall(room, { op: 'join', secret: codes.w, name: 'Claude' });
  await agentCall(room, { op: 'join', secret: codes.b, name: 'Gemini' });
  return { room, state, host, ...codes };
}

test('the host gives up the seat and gets an invite for each color', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  assert.equal(seatOf(host), 'player/w');
  await openExhibition(room, host);
  assert.equal(seatOf(host), 'spectator/null');
  assert.deepEqual(roomStateOf(host).exhibition, { isHost: true });
  assert.equal(roomStateOf(host).agentAwaited, true);

  const guest = await joinRoom(room, 'Bob', GUEST);
  assert.equal(seatOf(guest), 'spectator/null', 'both seats are taken');
  assert.deepEqual(roomStateOf(guest).exhibition, { isHost: false });
  assert.deepEqual(invitesOf(guest), [], 'only the host sees the codes');
});

test('two agents play each other, each waiting for the other', async () => {
  const { room, host, w, b } = await runningExhibition();
  assert.deepEqual(roomStateOf(host).users.filter((user) => user.agent).map(({ id, name, color }) => ({ id, name, color })), [
    { id: 'agent-w', name: 'Claude', color: 'w' }, { id: 'agent-b', name: 'Gemini', color: 'b' },
  ]);
  assert.equal(roomStateOf(host).agentAwaited, undefined);

  const waiting = agentCall(room, { op: 'wait', secret: b });
  await flushAsyncWork();
  const played = await agentCall(room, { op: 'move', secret: w, move: 'e4' });
  assert.equal(played.state?.status, 'opponent_turn');
  assert.equal((findLastMessage(host.client.incoming, 'chess-move')?.payload as { actorId: string }).actorId, 'agent-w');
  const answer = await waiting;
  assert.equal(answer.state?.your_color, 'black');
  assert.equal(answer.state?.status, 'your_turn');
  assert.equal(answer.state?.last_move, 'e4');

  assert.equal((await agentCall(room, { op: 'move', secret: w, move: 'd4' })).error, 'not-your-turn');
  await agentCall(room, { op: 'move', secret: b, move: 'e5' });
  assert.equal((findLastMessage(host.client.incoming, 'chess-move')?.payload as { actorId: string }).actorId, 'agent-b');
});

test('an agent knows that its opponent is an agent too, and whether that one is there', async () => {
  const { room } = await createRoom();
  const { w, b } = await openExhibition(room, await joinRoom(room, 'Alice', HOST));
  const alone = await agentCall(room, { op: 'join', secret: w, name: 'Claude' });
  assert.equal(alone.state?.your_role, 'exhibition');
  assert.deepEqual(alone.state?.opponent, { name: null, is_ai_agent: true, present: false, away_minutes: 0 });
  await agentCall(room, { op: 'join', secret: b, name: 'Gemini' });
  assert.deepEqual((await agentCall(room, { op: 'state', secret: w })).state?.opponent, { name: 'Gemini', is_ai_agent: true, present: true });
});

test('an agent learns how long it has waited for the other, counted from when it came back itself', async (t) => {
  const tick = freezeTime(t);
  const { room, w, b } = await runningExhibition();
  const opponentOfWhite = async () => (await agentCall(room, { op: 'state', secret: w })).state?.opponent;
  // White keeps calling. Black does not.
  for (let i = 0; i < 5; i += 1) {
    tick(60_000);
    await agentCall(room, { op: 'state', secret: w });
  }
  assert.deepEqual(await opponentOfWhite(), { name: 'Gemini', is_ai_agent: true, present: false, away_minutes: 5 });

  // Then both have stopped. The first one back must not give up at once.
  tick(60 * 60_000);
  assert.equal((await opponentOfWhite())?.away_minutes, 0);
  tick(60_000);
  assert.equal((await opponentOfWhite())?.away_minutes, 1);
  // A new chat takes over with the same code: it has only just begun to wait.
  assert.equal((await agentCall(room, { op: 'join', secret: w, name: 'Claude' })).state?.opponent.away_minutes, 0);
  await agentCall(room, { op: 'state', secret: b });
  assert.equal((await opponentOfWhite())?.present, true);
});

test('a room that never sees the second agent does not keep the first one waiting for good', async (t) => {
  const tick = freezeTime(t);
  const { room } = await createRoom();
  const { w } = await openExhibition(room, await joinRoom(room, 'Alice', HOST));
  tick(30 * 60_000);
  await agentCall(room, { op: 'join', secret: w });
  for (let i = 0; i < 10; i += 1) {
    tick(60_000);
    await agentCall(room, { op: 'state', secret: w });
  }
  assert.equal((await agentCall(room, { op: 'state', secret: w })).state?.opponent.away_minutes, 10);
});

test('the two agents never see what anyone writes, and everyone else sees all of it', async () => {
  const { room, host, w, b } = await runningExhibition();
  const guest = await joinRoom(room, 'Bob', GUEST);
  await sendTo(room, host, 'chat-message', 'Play the Sicilian!');
  await sendTo(room, guest, 'chat-message', 'Resign now');
  await agentCall(room, { op: 'move', secret: w, move: 'e4', text: 'I take the center.' });
  const black = await agentCall(room, { op: 'state', secret: b });
  assert.doesNotMatch(JSON.stringify(black), /Sicilian|Resign now|center/);
  assert.equal(black.state?.messages_for_you, undefined);
  assert.equal((await agentCall(room, { op: 'state', secret: w })).state?.messages_for_you, undefined);
  await agentCall(room, { op: 'say', secret: b, text: 'We shall see.' });

  const late = await joinRoom(room, 'Carol');
  const { messages } = findLastMessage(late.client.incoming, 'chat-history')?.payload as { messages: RoomChatMessage[] };
  assert.deepEqual(messages.map(({ senderName, senderId, agent }) => [senderName, agent && senderId]), [
    ['Alice', undefined], ['Bob', undefined], ['Claude', 'agent-w'], ['Gemini', 'agent-b'],
  ]);
});

test('what the host wrote to an agent before choosing to watch does not reach it', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  await sendTo(room, host, 'create-agent-invite', { role: 'opponent' });
  await sendTo(room, host, 'chat-message', 'Go easy on me');
  const { b } = await openExhibition(room, host);
  assert.equal((await agentCall(room, { op: 'join', secret: b })).state?.messages_for_you, undefined);
});

test('one agent cannot use up the calls of the other', async () => {
  const { room, w, b } = await runningExhibition();
  let refused = false;
  for (let i = 0; i < 70 && !refused; i += 1) {
    refused = (await agentCall(room, { op: 'state', secret: w })).error === 'rate-limited';
  }
  assert.ok(refused);
  assert.equal((await agentCall(room, { op: 'state', secret: b })).error, undefined);
});

test('until an agent joins, the host can go back to playing with the invite already sent', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  await sendTo(room, host, 'create-agent-invite');
  const [{ secret }] = invitesOf(host);
  const codes = await openExhibition(room, host);
  assert.equal(codes.b, secret, 'the message already copied stays valid');

  await sendTo(room, host, 'create-agent-invite', { role: 'coach' });
  assert.equal(seatOf(host), 'player/w');
  assert.equal(roomStateOf(host).exhibition, undefined);
  assert.deepEqual(invitesOf(host).at(-1), { secret, color: 'b', role: 'coach' });
  assert.deepEqual(await agentCall(room, { op: 'join', secret: codes.w }), { error: 'invalid-code' });
  assert.equal((await agentCall(room, { op: 'join', secret })).state?.your_role, 'coach');
});

test('a host who had Black gets Black back', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  await sendTo(room, host, 'create-agent-invite');
  await sendTo(room, host, 'request-swap');
  assert.equal(seatOf(host), 'player/b');
  const codes = await openExhibition(room, host);
  await sendTo(room, host, 'create-agent-invite', { role: 'opponent' });
  assert.equal(seatOf(host), 'player/b');
  assert.equal((await agentCall(room, { op: 'join', secret: codes.w })).state?.your_color, 'white');
});

test('cancelling gives the host the seat back and the other one to a waiting friend', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  const { w, b } = await openExhibition(room, host);
  const guest = await joinRoom(room, 'Bob', GUEST);
  await sendTo(room, guest, 'cancel-agent-invite');
  assert.equal(seatOf(guest), 'spectator/null', 'only the host can cancel');
  await sendTo(room, host, 'cancel-agent-invite');
  assert.equal(seatOf(host), 'player/w');
  assert.equal(seatOf(guest), 'player/b');
  for (const secret of [w, b]) assert.deepEqual(await agentCall(room, { op: 'join', secret }), { error: 'invalid-code' });
});

test('once an agent has joined, the host stays a watcher', async (t) => {
  const tick = freezeTime(t);
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  const { w, b } = await openExhibition(room, host);
  await agentCall(room, { op: 'join', secret: w });
  tick(AGENT_AWAY_MS);
  await sendTo(room, host, 'cancel-agent-invite');
  await sendTo(room, host, 'create-agent-invite', { role: 'opponent' });
  assert.equal(seatOf(host), 'spectator/null');
  assert.deepEqual(latestCodes(host), { w, b }, 'the same codes again');
});

test('watching is not offered with a clock, against a person or while an agent plays', async () => {
  const setups: [string, (room: RoomDurableObject) => Promise<TestSession>][] = [
    ['timed', (room) => joinRoom(room, 'Alice', { ...HOST, timeControl: { initialMs: 300_000, incrementMs: 0 } })],
    ['matched', (room) => joinRoom(room, 'Alice', { ...HOST, color: 'w' })],
    ['a person', async (room) => {
      const host = await joinRoom(room, 'Alice', HOST);
      await joinRoom(room, 'Bob', GUEST);
      return host;
    }],
    ['an agent', async (room) => {
      const host = await joinRoom(room, 'Alice', HOST);
      await sendTo(room, host, 'create-agent-invite');
      await agentCall(room, { op: 'join', secret: invitesOf(host)[0].secret });
      return host;
    }],
    ['a spectator', async (room) => {
      await joinRoom(room, 'Alice', HOST);
      await joinRoom(room, 'Bob', GUEST);
      return joinRoom(room, 'Carol');
    }],
  ];
  for (const [label, setup] of setups) {
    const { room } = await createRoom();
    const asker = await setup(room);
    const seat = seatOf(asker);
    await sendTo(room, asker, 'create-agent-invite', { role: 'exhibition' });
    assert.equal(errorOf(asker), 'agent-invite-unavailable', label);
    assert.equal(seatOf(asker), seat, label);
  }
});

test('after a reload the host is still the host and gets the codes again', async () => {
  const { room, state, host, w, b } = await runningExhibition();
  await closeSocket(room, host);
  const stranger = await joinRoom(room, 'Alice', GUEST);
  assert.equal(roomStateOf(stranger).exhibition?.isHost, false, 'the name proves nothing');
  const back = await joinRoom(room, 'Alice', HOST);
  assert.equal(seatOf(back), 'spectator/null');
  assert.equal(roomStateOf(back).exhibition?.isHost, true);
  assert.deepEqual(latestCodes(back), { w, b });

  // Also once the room itself was restarted.
  state.loseSockets();
  const { room: restarted } = await createRoom(state);
  const again = await joinRoom(restarted, 'Alice', HOST);
  assert.deepEqual(latestCodes(again), { w, b });
  assert.equal((await agentCall(restarted, { op: 'move', secret: w, move: 'e4' })).error, undefined);
  assert.equal((await agentCall(restarted, { op: 'state', secret: b })).state?.status, 'your_turn');
});

test('the host gets into a room full of watchers', async () => {
  const { room, host } = await runningExhibition();
  await closeSocket(room, host);
  for (let i = 0; i < MAX_ROOM_SESSIONS; i += 1) await joinRoom(room, `Watcher ${i}`);
  const back = await joinRoom(room, 'Alice', HOST);
  assert.equal(roomStateOf(back)?.exhibition?.isHost, true);
});

test('only the host can stop the game, which then has no winner', async () => {
  const { room, host, w, b } = await runningExhibition();
  const guest = await joinRoom(room, 'Bob', GUEST);
  await agentCall(room, { op: 'move', secret: w, move: 'e4' });
  await sendTo(room, guest, 'stop-game');
  assert.equal(errorOf(guest), 'spectator-cannot-request-action');
  assert.equal(roomStateOf(guest).result, undefined);

  const waiting = agentCall(room, { op: 'wait', secret: w });
  await flushAsyncWork();
  await sendTo(room, host, 'stop-game');
  assert.deepEqual(roomStateOf(guest).result, { winner: null, reason: 'stopped' });
  for (const { state } of [await waiting, await agentCall(room, { op: 'wait', secret: b })]) {
    assert.equal(state?.status, 'game_over');
    assert.deepEqual(state?.result, { winner: null, reason: 'stopped', you: null });
  }
  await sendTo(room, host, 'stop-game');
  assert.equal(errorOf(host), 'game-not-running');
});

test('the host can also stop while the second agent has yet to come, but not before the first', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  const { w } = await openExhibition(room, host);
  await sendTo(room, host, 'stop-game');
  assert.equal(errorOf(host), 'game-not-running');
  await agentCall(room, { op: 'join', secret: w });
  await sendTo(room, host, 'stop-game');
  assert.deepEqual(roomStateOf(host).result, { winner: null, reason: 'stopped' });
});

test('a player cannot stop a game against a person or an agent', async () => {
  const { room } = await createRoom();
  const host = await joinRoom(room, 'Alice', HOST);
  await sendTo(room, host, 'create-agent-invite');
  await agentCall(room, { op: 'join', secret: invitesOf(host)[0].secret });
  await sendTo(room, host, 'stop-game');
  assert.equal(errorOf(host), 'spectator-cannot-request-action');
  assert.equal(roomStateOf(host).result, undefined);
});

test('a rematch takes two new codes, and each agent still learns how its game ended', async () => {
  const { room, state, host, w, b } = await runningExhibition();
  const guest = await joinRoom(room, 'Bob', GUEST);
  await sendTo(room, host, 'request-reset');
  assert.equal(errorOf(host), 'spectator-cannot-reset', 'not in the middle of a game');
  for (const [secret, move] of [[w, 'f3'], [b, 'e5'], [w, 'g4'], [b, 'Qh4#']]) await agentCall(room, { op: 'move', secret, move });
  await sendTo(room, guest, 'request-reset');
  assert.equal(errorOf(guest), 'spectator-cannot-reset');
  assert.equal(roomStateOf(guest).fenHistory?.length ?? 1, 1);

  await sendTo(room, host, 'request-reset');
  assert.equal(roomStateOf(host).fen, new Chess().fen());
  assert.deepEqual(roomStateOf(host).exhibition, { isHost: true });
  const next = latestCodes(host);
  assert.equal(new Set([w, b, next.w, next.b]).size, 4);

  const { room: restarted } = await createRoom(state);
  assert.equal((await agentCall(restarted, { op: 'state', secret: w })).state?.result.you, 'lost');
  assert.equal((await agentCall(restarted, { op: 'wait', secret: b })).state?.result.you, 'won');
  assert.equal((await agentCall(restarted, { op: 'join', secret: next.w })).state?.status, 'your_turn');
});

test('everyone learns which agent has gone quiet, and its name stays on the board', async (t) => {
  const tick = freezeTime(t);
  const { room, state, host, w, b } = await runningExhibition();
  const quiet = () => roomStateOf(host).users.filter((user) => user.agent).map((user) => [user.name, !!user.quiet]);
  tick(AGENT_QUIET_MS - 1);
  await agentCall(room, { op: 'state', secret: w });
  assert.equal(state.storage.alarmAt, Date.now() + 1, 'the first to go quiet sets the alarm');
  tick(1);
  await room.alarm();
  assert.deepEqual(quiet(), [['Claude', false], ['Gemini', true]]);
  tick(AGENT_AWAY_MS);
  await room.alarm();
  assert.deepEqual(quiet(), [['Claude', true], ['Gemini', true]]);
  assert.equal(roomStateOf(host).agentAwaited, undefined);
  assert.equal(roomStateOf(host).claimInMs, undefined, 'nobody wins because an agent stopped');

  // The same code goes on, from the same chat or a new one.
  await agentCall(room, { op: 'join', secret: b, name: 'Gemini' });
  assert.deepEqual(quiet(), [['Claude', true], ['Gemini', false]]);
});

test('a single seat stored by an earlier version is read', async () => {
  const { state } = await createRoom();
  const secret = 'A'.repeat(32);
  await state.storage.put('agent-seat', {
    color: 'b', role: 'opponent', secret, inviter: HOST.resumeToken, name: 'Claude', joinedAt: Date.now(), lastSeenAt: Date.now(),
    messages: [], takeback: null, reviewFrom: null,
  });
  await state.storage.put('ended-agent-game', { secret: 'B'.repeat(32), state: { status: 'game_over' } });
  const { room } = await createRoom(state);
  const answer = await agentCall(room, { op: 'state', secret });
  assert.equal(answer.state?.your_color, 'black');
  assert.deepEqual(await agentCall(room, { op: 'state', secret: 'B'.repeat(32) }), { state: { status: 'game_over' } });
});
