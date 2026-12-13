<div align="center">

<img src="icon.png" alt="ChessCheat Pro icon" width="112">

# ♞ ChessCheat Pro

### Stockfish analysis, plain-English explanations, move-quality badges, an eval bar, and autoplay — floating right on the Chess.com board.

<img src="https://img.shields.io/badge/version-4.3.0-81b64c?style=for-the-badge" alt="Version 4.3.0">
<img src="https://img.shields.io/badge/Manifest-V3-2f80ed?style=for-the-badge" alt="Manifest V3">
<img src="https://img.shields.io/badge/Engine-Stockfish%2019%20NNUE-f2994a?style=for-the-badge" alt="Stockfish 19 NNUE">
<img src="https://img.shields.io/badge/Chrome%20%C2%B7%20Edge%20%C2%B7%20Firefox-Supported-9b51e0?style=for-the-badge" alt="Browser support">
<img src="https://img.shields.io/badge/License-MIT-27ae60?style=for-the-badge" alt="MIT License">

<img src="assets/beast-mode-win.png" alt="ChessCheat Pro panel beside a Chess.com board after beating the Maximum 3200 bot, with Beast mode and Autoplay enabled" width="100%">

**Beast mode in action** — Stockfish 19 NNUE running in the floating panel, Autoplay watching for the next turn, and Chess.com's **“You Beat Maximum!”** result on the board.

</div>

> A glossy, Chess.com-dark-glass extension that reads the board live, asks Stockfish for the strongest move, explains *why* in plain English, grades every move with a Chess.com-style badge, and can play the move for you — in games, puzzles, and Puzzle Rush.

---

## ✨ Highlights

| Feature | What you get |
|---|---|
| **Beast mode** | Bundled **Stockfish 19 NNUE** at maximum strength — 5s/move in games, 2.5s in Puzzle Rush, 256 MB hash. Built for the 3200 bot. |
| **Fast mode** | Full strength at maximum speed: a 700ms time budget per move instead of fixed depth, with early exit on a proven mate. |
| **“Why” explanations** | Captures, checks, forks, pins, skewers, discovered attacks, hanging pieces, castling, promotions, mate threats — and the reply that punishes a mistake. |
| **Move-quality badges** | `!!` Brilliant, `★` Best, `✓` Excellent/Good, `?!` Inaccuracy, `?` Mistake, `??` Blunder — pinned to the square the piece just landed on. |
| **Eval bar** | A built-in glossy rail docked beside the board, flipped with orientation, with a live score. Toggleable in the panel. |
| **Autoplay** | Verified drag/click moves with retries, castling the way Chess.com recognises it, and promotion-picker handling. |
| **Rock-solid turn detection** | Board-diff tracking that survives premoves, fast replies, and animation transients — the “plays one move then stops” bug is fixed. |

## 🎮 Modes at a glance

| | **Beast** | **Fast** | **Balanced** |
|---|---|---|---|
| Engine | Stockfish 19 NNUE (bundled) | Stockfish, fastest build | Stockfish |
| Search | `go depth 60`, 5s/move (2.5s Rush) | `go depth 30`, 700ms/move (1s puzzles) | Fixed depth (slider) |
| Strength | Maximum — no Elo/skill cap | Maximum — no Elo/skill cap | Maximum — no Elo/skill cap |
| Best for | Beating the Maximum 3200 bot | Fast games & Puzzle Rush | Casual analysis |

Beast and Fast are mutually exclusive — dragging the depth slider switches both off. The engine is **always** pinned to full strength (`UCI_LimitStrength false`, max Elo, Skill Level 20); the modes only change how long it thinks.

## 🚀 Quick start

```bash
git clone https://github.com/rahulcvwebsitehosting/chesscheat-pro.git
cd chesscheat-pro
```

**Chrome / Edge**

1. Open `chrome://extensions` (or `edge://extensions`)
2. Enable **Developer mode**
3. Click **Load unpacked** and select this project folder
4. Open Chess.com, start a board, and hit **Start Analysis**

**Firefox**

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…** and select `manifest.json`
3. Open Chess.com and use the floating panel

> Temporary Firefox add-ons are removed when the browser closes.

## 🎛️ How to use

