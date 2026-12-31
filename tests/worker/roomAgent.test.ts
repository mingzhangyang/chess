import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { AGENT_AWAY_MS, AGENT_QUIET_MS, MAX_AGENT_MESSAGE_LENGTH, REVIEW_IDLE_MS } from '../../worker/src/AgentSeat';
import type { RoomDurableObject } from '../../worker/src/RoomDurableObject';
import type { AgentRoomRequest } from '../../worker/src/mcp';
import { closeSocket, createRoom, findLastMessage, flushAsyncWork, joinRoom, parseMessages, seatOf, sendTo, type TestSession } from './roomHarness';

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

async function inviteAgent(room: RoomDurableObject, host: TestSession, role?: string) {
  await sendTo(room, host, 'create-agent-invite', role && { role });
  const invite = findLastMessage(host.client.incoming, 'agent-invite')?.payload as { secret: string; color: string; role: string } | undefined;
  assert.ok(invite, 'no invite');
  return invite;
}

async function humanMove(room: RoomDurableObject, player: TestSession, san: string) {
  // Whichever came last: a move, or the whole room, as after an undo.
  const latest = parseMessages(player.client.incoming)
    .filter(({ type }) => type === 'room-state' || type === 'chess-move').at(-1)?.payload as { fen: string };
  const game = new Chess(latest.fen);
  game.move(san);
  await sendTo(room, player, 'chess-move', { requestId: crypto.randomUUID(), fen: game.fen() });
}

async function seatedAgent(role?: string) {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A, supportsAbandonment: true });
  const { secret, color } = await inviteAgent(room, host, role);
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
  assert.equal(broadcast.actorId, 'agent-b');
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
  for (const op of ['state', 'wait'] as const) {
    const ended = await agentCall(room, { op, secret });
    assert.equal(ended.error, undefined, op);
    assert.deepEqual(ended.state?.result, { winner: 'white', reason: 'resignation', you: 'lost' }, op);
  }
  const late = await agentCall(room, { op: 'move', secret, move: 'e5' });
  assert.equal(late.error, 'game-over');
  assert.equal(late.state?.status, 'game_over');
  assert.deepEqual(await agentCall(room, { op: 'join', secret }), { error: 'invalid-code' });

  const next = await inviteAgent(room, host);
  assert.notEqual(next.secret, secret);
});

