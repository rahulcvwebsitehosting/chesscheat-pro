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
- **Human mode** — play like a person, not a diluted engine (v5 research overhaul). It still searches at full strength, but picks the move a human of the chosen rating would actually play, using a per-Elo profile built from large-scale human game studies (174.9M Lichess opening games, 1M+ Lichess 3+0 performances, 400k+ blitz games, Oxi/Maia/Otter/ChessMimic human-move research, and fair-play detection findings). **Openings:** empirical first-move and reply mixes per Elo (1.e4 ~66% below 1200 falling to ~52% at 2000+, 1.d4 rising 22% -> 30%, 1.Nf3/1.c4 small and growing, low-Elo e3/g3/d3/f4/b3/Nc3 tail), real theory depth by rating (8/12/16/20/24 plies at 600/1000/1400/1800/2200), per-game repertoire/primary first move, and realistic named lines/gambits (King's Gambit, Alien Gambit vs Caro-Kann, Queen's Gambit, English, Danish, Evans, Halloween, Fried Liver, Stafford, Budapest, Benko, Smith-Morra, plus low-Elo Wayward Queen/Damiano). **Middlegame and endgame "flow":** it picks a short plan and sticks with it (develop, attack an exposed king, improve pieces, defend, convert/simplify when ahead, complicate when behind, activate the king and push passed pawns in the endgame), has "fear" (reacts when its king/pieces are threatened instead of ignoring an attack), and only re-plans after a few moves or when the position really changes. **Human errors:** phase-aware error rates (cleaner openings, endgame blind spot that persists even at higher Elo), complexity/time-pressure/fatigue/tilt scaling, natural slips, and big blunder tails that stay rare at high Elo; mistakes are filtered to stay believable (no random king walks, early rook shuffles or free-piece hangs, and real castling via proper castling/en-passant rights). **Timing and interface:** log-normal think time with inverted-U phase shape (fast opening, slow middlegame, quick endgame), Elo-scaled variability and reflex/quick-move mixture, AR(1) tempo streaks, critical-position tanks, instant recaptures/book moves, blunders banged out, time-control scaling and panic under 20-30 seconds, opponent-pace matching without lockstep, human-like curved/jittered autoplay drags, and a fresh per-game personality (pace, aggression, error rate, patience, plan stickiness, gambit tendency, opening repertoire). Pick the rating (400–2400) and it plays to that band. Full data tables and measured acceptance numbers are in `research/human-mode-research.md`; `npm test` and `npm run test:human` verify every band.
- **Depth mode** — just search to the depth on the slider. Dragging the slider switches Fast/Beast off.

Beast, Fast and Human switch each other off. Settings (including badges and the eval bar) are remembered between sessions.

## Installing it

### Easiest way: the release ZIP

1. Go to the [Releases page](https://github.com/rahulcvwebsitehosting/chesscheat-pro/releases) and download **`ChessCheat-Pro-v6.0.4.zip`** from the latest release.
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

The turn detection itself is mostly board-diff based: a clean two-square change is a move, a huge change is a new puzzle/game, and clock/move-list signals only step in when the turn is still unproven and nothing is searching.

## Tests

```bash
npm test
```

That runs the DOM-free chess logic tests (move diffing, explanations, grading, move budgets). `npm run check` syntax-checks the main scripts.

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
