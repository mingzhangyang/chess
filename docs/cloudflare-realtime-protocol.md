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
- `join-room`: `{ userName: string, resumeToken?: string, supportsResetApproval?: boolean }`
- `chat-message`: `string`
- `chess-move`: `{ requestId: string, fen: string }`
- `request-undo`, `request-swap`, `request-reset` take no payload.
- `reset-game` is a legacy alias for `request-reset` with identical checks.
- `action-response` takes `{ requestId: string, accept: boolean }`.
- `offer`: `{ targetId: string, offer: RTCSessionDescriptionInit }`
- `answer`: `{ targetId: string, answer: RTCSessionDescriptionInit }`
- `ice-candidate`: `{ targetId: string, candidate: RTCIceCandidateInit }`

## Server -> Client
- `connected`: `{ id: string }`
- `room-state`: `{ users, fen, fenHistory, myColor, role }`
- `user-joined`: `user`
- `user-left`: `userId`
- `seat-updated`: `{ role, myColor }`
- `chat-message`: `{ id, senderId, senderName, text, timestamp }`
- `chess-move`: `{ fen, actorId }`
- `move-accepted`: `{ requestId, fen }`
- `move-rejected`: `{ requestId, code, fen }`
- `action-requested` carries `{ requestId, action, requesterId, requesterName }`.
- `action-resolved` carries `{ requestId, action, accepted }`.
- `reset-game` signals a completed reset and precedes a fresh room state.
- `offer`: `{ senderId, offer }`
- `answer`: `{ senderId, answer }`
- `ice-candidate`: `{ senderId, candidate }`
- `error`: `{ code }`

## Connections and seats

- `resumeToken` is a client-generated secret of 16–64 letters, digits or hyphens. The browser keeps one per room and tab. The server stores it with the seat and never sends it to anyone.
- Joining with a token that is already connected replaces the old socket, which is closed with `4001`. That client must not reconnect.
- A dropped player's seat is held for 60 seconds. After that a spectator may take it. Until someone does, the owner can still return to the same color.
- Closing with code `1000` means the player left. The seat is released at once.
- Seats are stored, so they also survive a deploy that drops every socket.
- Clients send the raw text `ping` every 20 seconds. The runtime answers `pong` without waking the room. A client that hears nothing for 10 seconds reconnects. It also checks when the page becomes visible or the network returns.
- A room is deleted 30 days after the last person entered or left, unless someone is still in it.

## Room actions

Only joined players can request or approve actions. The opponent must approve an undo or color swap. Resetting an unfinished game with two players requires approval. A lone player or a player in a finished game may restart immediately. Both clients must advertise `supportsResetApproval: true` for reset approval, or the server returns `reset-update-required`. Spectators receive the resulting board state without approval prompts.

Only one request can be pending at a time. It expires after 60 seconds or when a participant leaves. Each move, undo and reset advances the stored board revision. A move cancels pending undo and reset requests. Approval checks the stored revision again after hibernation. Swaps are independent of the position and update both WebSocket attachments.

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