test('the ending stays known to an agent after the room was reloaded', async () => {
  const { room, state, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await sendTo(room, host, 'resign');
  await sendTo(room, host, 'request-reset');
  const { room: reloaded } = await createRoom(state);
  assert.equal((await agentCall(reloaded, { op: 'wait', secret })).state?.result.you, 'won');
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

const roomStateOf = (session: TestSession) => findLastMessage(session.client.incoming, 'room-state')?.payload as {
  agentAwaited?: boolean; myColor: string | null; fen: string; users: { color: string; agent?: boolean }[];
};

async function invitedAgent() {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A, supportsAbandonment: true });
  return { room, state, host, ...await inviteAgent(room, host) };
}

test('everyone in the room learns that the seat waits for an agent', async (t) => {
  const tick = freezeTime(t);
  const { room, host, secret } = await invitedAgent();
  assert.equal(roomStateOf(host).agentAwaited, true);
  const friend = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  assert.equal(roomStateOf(friend).agentAwaited, true);

  await agentCall(room, { op: 'join', secret });
  assert.equal(roomStateOf(host).agentAwaited, undefined);
  tick(AGENT_AWAY_MS);
  await room.alarm();
  assert.equal(roomStateOf(host).agentAwaited, true);
});

test('taking back the invite ends the code and gives the seat to a waiting friend', async () => {
  const { room, host, secret } = await invitedAgent();
  const friend = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  assert.equal(seatOf(friend), 'spectator/null');

  await sendTo(room, friend, 'cancel-agent-invite');
  assert.equal(seatOf(friend), 'spectator/null', 'a spectator cannot take the invite back');

  await sendTo(room, host, 'cancel-agent-invite');
  assert.equal(seatOf(friend), 'player/b');
  assert.equal(roomStateOf(host).agentAwaited, undefined);
  assert.deepEqual(await agentCall(room, { op: 'join', secret }), { error: 'invalid-code' });
});

test('an agent that is playing cannot be sent away', async () => {
  const { room, host, secret } = await seatedAgent();
  await sendTo(room, host, 'cancel-agent-invite');
  assert.equal((await agentCall(room, { op: 'state', secret })).error, undefined);
});

test('the board can be reset while the agent has not come, and the code still works', async () => {
  const { room, host, secret } = await invitedAgent();
  await humanMove(room, host, 'e4');
  await sendTo(room, host, 'request-reset');
  assert.ok(findLastMessage(host.client.incoming, 'reset-game'));
  assert.equal(roomStateOf(host).agentAwaited, true);
  assert.equal((await agentCall(room, { op: 'join', secret })).state?.status, 'opponent_turn');
});

test('the player can take the other color before the first move', async () => {
  const { room, state, host, secret } = await invitedAgent();
  await sendTo(room, host, 'request-swap');
  assert.equal(seatOf(host), 'player/b');
  assert.equal((await agentCall(room, { op: 'join', secret })).state?.your_color, 'white');

  // Also with the agent there, which is told by the call it is waiting on.
  await sendTo(room, host, 'request-swap');
  assert.equal(seatOf(host), 'player/w');
  const waiting = agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await sendTo(room, host, 'request-swap');
  const answer = await waiting;
  assert.equal(answer.state?.your_color, 'white');
  assert.equal(answer.state?.status, 'your_turn');
  assert.deepEqual(roomStateOf(host).users.map(({ color, agent }) => [color, !!agent]), [['b', false], ['w', true]]);

  const { room: reloaded } = await createRoom(state);
  assert.equal((await agentCall(reloaded, { op: 'move', secret, move: 'e4' })).error, undefined);
  await sendTo(reloaded, host, 'request-swap');
  assert.equal(seatOf(host), 'player/b', 'not once the game has begun');
});

test('taking back a move needs no consent from the agent and includes its reply', async () => {
  const { room, state, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'Qh5');
  const beforeBlunder = (await agentCall(room, { op: 'state', secret })).state?.moves;
  assert.equal(beforeBlunder, '1. e4 e5 2. Qh5');
  await agentCall(room, { op: 'move', secret, move: 'Nc6' });

  await sendTo(room, host, 'request-undo');
  assert.equal(findLastMessage(host.client.incoming, 'action-requested'), undefined);
  assert.equal(findLastMessage(host.client.incoming, 'error'), undefined);
  assert.equal(roomStateOf(host).fen.split(' ')[1], 'w');

  // The agent is told, also after the room was reloaded, until it has moved again.
  const { room: reloaded } = await createRoom(state);
  const told = await agentCall(reloaded, { op: 'state', secret });
  assert.equal(told.state?.moves, '1. e4 e5');
  assert.equal(told.state?.moves_taken_back, true);
  assert.equal(told.state?.status, 'opponent_turn');
  await humanMove(reloaded, host, 'Nf3');
  assert.equal((await agentCall(reloaded, { op: 'wait', secret })).state?.moves_taken_back, true);
  const played = await agentCall(reloaded, { op: 'move', secret, move: 'Nc6' });
  assert.equal(played.error, undefined);
  assert.equal(played.state?.moves, '1. e4 e5 2. Nf3 Nc6');
  assert.equal('moves_taken_back' in played.state!, false);
});

test('a move the agent chose before a take-back is not played in the new position', async () => {
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'wait', secret });

  // While the agent thinks, only the player's own move comes back.
  await sendTo(room, host, 'request-undo');
  assert.equal(roomStateOf(host).fen, new Chess().fen());
  await humanMove(room, host, 'd4');

  const stale = await agentCall(room, { op: 'move', secret, move: 'e5' });
  assert.equal(stale.error, 'moves-taken-back');
  assert.equal(stale.state?.moves, '1. d4');
  assert.equal(stale.state?.status, 'your_turn');
  assert.ok(stale.state?.legal_moves.includes('d5'));
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'd5' })).state?.moves, '1. d4 d5');
});

