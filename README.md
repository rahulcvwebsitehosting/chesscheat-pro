<div align="center">
  <img src="icon.png" alt="ChessCheat Pro icon" width="84">
</div>

# ChessCheat Pro

I made this mostly to see how far I could push a browser extension: read the Chess.com board live, run Stockfish in the page, show the best move with a short explanation, and — if you want — make the move for you.

It grew into games, puzzles and Puzzle Rush support, move-quality badges, an eval bar, and a lot of small fixes for the weird ways Chess.com redraws its board while pieces are moving.

![Beast mode on, Autoplay on, and a finished game against the Maximum 3200 bot](assets/beast-mode-win.png)

*That screenshot is from a game against Maximum (3200). Beast mode was on, autoplay was watching for my turn, and Stockfish 19 did the thinking.*

## What it does

- Shows Stockfish's suggested move in a floating panel, with a short plain-English explanation of why (captures, checks, pins, forks, hanging pieces, castling, promotions, and so on).
- Explains the move the opponent just played, and grades it from Best down to Blunder.
- Grades the move that just landed using Chess.com's published **Expected Points** table (`Best`, `Excellent`, `Good`, `Inaccuracy`, `Mistake`, `Blunder`), plus their Classification V2 special classes — `Book`, `Great`, `Brilliant`, `Tricky (!?)`, and `Miss (✕)`. A small badge appears on the square the piece landed on (`!!` brilliant, `!` great, `!?` tricky, `★` best, `✓` excellent/good, `?!` inaccuracy, `?` mistake, `✕` miss, `??` blunder, 📖 book). Live panel and full-game review share the exact same pure grading code (`scripts/chess-pure.js`). You can turn badges off in the panel.
  The grade comes from the same engine search that chose the move (best-vs-played in one MultiPV search), not from two different searches, so it doesn't flip around between games. It reproduces Chess.com's published model, not their proprietary CAPS2 accuracy formula/server engine, so it's a close replica rather than a guaranteed identical verdict on every move.
