# UI/UX Review

Scope: the lobby and single-player room (`src/components/Lobby.tsx`, `SinglePlayerRoom.tsx`, `AccessibleChessboard.tsx`, dialogs, `src/index.css`).

Method: static code review plus computed contrast ratios. The browser could not be driven during this review (Chrome DevTools connection failed with `Target closed`), so nothing below was checked on a rendered page. Items that need a visual check are listed separately at the end.

## Issues to fix

### 1. Selected AI-style button is unreadable in dark mode
`SinglePlayerRoom.tsx:585` pairs `bg-[var(--accent)]` with `text-white`. In dark mode `--accent` is `#2dd4bf`, so white text has a contrast ratio of **1.86:1** (WCAG AA needs 4.5:1). Light mode is fine (5.47:1).

Fix: use the existing `button-accent` class, or `text-[var(--accent-contrast)]`.

### 2. Undefined CSS variables
`--panel-bg-alt` and `--panel-bg-active` are referenced at `SinglePlayerRoom.tsx:586` and `:594` but defined nowhere (`index.css`, `index.html`). Unselected AI-style buttons and the "Advanced settings" panel therefore get no background, and the hover state does nothing.

Fix: define both variables for light and dark themes, or switch to existing tokens such as `--panel-strong` and `--accent-soft`.

### 3. The board has 64 tab stops and no arrow-key navigation
`AccessibleChessboard.tsx` gives every square `role="button"` and `tabIndex={0}`. A keyboard user needs up to 64 Tab presses to cross the board.

Fix: roving tabindex (one focusable square, arrow keys move between squares), and update the screen-reader instructions (`game.boardInstructions`) to match. This is a larger change and should be its own PR.

## Improvements

### 4. Reset uses the native `window.confirm`
`SinglePlayerRoom.tsx:416`. It looks different from the app's own dialogs (result, promotion, `RoomActionDialog`) and behaves poorly in some mobile browsers and installed PWAs. Replace with `RoomActionDialog`.

### 5. "Leave game" has no confirmation
The button is styled as destructive, but the game is auto-saved and can be resumed from the lobby. Users may not know that. Add a short note such as "Your game is saved" or a confirmation.

### 6. "Live Matchmaking" badge is misleading
`Lobby.tsx` shows the `lobby.liveMatchmaking` badge on both tabs. Multiplayer is join-by-room-ID; there is no matchmaking, and the badge is irrelevant on the vs-computer tab. Use neutral copy or show it only on the online tab. (Product decision: confirm whether matchmaking is intended.)

### 7. Difficulty levels are not explained
The lobby dropdown lists Easy through WCD by name only. Add a one-line description (strength, think time) under the select so new players can tell Expert, Grand Master and WCD apart.

### 8. No way to interact while the AI is thinking
At high difficulty the AI can think for a long time. Undo is disabled meanwhile and there is no "move now" or cancel control. Consider a "play now" button for the Stockfish levels.

### 9. Very small text
The elapsed-time label is 0.7rem (about 11px) and the promotion dialog's piece names are 10px. Raise both to at least 12px, especially the promotion labels, which are tap targets on touch screens.

## Needs a visual check

These could not be verified without a browser:

- On narrow screens `showControls` starts as `true` and only becomes `false` in a `useEffect` (`SinglePlayerRoom.tsx`, the `matchMedia` effect). The controls drawer may flash open with its pop-in animation on first paint.
- The same effect focuses the "Menu" button on mount on mobile, which may move focus or scroll unexpectedly.
- The new opponent label ("Playing as White · Opponent: <name>") with the longest names at narrow widths.

## What already works well

- Dialogs trap focus, restore it on close, and close on Esc.
- `prefers-reduced-motion` is honored.
- Touch inputs stay at 16px, avoiding iOS focus zoom.
- The mobile action bar accounts for safe-area insets.
- The AI "thinking" cue is understated and does not pretend to be a progress bar.
- Contrast is otherwise adequate: muted text is 5.67:1 (light) and 6.66:1 (dark) on the panel background, and the light-theme accent button is 5.47:1.

## Suggested order

1. Fix #1 and #2 (small, clear bugs, test-first).
2. #4, #5, #6, #7, #9 (small polish).
3. #3 as a separate accessibility PR.
4. #8 if long think times prove annoying in practice.