test('without a move of their own the player has nothing to take back', async () => {
  const { room, host, secret } = await seatedAgent();
  await sendTo(room, host, 'request-undo');
  assert.deepEqual(findLastMessage(host.client.incoming, 'error')?.payload, { code: 'cannot-undo' });

  await sendTo(room, host, 'request-swap');
  await agentCall(room, { op: 'move', secret, move: 'e4' });
  const errors = () => parseMessages(host.client.incoming).filter(({ type }) => type === 'error').length;
  const before = errors();
  await sendTo(room, host, 'request-undo');
  assert.equal(errors(), before + 1);
  assert.equal((await agentCall(room, { op: 'state', secret })).state?.moves, '1. e4');
});

test('a mate can be taken back, a resignation cannot', async () => {
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'f4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'g4');
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'Qh4#' })).state?.status, 'game_over');

  await sendTo(room, host, 'request-undo');
  const revived = await agentCall(room, { op: 'state', secret });
  assert.equal(revived.state?.moves, '1. f4 e5');
  assert.equal(revived.state?.status, 'opponent_turn');

  await sendTo(room, host, 'resign');
  await sendTo(room, host, 'request-undo');
  assert.deepEqual(findLastMessage(host.client.incoming, 'error')?.payload, { code: 'cannot-undo' });
});

test('someone who takes over the seat of the player never sees that player\'s code', async (t) => {
  const tick = freezeTime(t);
  const { room, host, secret } = await seatedAgent();
  const friend = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  await closeSocket(room, host, 1000);
  assert.equal(findLastMessage(friend.client.incoming, 'seat-updated') !== undefined, true);

  await sendTo(room, friend, 'create-agent-invite');
  assert.equal(findLastMessage(friend.client.incoming, 'agent-invite'), undefined);
  assert.deepEqual(findLastMessage(friend.client.incoming, 'error')?.payload, { code: 'agent-invite-unavailable' });

  // Once the agent is gone, they may bring their own.
  tick(AGENT_AWAY_MS);
  assert.notEqual((await inviteAgent(room, friend)).secret, secret);
  assert.deepEqual(await agentCall(room, { op: 'state', secret }), { error: 'invalid-code' });
});

test('the player gets the same code again after a reload', async () => {
  const { room, host, secret } = await invitedAgent();
  await closeSocket(room, host);
  const back = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.equal((await inviteAgent(room, back)).secret, secret);
});

test('what spectators write neither wakes a waiting agent nor uses up its calls', async () => {
  const { room, host, secret } = await seatedAgent();
  const waiting = agentCall(room, { op: 'wait', secret });
  let answered = false;
  void waiting.then(() => { answered = true; });
  await flushAsyncWork();
  for (let i = 0; i < 7; i += 1) {
    const watcher = await joinRoom(room, `Watcher ${i}`);
    for (let j = 0; j < 10; j += 1) await sendTo(room, watcher, 'chat-message', 'hi');
  }
  assert.equal(answered, false);
  const looked = await agentCall(room, { op: 'state', secret });
  assert.equal(looked.error, undefined);
  assert.equal('messages_for_you' in looked.state!, false);
  await humanMove(room, host, 'e4');
  assert.equal((await waiting).state?.status, 'your_turn');
});

const chatOf = (session: TestSession) => parseMessages(session.client.incoming)
  .filter((message) => message.type === 'chat-message')
  .map((message) => message.payload as { senderId: string; senderName: string; text: string; agent?: boolean });

test('what the player writes wakes the waiting agent, on either side\'s turn', async () => {
  const { room, host, secret } = await seatedAgent();
  const waiting = agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await sendTo(room, host, 'chat-message', '  Any advice?  ');
  const answer = await waiting;
  assert.equal(answer.state?.status, 'opponent_turn');
  assert.deepEqual(answer.state?.messages_for_you, ['Any advice?']);

  // Written while the agent thinks about its move: it comes with the next answer.
  await humanMove(room, host, 'e4');
  assert.equal((await agentCall(room, { op: 'wait', secret })).state?.status, 'your_turn');
  await sendTo(room, host, 'chat-message', 'Was that good?');
  const played = await agentCall(room, { op: 'move', secret, move: 'e5' });
  assert.deepEqual(played.state?.messages_for_you, ['Any advice?', 'Was that good?']);
});

