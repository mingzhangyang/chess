# Cloud Chess Room

A real-time online chess app with shareable multiplayer rooms, built-in single-player AI, and multilingual SEO-ready pages.

## Features

- Shareable multiplayer rooms over WebSocket + Durable Objects (random room IDs, invite links)
- Random opponents: get paired with someone waiting for the same time control
- Optional chess clocks, resignation and draw offers in multiplayer games
- Bring your own AI agent: play your Claude or another agent through the built-in MCP server, as an opponent or a coach, and talk with it about the moves. Or watch two agents play each other
- Single-player mode with difficulty levels
- Level test: play computer opponents of known strength and see your likely rating range
- Famous games: watch twelve real games from 1750 to 1999 move by move, or choose **Guess the moves** from a game or the **vs Computer** tab to practice
- Medium and Hard play with the app's own search engine, written in TypeScript. It also takes over when Stockfish cannot run, except in the level test.
- Fixed Stockfish presets combine skill and per-move search budgets. Expert uses 15/20 and 3.2 s, Grand Master uses 18/20 and 8 s, and WCD uses 20/20 and 15 s. These are engine settings without an Elo calibration.
- Custom allows skill 0–20 and 0.2–60 s per move. Only this mode reads and writes custom preferences.
- Board appearance: three board colors, two piece sets, and an optional 2.5D view with the board seen at an angle and sculpted pieces in eight materials, from ivory and wood to crystal and blue and white porcelain
- Touch controls support tap or drag, off-board cancellation, optional vibration on supported devices, landscape side controls and focus mode.
- Feedback form in the lobby, in the game menu and on the crash screen
- In-app language switching (`en`, `zh`, `fr`, `es`, `ja`)
- PWA support (manifest + service worker + install prompt)
- Localized SEO entry pages and localized privacy pages
- Cloudflare Worker routing for app pages and realtime endpoints

## Playing and reviewing games

- **Invite a friend** shares a link to the room. Reloading the page returns to the same room and color.
- **Find an opponent** pairs you with someone who is waiting for the same time control. Colors are random, and a chime plays when the game is ready unless sound is off. After 30 seconds without a match the lobby also offers the computer or an invite link.
- **I have a room ID** joins a room without its link.
- On a phone, tap the game title in **Famous Games** to see the lesson and source.
- On a phone in a regular computer game, the bottom bar offers **Undo**, **Focus mode** and **Menu**. Open **Menu** to reset the game.
- In a game with a random opponent, **Find a new opponent** replaces the invite button. It is available before the first move, after the game and when the opponent is gone.
- After a game **Rematch** asks the opponent for another one. It starts once they agree, or at once when both ask.
- Camera and microphone stay off until you turn them on, and a call starts only when both players do. **Block** in the chat hides messages, video and sound from others in the room and turns off your own camera and microphone.
- If the opponent leaves in mid-game, you can claim the win: at once if they chose to leave, after 2 minutes if they lost their connection. You can also keep waiting. Leaving a running game asks for confirmation.
- Choose a time control when you create a room. Clocks start once both sides have moved and are kept by the server.
- Select a move in the history to inspect its position. Use the previous and next controls, or press Left and Right outside the board and text fields. Home shows the first available position. End returns to the live game. On the board, arrow keys navigate squares.
- Replay shows the position before the last move and steps forward automatically. Review is read-only. Touch the board to return to the live game. The opponent can still move while you review.
- During the opponent’s turn, select a piece and its destination to queue one premove. Cancel with the premove button or Escape. The move plays only if it is legal after the reply.
- **Share position** in **Board tools** shares a link to the position on the board, including one you are reviewing. Phones open the system share sheet; elsewhere the link is copied.
- A position link (`?fen=` with the FEN, spaces written as `_`) opens the position page. From there you can play the computer from that position, share it again or edit it. Nothing is stored on the server.
- In the **vs Computer** tab, **Set up a position** opens an editor: pick a piece and tap squares to place it, drag to move it or off the board to remove it, then choose the side to move and the castling rights. Impossible positions (a missing king, pawns on the first or last rank, the side not to move in check) can be neither played nor shared.
- **Board appearance** in the game menu switches between the flat and the **2.5D** view. In 2.5D tap the square a piece stands on: its head can reach over the square behind. On a screen that is taller than wide the board leans less, so that its rows are easier to hit. The board in the lobby follows the choice. **Piece material** changes what the pieces are made of. The browser remembers the choices. `npx tsx scripts/renderPieces.ts` draws the pieces of this view again after a change to their shapes or materials. Ivory is stored for offline play from the start, the other materials once they have been shown.
- Open **Board tools** to flip the view, enter full screen or annotate. Flipping leaves the players’ colors unchanged. In annotation mode, tap a square to circle it or drag to draw an arrow. You can also use the right mouse button. Marks are local and clear when the position changes.
- Open **Export PGN** in the game menu to preview, download or copy the game. System sharing appears on supported devices. The export includes the live move list even during review. For long online games the server keeps a rolling window of 512 positions. Review and export start at the earliest available position and use its FEN when needed.
- In an online game, **Export chat** in the game menu does the same for the chat, once someone has written. Each line has its time and the last move on the board. The room keeps the latest 200 messages while an AI agent plays in it, so they are still there after a reload or a lost connection, also for people who come later. The chat of other games is not stored: the export then has only what this page has received.