1. Open a Chess.com game, puzzle, or Puzzle Rush board — the panel badge shows the detected mode.
2. Click **Start Analysis**.
3. Read the suggested move **and the “why” bullets** under it. On the opponent’s turn, the headline shows *their* best move; the predicted-reply card explains what comes after yours.
4. Flip **Autoplay** and the extension plays the suggested move on your turn — verified against the exact expected position, with automatic retries.
5. Drag the panel by its header if it covers the board.
6. Under **Board display**, toggle **Move badges** and the **Eval bar**. Both are remembered.
7. Click **Stop Analysis** when you’re done.

## 🏅 Move badges

After every move, the extension compares the engine evaluation before and after, then pins a badge to the landing square:

| Symbol | Meaning | Requires |
|---|---|---|
| `!!` | **Brilliant** | A sound material sacrifice that keeps the eval healthy |
| `★` | **Best** | The engine’s top move (or ≤0.15cp loss) |
| `✓` | **Excellent / Good** | ≤1.0cp loss |
| `?!` | **Inaccuracy** | ≤2.0cp loss |
| `?` | **Mistake** | ≤4.0cp loss |
| `??` | **Blunder** | Worse than that |

## 🧠 Under the hood

<details>
<summary><b>How the bundled Beast engine runs in the browser</b></summary>

Chrome forbids content scripts from constructing Workers directly from `chrome-extension://` URLs, so the bundled Stockfish builds run inside a hidden extension page (`engine-host.html`) embedded in the tab. The content script relays UCI messages to that host iframe. Chess.com’s own same-origin Stockfish builds are raced in parallel as fallbacks, so analysis starts in about a second even if one candidate fails.

</details>

<details>
<summary><b>Turn detection that survives real games</b></summary>

The extension diffs consecutive board snapshots: a clean diff is a played move; a huge diff is a brand-new position (next Rush puzzle, rematch); small inconsistent diffs are usually animation transients (a piece sliding between squares). Transients never flip the turn anymore — once the board settles, the extension re-diffs against the last clean board and recovers the real move. Puzzle starts use the in-check rule (exactly one king in check ⇒ that side must move), observed bot moves, and a stable-board grace period, with a **Detecting turn…** badge while the turn is only a guess. Autoplay in puzzles/Rush only ever plays on a *proven* turn.

</details>

<details>
<summary><b>Engine sequencing</b></summary>

The Stockfish 19 build is Asyncify-based and crashes if a new position is sent while it is still searching. Searches are therefore stopped, the stop reply is awaited, and the next search starts after a short settle delay — so analysis and autoplay keep working move after move, including after premoves and fast bot replies.

</details>

## 📁 Project structure

```text
chesscheat-pro/
├── manifest.json        # MV3 manifest (v4.3)
├── scripts/main.js      # panel UI, engine control, board reading, autoplay, badges
├── engine-host.html/js  # hidden iframe that hosts the bundled engine Workers
├── engine/              # bundled Stockfish 19 NNUE + classical fallback builds
├── assets/              # README screenshot & showcase video
└── tests/               # DOM-free unit tests for the pure chess logic
```

## ✅ Tests

```bash
npm test                          # chess logic: turn detection, explanations, grading
node --check scripts/main.js      # syntax check
```

## 🛠️ Troubleshooting

**No engine / nothing is highlighted**
Check **Beast mode** is on and look for `Engine ready: …/engine/sf19-lite.js` in the console. Reload the extension at `chrome://extensions`, then refresh the Chess.com page.

**Autoplay doesn’t move**
Make sure the turn badge says **Your turn**, the board is fully loaded and not covered by the panel (drag it away), and analysis has finished. Autoplay deliberately waits while the opponent is to move or a piece animation is still settling.

**Move badges / eval bar missing**
They are independent toggles under **Board display** in the panel. Badges appear after the engine finishes evaluating the resulting position (about a second in Fast mode, a few seconds in Beast mode).

**Weird or illegal suggestion**
Stop analysis and start it again — that refreshes the board state and the next suggestion is normally correct.

## ⚠️ Disclaimer

Built as a learning project for experimenting with browser extensions, live board reading, and chess engines. Please don’t use it to violate fair-play rules in rated or competitive games — use it responsibly and respect the platform you’re on.

## 📄 License

MIT — see [LICENSE](LICENSE). Stockfish itself is GPLv3; see `engine/Copying.txt`.