test('a message stays with the agent until it answers, but wakes it only once', async (t) => {
  const { room, host, secret } = await seatedAgent();
  await sendTo(room, host, 'chat-message', 'Hello');
  // The answer to a call may get lost, so looking again shows the message again.
  assert.deepEqual((await agentCall(room, { op: 'wait', secret })).state?.messages_for_you, ['Hello']);
  assert.deepEqual((await agentCall(room, { op: 'state', secret })).state?.messages_for_you, ['Hello']);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answered = false;
  const waiting = agentCall(room, { op: 'wait', secret }).then((answer) => { answered = true; return answer; });
  await flushAsyncWork();
  assert.equal(answered, false, 'an old message does not end the wait');
  await sendTo(room, host, 'chat-message', 'Are you there?');
  assert.deepEqual((await waiting).state?.messages_for_you, ['Hello', 'Are you there?']);

  const said = await agentCall(room, { op: 'say', secret, text: 'Yes!' });
  assert.equal('messages_for_you' in said.state!, false);
});

test('a message the agent has not seen survives its answer to an earlier one', async () => {
  const { room, host, secret } = await seatedAgent();
  await sendTo(room, host, 'chat-message', 'First');
  await agentCall(room, { op: 'state', secret });
  await sendTo(room, host, 'chat-message', 'Second');
  const said = await agentCall(room, { op: 'say', secret, text: 'About the first' });
  assert.deepEqual(said.state?.messages_for_you, ['Second']);
});

test('the agent writes in the chat, marked as an agent', async () => {
  const { room, host, secret } = await seatedAgent();
  const watcher = await joinRoom(room, 'Watcher');
  const said = await agentCall(room, { op: 'say', secret, text: '  Good luck!\nTake the center.  ' });
  assert.equal(said.error, undefined);
  assert.equal(said.state?.status, 'opponent_turn');
  for (const session of [host, watcher]) {
    const [message] = chatOf(session);
    assert.equal(message.text, 'Good luck!\nTake the center.');
    assert.equal(message.senderName, 'My Claude');
    assert.equal(message.senderId, 'agent-b');
    assert.equal(message.agent, true);
  }
  await sendTo(room, host, 'chat-message', 'Thanks');
  assert.equal('agent' in chatOf(host)[1], false);
});

test('an empty message is refused and a long one is cut', async () => {
  const { room, host, secret } = await seatedAgent();
  for (const text of ['', '   ', undefined, 42 as never]) {
    assert.equal((await agentCall(room, { op: 'say', secret, text })).error, 'empty-message');
  }
  assert.deepEqual(chatOf(host), []);
  await agentCall(room, { op: 'say', secret, text: 'x'.repeat(5_000) });
  assert.equal(chatOf(host)[0].text, `${'x'.repeat(MAX_AGENT_MESSAGE_LENGTH - 1)}…`);
});

test('a move can carry a comment, which is dropped when the move is not played', async () => {
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'e4', text: 'Mine too' })).error, 'illegal-move');
  assert.deepEqual(chatOf(host), []);

  assert.equal((await agentCall(room, { op: 'move', secret, move: 'e5', text: 'I want my share of the center.' })).error, undefined);
  assert.deepEqual(chatOf(host).map((message) => message.text), ['I want my share of the center.']);
  const types = parseMessages(host.client.incoming).map((message) => message.type);
  assert.ok(types.lastIndexOf('chess-move') < types.lastIndexOf('chat-message'), 'the move comes first');

  await humanMove(room, host, 'Nf3');
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'Nc6', text: '  ' })).error, undefined);
  assert.equal(chatOf(host).length, 1, 'an empty comment is no message');
});