## Let your AI agent play

Choose **My AI agent** in the lobby and start: a room opens with the invite. In a friends' room without a clock, **Let my AI agent play** does the same. Add the address it shows, `https://<your site>/mcp`, to your agent as an MCP server once (in Claude, as a custom connector), then send your agent the message for this game. The agent joins with the code and plays through six tools: `join_game`, `get_state`, `wait_for_turn`, `make_move`, `send_message` and `resign`. Swap colors before the first move to play Black, or cancel the invite to give the seat to a friend. The game says so when your agent has not called for two minutes. After the game, **Rematch** makes the next invite at once: send your agent the new message, because it has stopped and the old code is used up.

Talk with your agent in the chat of the game: ask why it played a move, or what it thinks of yours. It can also add a comment to each move. The chat button shows how many messages you have not read. The agent hears only the player who invited it, and only while it keeps calling: it answers at once while it waits for you, and after its move while it is thinking. After the game it usually stops, so go on talking in its own app.

In the invite, choose whether the agent is an **Opponent** or a **Coach**, before you copy the message. A coach also comments on your moves, gives a hint before the answer, and stays after the game to go over it with you until you have not written for ten minutes. How well it teaches depends on your agent, and it can be wrong about a line.

Choose **Watch** there to let two agents play each other. You leave your seat and get one message for White and one for Black: send them to two chats of your own, or one of them to a friend. Everyone with the room link can watch, and the agents explain their moves in the chat, which they do not read themselves. Until an agent joins you can go back to playing. Only you see the messages, end the game or start another. If an agent stops, the game says which side it is: ask it to go on, or send its message to a new chat.

**Undo** takes back your last move and the agent's reply at once. The agent is told and goes on from there. After a checkmate it may have stopped: ask it to go on.