- Draws Chess.com-style eval bars (win-percentage curve, not a linear centipawn ramp) in the panel and beside the board, synced to the score of the move actually shown, and keeps squares highlighted continuously — green/gold for your suggested move and yellow for the last move played (including while the next search runs). Also toggleable.
- Can play the move itself with **Autoplay** — it drags (or clicks) the piece, handles castling and promotions, then checks that the board ended up exactly where Stockfish expected. If a move doesn't register, it tries another input method instead of pretending it worked.
- **Analyze game** button in the panel: opens a dedicated **Chess.com-style Game Review** tab (`game-review.html`) with player cards + accuracy, vertical eval rail beside the board, classification chips, move list with all 10 Classification V2 badges + eval numbers, eval graph, on-board move badges, navigation (click moves, arrow keys, prev/next, flip), colour filters, plain-English per-move explanations, and a **Fast/Deep** speed toggle (600ms/move Fast by default, 1400ms Deep, plus targeted verification for moves outside MultiPV so blunders still grade). It reads the full SAN move list from Chess.com (or the observed UCI history from move 1) and shares `scripts/chess-pure.js` with the live panel so grades cannot drift.
- **Rank push** (on by default): when a game finishes, it clicks **New Game** (including Chess.com's time-control label like **New 1 min**, or **New Bot** against the computer) so the next game in the same mode starts right away, and if Chess.com reloads the page for the new game, analysis resumes by itself instead of dropping back to "Start Analysis". Toggle it off in the panel if you'd rather click through the results screen yourself.

When it's the opponent's turn the headline just says **“Waiting for opponent…”** and nothing is highlighted. Their move belongs in the “opponent just played” card once they've actually played it — the big suggestion slot is only for your moves. The predicted-reply card still shows your likely next move from the engine line.

## Modes

The engine always runs at full strength (no Elo or skill cap). The modes mostly change how long it gets to think:

- **Beast mode** — the bundled Stockfish 19 NNUE build, about 5 seconds per move in games (2.5s in Puzzle Rush). This is the one from the screenshot, and it's meant for long games against the strongest bot.
- **Fast mode** — same idea, much quicker: roughly 0.7s per move in games. Good when you don't want to wait around.
- **Brilliant mode** — a full-strength attacking sacrifice hunter. It runs Stockfish 19 NNUE at 2.5s/move with `MultiPV 10` (1.5s Puzzle Rush, 3s Puzzles, 500/300ms bullet) for a fast ~3.4s/move tempo and picks from the **same search** the strongest move that meets Brilliant mode's sound-sacrifice rules: a genuine piece sacrifice (or en prise), best or within 0.05 expected points of best (Good-or-better, vs 0.02 for standard grading so sound attacking offers are not missed), not from an already completely winning position, not giving back the pre-move evaluation, and backed by a forcing attacking continuation in the engine's PV. Among qualifying lines it prefers the biggest sound sacrifice with the most forcing attacking follow-up (checks, king-zone pressure, captures in the engine's PV); when no sound sacrifice exists it plays the strongest attacking engine line instead of forcing a losing one. Sacrifices therefore earn **Brilliant (!!)** badges in the analysis and keep/improve the position. It recognises sound **pawn sacrifices** too (e.g. Fried Liver `4...d5`) when the pawn is genuinely offered and the PV has a forcing attack, while rejecting useless pawn pushes and pointless sacrifices in already winning positions; in real SF19 tests it finds Greek Gift `Bxh7+`, Fried Liver `Nxf7`, and the `4...d5` pawn sacrifice.
- **Human mode (Behavioral Clone, v6.3)** — plays like a real Chess.com player at the chosen rating, not a diluted engine. The engine still searches at full strength (`MultiPV 10`), but a **separate Behavioral Clone per 100-Elo band** decides: 36 bands from **100 to 3700** (100–200 through 3600–3700; 3700 uses the calibrated 3600 band). The clone is trained from real games: 720 Chess.com games from `chess_720_games_by_elo.docx` (20 games in every band, 59,469 played moves) were graded with native Stockfish 19 at depth 12 / `MultiPV 10` and merged with the earlier 38,435-move sample — 96,296 rows (57,861 doc rows matched to the mover's band, 4,322 book moves, 91,974 non-book decisions). Each band has its own 34-parameter profile: clean / mistake / blunder expected-points-loss buckets and rank shares, top-move clean/mistake/blunder rates, mistake & blunder temperature and priors, capture/check/sacrifice bonuses, opening/endgame error multipliers, book depth and trust, timing (base think time, variability, reflex rate, AR(1) tempo streaks, rapid/blitz/bullet scaling), a tilt state machine, and resign/draw thresholds. In v6.2 the skill parameters (clean/mistake/blunder/slip rates, clean rank shares, error severity temperatures and phase error multipliers) were recalibrated against **smooth, monotone Elo curves fitted to rapid-only human games** — removing bullet/blitz contamination and small-sample noise, with the top bands extrapolated along the rapid trend — and solved against global context averages. Moving the slider up never makes the bot play worse: every +100 Elo is consistently a little stronger, without the old "too dumb or too good" jumps. In v6.3 the clone was re-analysed against the **full 106,978-game Chess.com archive** (213,956 player-games, every Elo band 100–3700, all time controls): per-band opening-family rates, premove/instant-move rates, opponent-pace correlation and first/opening/middlegame think-time medians were recalibrated from it, and they drive the new repertoire gate, premove chance, pace replication and timing below. **Openings:** per-band opening tries built only from that band's observed games (depth ≤ 12), followed first when inside book, with the human move policy as fallback on any deviation — plus a **69-line named repertoire** (Alien Gambit, King's Gambit, Queen's Gambit and QGD/QGA/Slav/Albin, Caro-Kann Advance/Classical, Danish, Halloween, Fried Liver, Traxler, Stafford, Englund, Budapest, Smith-Morra, Latvian, Elephant, Evans, Vienna, Blackmar-Diemer, Dunst, KIA, Italian, Ruy Lopez, Scotch, Kieseritzky, Najdorf, Petrov, Philidor, Four Knights, London, Catalan, King's Indian, and Black defences: Dragon/Sveshnikov, French Classical/Winawer, e5 Ruy, Nimzo, Scandinavian, Pirc, Modern, Alekhine…) injected on top of the book with a **corpus-calibrated per-Elo, per-family gate** (overall ~9% White / ~19% Black of repertoire-capable choices; each game draws a seeded plan and style so a line is followed consistently for as long as the opponent cooperates, then falls back to the normal book). **Moves and errors:** clean moves are sampled from the band's observed rank buckets by expected-points loss; mistakes and blunders are sampled from real human error pools weighted by prior × temperature on loss and filtered to stay believable (no random king walks or aimless early rook shuffles); natural off-candidate slips are captures, checks, recaptures, castling or development moves. Phase, complexity, time pressure and tilt multiply the error rates, and an autoregressive form/tilt state rises after mistakes/blunders and decays after clean moves and opponent turns. **Timing (v6.3 — fast, human):** modelled the way people actually spend time and recalibrated from the full corpus. The old first-move settling penalty is gone: the first move and the opening are the fastest part of the game. Openings get ×(0.62−0.26·Elo-norm), and book/early (≤2 moves) get ×0.42, so first moves average ~0.23–0.41s and book/opening moves ~0.36–0.69s instead of multi-second tanking. The band's fitted log-normal think time is still shaped by phase (fast openings / slow middlegames / quicker endgames), position sharpness (real calculation only when there is genuinely one good move — never in openings), captures/checks, material, tilt, per-game personality, clock size (up to 1.75× on a 10-minute clock), panic tiers on low clocks, a per-move share-of-clock limit (~3.5% of the remaining clock) and the **clock-budget time manager** (time left ÷ estimated own moves left; hard/complex positions up to +30% of it, routine up to +8%, scarce clock compresses to 0.5×, openings/book/fast controls never get an increase). **Opponent-pace replication:** every opponent move updates an EMA of their actual think time (sub-250ms replies count as ~120ms premove snaps), and the model blends **42% toward the opponent's pace** in the middlegame/endgame (20% in the opening, bounded to at most `delay×1.40+300ms`; bullet `×1.20+100`), so a fast opponent makes the bot move faster and a slow one makes it pause like a person across the board. A mild AR(1) streak keeps tempo natural. Hard caps keep every move sane: **1.0s for book/early moves**, **1.8s for the opening phase**, **1.2s for the first move**, 2.4s for recaptures, **6s for any other move** (7.5s with >3 minutes on the clock). Openings also use a short **400ms verification search** (300ms on fast clocks; 600ms/350ms otherwise), and time already spent in the engine search counts as thinking — the timeout waits only the remaining beat (`max(engine time, human delay)`), so the bot no longer stacks a full search on top of a human think delay. The think timeout is token-guarded, cleared on every board/mode change and watchdogged so a stale or lost timer can never stall autoplay. **Human premoves (v6.3, on by default):** while the opponent thinks, the bot rolls the corpus instant-move rate for your Elo (`0.06 + 1.35×` the observed premove rate, opening table much higher, clamped 0.06–0.92), then premoves only obvious, safe replies — recaptures of an attacked piece when a defender exists, forced replies, book/repertoire and engine-PV continuations that stay legal after every likely opponent reply, and cautious castling — with a 180–800ms human beat. A panel toggle turns this off, and a **“Turn on Chess.com premoves”** button (auto-triggered on the first Human session, rate-limited to once a week) opens `chess.com/settings/gameplay` in a tab that finds the **Enable Premoves** switch, flips it only if it is off, reports back and closes. Chess.com draws a queued premove immediately by relocating the piece in the DOM; v6.3.1 recognises that visual echo and ignores it, so a premove that gets cancelled can never trick the turn detector into waiting on the opponent forever (the Human Mode autoplay stall). **Fast opponent premoves in every mode:** an exact legal two-ply matcher (`findDoublePly`) now runs on every board change in games, puzzles and Puzzle Rush — so an opponent's instant premove reply that lands in the same poll as our move is detected as two plies instead of being mis-read as our move and flipping the turn (handles capture+recapture, castling, en passant, promotion, and animation-transient snapshots by diffing against the last clean board). The autoplay board-verification also accepts our move plus one legal opponent reply as success, so a very fast opponent no longer looks like a failed drag. **Auto resign / draw** (Human mode only, off by default): offers a draw on an equal evaluation or when the clock runs low after the band's minimum move number, resigns lost games at the band's threshold, and after an opponent declines the draw chooses play-on vs resign from the position and clock — using Chess.com's own Draw / Resign buttons and confirmation dialogs while keeping autoplay out of the way. `tests/human-stats.test.js` verifies all 36 bands, buckets, picker/RNG order, book tries, timing, form, match outcomes and resign/draw decisions, plus the v6.3 repertoire lines/gate, premove picker, premove visual-echo/cancel recovery, opponent-pace timing and two-ply detection (146 checks). Full tables, methodology and the 3600-band estimate caveat are in `research/human-mode-research.md`.
- **Depth mode** — just search to the depth on the slider. Dragging the slider switches Fast/Beast off.

Beast, Fast, Human and Brilliant switch each other off. Settings (including Human Elo, auto resign/draw, badges and the eval bar) are remembered between sessions.

## Installing it

### Easiest way: the release ZIP

1. Go to the [Releases page](https://github.com/rahulcvwebsitehosting/chesscheat-pro/releases) and download **`ChessCheat-Pro-v6.3.1.zip`** from the latest release.
2. Unzip it somewhere you'll find it again (for example a new folder on your Desktop). On Windows: right-click the ZIP → **Extract All**. On macOS: double-click it.
3. Open `chrome://extensions` in Chrome (or `edge://extensions` in Edge) and switch on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder — the one that has `manifest.json` at the top level. (Don't pick the ZIP file itself; Chrome needs the unzipped folder.)
5. Optional but handy: pin ChessCheat Pro to your toolbar with the puzzle-piece icon.
6. Open Chess.com, open any board, and press **Start Analysis** in the floating panel. That's it.

**Firefox:** unzip the same way, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and choose the `manifest.json` inside the extracted folder. Temporary add-ons disappear when Firefox closes, so you'll need to load it again next time.

### From source instead

```bash
git clone https://github.com/rahulcvwebsitehosting/chesscheat-pro.git
cd chesscheat-pro
```

Then load the cloned folder the same way as above (**Load unpacked** → select the folder). This is the route if you want to tweak the code.

## Using it

1. Open a game, puzzle, or Puzzle Rush board.
2. Click **Start Analysis**.
3. Read the move and the reasons under it. After the opponent moves, the panel also explains what they just played and whether it was actually a mistake.
4. Turn on **Autoplay** if you'd like it to make the move on your turn.
5. Drag the panel out of the way if it's covering the board. Use **−** in the panel header to minimize it to a small round tab (click the tab to restore), or **×** to hide it completely — a hidden panel can only be brought back by clicking the ChessCheat Pro extension icon in your browser toolbar. **Stop Analysis** turns everything off.

In puzzles and Puzzle Rush it waits until the turn is actually proven before playing — the bot often moves first there, and dragging the wrong piece would waste a life.

## A few nerdy bits

A couple of bugs taught me more than the features did:

- **Chrome won't let a content script start a Worker from an extension file.** That quietly killed every bundled engine in Beast mode while all my Node tests kept passing. The engines now run inside a tiny hidden extension page (`engine-host.html`) embedded in the tab, and the panel relays UCI messages to them. Chess.com's own same-origin Stockfish builds are still tried in parallel as fallbacks.
- **Stockfish 19 hates being interrupted.** It's Asyncify-based, so I stop the current search, wait for its reply, and only then send the next position. Without that, the worker would die mid-game.
- **Chess.com animates moves.** While a piece is sliding, snapshots can show it on neither square. The extension used to flip the turn on each of those snapshots, which meant "plays one move, then stops." Now ambiguous snapshots don't touch the turn at all; once the board settles, it re-diffs against the last clean position and recovers the real move.
- **A premoving opponent lands two plies between polls.** Your move and their instant premove reply could show up in one snapshot; the old single-move diff only saw the furthest-moving piece (usually yours), flipped the turn to the opponent and stalled autoplay. Now `findDoublePly` matches the snapshot against every legal two-move sequence (including capture+recapture, castling, en passant and promotion), keeps the turn on the same side, records both moves and even recovers the pair when the animation in between was ambiguous (it diffs against the last clean board). This runs in games, puzzles and Puzzle Rush alike.

- **Our own premove moves the piece before the opponent has moved.** Chess.com shows a queued premove immediately by drawing the piece on its destination while the opponent is still to move. Reading that DOM change as a real move flipped the turn and analysis onto a phantom position; when the premove was then cancelled, the piece snapping back plus the opponent's move mis-diffed as our move, leaving the bot convinced it was still the opponent's turn — so Human Mode simply stopped playing by itself. v6.3.1 recognises the premove visual echo (`isPremoveVisualBoard`), leaves the clean pre-premove board/side/analysis untouched until the real move lands, and then diffs against that clean base: a cancelled premove is the opponent's single move (our turn), an executed premove is a clean double ply (their move + ours, still their turn). Promotion premoves are skipped (a picker during the opponent's turn could stall autoplay), and premove drags abort if the position changes mid-drag.

The turn detection itself is mostly board-diff based: a clean two-square change is a move, a legal two-ply change is a fast reply, a huge change is a new puzzle/game, and clock/move-list signals only step in when the turn is still unproven and nothing is searching.

## Tests

```bash
npm test            # core logic + Human Mode regressions
npm run test:human  # per-band Behavioral Clone acceptance suite (36 bands, 146 checks)
npm run check       # syntax-checks chess-pure.js, main.js and engine-host.js
```

`npm test` runs the DOM-free chess logic tests (move diffing, explanations, grading, move budgets, calibrated Human Mode params, books and pick options). `npm run test:human` exercises the fitted 36-band Behavioral Clone end to end: band table structure and interpolation, opening tries, book weights, picker buckets/pools/RNG order, timing distribution, tilt form state, match simulations, and resign/draw decisions across every band.

## If something looks wrong

- **Nothing highlights / no engine:** reload the extension on `chrome://extensions`, refresh the Chess.com tab, and check the console for `Engine ready: …/engine/sf19-lite.js`.
- **Autoplay isn't moving:** check the panel says “Your turn”, the board is fully loaded, and the panel isn't covering the piece it needs to drag.
- **Badges or eval bar missing:** they're separate toggles under **Board display** in the panel.
- **A weird suggestion:** stop and restart analysis. Honestly that fixes most stale-state gremlins.

## Please use it sensibly

This is a learning project about extensions, board reading, and chess engines. Please don't use it to break fair-play rules in rated or competitive games. Bots are for playing bots.

## License

MIT — see [LICENSE](LICENSE). Stockfish is GPLv3; its license text is in `engine/Copying.txt`.

There's also a short [showcase video](assets/showcase-video.mp4) in the repo if you want to see it in motion.