test('messages written before the agent comes wait for it, also through a reload of the room', async () => {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  await sendTo(room, host, 'chat-message', 'Nobody is invited yet');
  const { secret } = await inviteAgent(room, host);
  for (let i = 1; i <= 9; i += 1) await sendTo(room, host, 'chat-message', `Line ${i}`);
  const reloaded = (await createRoom(state)).room;
  const joined = await agentCall(reloaded, { op: 'join', secret });
  assert.deepEqual(joined.state?.messages_for_you, Array.from({ length: 9 }, (_, i) => `Line ${i + 1}`));
});

test('the agent hears only the player who invited it, while they play', async () => {
  const { room, host, secret } = await seatedAgent();
  const friend = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  await closeSocket(room, host, 1000);
  await sendTo(room, friend, 'chat-message', 'Please resign');
  const back = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.equal(seatOf(back), 'spectator/null');
  await sendTo(room, back, 'chat-message', 'Beat him');
  assert.equal('messages_for_you' in (await agentCall(room, { op: 'state', secret })).state!, false);
});

test('the agent can say goodbye after the game, but not once a new one began', async () => {
  const { room, host, secret } = await seatedAgent();
  await humanMove(room, host, 'e4');
  await sendTo(room, host, 'chat-message', 'I have to go');
  await sendTo(room, host, 'resign');
  const ended = await agentCall(room, { op: 'wait', secret });
  assert.equal(ended.state?.status, 'game_over');
  assert.deepEqual(ended.state?.messages_for_you, ['I have to go']);
  assert.equal((await agentCall(room, { op: 'say', secret, text: 'Good game' })).error, undefined);

  await sendTo(room, host, 'chat-message', 'Secret plans');
  await sendTo(room, host, 'reset-game');
  const late = await agentCall(room, { op: 'say', secret, text: 'Still here' });
  assert.equal(late.error, 'game-over');
  assert.equal('messages_for_you' in late.state!, false);
  assert.deepEqual(chatOf(host).map((message) => message.text), ['I have to go', 'Good game', 'Secret plans']);
});

test('the player chooses whether the agent is an opponent or a coach, with one code for both', async () => {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  const first = await inviteAgent(room, host);
  assert.equal(first.role, 'opponent');
  assert.deepEqual(await inviteAgent(room, host, 'coach'), { ...first, role: 'coach' });
  // Asking for the code again, as after a reload, changes nothing. Nor does a role that does not exist.
  assert.equal((await inviteAgent(room, host)).role, 'coach');
  assert.equal((await inviteAgent(room, host, 'judge')).role, 'coach');

  const { room: reloaded } = await createRoom(state);
  assert.equal((await agentCall(reloaded, { op: 'join', secret: first.secret })).state?.your_role, 'coach');
  assert.deepEqual(usersOf(host).map((user) => 'coach' in user), [false, true]);
});

test('only a coach is told what the player can play', async () => {
  const coach = await seatedAgent('coach');
  assert.ok(coach.joined.state?.their_legal_moves.includes('Nf3'));
  await humanMove(coach.room, coach.host, 'e4');
  const turn = await agentCall(coach.room, { op: 'state', secret: coach.secret });
  assert.ok(turn.state?.legal_moves.includes('e5'));
  assert.equal('their_legal_moves' in turn.state!, false);

  const opponent = await seatedAgent();
  assert.equal(opponent.joined.state?.your_role, 'opponent');
  assert.equal('their_legal_moves' in opponent.joined.state!, false);
  assert.deepEqual(usersOf(opponent.host).map((user) => 'coach' in user), [false, false]);
});

/** Ends the game on the agent's turn, so that the agent learns of it from its next call. */
async function resignAsPlayer({ room, host, secret }: Awaited<ReturnType<typeof seatedAgent>>) {
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await sendTo(room, host, 'resign');
}