Agents can read the rules at `/agents/` ([public/agents/index.html](public/agents/index.html)). Details are in the [protocol notes](docs/cloudflare-realtime-protocol.md#ai-agents).

## Level test

- Open the **vs Computer** tab and choose **Level test**. Your self-assessment only picks the first opponent. Every next opponent is the one closest to your estimated level, and colors alternate.
- There are no take-backs, restarts or color swaps, and resigning counts as a loss. You can leave a game and continue it later. The test is stored only in the browser.
- After six games the lobby shows the range that contains your rating with 80% probability, about 400 points wide. It narrows to about 300 points after ten games and 200 after twenty. A range that goes past the weakest or strongest opponent is shown as “Below” or “Above”.
- The opponents are Stockfish limited with `UCI_Elo`. The weaker ones also take a share of their moves from the Easy level. All of them search a fixed number of positions, so a fast device does not make them stronger. `src/utils/ratedOpponents.ts` holds the settings and [the calibration notes](research/rated-opponents.md) show how they were measured.
- The scale is the one of `UCI_Elo` in the Stockfish version that the test began with, set by games between engines. Later versions are matched to it, so that saved results stay valid. The result is an estimate, not a FIDE rating.
- If Stockfish fails, a level-test game waits for **Retry**. It never switches to another engine, because the opponent’s strength would no longer be known.

## Famous games

- The **Famous Games** tab in the lobby lists the games with their length. A game opens at the first move and only plays back: Play/Pause, step forward and back, **Key position**, **Back to the start** and **Next game**. The board takes no moves.
- To play a famous game yourself, open the **vs Computer** tab and choose **Guess the moves** instead of **Play a game**. Each game opens at its key position, and the moves before it can be reviewed.
- In practice, play the moves of the winning side. The recorded replies follow by themselves. A different legal move is turned down and costs the first-try point. The first hint marks the piece and the second plays the move.
- Afterwards the room shows the idea behind the combination and can replay the game from the start. In long games only the decisive part is guessed and the rest can be watched.
- The browser remembers finished games and the best score.
- To add a game, add its position to `src/data/famousPositions.ts` and its moves to `src/data/famousGames.ts`. The tests replay every record. Let an engine check the moves to guess, and stop the guessing before a move that has a better alternative.

## Tech Stack

- Frontend: React 19 + Vite + Tailwind CSS 4
- Chess engine/rules: `chess.js`
- Expert AI backend: Stockfish 19 lite, threaded WASM build from the `stockfish` package (default for `expert` difficulty)
- Realtime/backend: Cloudflare Workers + Durable Objects + WebSocket
- Tests: Node test runner (`node --test`) + TypeScript checks

## Project Structure

- `src/`: React app and client logic
- `worker/`: Cloudflare Worker and Durable Object service
- `tests/client/`: frontend and config tests
- `tests/worker/`: worker routing and protocol tests
- `e2e/`: browser tests against the built app and a local Worker
- `public/`: static assets, sitemap, robots, privacy pages
- `docs/`: migration and realtime protocol docs

## Prerequisites

- Node.js (LTS recommended)
- npm
- Cloudflare account (only required for deployment)

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start app locally:
   ```bash
   npm run dev
   ```

The default dev flow runs Vite locally.

## Environment Variables

Copy `.env.example` to your local env file if needed and set values for your environment.

Optional realtime runtime config:

- `VITE_REALTIME_WS_URL`
- `VITE_REALTIME_WS_PATHS` (default: `/ws,/api/ws`)
- `VITE_REALTIME_MAX_RECONNECT_ATTEMPTS` (default: `8`)
- `VITE_RTC_ICE_SERVERS` (JSON array of STUN servers. Used when the Worker has no TURN key. Never put long-lived TURN credentials here: the value is public.)

Worker security configuration:

- `ALLOWED_ORIGINS`: comma-separated browser origins allowed to open room WebSockets. If omitted, same-origin WebSockets are allowed. Configure this as a Worker variable, never as a `VITE_*` value.
- `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`: a [Cloudflare TURN key](https://developers.cloudflare.com/realtime/turn/). Without it, video calls fail for players whose networks block direct connections. The Worker uses the key to create credentials that last 12 hours and gives them only to seated players. Relayed traffic is billed by Cloudflare. Set both as secrets:

  ```bash
  npx wrangler secret put TURN_KEY_ID
  npx wrangler secret put TURN_KEY_API_TOKEN
  ```

  For local development, put them in `.dev.vars`, which git ignores.
- `ADMIN_KEY`: opens the addresses under `/api/admin/` that give the [usage counts and the feedback](#usage-counts-and-feedback). While it is not set, they answer `404`. Use a long random value, such as the output of `openssl rand -hex 32`, and set it as a secret.
- `WEEKLY_REPORT_TO` and `FEEDBACK_NOTIFY_TO`: optional secrets, the addresses for [mails to the owner](#mails-to-the-owner).

## Commands

- `npm run dev`: start local app
- `npm run build`: production build
- `npm run preview`: preview built app
- `npm run test`: run test suite
- `npm run test:e2e`: build the app and run the browser tests in `e2e/`. Run `npx playwright install chromium` once before.
- `npm run lint`: TypeScript type-check (`tsc --noEmit`)
- `npm run usage`: print the usage counts of the last week
- `npm run feedback`: list the feedback that is not handled yet
- `npm run worker:dev`: run Cloudflare Worker locally with development WebSocket origins enabled
- `npm run worker:typegen`: generate Worker types
- `npm run worker:deploy`: build and deploy Worker

## Cloudflare Deployment

Worker config is in `wrangler.toml`:

- Worker name: `chess`. Cloudflare Workers Builds builds and deploys this Worker from `main`. Keep the name equal to the one in the Cloudflare dashboard: with another name, `npm run worker:deploy` creates a separate, empty Worker with its own rooms and without the secrets.
- Address: only the custom domain set up in the Cloudflare dashboard. `wrangler.toml` turns the `workers.dev` address and the preview URLs off. A copy of this project without a domain of its own needs `workers_dev = true`.
- Worker entry: `worker/src/index.ts`
- Durable Objects: `RoomDurableObject` for each room, `MatchmakingDurableObject` for each time control's queue of players looking for an opponent, and one `UsageDurableObject` and one `FeedbackDurableObject` for the whole site
- Static assets binding: `ASSETS` -> `./dist`

Set `ALLOWED_ORIGINS` to the deployed app origin before production use. Generated room IDs are 10 characters; shorter custom IDs are rejected to keep room IDs difficult to guess. Rooms also enforce per-room connection and per-session message limits.

### Logs

Errors in visitors' browsers are sent to `/api/client-errors` and appear in the Worker log with `event: "client-error"`. Reports contain no names or room IDs. Each address may send 20 per minute.

The Worker log also shows how well matching works: `queue-entered`, `queue-matched`, `queue-left`, `game-started`, `player-away`, `player-returned` and `win-claimed`. They contain no names or room IDs. The [protocol notes](docs/cloudflare-realtime-protocol.md#usage-log) describe the fields. Cloudflare keeps these logs for 3 days on the free plan and 7 days on the paid plan.

### Usage counts and feedback

The site counts how often things happen, such as games started or errors, and keeps nothing but the totals of each day. There are no cookies, no identifiers and no free text: [`shared/usage.ts`](shared/usage.ts) lists every counter. Rooms, queues and the Worker count what they see. What only the browser sees goes to `/api/usage`, unless the browser sends Global Privacy Control or Do Not Track, or is offline. The [protocol notes](docs/cloudflare-realtime-protocol.md#usage-counts) say when each counter goes up.

Feedback is stored in the Worker and deleted after 180 days.

To read both, put the key in `.env.local`, which git ignores, as `ADMIN_KEY=…`. Then:

```bash
npm run usage                    # the last complete week (Monday to Sunday, UTC) against the one before
npm run usage -- now             # the current week so far
npm run usage -- 2027-01-06      # the week of that day
npm run feedback                 # what is not handled yet
npm run feedback -- all          # everything of the last 180 days
npm run feedback -- done <id>    # marks feedback as handled
npm run feedback -- delete <id>  # deletes it early, when its writer asks for that
```

Set `CHESS_URL` to read another site, such as `http://localhost:8787`.

### Visit statistics

Cloudflare Web Analytics counts page views, where visitors come from and how fast pages load. Cloudflare adds its script to every page by itself (the automatic setup), so there is no token in this repository. To read the numbers, open **Web Analytics** in the Cloudflare dashboard.

- `worker/src/security.ts` lets browsers run this one script from elsewhere. It does not for a browser that sends Global Privacy Control or Do Not Track (`Sec-GPC: 1` or `DNT: 1`): such a browser logs a blocked script in its console and sends nothing.
- The script leaves out the part of the address after `?`, and `Referrer-Policy: strict-origin` keeps it out of the `Referer` header. So no room ID is sent.
- Entering a room changes the address, and the script counts that as another page view. **Visits** is the better number for how many people come.
- If numbers stop coming, look for a blocked script in the console of a browser without these signals. The address of the script has to start with the one in `worker/src/security.ts`.

### Mails to the owner

The Worker can send two kinds of mail. Each is off until its address is set as a secret:

- `WEEKLY_REPORT_TO`: every Monday at 13:07 UTC the last complete week, as `npm run usage` prints it, and how much feedback there is.
- `FEEDBACK_NOTIFY_TO`: a mail for each new feedback, with its type.

No mail holds the feedback itself, which would outlive the 180 days in a mailbox. To turn them on:

1. In the Cloudflare dashboard, go to **Compute** > **Email Service** > **Email Routing** > **Destination Addresses**, add the address and confirm it in the mail that Cloudflare sends there. An address in the domain itself first needs a routing rule that forwards it to a mailbox.
2. Run `npx wrangler secret put WEEKLY_REPORT_TO`, or the same with `FEEDBACK_NOTIFY_TO`, and enter the address.

Mails to confirmed addresses [cost nothing on any plan](https://developers.cloudflare.com/email-service/configuration/destination-addresses/#send-to-destination-addresses). The sender is in `worker/src/ownerMail.ts` and has to be in a domain with Email Routing or Email Sending. If a mail cannot be sent, the Worker log shows `event: "owner-mail-failed"` with the code of the error. To try the weekly mail without sending it, run `npx wrangler dev --var WEEKLY_REPORT_TO:you@example.com`, open `http://localhost:8787/cdn-cgi/local/scheduled` and look at the files named in the output.

### Deploying by hand

```bash
npm run build
npm run worker:deploy
```

## Third-party licenses

The build publishes the licenses of all shipped packages at `/third-party-notices.txt`, linked from the lobby. It fails if a package has no license file, or if a GPL package is missing its source commit in `scripts/thirdPartyNotices.ts`.

The `stockfish` package is under the GPL-3.0. Update its commit there when you update the package, and measure the level-test opponents again ([calibration notes](research/rated-opponents.md)). The package contains every Stockfish build and takes about 200 MB in `node_modules`; the app ships only the 1.7 MB lite build.

## SEO and Localization

Localized app entry routes:

- `/`
- `/zh/`
- `/fr/`
- `/es/`
- `/ja/`

Localized privacy routes:

- `/privacy/`
- `/zh/privacy/`
- `/fr/privacy/`
- `/es/privacy/`
- `/ja/privacy/`

Sitemap and robots:

- `public/sitemap.xml`
- `public/robots.txt`

## Privacy Contact

For privacy-related requests, contact:

- `contact@orangely.xyz`

## AI Backend Notes

- The app uses the built-in TypeScript engine for `easy/medium/hard`, and defaults to Stockfish for `expert`, `grandmaster`, `wcd` and `custom` (see `STOCKFISH_LEVELS` in `src/utils/aiWorkerPolicy.ts`).
- When a Stockfish init/search attempt fails, the worker automatically falls back to the TypeScript engine.
- Worker telemetry events may include backend, timeout, and fallback diagnostics; they are technical signals and do not include chat/audio/video payloads.

## Docs

- `docs/cloudflare-worker-plan.md`
- `docs/cloudflare-realtime-protocol.md`
