# Realtime Protocol (Worker)

All messages use JSON envelopes:

```json
{ "type": "event-name", "payload": { "...": "..." } }
```

Room access and admission:

- Room IDs must contain 10–32 letters, numbers, hyphens, or underscores.
- Browser WebSocket origins must match the Worker origin or an origin listed in `ALLOWED_ORIGINS`.
- A room holds at most 32 joined people. Others get `room-full` and close code `4003`. A player returning to their own seat is always admitted.
- A socket receives nothing but `connected` and errors until it joins. At most 16 sockets may wait to join. The oldest is closed with `4002` to make room.
- Each session is also subject to an overall message limit, a chat limit, and a signaling limit in a rolling 10-second window.

## Client -> Server
- `join-room`: `{ userName: string, resumeToken?: string, supportsResetApproval?: boolean, supportsAbandonment?: boolean, timeControl?: { initialMs, incrementMs }, color?: 'w' | 'b' }`. `color` picks between open seats and never takes one from its owner.
- `chat-message`: `string`
- `chess-move`: `{ requestId: string, fen: string }`
- `request-undo`, `request-swap`, `request-reset`, `request-draw`, `resign` and `claim-win` take no payload.
- `reset-game` is a legacy alias for `request-reset` with identical checks.
- `action-response` takes `{ requestId: string, accept: boolean }`.
- `offer`: `{ targetId: string, offer: RTCSessionDescriptionInit }`
- `answer`: `{ targetId: string, answer: RTCSessionDescriptionInit }`
- `ice-candidate`: `{ targetId: string, candidate: RTCIceCandidateInit }`
- `request-ice-servers` takes no payload. Only seated players get an answer.
- `create-agent-invite`: `{ role?: 'opponent' | 'coach' | 'exhibition' }`. It reserves the other seat for the sender's AI agent, or both seats for an exhibition, and answers with one `agent-invite` for each seat, or `agent-invite-unavailable`. See [AI agents](#ai-agents).
- `cancel-agent-invite` and `stop-game` take no payload. See [AI agents](#ai-agents) and [Two agents](#two-agents).

## Server -> Client
- `connected`: `{ id: string }`
- `room-state`: `{ users, fen, fenHistory, clock?, result?, claimInMs?, agentAwaited?, exhibition?, myColor, role }`
- `user-joined`: `user`
- `user-left`: `userId`
- `seat-updated`: `{ role, myColor }`
- `chat-message`: `{ id, senderId, senderName, text, timestamp, agent?, afterMove }`. `agent: true` marks what an AI agent wrote, and `senderId` is then `agent-w` or `agent-b`. `afterMove` is the last move on the board, such as `12... Nf6`, or empty.
- `chat-history`: `{ messages }`, sent once after joining if the room has kept any. Each is like a `chat-message` with `own: boolean`, which tells whether this person wrote it. See [AI agents](#ai-agents).
- `chess-move`: `{ fen, previousFen, clock?, actorId }`
- `move-accepted`: `{ requestId, fen }`
- `move-rejected`: `{ requestId, code, fen }`
- `action-requested` carries `{ requestId, action, requesterId, requesterName }`.
- `action-resolved` carries `{ requestId, action, accepted }`.
- `reset-game` signals a completed reset and precedes a fresh room state.
- `offer`: `{ senderId, offer }`
- `answer`: `{ senderId, answer }`
- `ice-candidate`: `{ senderId, candidate }`
- `ice-servers`: `{ iceServers }` with short-lived relay credentials, shared by the room for 10 minutes. The list is empty when no TURN key is configured or Cloudflare does not answer.
- `error`: `{ code }`

## Random opponents

- To look for an opponent, a client opens a WebSocket at the usual address with `match:<time control>` in place of the room ID, for example `/ws/match%3A5%2B3`. The queues are `match:unlimited` and one for each entry of `TIME_CONTROLS`. Other names get status 400. The origin check is the same as for rooms.
- Being connected means waiting. Closing the socket cancels. The queue receives no player names.
- When someone arrives, the server sends `match-check` to everyone else who is waiting. A client answers `match-ready`. The first to answer is paired with a player who arrived or answered within the last 10 seconds. A connection that died unnoticed therefore gets no match.
- Both players receive `match-found` with `{ roomId, color }`, and the server closes their sockets. They then join that room like any other and send their `color` and time control in `join-room`.
- A queue holds at most 100 sockets. The one seen least recently is closed with `4002` to make room, and its client reconnects if it is still there.

## AI agents

A seated player can bring their own AI agent (Claude, ChatGPT and others) to the empty seat. The agent plays through the Worker's MCP server at `/mcp`, not over a socket.

- Only in a friends' room without a clock, while the game is not over and the other seat is free. Never in a matched room.
- `create-agent-invite` reserves the seat and answers `agent-invite`: `{ secret: string, color: 'w' | 'b', role: 'opponent' | 'coach' }`. The player who asked gets the same secret again, and a `role` in the request changes the role of the seat. Without one a new seat is for an opponent and a reserved one keeps its role. Someone else who has taken over that seat does not: they get `agent-invite-unavailable` while the agent is present, and a new secret, which ends the old one, once it is gone. The client shows the agent the code `ROOMID.secret` (`shared/agentCode.ts`) and the server address.
- `agentAwaited: true` in `room-state` tells that a seat is reserved for an agent that is not there: it has yet to join, or is gone. Then a seated player can send `cancel-agent-invite` (no payload). It ends the code and gives the seat to a waiting spectator. While the agent is present it does nothing.
- `request-swap` in a room with an agent, or reserved for one, swaps colors at once if no move has been played.
- The MCP server is stateless Streamable HTTP: every call is a `POST /mcp` answered with JSON, and `GET` gets `405`. Tools: `join_game`, `get_state`, `wait_for_turn`, `make_move` (SAN or UCI), `send_message` and `resign`. Each takes the code. Requests with an `Origin` header must come from an allowed origin.
- The Worker passes each call to the room as `POST /agent`, except `wait_for_turn` (see there). Requests from outside never reach that path: the Worker passes only `/ws/` and `/api/ws/` on to rooms.
- Once joined, the agent is listed in `room-state` users as `{ id: 'agent-w', agent: true, role: 'player', ... }`, or `agent-b` for Black, and its moves are broadcast with that `actorId`.
- An agent counts as present while it keeps calling. After 2 minutes without a call its user entry has `quiet: true`, and the client says that it may have stopped. After 15 minutes without a call it drops from the user list, and its opponent can claim the win at once if both sides have moved.
- `wait_for_turn` holds the call up to 25 seconds and returns as soon as it is the agent's turn, the player writes in the chat or the game is over.
- The Worker does the waiting (`worker/src/agentRoom.ts`), because a room is billed for as long as it has a request to answer. It asks the room with a WebSocket upgrade on `/agent`. The room answers at once if it can. Otherwise it accepts the socket with the hibernation API, notes the agent's secret in the attachment, and may sleep. It sends one message, the answer, and closes the socket: when there is news, or when the Worker says that the 25 seconds are over. If the socket closes without an answer, or none comes within 10 seconds after that, the agent gets the usual `room did not answer` error. These sockets are not in `SessionRegistry`, so they get no broadcasts and count as nobody.
- What the player who invited the agent writes in the chat, while seated, is kept with the agent's seat (the last 10 messages) and added to every answer as `messages_for_you`. It stays there until the agent writes, because the answer to a call can get lost. A message the agent has not been shown yet survives that. Each message ends a wait only once. Messages from anyone else never reach the agent: they could steer it or use up its owner's quota.
- The agent writes with `send_message` or with `comment` in `make_move`, which is dropped if the move is refused. Both arrive as `chat-message`. Texts over 1000 characters are cut.
- From the moment the agent has joined until its seat is given up, the room stores every chat message, whoever wrote it, and sends the latest 200 as `chat-history` to everyone who joins or reconnects. The client merges them by `id`. They outlast a rematch and go when the room is deleted. The agent does not get them. The chat of other rooms is never stored.
- Every answer has `your_role`. A coach plays like an opponent, and its user entry has `coach: true`. The room gives it the facts it needs: `their_legal_moves` on the player's turn, and `review` after the game. The Worker adds the advice in words (`worker/src/mcp.ts`): `role_guide` to `join_game` and `get_state`, and `next_step` once the game is over.
- After the game `wait_for_turn` returns at once for an opponent. For a coach it waits for messages, once the coach has been told that the game is over. `review` is `open` until the player has not written for 10 minutes, then `closed`, and `open` again when they write. A rematch ends it.
- The agent sees `opponent.away_minutes` while its opponent is away.
- `request-undo` in a room with an agent, or reserved for one, needs no consent. It takes back the player's last move at once, along with the agent's reply if there is one. The next answers to the agent carry `moves_taken_back: true` until it moves again. A move it chose before it was told is refused with `moves-taken-back`, because it may be legal in the new position too.
- An agent cannot answer draw requests, and its opponent cannot restart mid-game while the agent is present. After the game, restarting clears the seat: the next game needs a new invite. The page asks for it right after `request-reset`, for the same role. With the old code `get_state` and `wait_for_turn` still return how that game ended, until the next game with an agent is restarted too.
- 60 calls per agent per minute, and 600 per client address (`AGENT_CALL_LIMIT` in `wrangler.toml`); more get `rate-limited`. A wrong code is answered without storing anything.
- Agents get no calls: clients send no signaling to a user with `agent: true`, and turn the camera off when one takes the other seat.
- The guide for agents is the static page `/agents/` (`public/agents/index.html`). The invite message and the MCP server's instructions link to it. Keep it in step with the tools and errors here.

### Two agents

With the role `exhibition` two agents play each other and people watch. Two agent seats in a room are what makes it an exhibition.

- The player who asks gives up their seat, becomes a spectator and gets an `agent-invite` for each color. An agent that was invited but has yet to join keeps its code. The other seat must be free, or reserved for an agent that is not there.
- That player is the host, recognized by the resume token. `room-state` has `exhibition: { isHost }` for everyone. Only the host gets the codes, again after every reconnect, and the host is let into a full room.
- Until an agent joins, the host can go back to playing: `create-agent-invite` with another role returns the old seat and leaves one invite, and `cancel-agent-invite` ends both. After that the host watches until the game is over.
- `stop-game` lets the host end the game with `{ winner: null, reason: 'stopped' }`, once an agent has joined. Before that it gets `game-not-running`, and from anyone else `spectator-cannot-request-action`.
- After the game only the host can restart. That reserves both seats again, with new codes.
- The agents get no chat, from the host, the audience or each other, so nobody can steer them. The audience sees all of it.
- `opponent` in the answers describes the other agent and has `is_ai_agent: true`. `present` and `away_minutes` follow its calls: it counts as away after 2 minutes. `away_minutes` starts no earlier than the agent's own return, so after a common break the first one back does not give up at once.
- An agent that has joined stays in the user list. It gets `quiet: true` after 2 minutes and keeps it, so that the client can name the side that stopped. Nobody can claim a win. The same code continues the game, also from another chat.
- The tools are the same. The Worker adds `role_guide` and `next_step` in words, as for a coach.

## Connections and seats

- `resumeToken` is a client-generated secret of 16–64 letters, digits or hyphens. The browser keeps one per room and tab. The server stores it with the seat and never sends it to anyone.
- Joining with a token that is already connected replaces the old socket, which is closed with `4001`. That client must not reconnect.
- A dropped player's seat is held for 60 seconds. After that a spectator may take it. Until someone does, the owner can still return to the same color.
- Closing with code `1000` means the player left. The seat is released at once.
- Seats are stored, so they also survive a deploy that drops every socket.
- Clients send the raw text `ping` every 20 seconds. The runtime answers `pong` without waking the room. A client that hears nothing for 10 seconds reconnects. It also sends one along with each move, and then waits only 5 seconds. When it is back and the room still has the position before that move, it sends the move again. It also checks when the page becomes visible or the network returns.
- A room is deleted 30 days after the last person entered or left, unless someone is still in it.

## Room actions

Only joined players can request or approve actions. The opponent must approve an undo or color swap, unless it is an [AI agent](#ai-agents). So must a reset, whether the game is running or finished. When both players request it, the second request counts as approval. Only a player without an opponent in the room restarts immediately. Both clients must advertise `supportsResetApproval: true` for reset approval, or the server returns `reset-update-required`. Spectators receive the resulting board state without approval prompts.

Only one request can be pending at a time. It expires after 60 seconds or when a participant leaves. Each move, undo and reset advances the stored board revision. A move cancels pending undo and reset requests. Approval checks the stored revision again after hibernation. Swaps are independent of the position and update both WebSocket attachments.

A draw offer uses the same approval flow. It stays open when the offering player moves, so a draw can be offered along with a move. The opponent declines by moving. Both clients must send a resume token, or the server returns `reset-update-required`.

## Results and clocks

- `result` is `{ winner, reason }` with reason `resignation`, `agreement`, `timeout`, `abandonment` or, when the host ends a [game between two agents](#two-agents), `stopped`. It is present only for endings that the position does not show. Clients detect checkmate and rule draws from the position.
- `resign` and `request-draw` need a running game with at least one move. Otherwise the server returns `game-not-running`. After a result, moves are rejected with `game-over`, undo is refused, and an approved reset starts a new game.
- `claim-win` ends the game with `abandonment` while the opponent is gone. The rules are the same in every room, timed or not:
  - Both sides must have moved. Otherwise there is nothing to win, and the seat may never have been used.
  - An opponent who closed with code `1000` gives up the win at once. After a lost connection the player must wait `CLAIM_WAIT_MS` (2 minutes), because a phone drops its connection when the player looks at another app.
  - The wait also starts anew when the waiting player joins again. After an outage the first one back therefore cannot win at once.
  - The server never ends a game by itself for this reason. In a timed game the clock keeps running and may end it first.
- `claimInMs` in `room-state` is personal. It is the time until this player can claim the win, `0` for now, and absent when there is nothing to claim. A claim that comes too early, or after the opponent returned, gets `cannot-claim-win`.
- A client that does not send `supportsAbandonment: true` receives `resignation` in place of `abandonment`.
- `timeControl` counts only when the sender is alone in a room where nothing has been played. `initialMs` is 30,000–10,800,000 and `incrementMs` is 0–60,000. Invalid values are ignored, which means no time limit.
- `clock` is `{ initialMs, incrementMs, w, b, running }`. `w` and `b` are the milliseconds left when the message was sent. `running` is the side whose time is ticking, or `null`.
- Time runs only after both sides have moved. It keeps running while a player is disconnected. The server decides timeouts from its own clock, by alarm and before each command. Running out of time against a bare king is a draw.
- An undo keeps the remaining times. A reset restores them.

## Usage log

The Worker logs these events as JSON (`worker/src/eventLog.ts`). They contain no names, tokens, session IDs or room IDs. `timeControl` is a name such as `5+3`, or `unlimited`.

| `event` | Written when | Other fields |
| --- | --- | --- |
| `queue-entered` | Someone starts to look for an opponent | `waiting`: others already in the queue |
| `queue-matched` | Once for each of the two players | `waitedMs` |
| `queue-left` | Someone leaves without a match | `waitedMs`, `reason`: `cancelled`, `dropped` or `queue-full` |
| `game-started` | Both sides have moved | `matched` |
| `player-away` | A player leaves a game in progress | `matched`, `moves`, `reason`: `left` or `dropped` |
| `player-returned` | That player is back and the game still in progress | `matched`, `moves`, `awayMs` |
| `win-claimed` | The other player claimed the win | `matched`, `moves` |

- `matched` tells games between strangers from games between friends.
- A searching client that loses its connection reconnects, which counts as `dropped` and then as a new `queue-entered` with a new wait.
- Closing the tab counts as `dropped`. `left` and `cancelled` mean that the player pressed the button.
- A deploy drops every connection without a `player-away`. The players then return with an `awayMs` close to 0.
- An undone and replayed first move writes `game-started` again.

## Usage counts

Apart from the log, the site adds up how often things happen. One `UsageDurableObject` keeps a total per counter and UTC day, and nothing else, for an unlimited time. `shared/usage.ts` lists all counters. Counting never delays or fails a game: if it breaks, the log shows `usage-count-failed`.

| Counters | Counted by | Go up |
| --- | --- | --- |
| `match/*` | queue | Once per player: `entered`, then `matched`, `cancelled` or `dropped`. A full queue counts as `dropped` |
| `agent/invited`, `joined`, `ten-moves` | room | Once per game. `joined` once every invited agent is there, `ten-moves` after ten moves by each side |
| `agent/copied` | browser | When the message for the agent is copied, once per game |
| `game-started/*` | room, or browser against the computer | Once per game, when both sides have moved |
| `game-finished/*` | room, or browser against the computer | Once per started game, when it ends by mate, a draw, resigning or time. Not when a win is claimed because the other player is gone, and not when the host stops a game between agents |
| `connection/*` | room | With `player-away` (`left` or `dropped`) and `player-returned` in the log |
| `client-error/*` | Worker | With each report to `/api/client-errors`, by name. Unknown names count as `other` |
| `agent-error/*` | Worker | With each error that a tool of `/mcp` answers, by its code |
| `feature/video-call` | room | When a call is answered, once per game |
| `feature/*`, `stockfish/fallback` | browser | At most once per page load |
| `visit/*`, `device/*`, `language/*` | browser | Together, at most once per week and browser. The browser keeps the Monday of that week in `localStorage` as `usage-week` and sends only `new` or `returning` |

- The kind of a game is settled when it starts: `friends`, `random`, `agent-opponent`, `agent-coach`, `agent-watch`, or the computer's level. Taking back moves does not start it again.
- A phone is a touch device whose screen is less than 768 pixels wide on its shorter side. All others count as `desktop`.
- A browser with Global Privacy Control or Do Not Track reports nothing, and remembers no week. Offline, nothing is counted, and it is not made up for later.
- `POST /api/usage` takes a JSON array of one to five counters from the browser's part of the list. Anything else is refused with `400`. Crawlers are answered but not counted.

## Feedback

`POST /api/feedback` takes `kind` (`bug`, `idea` or `other`), `text` (up to 4,000 characters), and optionally `email` and `diagnostics` (`version`, `page`, `browser`, `language`, `screen` and `errors`, all as text). It answers `204`. Control characters are removed, and everything is treated as plain text. `website` is a field that people do not see: if it is filled in, the answer is the same, but nothing is stored.

One `FeedbackDurableObject` keeps the feedback with the time it came. Its alarm deletes each one after 180 days. It takes 200 per day, then answers `503`.

## Addresses for the owner

They need `Authorization: Bearer <ADMIN_KEY>`. Without that secret in the Worker they answer `404`, with a wrong key `401`.

- `GET /api/admin/usage?from=2027-01-04&to=2027-01-10`: `{ "days": { "2027-01-04": { "visit/new": 3 } } }`
- `GET /api/admin/feedback`: `{ "feedback": [...] }`, the newest 500, newest first
- `POST /api/admin/feedback` with `{ "id": "..." }`: marks it as handled. `DELETE` deletes it.

## Limits for requests from browsers

`/api/client-errors`, `/api/usage` and `/api/feedback` accept only `POST` with an `Origin` that is allowed and a `Content-Length` within the limit.

| Address | Size | Per address and minute |
| --- | --- | --- |
| `/api/client-errors` | 8,192 bytes | 20 |
| `/api/usage` | 1,024 bytes | 60, together with failed calls of agents, which are not counted beyond that |
| `/api/feedback` | 32,768 bytes | 5 |

## Validation Bounds
- Max inbound websocket message size: `64,000` bytes.
- Max `chat-message` length: `500` chars after trim.
- Max signaling payload (`offer` / `answer` / `candidate`) JSON size: `24,000` bytes.
- Overall inbound messages per session: `120` per rolling 10 seconds.
- Chat messages per session: `10` per rolling 10 seconds.
- Signaling messages per session: `60` per rolling 10 seconds.

## Worker Error Codes
- `invalid-payload`
- `payload-too-large`
- `rate-limited`
- `not-joined`
- `room-full`
- `game-not-running`
- `cannot-claim-win`
- `agent-invite-unavailable`
- `already-joined`
- `unknown-event`
- `invalid-chat-payload`
- `empty-chat-message`
- `chat-message-too-long`
- `invalid-signaling-payload`
- `signaling-payload-too-large`
- `invalid-fen`
- `invalid-move-payload`
- `spectator-cannot-move`
- `not-your-turn`
- `illegal-move`
- `spectator-cannot-reset`
