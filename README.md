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
- Grades the move that just landed using Chess.com's published **Expected Points** table (`Best`, `Excellent`, `Good`, `Inaccuracy`, `Mistake`, `Blunder`), plus their special classes — `Book` for known opening moves, `Great` for the only good move, and `Brilliant` for a sound piece sacrifice that isn't already winning. A small badge appears on the square the piece landed on (`!!` brilliant, `!` great, `★` best, `✓` excellent/good, `?!` inaccuracy, `?` mistake, `??` blunder, 📖 book). You can turn badges off in the panel.
  The grade comes from the same engine search that chose the move (best-vs-played in one MultiPV search), not from two different searches, so it doesn't flip around between games. It's engine-based, not Chess.com's server analysis, so it's the same *model* rather than a guaranteed identical verdict on every move.
- Draws a little eval bar next to the board. Also toggleable.
- Can play the move itself with **Autoplay** — it drags (or clicks) the piece, handles castling and promotions, then checks that the board ended up exactly where Stockfish expected. If a move doesn't register, it tries another input method instead of pretending it worked.
- **Rank push** (on by default): when a game finishes, it clicks **New Game** (including Chess.com's time-control label like **New 1 min**, or **New Bot** against the computer) so the next game in the same mode starts right away, and if Chess.com reloads the page for the new game, analysis resumes by itself instead of dropping back to "Start Analysis". Toggle it off in the panel if you'd rather click through the results screen yourself.

When it's the opponent's turn the headline just says **“Waiting for opponent…”** and nothing is highlighted. Their move belongs in the “opponent just played” card once they've actually played it — the big suggestion slot is only for your moves. The predicted-reply card still shows your likely next move from the engine line.

## Modes

The engine always runs at full strength (no Elo or skill cap). The modes mostly change how long it gets to think:

- **Beast mode** — the bundled Stockfish 19 NNUE build, about 5 seconds per move in games (2.5s in Puzzle Rush). This is the one from the screenshot, and it's meant for long games against the strongest bot.
- **Fast mode** — same idea, much quicker: roughly 0.7s per move in games. Good when you don't want to wait around.
- **Human mode** — play like a person, not a diluted engine. It still searches at full strength, but then picks from human-shaped pools (best, plausible alternative, real mistake, and the occasional natural slip) using natural-move preferences: it grabs material, recaptures, develops, castles, follows a real opening repertoire (1.e4 / 1.d4 / 1.c4 / 1.Nf3, then mainlines and recognisable online openings — King's Gambit, Alien Gambit against the Caro-Kann, Queen's Gambit, English, Danish, Evans, Halloween, Fried Liver, Stafford, Budapest, Benko, Smith-Morra, and more), avoids early king-and-queen wandering, trades when ahead, creates chances when behind, and tilts after a blunder — so mistakes cluster the way they do in real games instead of being uniformly random. Its mistakes are deliberately filtered to stay believable for the selected rating: no random king walks, no pointless early rook shuffles, no hanging a piece for free out of nowhere, and it castles properly because the engine is given real castling and en-passant rights (the old search FEN had neither, so it shuffled the king instead of castling). Each new game also gets a small "personality" (pace, aggression, error rate, patience), and think time is log-normal: quick on book/recaptures, longer on critical positions, blitzing its own blunders, faster when its clock is low (1-minute games get a tighter think-and-search budget to keep pace with the clock), and loosely matching the opponent's pace so the clocks stay close. Pick the rating (400–2400) and it plays to that band. The research and measured acceptance numbers are in `research/human-mode-research.md`; `npm run test:human` checks each Elo band.
- **Depth mode** — just search to the depth on the slider. Dragging the slider switches Fast/Beast off.

Beast, Fast and Human switch each other off. Settings (including badges and the eval bar) are remembered between sessions.

## Installing it

### Easiest way: the release ZIP

1. Go to the [Releases page](https://github.com/rahulcvwebsitehosting/chesscheat-pro/releases) and download **`ChessCheat-Pro-v4.7.0.zip`** from the latest release.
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
5. Drag the panel out of the way if it's covering the board. **Stop Analysis** turns everything off.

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
