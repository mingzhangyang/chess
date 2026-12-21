# UI/UX review · lobby and chess rooms

Revised from PR #38. The lobby and single-player controls are the primary scope. The board is shared with online play.

## Entering a game

- Remove the “Live Matchmaking” badge. Online players create or join rooms by ID. The computer tab does not use a matchmaking queue.
- Explain each difficulty beside the selector in all five languages. Easy through Hard describe practice goals. Expert, Grand Master and WCD use fixed Stockfish skill levels (15, 18 and 20) and search budgets (3.2, 8 and 15 seconds per move). Custom alone exposes sliders. Stored settings from earlier versions cannot override a preset.
- On touch screens, lift the preview above the finger and keep the destination under it. Dropping outside cancels the drag. Vibration is opt-in. In focus mode keep the exit control and active call controls available.
- Start with the mobile drawer closed. A close animation on first render can briefly expose the panel even with a closed initial state. Move focus to Close only after opening the drawer and back to Menu after dismissal. Allow long opponent names to wrap.

## Playing and navigating

- Use the shared accent button for the selected AI style. White on the dark theme’s teal had only 1.86:1 contrast. Use the existing strong panel and soft accent tokens for other styles and advanced settings.
- Keep one Tab stop across the whole board, including the drag handles injected by react-chessboard. Arrow keys follow the displayed orientation and stop at edges. Enter or Space selects a piece and then its destination. Tab leaves the board. Keep pointer dragging available.
- While the computer is thinking, Undo cancels the outstanding request and retracts the player’s move. After a reply it retracts both plies. A computer opening alone cannot be undone. This uses the existing cancellation path. Forcing an immediate engine reply would require a separate contract for partial search results.
- Keep elapsed time and promotion labels at least 0.75rem. Retain reduced motion, safe-area padding and the elapsed-time cue.

## Reset and exit

- Reset with moves in history opens the shared dialog with Cancel focused. Escape preserves the game. Confirm returns to the starting position, including practice positions. An empty history needs no confirmation.
- Leave remains a single action. Show a local resume note after restoring or successfully writing an ongoing game. Suppress it after a failed write, a reset or game completion. Storage can be unavailable and the lobby has only one save slot.

## Regression checks

1. At 320 px, enter a game with CoffeeAndCastling. Check initial focus, drawer bounds, long names and the save note.
2. Check one board Tab stop before and after moves, both orientations, keyboard selection and pointer dragging.
3. Undo before the first reply, play again, cancel a reset with Escape and confirm a second reset. Verify no stale reply lands.
4. Check all seven difficulty descriptions, selected styles in both themes and each locale. Verify promotion labels on a touch device and board announcements with a screen reader.
