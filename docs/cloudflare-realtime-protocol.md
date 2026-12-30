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
- `join-room`: `{ userName: string, resumeToken?: string, supportsResetApproval?: boolean, timeControl?: { initialMs, incrementMs }, color?: 'w' | 'b' }`. `color` picks between open seats and never takes one from its owner.
- `chat-message`: `string`
- `chess-move`: `{ requestId: string, fen: string }`
- `request-undo`, `request-swap`, `request-reset`, `request-draw` and `resign` take no payload.
- `reset-game` is a legacy alias for `request-reset` with identical checks.
- `action-response` takes `{ requestId: string, accept: boolean }`.
- `offer`: `{ targetId: string, offer: RTCSessionDescriptionInit }`
- `answer`: `{ targetId: string, answer: RTCSessionDescriptionInit }`
- `ice-candidate`: `{ targetId: string, candidate: RTCIceCandidateInit }`
- `request-ice-servers` takes no payload. Only seated players get an answer.

## Server -> Client
- `connected`: `{ id: string }`
- `room-state`: `{ users, fen, fenHistory, clock?, result?, myColor, role }`
- `user-joined`: `user`
- `user-left`: `userId`
- `seat-updated`: `{ role, myColor }`
- `chat-message`: `{ id, senderId, senderName, text, timestamp }`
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

## Connections and seats

- `resumeToken` is a client-generated secret of 16–64 letters, digits or hyphens. The browser keeps one per room and tab. The server stores it with the seat and never sends it to anyone.
- Joining with a token that is already connected replaces the old socket, which is closed with `4001`. That client must not reconnect.
- A dropped player's seat is held for 60 seconds. After that a spectator may take it. Until someone does, the owner can still return to the same color.
- Closing with code `1000` means the player left. The seat is released at once.
- Seats are stored, so they also survive a deploy that drops every socket.
- Clients send the raw text `ping` every 20 seconds. The runtime answers `pong` without waking the room. A client that hears nothing for 10 seconds reconnects. It also checks when the page becomes visible or the network returns.
- A room is deleted 30 days after the last person entered or left, unless someone is still in it.

## Room actions

Only joined players can request or approve actions. The opponent must approve an undo or color swap. So must a reset, whether the game is running or finished. When both players request it, the second request counts as approval. Only a player without an opponent in the room restarts immediately. Both clients must advertise `supportsResetApproval: true` for reset approval, or the server returns `reset-update-required`. Spectators receive the resulting board state without approval prompts.

Only one request can be pending at a time. It expires after 60 seconds or when a participant leaves. Each move, undo and reset advances the stored board revision. A move cancels pending undo and reset requests. Approval checks the stored revision again after hibernation. Swaps are independent of the position and update both WebSocket attachments.

A draw offer uses the same approval flow. It stays open when the offering player moves, so a draw can be offered along with a move. The opponent declines by moving. Both clients must send a resume token, or the server returns `reset-update-required`.

## Results and clocks

- `result` is `{ winner, reason }` with reason `resignation`, `agreement` or `timeout`. It is present only for endings that the position does not show. Clients detect checkmate and rule draws from the position.
- `resign` and `request-draw` need a running game with at least one move. Otherwise the server returns `game-not-running`. After a result, moves are rejected with `game-over`, undo is refused, and an approved reset starts a new game.
- `timeControl` counts only when the sender is alone in a room where nothing has been played. `initialMs` is 30,000–10,800,000 and `incrementMs` is 0–60,000. Invalid values are ignored, which means no time limit.
- `clock` is `{ initialMs, incrementMs, w, b, running }`. `w` and `b` are the milliseconds left when the message was sent. `running` is the side whose time is ticking, or `null`.
- Time runs only after both sides have moved. It keeps running while a player is disconnected. The server decides timeouts from its own clock, by alarm and before each command. Running out of time against a bare king is a draw.
- An undo keeps the remaining times. A reset restores them.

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