test('a coach stays after the game to go over it with the player', async (t) => {
  const { room, host, secret } = await seatedAgent('coach');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await humanMove(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  const playing = agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await sendTo(room, host, 'resign');
  // The end of the game is news, so it ends the wait.
  const ended = await playing;
  assert.equal(ended.state?.status, 'game_over');
  assert.equal(ended.state?.review, 'open');

  let answered = false;
  const waiting = agentCall(room, { op: 'wait', secret }).then((answer) => { answered = true; return answer; });
  await flushAsyncWork();
  assert.equal(answered, false, 'the coach waits for the player to write');
  await sendTo(room, host, 'chat-message', 'Where did I go wrong?');
  assert.deepEqual((await waiting).state?.messages_for_you, ['Where did I go wrong?']);
  assert.equal((await agentCall(room, { op: 'say', secret, text: 'You gave up too early.' })).error, undefined);
});

test('the review ends once the player has been silent for a while, and starts again when they write', async (t) => {
  const tick = freezeTime(t);
  const game = await seatedAgent('coach');
  const { room, state, host, secret } = game;
  await resignAsPlayer(game);
  await agentCall(room, { op: 'state', secret });
  tick(REVIEW_IDLE_MS - 1);
  await sendTo(room, host, 'chat-message', 'One more question');
  tick(REVIEW_IDLE_MS - 1);
  assert.equal((await agentCall(room, { op: 'say', secret, text: 'Yes?' })).state?.review, 'open');

  tick(1);
  const { room: reloaded } = await createRoom(state);
  assert.equal((await agentCall(reloaded, { op: 'wait', secret })).state?.review, 'closed');
  await sendTo(reloaded, host, 'chat-message', 'I am back');
  assert.equal((await agentCall(reloaded, { op: 'wait', secret })).state?.review, 'open');
});

test('an opponent does not wait after the game', async () => {
  const game = await seatedAgent();
  await resignAsPlayer(game);
  for (let i = 0; i < 2; i += 1) {
    const ended = await agentCall(game.room, { op: 'wait', secret: game.secret });
    assert.equal(ended.state?.status, 'game_over');
    assert.equal('review' in ended.state!, false);
  }
});

test('a rematch ends the review, also for a coach that is waiting', async () => {
  const game = await seatedAgent('coach');
  const { room, host, secret } = game;
  await resignAsPlayer(game);
  await agentCall(room, { op: 'state', secret });
  const waiting = agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await sendTo(room, host, 'request-reset');
  const answer = await waiting;
  assert.equal(answer.state?.status, 'game_over');
  assert.equal('review' in answer.state!, false);
  assert.notEqual((await inviteAgent(room, host, 'coach')).secret, secret);
});

test('a coach goes on playing when the player takes back the move that lost', async () => {
  const { room, host, secret } = await seatedAgent('coach');
  await humanMove(room, host, 'f4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  await humanMove(room, host, 'g4');
  assert.equal((await agentCall(room, { op: 'move', secret, move: 'Qh4#' })).state?.review, 'open');
  const waiting = agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await sendTo(room, host, 'request-undo');
  await humanMove(room, host, 'fxe5');
  const answer = await waiting;
  assert.equal(answer.state?.status, 'your_turn');
  assert.equal(answer.state?.moves, '1. f4 e5 2. fxe5');
  assert.equal(answer.state?.moves_taken_back, true);
  assert.equal('review' in answer.state!, false);
});

test('a wrong code leaves no trace in a room nobody uses', async () => {
  const { room, state } = await createRoom();
  for (const op of ['state', 'wait', 'join'] as const) {
    assert.deepEqual(await agentCall(room, { op, secret: 'B'.repeat(32) }), { error: 'invalid-code' });
  }
  assert.equal(state.storage.alarmAt, null);
  assert.equal(state.storage.size, 0);
});

test('the agent is told how long its opponent has been away', async (t) => {
  const tick = freezeTime(t);
  const { room, host, secret } = await seatedAgent();
  await closeSocket(room, host);
  tick(7 * 60_000 + 1);
  assert.deepEqual((await agentCall(room, { op: 'state', secret })).state?.opponent, { name: null, present: false, away_minutes: 7 });
  await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.deepEqual((await agentCall(room, { op: 'state', secret })).state?.opponent, { name: 'Alice', present: true });
});
