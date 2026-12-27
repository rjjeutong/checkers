# Checkers

Shown to players as **Draughts** (page title and heading, Robert 2026-12-26; the folder, repo and address keep the name checkers). A single-file browser-based 10×10 International Checkers game with AI opponent, local multiplayer, and online play.

## Live deployment

- **GitHub repo:** https://github.com/rjjeutong/checkers
- **Live:** https://pocketgamehouse.com/checkers/ (still GitHub Pages; the domain was attached to the `rjjeutong.github.io` home page repo on 2026-12-26, so every game sits under it and the old `rjjeutong.github.io/checkers/` link forwards). Domain registered and DNS at Cloudflare (four A records to GitHub, `www` CNAME, DNS only).
- Branch: `master` · root folder · deployed via GitHub Pages (repo must stay public)

## Project structure

```
index.html   — the entire app: HTML, CSS, and JavaScript in one file
tools/       — Node test scripts, not part of the app: capture-harness.js (capture rules),
               ai-timing.js (thinking time), unreal-check.js and unreal-match.js (Unreal level)
```

No build step, no dependencies, no package manager. Open `index.html` directly in a browser.

## Architecture

Everything lives inside `index.html` in three parts:

1. **CSS** (`<style>`) — dark wood + brass theme (CSS variables in `:root`), Google Fonts (Cinzel display / Spectral body, falls back to Georgia offline), settings modal, online overlay, chat area, landscape layout via media query
2. **HTML** (`<body>`) — settings overlay, online lobby overlay, sidebar (HUD/controls/chat), canvas board
3. **JavaScript** (`<script>`) — game logic, AI, rendering, Firebase online multiplayer

### Key JavaScript sections (in order)

| Section | What it does |
|---|---|
| `WORKER_SRC` string + `new Worker(blob)` | AI minimax runs in a Web Worker so the UI never freezes |
| Sound functions (`playTone`, `sndMove`, …) | Synthesized audio via Web Audio API — no audio files needed |
| Settings (`setMode`, `setLevel`, `setSound`) | Mutate `gameMode`, `aiDepth`, `soundEnabled` globals |
| Draw detection (`posHistory`, `noCaptureHalf`) | Threefold repetition + 50-move rule |
| King flash (`kingFlashes`, `flashTick`) | `requestAnimationFrame` overlay on promotion |
| Move logic (`getMoves`, `getCaptures`, `applyMove`) | Pure functions — take a board, return a new board |
| `handleBoardInput(x, y)` | Unified click + touch handler; flips coordinates for Black in online mode |
| `finishHumanTurn` → `finishAiTurn` / `setupFriendTurn` | Turn flow branches on `gameMode` |
| `draw()` + `drawPiece()` | Canvas renderer; applies `scale(-1,-1)` transform for Black's flipped view in online mode |
| Firebase / online section | Room creation/join, move sync, chat, rematch |

### Board representation

```js
board[row][col] = null | { color: 'w' | 'b', king: boolean }
```

Row 0 is the top (Black's back row). Row 9 is the bottom (White's back row).  
Only dark squares `(row + col) % 2 === 0` ever hold pieces.

### Game modes

- **`gameMode = 'ai'`** — White is human, Black is the AI Worker. W/D/L stats are tracked.
- **`gameMode = 'friend'`** — both colors are human (pass-and-play). No AI runs. Stats hidden.
- **`gameMode = 'online'`** — Firebase real-time multiplayer. Anonymous auth, 4-digit room code.

### AI

Minimax with alpha-beta pruning running inside a Web Worker (blob URL, no separate file).  
Level is set by `aiDepth`: 1 (Easy), 3 (Medium), 7 (Strong), 9 (Unreal, the default since 2026-12-14).  
Strong uses iterative deepening (depth 3 → 7) with a hard 2.2 s time budget (`AI_THINK_MS`): an aborted depth is discarded and the previous depth's move is played. Medium has the same limit as a safety net (it plays the best reply examined so far). With the 0.8 s pause before thinking (`AI_PAUSE_MS`), the computer's piece starts moving at most about 3 s after the human's move, regardless of position complexity. Robert tried a 1.5 s cap on 2026-12-04 and found it too fast; keep these timings.  
Evaluation weights (Easy / Medium / Strong): piece count, king value (9×), center control, advancement, back-row defense. The back-row term is 1.5 men per piece, so these levels never move their back row and lose their forward men; they are left as they are on purpose (Robert asked for a new top level, not a change to the old ones).

**Unreal** (`depth>=9` in the worker, functions and globals prefixed `u`) is a separate engine in the same worker: flat `Int8Array` board with make/unmake, its own move generator (same rules, including the king stopping rule), iterative deepening with a transposition table, killer and history ordering, and a search that never evaluates while a capture is pending (a forced single jump costs no depth; a position where the opponent threatens a capture is searched one ply further, at most twice per line). It uses the same 2.2 s budget: it stops starting new depths after half the budget and is cut off at the limit, keeping the best move found. `uEval` scores in hundredths of a man: men 100, kings 290, advancement that grows as the board empties, at most 24 points for back-row men, support and balance terms, a bonus for trading when ahead. The main thread also sends it the earlier positions (`hist`, the `posHistory` keys) and `noCap` so it treats a repeated position and the 50-move rule as draws. Tests: `node tools/unreal-check.js index.html` (move generator against the game's own; `diff`, `undoBad`, `hashBad`, `histKeyBad` must be 0) and `node tools/unreal-match.js <new> <old> match|exploit <pairs> <ms> <seed>` (games against the Strong level, or a plain material player against both).

### History / undo

`boardHistory` is an array of `{ bd, t }` snapshots pushed before each human move.  
Undo in AI mode always resets `turn` to `'w'`; in friend mode it restores the saved turn.

### Online multiplayer (Firebase)

- Firebase Realtime Database + anonymous auth. No sign-up required. Rules for the shared
  project live in the Ludo repo (`ludo/database.rules.json`); Checkers rooms only need
  `auth != null` read/write under `rooms/<code>`.
- **Flow:** Player A creates game → gets 4-digit room code → Player B joins with code → game starts.
  Codes are claimed with a transaction (a live room is never overwritten; an abandoned or
  day-old one is reused). Joining claims `blackUid` with a transaction so two friends
  can't both become Black.
- **Firebase paths** (`/rooms/{code}/…`):
  - `whiteUid`, `blackUid`, `status` (`waiting` | `playing` | `abandoned`), `createdAt`
  - `game/id` — current game number (1, 2, 3…); incremented on each rematch
  - `moves/g{id}/` — move objects `{role, n, fr, fc, tr, tc, caps, ts}` pushed by each player;
    `n` is the move's index in the game. Per-game paths mean old moves never replay into a new game.
  - `presence/{w|b}` — `{on, ts}` per *original* seat, flipped to `on:false` by an `onDisconnect`
    and set back on reconnect (`.info/connected` watcher, `armPresence`).
  - `rematch/{w|b}` — flags keyed by original seat; `left/{w|b}` — set on a deliberate leave.
  - `messages/` — chat messages (`{role, text, ts}`, `role` = original seat)
- **Seats vs colours:** `origRole` is the seat you got when the room was made ('w' host,
  'b' joiner) and never changes; `onlineRole` is the colour you play in the current game
  (`roleForGame`: odd ids = original, even ids = swapped). Presence/rematch/chat key by `origRole`.
- **Disconnects never end a game.** A dropped connection (locked phone, app switch, wifi blip)
  only flips presence; the other side sees "Opponent reconnecting…" and keeps waiting, and
  Firebase delivers the missed moves when the player is back. After 90 s the status suggests
  New Game to leave. Only a deliberate leave (New Game and "Leave game" in the warning box, or Cancel in the lobby) marks the
  room `abandoned` → "Opponent left the game". The lobby survives the host backgrounding the
  browser to send the code: the joiner gets in and the host's client starts when it reconnects.
- **Move ordering / resync:** incoming moves are queued (`moveQueue`, `pumpMoves`), never
  dropped during an animation, de-duplicated by key, and checked against `n`. Any gap, a move
  arriving on the wrong turn, or an impossible move triggers `resyncFromLog()`, which rebuilds
  the board from `moves/g{id}` (the source of truth, `rebuildFromMoves`).
- **Rejoin after a reload:** the room code is kept in `localStorage` (`checkers-room`). On load
  `checkRejoin()` finds the room, checks the uid is one of its players and, if it's still
  `waiting`/`playing`, shows a "Rejoin" screen; rejoining rebuilds the board from the move log.
  Entering your own room's code on the Join screen does the same.
- **Board orientation:** Black player's canvas is flipped (`translate+scale(-1,-1)`) so their
  pieces always appear at the bottom. Click coordinates are mirrored accordingly.
- **Rematch:** when both rematch flags are set, the host (`origRole==='w'`) alone atomically bumps
  `game/id` and clears the flags in one `update()`; both clients react to the id change
  (`doRematch(newId)`). Roles alternate by game-id parity so the first-move advantage switches.
- **Chat:** message box appears in sidebar during online games; syncs in real time via Firebase.
- **Names** (Robert, 2026-12-26): a name box on the online Create/Join screens (`ol-name-input`,
  16 characters, remembered in `localStorage` `checkers-name`), stored in the room at
  `names/{w|b}` by original seat. `oppName()` feeds the HUD ("Black (Ben)"), the turn status,
  the presence and rematch messages and the chat labels; a player with no name is "Opponent".
- **Invite link:** the waiting screen has "Share invite link" (`shareInvite`: the phone's share
  sheet, else copy to clipboard, else the link as text). The link is the game's address with
  `?room=1234`; on load `checkInviteLink()` opens the Join screen with the code filled in.
- **Own connection:** `noteSelfConn` (from the `.info/connected` watcher) shows "You are
  offline, reconnecting" in the status line after 2.5 s without a connection; moves made
  meanwhile are sent by Firebase when the connection is back.
- **After a finished online game** New Game no longer closes the room on one tap: it asks
  "Play again?" with Rematch / Leave room. The player who did not ask for the rematch gets a
  box, "<name> wants a rematch", once per game (`rematchPrompted`).
- **Settings:** the mode picked in Settings is `pendingMode` and only becomes `gameMode` on New
  Game (switching modes mid-game used to corrupt the turn flow). Cancel on the online overlay
  with no room joined falls back to the last local mode with a fresh board.

## Rules implemented

- 10×10 International Draughts board
- Mandatory captures (must-capture rule enforced). The player may choose which piece or direction to capture with; taking the most pieces overall is not required.
- When a capture is forced, the landing squares show in blue straight away (`capLands`, `forcedLandings`) with no green boxes on the pieces; tapping a blue square makes that jump in one tap. If two pieces can land on the same square, the tap boxes those pieces in green and the player taps one. Robert asked for this on 2026-12-10.
- When only one piece can move (no capture), it is picked for the player (`autoPick`, called from `calcGreenSquares`): its landing squares show in blue at once and one tap makes the move. Robert asked for this on 2026-12-14.
- Multi-jump capture chains (human step-by-step; AI animated)
- Kings move and capture in all four diagonal directions, any distance (flying kings)
- King stopping square: behind a jumped piece a king may stop on any square from which it can go on capturing, and the player chooses; a square where the move would end is offered only when no square on that line goes on. Once on a route the king must keep capturing until nothing is left to take. Robert asked for this on 2026-12-26, replacing the 2026-12-10 rule that forced the square winning the most pieces. Implemented in `getCaptures` (game and worker copies), `getSingleCaptures` and `uCapFrom`; `tools/capture-harness.js` checks it against an independent reference (`ruleMissing`, `ruleExtra`, `humanRuleBad` must be 0; `genMissing` is large by design, it counts king stops on a dead-end square while another square goes on).
- A jumped piece leaves the board the moment it is jumped (Robert, 2026-12-26; before that it stayed as a blocking "dead" piece until the move ended, the international rule, and a king could get stuck behind a piece it had already taken). Its square is empty for the rest of the move: the mover may cross it, land on it, or turn straight back over it. In a human chain the piece comes off `midBoardSnap` in `doHumanCaptureStep` and its square stays red (`midRemovedCaps`) until the move ends.
- Every move is shown as a glide from square to square (`slidePiece`; `draw()` paints the piece at its in-between position), one jump at a time. A jumped piece disappears from view when the mover lands, for human and computer alike. Computer jumps take 0.8 s each (`AI_SLIDE_MS` + `AI_REST_MS`).
- King promotion with gold flash animation
- Piece lines above the board (`renderTray`, called from `updateHud`): one dot per piece still on the board, men from the left, kings pinned to the right end so they never shift when men are captured. A dot goes the moment its piece is jumped. Robert chose separate dots over overlapping discs on 2026-12-04.
- Draw: threefold repetition or 50 half-moves without a capture, or by agreement (next item)
- Draw offer (`offerDraw`, the Offer Draw button; Robert, 2026-12-26): either player may offer a draw on their own turn. vs Friend the other player gets Accept draw / Decline. vs Computer the player confirms the offer and the computer decides in `aiAcceptsDraw` (man 1, king 3): it never agrees before the player has made 10 moves; it agrees when it is behind, when material is level and the game is past the middlegame (12 pieces or fewer, or 16 half-moves without a capture), or when it is ahead with at most 3 pieces against a king it has not caught in 10 half-moves. An agreed draw goes through `declareDraw` and counts in W/D/L. After a refusal that player waits 6 of their own moves (`drawWait`, `DRAW_WAIT`). Online (added 2026-12-26) the offer goes through the room: `draw = {g, by, n, ts}` is written on the offerer's turn, the other player gets Accept draw / Decline, a refusal sets `draw/declined` (the offerer then waits `DRAW_WAIT` moves), and making a move withdraws the offer (`sendOnlineMove`). `handleDrawOffer` runs from the room listener.
- Resign, online only (`askResign`, the Resign button; 2026-12-26): asks first, then writes `end = {g, kind:'resign', by, ts}` to the room. An accepted online draw writes `end` with `kind:'draw'`. `checkRoomEnd` (room listener and after a resync) applies it on both sides once the board is quiet, so a player who was away or reloads still gets the result; both stay in the room for a rematch, and the host clears `end` and `draw` when it starts the next game. Seats are original seats (`by`), turned into this game's colour with `roleForGame`.
- Game-over message (`#over` is a dark cover over the whole board, `#over-card` the box in its middle; `showOver` / `hideOver`): when a game ends it says "Game over" with You win / You lost / Draw and a Play again button (Rematch online); "View board" or a tap on the dark cover hides it. `draw()` hides it whenever `gameOver` is false. Robert asked for this on 2026-12-10.
- New Game warning (`askNewGame`, `gameInProgress`; `#confirm` is a cover like `#over`, filled by `showBox`, which the draw offer also uses): tapping New Game during a game asks "Abandon this game?" with Abandon game / Keep playing. A local game counts as in progress once the player has a move on the board (`boardHistory` not empty, so not on a fresh board or after undoing to the start); an online game as soon as it is live ("Leave this game?", replacing the old two-tap button). No question when the game is over or the opponent has left; Play again and the internal `newGame()` calls never ask. Robert asked for this on 2026-12-26.
- Home button (`#home-link` in `#title-row`, `goHome`; Robert, 2026-12-26): a small house beside the title, linking to `../` (the games home page). With a game in progress it asks first; an online room is left open so the player can come back and rejoin.
- Colours alternate between local games (`swapped`): after a finished game the next one has the colours switched, and the side shown as White moves first, so the starter alternates too. Inside the code the bottom player is always `'w'` and the computer always `'b'`; `shownColor` / `shownName` flip only what is painted and named, and `newGame` sets `turn='b'` (the computer opens via `scheduleAi`). New Game pressed mid-game keeps the colours; changing mode resets them. Online games already alternate by game id.

## French / English

Robert asked for a French toggle on 2026-12-26 (home page, Draughts and Ludo). The game's code
writes English only. The `<script id="i18n">` block just before the main script turns it into
French on screen: a MutationObserver swaps every text node, `placeholder`, `title` and
`aria-label` as it appears, from `FR` (whole phrases) and `RX` (phrases holding a name or a
number). A phrase with no entry stays in English, so **every new piece of player-facing text
needs a line in `FR` or `RX`**, written exactly as the code produces it. `window.__i18nMiss`
lists English phrases seen in French mode with no entry (check it in the console after
walking through a change). `T(str)` translates a string that never reaches the page (the
share sheet text). Do not read text back from the page to make a decision: it may be French.
The choice is `localStorage` `pgh-lang`, shared with the home page and Ludo; with none saved, a
browser set to French starts in French. Settings has a Language row (`setLang`).
Colours are "Blancs" / "Noirs"; the game is "Dames" in the heading, "Jeu de dames" in the tab.

## Settings (in-game modal)

| Setting | Values | Notes |
|---|---|---|
| Difficulty | Easy / Medium / Strong / Unreal | AI mode only; takes effect next New Game. Starts on Unreal |
| Sound Effects | On / Off | Immediate. Starts Off (Robert, 2026-12-14). Settings are not saved between visits |
| Game Mode | vs Computer / vs Friend / Online | Takes effect next New Game, except Online: picking it closes Settings and opens the Create / Join screen at once (`setMode`; it asks "Play online?" first if a game is on the board). Robert, 2026-12-26 |

## Roadmap

### On hold: native app (Capacitor)

Robert decided on 2026-12-16 to leave Checkers and Ludo on GitHub Pages for now.
Do not start this unless he reopens it. The steps, for later:

- Install Node.js + Capacitor CLI
- `npx cap init` → `npx cap add ios` + `npx cap add android`
- Copy `index.html` into the Capacitor `www/` folder
- Generate icons and splash screens with `@capacitor/assets`
- Build iOS in Xcode (requires a Mac) · Build Android in Android Studio
- Submit to App Store and Google Play

### Remaining nice-to-haves

- Move log / game notation
- Per-turn timer
- Privacy Policy page (required before store submission)

## Development

No tooling required — just edit `index.html` and refresh the browser.  
For mobile testing, serve locally with any static file server, e.g.:

```bash
npx serve .
# or
python -m http.server 8080
```

Then open the local URL on your phone.

## Visitor and game counts (2026-12-27)

`pghCount('draughts', key)` (the `<script id="stats">` block) adds 1 to `stats/draughts/<UTC day>/<key>` in the shared Firebase database, on the live site only: `start_ai|friend|online` at the player's first move (`countStart`), `ai<depth>_win|loss|draw`, `end_friend`, `end_online` in `declareWin` / `declareDraw`. Numbers show on the unlisted pocketgamehouse.com/stats.html. The Cloudflare Web Analytics line before `</body>` counts visitors (no cookies). The rule for `stats` is in the Ludo repo's `database.rules.json`.
