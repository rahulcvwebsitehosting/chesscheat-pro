/**
 * ChessCheat Pro - Stockfish analysis for Chess.com (minimal UI)
 * Features:
 *  - Best move for the side to move, with a plain-English explanation of WHY
 *  - Predicted opponent reply (the PV's next move) explained as well
 *  - "Opponent just played X" analysis: why they played it + move quality
 *  - Robust turn detection: piece-diff tracking, clocks, move-list parity,
 *    orientation via the a1-square position, puzzle / puzzle-rush detection
 *  - Autoplay: the bot makes the move itself (games, puzzles, puzzle rush)
 *    by simulating a real pointer drag on the board, incl. promotion choice
 *  - On-board move-quality badges (brilliant/best/inaccuracy/mistake/blunder)
 *    pinned to the square the piece just moved to, togglable in the panel
 */

var hackRunning = false;
var globalDepth = 11;
var engine = null;
var getPlays = null;
var autoplayEnabled = false;
var fastModeEnabled = true; // time-limited full-strength search (see buildGoCommand)
var beastModeEnabled = false; // Chess.com 3200-beater: SF19 NNUE + deep search
var humanModeEnabled = false; // play like a human at humanElo (Behavioral Clone from real games)
var humanElo = 1200;          // target rating for Human mode (100–3700; 3700 uses the 3600 band)
var autoResignDrawEnabled = false; // Human mode: resign lost games / offer draws like the band does
var humanPremoveEnabled = true; // Human mode: premove obvious replies while the opponent thinks
var brilliantModeEnabled = false; // attacking sacrifice / Brilliant (!!) hunting mode
var rankPushEnabled = true;   // auto-start the next game (same mode) after game over
var moveBadgesEnabled = true; // on-board move-quality symbols (brilliant/best/blunder…)
var evalBarEnabled = true; // built-in eval rail beside the board
// Human-mode auto-start bookkeeping: Human mode auto-starts analysis/autoplay
// in EVERY chess.com mode, but a manual Stop (autoStartCancelled) must be
// respected until the user starts again or re-toggles Human mode.
var autoStartCancelled = false;
var autoStartInFlight = false;

// Persisted settings (depth + autoplay + fast/beast mode + board display)
try {
  const saved = JSON.parse(localStorage.getItem('cc-settings') || '{}');
  if (saved.depth) globalDepth = Math.max(1, Math.min(40, saved.depth));
  autoplayEnabled = !!saved.autoplay;
  if (saved.fast != null) fastModeEnabled = !!saved.fast;
  beastModeEnabled = !!saved.beast;
  humanModeEnabled = !!saved.human;
  if (saved.humanElo) humanElo = Math.max(100, Math.min(3700, Math.round(saved.humanElo / 100) * 100 || 1200));
  autoResignDrawEnabled = !!saved.autoResignDraw;
  if (saved.premove != null) humanPremoveEnabled = !!saved.premove;
  brilliantModeEnabled = !!saved.brilliant;
  if (saved.rankPush != null) rankPushEnabled = !!saved.rankPush;
  if (saved.badges != null) moveBadgesEnabled = !!saved.badges;
  if (saved.evalBar != null) evalBarEnabled = !!saved.evalBar;
  // Modes are mutually exclusive. Brilliant supersedes Human/Beast/Fast on
  // load so the last-enabled mode persisted in settings is always the active one.
  if (brilliantModeEnabled) { fastModeEnabled = false; beastModeEnabled = false; humanModeEnabled = false; }
  else if (humanModeEnabled) { fastModeEnabled = false; beastModeEnabled = false; }
  else if (beastModeEnabled) fastModeEnabled = false;
  // Human mode always means autoplay: enable it wherever the user plays
  // (games, puzzles, Puzzle Rush, analysis, ...) without a second toggle.
  if (humanModeEnabled) autoplayEnabled = true;
} catch (e) {}
function saveSettings() {
  try {
    localStorage.setItem('cc-settings', JSON.stringify({
      depth: globalDepth, autoplay: autoplayEnabled, fast: fastModeEnabled,
      beast: beastModeEnabled, human: humanModeEnabled, humanElo,
      autoResignDraw: autoResignDrawEnabled, premove: humanPremoveEnabled,
      brilliant: brilliantModeEnabled,
      rankPush: rankPushEnabled, badges: moveBadgesEnabled, evalBar: evalBarEnabled,
    }));
  } catch (e) {}
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
// Sleep used inside synthetic move gestures and board-outcome polling.
// Chromium throttles setTimeout in hidden tabs to >= 1s, so a Human-mode drag
// (~20 tiny waits) or a 90ms poll took 20s+ whenever the game tab lost focus
// (another tab, the Chess.com premove-settings helper, the user switching
// tabs) — the clock ran while the first move sat at "Playing e2→e4…".
// Short waits therefore use a MessageChannel timer while the page is hidden
// (not subject to background timer throttling); visible tabs keep setTimeout.
function actionSleep(ms) {
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (!hidden || !(ms > 0) || ms > 300 || typeof MessageChannel === 'undefined') return sleep(ms);
  return new Promise((resolve) => {
    let ch;
    try { ch = new MessageChannel(); } catch (e) { setTimeout(resolve, ms); return; }
    const deadline = Date.now() + ms;
    const done = () => {
      try { ch.port1.onmessage = null; ch.port1.close(); ch.port2.close(); } catch (e) {}
      resolve();
    };
    ch.port1.onmessage = () => {
      if (Date.now() >= deadline) done();
      else { try { ch.port2.postMessage(0); } catch (e) { done(); } }
    };
    try { ch.port2.postMessage(0); } catch (e) { setTimeout(resolve, ms); }
  });
}
// Autoplay status text shared by the panel sync and the toggle handlers.
function autoplayStatusText() {
  if (!autoplayEnabled) return 'Off';
  if (humanModeEnabled) return 'On — Human mode autoplay (all modes)';
  return hackRunning ? 'On — watching for your turn' : 'On — will move for you once analysis starts';
}
// Human mode always runs with autoplay in every Chess.com mode: when Human mode
// is switched on (or loaded from settings) and analysis is not running yet,
// start it automatically once the board is available (with a couple of retries
// while a game/puzzle finishes loading).
function startHumanAutoplayIfNeeded(maxAttempts) {
  if (!humanModeEnabled || hackRunning || autoStartCancelled || autoStartInFlight) return;
  const maxTries = maxAttempts != null ? maxAttempts : 8;
  autoStartInFlight = true;
  const attempt = (n) => {
    if (!humanModeEnabled || hackRunning || autoStartCancelled) { autoStartInFlight = false; return; }
    try {
      Promise.resolve(startAnalysis()).then((result) => {
        if (result && result.status) {
          autoStartInFlight = false;
          hackRunning = true;
          updateUIState(true);
          console.log('[ChessCheat] Human mode: auto-started analysis/autoplay');
        } else if (n < maxTries) {
          setTimeout(() => attempt(n + 1), 1500);
        } else {
          autoStartInFlight = false;
        }
      }).catch(() => {
        if (n < maxTries) setTimeout(() => attempt(n + 1), 1500);
        else autoStartInFlight = false;
      });
    } catch (e) {
      if (n < maxTries) setTimeout(() => attempt(n + 1), 1500);
      else autoStartInFlight = false;
    }
  };
  attempt(0);
}

// Session state
const S = {
  seq: 0,                 // analysis sequence number (ignore stale engine replies)
  fenPart: null,          // board-only FEN (no turn/castling fields)
  board: null,            // parsed 8x8 board for fenPart
  sideToMove: 'w',
  bottomColor: 'w',       // colour at the bottom of the board (orientation)
  yourColor: 'w',         // colour we play for / solve as (fixed in puzzles)
  mode: 'game',           // 'game' | 'puzzle' | 'puzzle-rush'
  puzzlePath: null,
  searching: false,
  searchFenPart: null,    // position the CURRENT search was started for
  searchSide: null,       // side to move the current search was started for
  stopRequested: false,   // a stop was sent; wait for its bestmove before next search
  pendingAnalysis: false, // queued analysis request (see requestAnalysis)
  startTimer: null,       // deferred engine command burst (see scheduleSearch)
  aliveWatchdog: null,    // no-output-after-go watchdog timer
  analysis: null,         // {fenPart, sideToMove, bestMove, pv, scoreWhite, depth}
  lastAnalysis: null,     // previous completed analysis (for eval swings)
  oppLast: null,          // {uci, label, mover, points, quality, beforeScore, boardBefore}
  lastChangeAt: 0,
  clockCheckAt: 0,
  preAmbiguousBoard: null, // last clean board before an animation-transient chain (see tick)
  playing: false,         // autoplay is mid-drag
  playingSince: 0,        // when the current synthetic move started (stuck-lock guard)
  playScheduledFor: null, // "fenPart|uci" we already scheduled/played
  playTimer: null,        // the single pending think-timeout handle
  playToken: 0,           // invalidates callbacks of cleared think timeouts
  playDueAt: 0,           // when the pending think timeout is due (diagnostics)
  lastAutoplayedKey: null,
  lastAutoplayFailAt: 0,  // backoff after a drag/click that didn't register
  retryCount: 0,
  turnConfirmed: false,   // sideToMove is proven (diff/check/grace), not just guessed
  turnSource: 'vote',     // how sideToMove was determined: diff|check|vote|grace|clock|move-list
  highlightSig: '',       // last rendered highlight geometry (skip redundant rebuilds)
  lastMoveHighlight: null, // UCI of the last move on the board (stays highlighted, Chess.com-style)
  moveBadge: null,        // {fenPart, sq, kind, symbol, label} last graded move
  moveBadgeSig: '',       // last rendered badge geometry
  moveBadgeKey: '',       // identity of the badge currently in the DOM
  lastPlayed: null,       // {uci, mover, boardBefore, candidates, book, resultFen, graded}
  uciHistory: [],         // moves observed from the start position (opening book)
  historyFromStart: false,// true only when uciHistory began at the start position
  castleLost: '',         // castling rights forfeited by observed moves ('KQkq' mask)
  epSquare: '-',          // en-passant target left by the last observed double push
  liveDepth: 0,           // depth of the engine's latest info line (footer readout)
  liveLines: {},          // MultiPV candidates of the running search: idx -> {pv, scoreWhite, depth}
  rankPushPendingAt: 0,   // when a detected game-over button may be clicked
  oppPaceMs: null,        // EMA of opponent think times (Human Mode pace matching)
  oppTurnStartedAt: 0,    // when the opponent's current turn began (pace measurement)
  premove: null,          // queued Human Mode premove {uci, reason, reply, key, dueAt, fired}
  premoveCheckedKey: '',  // opponent-turn key already rolled/chosen for a premove
  premoveSent: null,      // last premove drag sent {uci, baseFen, at} — visual-echo guard
  premoveVisualFen: '',   // DOM FEN currently showing that premove's visual relocation
  bridgeHistoryLen: null, // MAIN-world bridge: last seen history length (exact ply count)
  humanTilt: 0,           // 0..1 Human Mode "form": rises after a blunder (see humanFormUpdate)
  humanStreak: 0,         // consecutive Human Mode bad moves (feeds humanFormUpdate)
  humanStyle: null,       // per-game Human Mode personality (humanNewStyle)
  humanPlan: null,        // active short human plan (humanPlanUpdate: develop/attack/defend/convert/…)
  humanPrevThinkMs: 0,    // previous own think time (AR(1) autocorrelation in humanThinkDelayMs)
  humanDrawPending: false, // our auto draw offer is awaiting the opponent's answer
  humanDeclinedDraw: false, // opponent declined our auto draw offer (resign vs play on)
  humanResignDrawAt: 0,   // cooldown for auto resign / draw clicks
  humanAutoEnded: false,  // auto resign already clicked for this game
  humanEndKey: '',        // own-turn key so a resign/draw roll happens once per turn
  humanEndAction: null,   // cached decision for this turn if the DOM click needs a retry
  humanConfirmKind: null, // pending Chess.com confirm dialog ('resign' | 'draw')
  humanConfirmAt: 0,      // when the primary game-action button was clicked
  rankPushKey: '',        // identity of the game-over modal last acted on (click once per game)
  rankPushClickedAt: 0,   // last Rank Push click time (cooldown between retries)
  evalScore: null,        // latest {cp}|{mate} in White's POV (board eval rail)
  stallCount: 0,          // consecutive engine stalls for this position (watchdog)
};

/* ============================ PURE CHESS LOGIC ============================ */
// Pure chess logic (classification, explanations, human model, opening book)
// lives in scripts/chess-pure.js, loaded before this file (shared with the
// full-game Game Review page so both use the exact same grading code).


/* ============================ STYLES (Chess.com-style glossy glass) ============================ */
const STYLES = `
  :root {
    /* Chess.com dark theme, glass edition: warm charcoal surfaces with
       translucent white borders/highlights and the signature green accent. */
    --cc-glass: rgba(39, 37, 34, .78);
    --cc-glass-solid: rgba(39, 37, 34, .94);
    --cc-surface: rgba(255, 255, 255, .06);
    --cc-surface-strong: rgba(255, 255, 255, .10);
    --cc-border: rgba(255, 255, 255, .14);
    --cc-border-soft: rgba(255, 255, 255, .09);
    --cc-text: #f5f4f2;
    --cc-muted: #cfcac4;
    --cc-faint: #a8a29e;
    --cc-accent: #81b64c;
    --cc-accent-light: #a3d97e;
    --cc-danger: #ff9d9d;
  }
  .cc-panel {
    position: fixed; top: 80px; right: 20px; width: 330px; z-index: 999999;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 14px; line-height: 1.45; color: var(--cc-text);
    background: var(--cc-glass-solid); /* fallback where backdrop-filter is unavailable */
    border: 1px solid var(--cc-border); border-radius: 14px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .16),
                inset 0 -1px 0 rgba(0, 0, 0, .25),
                0 16px 40px rgba(0, 0, 0, .45);
    overflow: hidden;
  }
  @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .cc-panel {
      background: var(--cc-glass);
      -webkit-backdrop-filter: blur(18px) saturate(1.5);
      backdrop-filter: blur(18px) saturate(1.5);
    }
  }
  /* Glossy sheen sweeping the top of the glass */
  .cc-panel::before {
    content: ''; position: absolute; inset: 0; z-index: 0; pointer-events: none;
    border-radius: inherit;
    background: linear-gradient(180deg, rgba(255,255,255,.16) 0%, rgba(255,255,255,.05) 32%, rgba(255,255,255,0) 58%);
  }
  .cc-header, .cc-body, .cc-footer { position: relative; z-index: 1; }
  .cc-header {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 13px 16px; cursor: move; touch-action: none;
    background: linear-gradient(180deg, rgba(255,255,255,.07), rgba(255,255,255,0));
    border-bottom: 1px solid var(--cc-border-soft);
  }
  .cc-logo { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .cc-logo-text { font-size: 15px; font-weight: 600; letter-spacing: -.01em; color: #fff; white-space: nowrap;
    text-shadow: 0 1px 2px rgba(0,0,0,.4); }
  .cc-header-right { display: flex; align-items: center; gap: 6px; }
  .cc-win-btn {
    width: 24px; height: 24px; padding: 0; flex: 0 0 auto; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center;
    font: inherit; font-size: 15px; line-height: 1; font-weight: 600;
    color: var(--cc-muted); background: var(--cc-surface);
    border: 1px solid var(--cc-border-soft); border-radius: 7px;
    transition: background .12s ease, color .12s ease;
    user-select: none;
  }
  .cc-win-btn:hover { background: var(--cc-surface-strong); color: #fff; }
  #cc-hide-btn:hover { color: var(--cc-danger); }
  /* Minimized: the whole panel collapses into a small round tab. */
  .cc-mini-tab {
    display: none; box-sizing: border-box; width: 52px; height: 52px; border-radius: 50%;
    align-items: center; justify-content: center;
    font-size: 26px; color: #fff; cursor: pointer; user-select: none;
    background: linear-gradient(180deg, #9bcb6a 0%, #81b64c 55%, #74a843 100%);
    border: 1px solid rgba(255,255,255,.35);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.45), 0 8px 22px rgba(0,0,0,.45);
  }
  .cc-panel.cc-minimized {
    width: 52px !important; height: 52px; border-radius: 50%;
  }
  .cc-panel.cc-minimized .cc-header,
  .cc-panel.cc-minimized .cc-body,
  .cc-panel.cc-minimized .cc-footer { display: none; }
  .cc-panel.cc-minimized .cc-mini-tab { display: flex; }
  /* Hidden: nothing on the page can restore it except the extension icon. */
  .cc-panel.cc-hidden { display: none !important; }
  .cc-status-badge, .cc-player-indicator {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 12px; font-weight: 500; color: var(--cc-muted);
    padding: 3px 9px; background: var(--cc-surface);
    border: 1px solid var(--cc-border-soft); border-radius: 999px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.08);
  }
  .cc-status-badge .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--cc-faint); }
  .cc-status-badge.active .dot { background: var(--cc-accent-light); box-shadow: 0 0 6px rgba(163,217,126,.8); }
  .cc-status-badge.active #cc-status-text { color: var(--cc-accent-light); }
  .cc-body { padding: 14px 16px 16px; max-height: 72vh; overflow-y: auto; }
  .cc-body::-webkit-scrollbar { width: 8px; }
  .cc-body::-webkit-scrollbar-thumb { background: rgba(255,255,255,.22); border-radius: 999px; }
  .cc-body::-webkit-scrollbar-track { background: transparent; }

  .cc-toggle {
    width: 100%; padding: 10px 14px; margin-bottom: 12px; cursor: pointer;
    font: inherit; font-size: 14px; font-weight: 600; color: #fff;
    background: linear-gradient(180deg, #9bcb6a 0%, #81b64c 55%, #74a843 100%);
    border: 1px solid rgba(255,255,255,.25); border-radius: 10px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.45), inset 0 -2px 0 rgba(0,0,0,.18), 0 3px 10px rgba(0,0,0,.35);
    text-shadow: 0 1px 2px rgba(0,0,0,.35);
    transition: filter .15s ease, transform .05s ease;
  }
  .cc-review-btn {
    width: 100%; padding: 9px 14px; margin-bottom: 12px; cursor: pointer;
    font: inherit; font-size: 13.5px; font-weight: 600; color: #ffe6a8;
    background: linear-gradient(180deg, rgba(255,214,110,.20), rgba(210,150,40,.16));
    border: 1px solid rgba(255,214,110,.45); border-radius: 10px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 3px 10px rgba(0,0,0,.28);
    transition: filter .15s ease;
  }
  .cc-review-btn:hover { filter: brightness(1.18); }
  .cc-toggle:hover { filter: brightness(1.08); }
  .cc-toggle:active { transform: translateY(1px); }
  .cc-toggle.stop {
    background: linear-gradient(180deg, rgba(229,72,77,.32), rgba(229,72,77,.18));
    color: #ffc9c9; border-color: rgba(255,157,157,.45);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 3px 10px rgba(0,0,0,.3);
  }
  .cc-toggle.stop:hover { filter: brightness(1.12); }
  .cc-toggle:disabled { opacity: .6; cursor: wait; }
  .cc-toggle:focus-visible, .cc-switch input:focus-visible + .track { outline: 2px solid var(--cc-accent-light); outline-offset: 2px; }

  .cc-row { display: flex; gap: 6px; align-items: center; margin-bottom: 14px; flex-wrap: wrap; }
  .cc-pill {
    font-size: 12px; font-weight: 500; padding: 3px 10px;
    background: var(--cc-surface); color: var(--cc-muted);
    border: 1px solid var(--cc-border-soft); border-radius: 999px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.07);
  }
  .cc-pill.your-turn { color: #cdeeb4; background: rgba(129,182,76,.24); border-color: rgba(163,217,126,.45); }
  .cc-pill.opp-turn { color: #ffc9c9; background: rgba(229,72,77,.22); border-color: rgba(255,157,157,.4); }

  .cc-autoplay {
    display: flex; align-items: center; gap: 10px; margin-bottom: 10px;
  }
  .cc-autoplay.cc-disabled { opacity: .5; }
  .cc-ap-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .cc-autoplay .cc-ap-label { font-size: 13px; font-weight: 600; color: var(--cc-text); }
  .cc-autoplay .cc-ap-status { font-size: 12px; color: var(--cc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cc-switch { position: relative; width: 44px; height: 24px; flex: none; cursor: pointer; }
  .cc-switch input { opacity: 0; width: 0; height: 0; }
  .cc-switch .track { position: absolute; inset: 0; background: rgba(255,255,255,.18); border-radius: 999px;
    border: 1px solid rgba(255,255,255,.14);
    box-shadow: inset 0 1px 3px rgba(0,0,0,.35);
    transition: background .15s ease; }
  .cc-switch .track::after { content:''; position: absolute; top: 2px; left: 2px; width: 19px; height: 19px;
    background: linear-gradient(180deg, #ffffff, #d9d9d9); border-radius: 50%;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.9), 0 1px 4px rgba(0,0,0,.45); transition: transform .15s ease; }
  .cc-switch input:checked + .track { background: linear-gradient(180deg, #9bcb6a, #81b64c); }
  .cc-switch input:checked + .track::after { transform: translateX(20px); }
  /* Beast mode gets a hot amber accent so it reads as the strongest setting */
  .cc-switch.beast input:checked + .track {
    background: linear-gradient(180deg, #ffc266, #d98324);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.35), 0 0 10px rgba(240,180,90,.45);
  }
  .cc-ap-label.beast-label { color: #ffce85; }
  /* Brilliant mode gets a gold spark so the sacrifice hunter reads distinctly */
  .cc-switch.brilliant input:checked + .track {
    background: linear-gradient(180deg, #ffe27a, #d4a12a);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.5), 0 0 10px rgba(255,214,90,.45);
  }
  .cc-ap-label.brilliant-label { color: #ffe08a; }

  .cc-depth-control { margin: 4px 0 14px; transition: opacity .15s ease; }
  .cc-depth-control.cc-disabled { opacity: .55; } /* dimmed in Fast mode, but STILL draggable (dragging it disables Fast mode) */
  .cc-control-label { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
  .cc-control-label span, .cc-depth-hints { font-size: 12px; color: var(--cc-muted); }
  .cc-depth-value { font-size: 12px; font-weight: 600; color: var(--cc-text);
    padding: 1px 8px; background: var(--cc-surface); border: 1px solid var(--cc-border-soft); border-radius: 999px; }
  .cc-slider-container { position: relative; height: 4px; background: rgba(255,255,255,.16); border-radius: 999px;
    box-shadow: inset 0 1px 2px rgba(0,0,0,.4); }
  .cc-slider-fill { position: absolute; inset: 0 auto 0 0; border-radius: 999px;
    background: linear-gradient(180deg, #9bcb6a, #81b64c); box-shadow: inset 0 1px 0 rgba(255,255,255,.35); }
  .cc-slider { position: absolute; inset: -8px 0 auto; width: 100%; height: 20px; -webkit-appearance: none; appearance: none; background: transparent; cursor: pointer; margin: 0; }
  .cc-slider::-webkit-slider-thumb { -webkit-appearance:none; width:18px;height:18px;border-radius:50%;
    background: linear-gradient(180deg, #ffffff, #dcdcdc); border: 1px solid rgba(255,255,255,.5);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.9), 0 1px 5px rgba(0,0,0,.45); }
  .cc-slider::-moz-range-thumb { width:18px;height:18px;border-radius:50%;
    background: linear-gradient(180deg, #ffffff, #dcdcdc); border: 1px solid rgba(255,255,255,.5);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.9), 0 1px 5px rgba(0,0,0,.45); }
  .cc-depth-hints { display: flex; justify-content: space-between; margin-top: 6px; }

  .cc-card { margin-bottom: 12px; padding: 12px 14px; background: var(--cc-surface);
    border: 1px solid var(--cc-border-soft); border-radius: 12px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.07), 0 2px 8px rgba(0,0,0,.18); }
  .cc-card-title { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .07em;
    color: var(--cc-muted); margin-bottom: 8px; }
  .cc-card-title.opp { color: #f5c97b; }
  .cc-best-move { font-size: 26px; font-weight: 700; letter-spacing: -.02em; color: #fff; padding: 2px 0;
    text-shadow: 0 1px 3px rgba(0,0,0,.45); }
  .cc-best-move.calculating { color: var(--cc-faint); font-size: 15px; font-weight: 500; text-shadow: none; }
  .cc-best-move.ready { color: #fff; }
  .cc-why { margin: 8px 0 0; padding-left: 18px; font-size: 13.5px; line-height: 1.5; color: #e8e4e0; }
  .cc-why li { margin-bottom: 4px; }
  .cc-why li::marker { color: var(--cc-accent-light); }
  .cc-quality { display: inline-block; margin-top: 8px; font-size: 12px; font-weight: 600; padding: 2px 10px;
    border-radius: 999px; background: rgba(129,182,76,.28); color: #d9f2c2;
    border: 1px solid rgba(163,217,126,.4); box-shadow: inset 0 1px 0 rgba(255,255,255,.12); }
  .cc-quality.bad { background: rgba(229,72,77,.28); color: #ffc9c9; border-color: rgba(255,157,157,.45); }
  .cc-quality.mid { background: rgba(245,197,66,.24); color: #ffe1a1; border-color: rgba(245,197,66,.45); }
  .cc-submove { font-size: 16px; font-weight: 600; color: #fff;
    padding: 6px 10px; background: rgba(0,0,0,.28); border: 1px solid var(--cc-border-soft);
    border-radius: 8px; box-shadow: inset 0 1px 0 rgba(255,255,255,.08); }

  .cc-eval-container { margin-top: 12px; }
  .cc-eval-bar { position: relative; height: 8px; background: rgba(0,0,0,.5); border-radius: 999px; overflow: hidden;
    border: 1px solid rgba(255,255,255,.12); box-shadow: inset 0 1px 3px rgba(0,0,0,.5); }
  .cc-eval-fill { position: absolute; top:0; left:0; bottom:0; width: 50%;
    background: linear-gradient(180deg, #ffffff 0%, #e7e5e4 45%, #cfcac4 100%);
    transition: width .4s ease; }
  .cc-eval-fill::after { content:''; position:absolute; inset:0;
    background: linear-gradient(180deg, rgba(255,255,255,.7), rgba(255,255,255,0) 55%); }
  .cc-eval-value { display: block; margin-top: 5px; text-align: right;
    font-size: 12px; font-weight: 600; color: var(--cc-muted); }

  /* Built-in board eval bar — the same glossy glass language as the panel,
     sized/positioned over the board like Chess.com's own eval rail. */
  .cc-eval-rail { position: fixed; width: 16px; z-index: 900000; pointer-events: none;
    border-radius: 7px; overflow: hidden;
    background: linear-gradient(180deg, #2b2a27, #1d1c1a);
    border: 1px solid rgba(255,255,255,.18);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.18), inset 0 -1px 0 rgba(0,0,0,.45),
                0 4px 14px rgba(0,0,0,.45); }
  .cc-eval-rail::after { content:''; position:absolute; inset:0; z-index:3; pointer-events:none;
    background: linear-gradient(90deg, rgba(255,255,255,.28), rgba(255,255,255,0) 45%, rgba(0,0,0,.16)); }
  .cc-eval-rail .cc-eval-rail-fill { position: absolute; left:0; right:0; height: 50%; bottom: 0;
    background: linear-gradient(180deg, #ffffff 0%, #f4f3f1 40%, #d8d5d1 100%);
    transition: height .45s ease, top .45s ease, bottom .45s ease; }
  .cc-eval-rail .cc-eval-rail-mid { position:absolute; left:0; right:0; top:50%; height:1px; z-index:2;
    background: rgba(0,0,0,.45); box-shadow: 0 1px 0 rgba(255,255,255,.25); }
  .cc-eval-rail-label { position: fixed; z-index: 900000; pointer-events: none;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums;
    padding: 2px 7px; border-radius: 999px; color: #fff;
    background: rgba(39,37,34,.9); border: 1px solid rgba(255,255,255,.18);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 2px 8px rgba(0,0,0,.4);
    text-shadow: 0 1px 2px rgba(0,0,0,.5); }
  .cc-arrow-indicator { display:flex; align-items:center; justify-content:center; gap:10px; margin-top:10px;
    padding: 6px; border: 1px dashed rgba(255,255,255,.22); border-radius: 8px; color: var(--cc-muted); font-size: 13px; font-weight: 500; }

  /* On-board move-quality badge (brilliant / best / blunder …) — a fixed
     overlay pinned to the destination square so it survives board re-renders
     exactly like the suggestion highlights. */
  .cc-move-badge { position: fixed; z-index: 900002; pointer-events: none;
    border-radius: 50%; display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-weight: 800; line-height: 1; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.35);
    border: 1.5px solid rgba(255,255,255,.55);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.35), 0 3px 9px rgba(0,0,0,.45);
    animation: ccBadgePop .28s cubic-bezier(.2,.9,.3,1.3); }
  .cc-move-badge-brilliant  { background: linear-gradient(180deg,#2fd0c0,#149a8d); }
  .cc-move-badge-great      { background: linear-gradient(180deg,#5aa4d8,#3a7fb8); }
  .cc-move-badge-tricky     { background: linear-gradient(180deg,#b77bd6,#8d52a8); }
  .cc-move-badge-miss       { background: linear-gradient(180deg,#ef7b63,#cf543e); }
  .cc-move-badge-best       { background: linear-gradient(180deg,#97ca5c,#6da337); }
  .cc-move-badge-excellent  { background: linear-gradient(180deg,#9cc459,#7ba33d); }
  .cc-move-badge-good       { background: linear-gradient(180deg,#adb6a6,#8c9785); }
  .cc-move-badge-book       { background: linear-gradient(180deg,#b79a6c,#96784b); }
  .cc-move-badge-inaccuracy { background: linear-gradient(180deg,#f3cf4e,#d8a92c); color: #2a2417; text-shadow: none; }
  .cc-move-badge-mistake    { background: linear-gradient(180deg,#f0a338,#d07f1d); }
  .cc-move-badge-blunder    { background: linear-gradient(180deg,#f2645a,#cf3b31); }
  .cc-move-badge-label { position: absolute; left: 100%; top: 50%; transform: translateY(-50%);
    margin-left: 5px; padding: 2px 7px; border-radius: 999px;
    font-size: 10px; font-weight: 700; letter-spacing: .02em; white-space: nowrap;
    color: #fff; text-shadow: none; background: rgba(28,26,24,.9);
    border: 1px solid rgba(255,255,255,.18);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 2px 6px rgba(0,0,0,.4); }
  .cc-move-badge-label.left { left: auto; right: 100%; margin-left: 0; margin-right: 5px; }
  @keyframes ccBadgePop { 0% { transform: scale(.35); opacity: 0; }
    65% { transform: scale(1.12); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }

  .cc-group-title { margin: 14px 0 8px; font-size: 10.5px; font-weight: 700;
    text-transform: uppercase; letter-spacing: .09em; color: var(--cc-faint);
    display: flex; align-items: center; gap: 8px; }
  .cc-group-title::after { content: ''; flex: 1; height: 1px;
    background: linear-gradient(90deg, var(--cc-border-soft), transparent); }
  .cc-footer { padding: 9px 16px; font-size: 12px; color: var(--cc-faint);
    border-top: 1px solid var(--cc-border-soft);
    background: linear-gradient(180deg, rgba(255,255,255,0), rgba(255,255,255,.04)); }
  .cc-footer { display: flex; justify-content: space-between; gap: 8px; }
  #cc-live-depth { font-variant-numeric: tabular-nums; color: var(--cc-accent-light); }

  .cheat-highlight { position: fixed; pointer-events: none; z-index: 999998; border-radius: 4px;
    box-sizing: border-box; margin: 0; padding: 0; }
  .cheat-highlight.from-square { background: rgba(129,182,76,.50) !important;
    outline: 3px solid rgba(129,182,76,.98) !important; outline-offset: -3px;
    box-shadow: inset 0 0 0 3px rgba(129,182,76,.95) !important; }
  .cheat-highlight.to-square { background: rgba(245,197,66,.50) !important;
    outline: 3px solid rgba(245,197,66,.98) !important; outline-offset: -3px;
    box-shadow: inset 0 0 0 3px rgba(245,197,66,.95) !important; }
  /* Latest move on the board stays highlighted (like Chess.com), including
     while the next analysis is running, so squares never go blank. */
  .cheat-highlight.lastmove { background: rgba(246,246,105,.34) !important;
    outline: 3px solid rgba(246,246,105,.85) !important; outline-offset: -3px;
    box-shadow: inset 0 0 0 2px rgba(246,246,105,.65) !important; }
  @keyframes spin { from { transform: rotate(0deg);} to { transform: rotate(360deg);} }
  .spin { animation: spin 1s linear infinite; }
  @media (prefers-reduced-motion: reduce) { .cc-panel, .cc-toggle, .cc-switch .track, .cc-switch .track::after, .cc-eval-fill { transition: none; } .cc-move-badge { animation: none; } }
  @media (prefers-reduced-transparency: reduce) {
    .cc-panel { background: #272522; -webkit-backdrop-filter: none; backdrop-filter: none; }
    .cc-panel::before { display: none; }
  }
  @media (max-width: 768px) { .cc-panel { width: calc(100% - 24px); right: 12px; left: 12px; top: auto; bottom: 12px; }
    .cc-panel.cc-minimized { right: 12px; left: auto; top: 80px; bottom: auto; } }
`;

function injectStyles() {
  if (document.getElementById('cc-styles')) return;
  const styleEl = document.createElement('style');
  styleEl.id = 'cc-styles';
  styleEl.textContent = STYLES;
  document.head.appendChild(styleEl);
}

/* ============================ BOARD READING ============================ */
// Pick the real, visible board element. Chess.com pages (live games, review,
// analysis, puzzles) can render more than one `wc-chess-board` (hidden /
// preview / sidebar boards); blindly taking querySelector()'s first match can
// point the extension at a board that never changes. Prefer a visible board
// with a live Chess.com game controller, then the largest visible board, and
// fall back to the first one.
function boardIsVisible(el) {
  if (!el) return false;
  try { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; } catch (e) { return false; }
}
function activeBoardEl() {
  let boards = [];
  try { boards = Array.from(document.querySelectorAll('wc-chess-board')); } catch (e) {}
  if (!boards.length) { try { const one = document.querySelector('wc-chess-board'); if (one) boards = [one]; } catch (e) {} }
  if (!boards.length) return null;
  if (boards.length === 1) return boards[0];
  const visible = boards.filter(boardIsVisible);
  const pool = visible.length ? visible : boards;
  for (const b of pool) {
    try {
      const g = b.game || b.gameController;
      if (g && (typeof g.getFEN === 'function' || typeof g.getFen === 'function')) return b;
    } catch (e) {}
  }
  let best = pool[0], bestArea = -1;
  for (const b of pool) {
    try {
      const r = b.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) { bestArea = area; best = b; }
    } catch (e) {}
  }
  return best;
}
function getFenString() {
  let fen = '', empty = 0;
  const boardEl = activeBoardEl();
  if (!boardEl) return '';
  const pieces = boardEl.querySelectorAll('.piece');
  // Cache square -> piece class in one pass (square ids are absolute board
  // coordinates on chess.com, e.g. square-11 = a1, regardless of flipping).
  const bySquare = {};
  pieces.forEach(p => {
    for (const c of p.classList) {
      if (c.startsWith('square-')) {
        const pc = Array.from(p.classList).find(x => x.length === 2 && 'wb'.includes(x[0]) && 'pnbrqk'.includes(x[1]));
        if (pc) bySquare[c.slice(7)] = pc;
      }
    }
  });
  for (let rank = 8; rank >= 1; rank--) {
    for (let file = 1; file <= 8; file++) {
      const piece = bySquare['' + file + rank] || bySquare[FILES[file - 1] + rank];
      if (piece) {
        if (empty) { fen += empty; empty = 0; }
        fen += piece[0] === 'b' ? piece[1] : piece[1].toUpperCase();
      } else empty++;
    }
    if (empty) { fen += empty; empty = 0; }
    if (rank > 1) fen += '/';
  }
  return fen;
}
function isValidFenPart(fenPart) {
  if (!fenPart) return false;
  const ranks = fenPart.split('/');
  return ranks.length === 8 && ranks.every(rank => {
    let n = 0;
    for (const c of rank) n += ('12345678'.includes(c) ? parseInt(c, 10) : 1);
    return n === 8;
  }) && /[Kk]/.test(fenPart);
}

// Authoritative game state published by the MAIN-world bridge
// (scripts/page-bridge.js) on <html data-cc-game>. Content scripts run in an
// isolated world and cannot touch `wc-chess-board.game`, so the bridge reads
// the game controller's own getFEN()/getLastMove()/getHistorySANs() and
// publishes it as JSON. parsePageBridge() validates version, freshness and FEN
// so a missing/stale/corrupt attribute simply falls back to DOM reading.
function readPageBridgeState() {
  try {
    const root = document.documentElement;
    if (!root || !root.getAttribute) return null;
    return parsePageBridge(root.getAttribute('data-cc-game'), Date.now());
  } catch (e) { return null; }
}

// Full FEN from Chess.com's own game controller. In game mode the MAIN-world
// bridge exposes the controller's getFEN() (including exact castling rights
// and en-passant square); the direct el.game path is kept as a fallback.
// resolveFenExtras() still checks that the FEN's board+side match the position
// being searched, so a stale probe can never inject wrong rights.
function readPageFullFen() {
  try {
    const bridge = readPageBridgeState();
    if (bridge && bridge.fen) return bridge.fen;
  } catch (e) {}
  try {
    const el = activeBoardEl();
    if (!el) return null;
    const sources = [el.game, el.game && el.game.game];
    for (const g of sources) {
      if (!g) continue;
      try {
        if (typeof g.getFEN === 'function') { const f = g.getFEN(); if (typeof f === 'string' && f) return f; }
        if (typeof g.getFen === 'function') { const f = g.getFen(); if (typeof f === 'string' && f) return f; }
        if (typeof g.fen === 'string' && g.fen) return g.fen;
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

// Clean live board placement FEN: in game mode the bridge's authoritative
// game FEN wins when available (it never shows an animation transient or a
// premove's visual relocation); otherwise read the DOM board as before.
function liveBoardFen() {
  // In EVERY mode (games, puzzles, Puzzle Rush) the bridge's clean game FEN
  // wins when available; DOM reading is the fallback.
  const b = readPageBridgeState();
  if (b && b.boardFen) return b.boardFen;
  return getFenString();
}

// Castling rights already forfeited according to the bridge's exact FEN
// castling field, expressed as the "lost" subset of KQkq used by this file's
// inferred-rights helpers. Rights are never regained during a game, so every
// placement-permitted right missing from the bridge field is recorded as lost.
function bridgeCastleLost(board, castling) {
  const placed = castlingField(board, '');
  const have = String(castling || '');
  let lost = '';
  for (const ch of placed) if (have.indexOf(ch) < 0) lost += ch;
  return lost;
}

// Anchor tracked position state to the bridge's authoritative snapshot: side
// to move, castling rights, en-passant square and ply count all come from the
// same getFEN() read as the board placement, so a missed DOM update, animation
// transient or premove visual echo can never leave the turn stuck.
function applyBridgeAnchor(bridge, board) {
  if (!bridge || !board) return;
  S.sideToMove = bridge.turn;
  S.turnConfirmed = true; S.turnSource = 'bridge';
  S.castleLost = bridgeCastleLost(board, bridge.castling);
  S.epSquare = bridge.ep;
  S.bridgeHistoryLen = bridge.historyLen;
}

/* ============================ TURN / MODE DETECTION ============================ */
// Is the board shown from Black's side (black at the bottom)?
function detectFlipped(boardEl) {
  if (!boardEl) return false;
  // Strongest signal: where is the a1 square on screen?
  // White POV: a1 bottom-left. Black POV: a1 top-right.
  const a1 = boardEl.querySelector('[class*="square-11"], [class*="square-a1"]');
  if (a1) {
    const b = boardEl.getBoundingClientRect(), s = a1.getBoundingClientRect();
    if (s.width > 0) {
      const cx = s.left + s.width / 2, cy = s.top + s.height / 2;
      const onLeft = cx < b.left + b.width / 2, onBottom = cy > b.top + b.height / 2;
      return !(onLeft && onBottom); // not bottom-left => flipped
    }
  }
  if (boardEl.classList.contains('flipped')) return true;
  const oc = (boardEl.getAttribute('orientation') || boardEl.getAttribute('data-color') || '').toLowerCase();
  if (oc === 'black') return true;
  if (oc === 'white') return false;
  const cls = Array.from(boardEl.classList).join(' ');
  if (/is-black|orientation-black/.test(cls)) return true;
  return false;
}

function detectMode() {
  const url = location.pathname.toLowerCase();
  if (/puzzle-rush|puzzle\/rush|rush/.test(url) && /puzzle/.test(url)) return 'puzzle-rush';
  if (/puzzle-rush|puzzle\/rush/.test(url)) return 'puzzle-rush';
  if (/puzzles?(\/|$)/.test(url) || /daily-puzzle/.test(url)) return 'puzzle';
  // v6.3.4: known game surfaces (live/daily games, Play vs Computer, Play
  // Online, analysis) are ALWAYS games. The old DOM heuristics matched any
  // visible `[class*="puzzle"]` promo/widget on the page and could classify a
  // live game as a puzzle — disabling the bridge, enabling puzzle-side
  // guessing and stalling autoplay after the first move.
  if (/^\/(game|live|analysis|play\/computer|play\/online|play\/friend|play\/bots?|play)(\/|$)/.test(url)) return 'game';
  // DOM fallbacks for other URLs — ignore nav/menu links and sidebar puzzle
  // promos (they exist on ordinary game pages too); require board-like
  // elements that are visible and outside the extension panel.
  const inLayoutHit = (sel) => {
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest('a, nav, header, footer, #cc-panel')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return true;
    }
    return false;
  };
  if (inLayoutHit('[data-testid*="puzzle-rush"], [class*="puzzle-rush"], [class*="puzzleRush"], [data-testid*="rush-timer"], [class*="rush-streak"]')) return 'puzzle-rush';
  if (inLayoutHit('[data-testid*="puzzle-board"], [class*="puzzle-board"], [class*="daily-puzzle"], wc-chess-board[class*="puzzle"]')) return 'puzzle';
  return 'game';
}

// Parse a Chess.com clock readout ("9:41", "0:07.3", "1:02:03") to ms.
function parseClockMs(text) {
  if (!text) return null;
  const tok = String(text).match(/\d+:\d{2}(?::\d{2})?(?:\.\d)?/);
  if (!tok) return null;
  let tenths = 0;
  let body = tok[0];
  const dot = body.match(/\.(\d)$/);
  if (dot) { tenths = parseInt(dot[1], 10) * 100; body = body.slice(0, -2); }
  const parts = body.split(':').map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return ((parts[0] * 60 + parts[1]) * 60 + parts[2]) * 1000 + tenths;
  if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000 + tenths;
  return null;
}

// Locate the two visible clock elements (top row = opponent, bottom row = us).
// Current Chess.com boards render clocks as `.move-time-content` inside the
// #player-top / #player-bottom rows (v6.3.2 live finding: there is no
// [class*="clock"] element any more, so the old selector returned null and
// clock-based Human timing never activated on timed games). Older
// [class*="clock"] markup is still supported as a fallback.
function readClockEls() {
  const visible = (el) => {
    if (!el) return false;
    try { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; } catch (e) { return false; }
  };
  const usable = (el) => visible(el) && /\d+:\d+/.test(el.textContent || '') && parseClockMs(el.textContent) != null;
  const firstIn = (root) => {
    if (!root) return null;
    for (const sel of ['.move-time-content', '.move-time-time', '[class*="clock-clock"]', '[class*="clock-component"]', '[class*="clock"]']) {
      for (const el of Array.from(root.querySelectorAll(sel))) if (usable(el)) return el;
    }
    return null;
  };
  const topRow = document.querySelector('#player-top, #board-layout-player-top, .board-layout-player-top');
  const botRow = document.querySelector('#player-bottom, #board-layout-player-bottom, .board-layout-player-bottom');
  const top = firstIn(topRow), bot = firstIn(botRow);
  if (top && bot) return { top, bot };
  const pairFrom = (selector) => {
    const els = Array.from(document.querySelectorAll(selector)).filter(usable);
    if (els.length < 2) return null;
    els.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    return { top: els[0], bot: els[els.length - 1] };
  };
  return pairFrom('.move-time-content') || pairFrom('[class*="clock"]');
}

// Moving clock = that side to move (normal games only).
function detectClockTurn(bottomColor) {
  const pair = readClockEls();
  if (!pair) return null;
  const active = (el) => {
    let node = el;
    for (let i = 0; i < 5 && node; i++, node = node.parentElement) {
      const raw = node.className && node.className.baseVal !== undefined ? node.className.baseVal : (node.className || '');
      const hay = String(raw) + ' ' + (node.getAttribute ? String(node.getAttribute('aria-label') || '') : '');
      if (/active|running/i.test(hay) || /(^|[\s_-])turn([\s_-]|$)/i.test(hay)) return true;
    }
    return false;
  };
  const topA = active(pair.top), botA = active(pair.bot);
  if (botA && !topA) return bottomColor;
  if (topA && !botA) return oppColor(bottomColor);
  return null;
}

// Remaining time for both sides (top clock = opponent, bottom = us, unless the
// board is flipped so our colour sits at the top). Either value may be null
// when unreadable — e.g. puzzles/Rush have no paired clocks, in which case
// Human Mode falls back to the mode-based think times.
function readClocks() {
  const pair = readClockEls();
  if (!pair) return { mineMs: null, oppMs: null };
  const topMs = parseClockMs(pair.top.textContent);
  const botMs = parseClockMs(pair.bot.textContent);
  const swapped = !!(typeof S !== 'undefined' && S && S.mode === 'game' &&
    S.yourColor && S.bottomColor && S.yourColor !== S.bottomColor);
  return swapped ? { mineMs: topMs, oppMs: botMs } : { mineMs: botMs, oppMs: topMs };
}

// Parity of the move list: odd number of half-moves played => Black to move.
function detectMoveListTurn() {
  const containers = document.querySelectorAll(
    '.move-list-move, [class*="move-list"] [class*="move"], .vertical-move-list [class*="move"], [data-testid*="move-list"] [class*="move"]');
  if (!containers.length) return null;
  let text = '';
  containers.forEach(el => { text += ' ' + (el.textContent || ''); });
  const sans = text.match(/(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?[+#]?)/g);
  if (!sans || !sans.length) return null;
  return (sans.length % 2 === 1) ? 'b' : 'w';
}

function detectTurnIndicator() {
  const el = document.querySelector('[data-turn], [class*="turn-indicator"]');
  if (!el) return null;
  const t = (el.getAttribute('data-turn') || el.textContent || '').toLowerCase();
  if (t.includes('white')) return 'w';
  if (t.includes('black')) return 'b';
  return null;
}

// Vote among all signals to get the initial side to move in a NORMAL GAME
// (puzzles/Rush use resolvePuzzleSide instead — see classifyBoardTransition).
// After the first observed move, diffBoards() takes over and keeps this exact.
function voteInitialSide(fenPart, bottomColor, mode) {
  const votes = { w: 0, b: 0 };
  const add = (side, n) => { if (side) votes[side] += n; };
  if (fenPart === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') add('w', 5);
  add(detectClockTurn(bottomColor), 4);
  add(detectMoveListTurn(), 3);
  add(detectTurnIndicator(), 3);
  if (mode !== 'game') add(bottomColor, 3); // puzzles: you are the bottom colour, and you move next
  console.log('[ChessCheat] turn votes:', votes);
  if (votes.w === votes.b) return mode !== 'game' ? bottomColor : 'w';
  return votes.w > votes.b ? 'w' : 'b';
}

function isYourTurn() {
  return S.sideToMove === S.yourColor;
}

/* ============================ PANEL UI ============================ */
// --- Full-game Game Review data collection ---------------------------------
// Chess.com's move list displays SAN. Replay it from the start position with
// the pure SAN parser to get exact UCI moves (or fall back to the UCI history
// observed from move 1) and hand the whole game to the dedicated review page.
function readMoveListSans() {
  const all = Array.from(document.querySelectorAll(
    '.move-list-move, [class*="move-list"] [class*="move"], .vertical-move-list [class*="move"], [data-testid*="move-list"] [class*="move"]'));
  const leaves = all.filter(el => !all.some(other => other !== el && el.contains(other)));
  const sans = [];
  for (const el of leaves) {
    const txt = (el.textContent || '').trim();
    const toks = txt.match(/(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#!?]*)/g) || [];
    for (const t of toks) {
      const s = t.replace(/[!?+#]/g, '');
      if (s) sans.push(s);
    }
  }
  return sans;
}
function detectGameElos() {
  const out = { w: 1200, b: 1200 };
  const nodes = document.querySelectorAll('[class*="rating"], [data-testid*="rating"], .user-tagline');
  const found = [];
  nodes.forEach(el => {
    if (el.closest && el.closest('#cc-panel')) return;
    const m = (el.textContent || '').match(/\b([1-3]\d{3})\b/);
    if (m) found.push({ n: parseInt(m[1], 10), el });
  });
  for (const f of found) {
    const ctx = String((f.el.closest('[class*="player"]') || f.el).className || '') + ' ' + (f.el.textContent || '');
    const side = /\bblack\b/i.test(ctx) ? 'b' : /\bwhite\b/i.test(ctx) ? 'w' : null;
    if (side && out[side] === 1200) out[side] = f.n;
  }
  if (out.w === 1200 && found.length) out.w = found[0].n;
  if (out.b === 1200 && found.length > 1) out.b = found[1].n;
  const mine = S.yourColor || S.bottomColor;
  if (out[mine] === 1200) out[mine] = humanElo;
  return out;
}
function collectGameData() {
  const elos = detectGameElos();
  const yourColor = S.yourColor || S.bottomColor || 'w';
  const fenPart = S.fenPart || getFenString();
  const sans = readMoveListSans();
  const parsed = sans.length >= 1 ? sansToUcis(START_FEN_PART, sans, { castling: 'KQkq' }) : null;
  let ucis = parsed && parsed.ucis && parsed.ucis.length >= 1 ? parsed.ucis : null;
  if (!ucis && S.historyFromStart && S.uciHistory && S.uciHistory.length >= 1) {
    ucis = S.uciHistory.slice();
  }
  console.log('[ChessCheat] Analyze game data:', JSON.stringify({
    sans: sans.length, fromStart: S.historyFromStart,
    history: (S.uciHistory || []).length, ucis: ucis ? ucis.length : 0,
    whiteElo: elos.w, blackElo: elos.b, yourColor,
  }));
  if (ucis && parsed) {
    return { startFenPart: START_FEN_PART, ucis, sans: parsed.sans,
      whiteElo: elos.w, blackElo: elos.b, yourColor };
  }
  if (ucis) {
    // Replay observed UCI history into SAN for the review move list.
    let b = parseBoard(START_FEN_PART), lost = '', replay = [];
    for (const u of ucis) {
      const s = uciToSan(b, u, { castleLost: lost });
      if (!s) break;
      replay.push(s.replace(/[+#]/g, ''));
      lost = mergeCastleLost(lost, castleRightsLostByMove(b, u));
      b = applyUci(b, u);
    }
    return { startFenPart: START_FEN_PART, ucis: ucis.slice(0, replay.length), sans: replay,
      whiteElo: elos.w, blackElo: elos.b, yourColor };
  }
  return { startFenPart: fenPart || START_FEN_PART, ucis: [], sans: [],
    whiteElo: elos.w, blackElo: elos.b, yourColor };
}
function openGameReview() {
  const data = collectGameData();
  const payload = JSON.stringify(data);
  const fallback = () => {
    try {
      window.open(chrome.runtime.getURL('game-review.html') + '#' + encodeURIComponent(payload), '_blank');
    } catch (e) { console.warn('[ChessCheat] could not open Game Review page', e); }
  };
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'cc-open-review', data: payload }, (res) => {
        if (!res || !res.ok) fallback();
      });
      return;
    }
  } catch (e) {}
  fallback();
}

function createPanelHTML() {
  return `
    <div class="cc-header">
      <div class="cc-logo">
        <div class="cc-logo-text">Chess Analysis</div>
      </div>
      <div class="cc-header-right">
        <button class="cc-win-btn" id="cc-minimize-btn" title="Minimize — collapse to a small round tab" aria-label="Minimize panel">−</button>
        <button class="cc-win-btn" id="cc-hide-btn" title="Hide — click the extension icon to show again" aria-label="Hide panel">×</button>
        <span class="cc-player-indicator" id="cc-player-indicator" title="Colour at the bottom of the board">
          <span class="cc-piece">♔</span><span class="cc-color-text">White</span>
        </span>
        <span class="cc-status-badge" id="cc-status"><span class="dot"></span><span id="cc-status-text">Ready</span></span>
      </div>
    </div>
    <div class="cc-body">
      <div class="cc-toggle-wrapper">
        <button class="cc-toggle" id="cc-toggle-btn">
          <span id="cc-toggle-text">Start analysis</span>
        </button>
      </div>
      <div class="cc-toggle-wrapper">
        <button class="cc-review-btn" id="cc-review-btn" title="Open a full Chess.com-style Game Review of every move in this game">
          Analyze game
        </button>
      </div>

      <div class="cc-row">
        <span class="cc-pill mode" id="cc-mode-badge">Game</span>
        <span class="cc-pill" id="cc-turn-badge">—</span>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Fast mode</span>
          <span class="cc-ap-status" id="cc-fast-status">${fastModeEnabled ? 'On — quick, full-strength search' : 'Off — fixed depth'}</span>
        </span>
        <label class="cc-switch" title="Full-strength search with a short time budget per move — fast at any depth">
          <input type="checkbox" id="cc-fast-toggle" ${fastModeEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label beast-label">Beast mode</span>
          <span class="cc-ap-status" id="cc-beast-status">${beastModeEnabled ? 'On — Stockfish 19 NNUE, deep search' : 'Off'}</span>
        </span>
        <label class="cc-switch beast" title="Stockfish 19 NNUE at full power with a deep 5-second search per move — built to beat the 3200 bot">
          <input type="checkbox" id="cc-beast-toggle" ${beastModeEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label brilliant-label">Brilliant mode</span>
          <span class="cc-ap-status" id="cc-brilliant-status">${brilliantModeEnabled ? 'On — sound sacrifices, Brilliant (!!) hunting' : 'Off'}</span>
        </span>
        <label class="cc-switch brilliant" title="Attack with sound piece sacrifices: searches deep MultiPV and only plays sacrifices that grade Brilliant (!!) and keep or improve the position">
          <input type="checkbox" id="cc-brilliant-toggle" ${brilliantModeEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Human mode</span>
          <span class="cc-ap-status" id="cc-human-status">${humanModeEnabled ? 'On — Behavioral Clone ~' + humanElo : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Behavioral Clone from real Chess.com games: plays like a player at the chosen Elo — same moves, openings, mistakes, good moves, timing, and resign/draw habits">
          <input type="checkbox" id="cc-human-toggle" ${humanModeEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay" id="cc-human-elo-row">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Human Elo</span>
          <span class="cc-ap-status" id="cc-human-elo-status">~${humanElo}</span>
        </span>
        <input type="range" id="cc-human-elo" min="100" max="3700" step="100" value="${humanElo}" title="Target playing strength for Human mode (100–3700; 3700 = top calibrated 3600 band)" style="width:132px;accent-color:#81b64c">
      </div>

      <div class="cc-autoplay" id="cc-autoresign-row">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Auto resign / draw</span>
          <span class="cc-ap-status" id="cc-autoresign-status">${autoResignDrawEnabled ? 'On — resigns lost games, offers draws when equal or low on time' : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Human mode only: resign hopeless games and offer draws (equal position or low clock) the way real players of this Elo do">
          <input type="checkbox" id="cc-autoresign-toggle" ${autoResignDrawEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay" id="cc-premove-row">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Human premoves</span>
          <span class="cc-ap-status" id="cc-premove-status">${humanPremoveEnabled ? 'On — premoves only forced replies' : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Human mode: while the opponent thinks, premove only forced/obvious replies — recaptures, unique forced replies and guaranteed mate-in-1. Speculative book/PV guesses are never premoved.">
          <input type="checkbox" id="cc-premove-toggle" ${humanPremoveEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay" id="cc-premove-setup-row">
        <button class="cc-review-btn" id="cc-premove-setup-btn" style="font-size:12px" title="Open Chess.com Gameplay settings and turn on its built-in 'Enable Premoves' option (Chess.com must allow premoves on the board)">
          Turn on Chess.com premoves
        </button>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Autoplay</span>
          <span class="cc-ap-status" id="cc-autoplay-status">${autoplayEnabled ? 'On — will move for you' : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Play the suggested move itself — works in games, puzzles and Puzzle Rush">
          <input type="checkbox" id="cc-autoplay-toggle" ${autoplayEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Rank push</span>
          <span class="cc-ap-status" id="cc-rankpush-status">${rankPushEnabled ? 'On — new game in the same mode after each game' : 'Off'}</span>
        </span>
        <label class="cc-switch" title="After a game ends, automatically start the next game in the same mode (New Game / New Bot)">
          <input type="checkbox" id="cc-rankpush-toggle" ${rankPushEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-group-title">Board display</div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Move badges</span>
          <span class="cc-ap-status" id="cc-move-badges-status">${moveBadgesEnabled ? 'On — Chess.com-style grades on the moved piece' : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Grade the move that just landed using Chess.com's published classification (Best, Excellent, Good, Inaccuracy, Mistake, Blunder, plus Book/Brilliant/Great)">
          <input type="checkbox" id="cc-move-badges-toggle" ${moveBadgesEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Eval bar</span>
          <span class="cc-ap-status" id="cc-evalbar-status">${evalBarEnabled ? 'On — evaluation beside the board' : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Show the evaluation bar next to the board">
          <input type="checkbox" id="cc-evalbar-toggle" ${evalBarEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-depth-control" id="cc-depth-control">
        <div class="cc-control-label"><span>Depth</span><div class="cc-depth-value" id="cc-depth-display">${globalDepth}</div></div>
        <div class="cc-slider-container">
          <div class="cc-slider-fill" id="cc-slider-fill" style="width: ${(globalDepth / 40) * 100}%"></div>
          <input type="range" class="cc-slider" id="cc-depth-slider" min="1" max="40" value="${globalDepth}">
        </div>
        <div class="cc-depth-hints"><span>Fast</span><span>Accurate</span></div>
      </div>

      <div class="cc-card">
        <div class="cc-card-title" id="cc-best-title">Best move</div>
        <div class="cc-best-move calculating" id="cc-best-move">Waiting…</div>
        <ul class="cc-why" id="cc-why-main"></ul>
        <div class="cc-eval-container">
          <div class="cc-eval-bar">
            <div class="cc-eval-fill" id="cc-eval-fill" style="width: 50%"></div>
          </div>
          <span class="cc-eval-value" id="cc-eval-value">0.0</span>
        </div>
        <div class="cc-arrow-indicator" id="cc-arrow-indicator" style="display:none;">
          <span id="cc-from-square">-</span><span>→</span><span id="cc-to-square">-</span>
        </div>
      </div>

      <div class="cc-card" id="cc-opp-last-card" style="display:none;">
        <div class="cc-card-title opp">Opponent just played — why, and how good it was</div>
        <div class="cc-submove" id="cc-opp-last-move">—</div>
        <span class="cc-quality" id="cc-opp-last-quality"></span>
        <ul class="cc-why" id="cc-why-opp-last"></ul>
      </div>

      <div class="cc-card" id="cc-reply-card" style="display:none;">
        <div class="cc-card-title opp" id="cc-reply-title">Predicted reply</div>
        <div class="cc-submove" id="cc-reply-move">—</div>
        <ul class="cc-why" id="cc-why-reply"></ul>
      </div>
    </div>
    <div class="cc-footer"><span id="cc-engine-label">Stockfish</span><span id="cc-live-depth"></span></div>
    <div class="cc-mini-tab" id="cc-mini-tab" title="Restore Chess Analysis" aria-label="Restore panel">♞</div>`;
}

function setWhy(elId, points) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.innerHTML = '';
  (points || []).forEach(p => {
    const li = document.createElement('li');
    li.textContent = p;
    el.appendChild(li);
  });
}

function updateBadges() {
  const modeBadge = document.getElementById('cc-mode-badge');
  if (modeBadge) modeBadge.textContent =
    S.mode === 'puzzle-rush' ? 'Puzzle Rush' : S.mode === 'puzzle' ? 'Puzzle' : 'Game';
  const turn = document.getElementById('cc-turn-badge');
  if (turn) {
    if (S.mode !== 'game' && !S.turnConfirmed) {
      // Puzzle/Rush start: the bot may still be about to make its first move.
      turn.textContent = '● Detecting turn…'; turn.className = 'cc-pill';
      turn.title = 'Waiting to see whether the bot moves first';
    }
    else if (isYourTurn()) { turn.textContent = '● Your turn'; turn.className = 'cc-pill your-turn'; turn.title = ''; }
    else { turn.textContent = '● ' + (S.mode === 'game' ? 'Opponent' : 'Bot') + ' to move'; turn.className = 'cc-pill opp-turn'; turn.title = ''; }
  }
  const ind = document.getElementById('cc-player-indicator');
  if (ind) {
    const black = S.bottomColor === 'b';
    ind.querySelector('.cc-piece').textContent = black ? '♚' : '♔';
    ind.querySelector('.cc-color-text').textContent = black ? 'Black' : 'White';
  }
  const title = document.getElementById('cc-best-title');
  if (title) title.textContent = isYourTurn()
    ? (brilliantModeEnabled && S.mode === 'game'
        ? 'Brilliant path (!!) — and why'
        : humanModeEnabled
          ? 'Human move (~' + humanElo + ') — and why'
          : S.mode === 'game' ? 'Your best move — and why' : 'Puzzle solution — and why')
    : (S.mode === 'game' ? 'Opponent to move — waiting for their move' : 'Bot to move — waiting for their move');
  // Never present the opponent's engine move as the headline suggestion:
  // while it is not our turn the main slot waits (the predicted reply card
  // still shows OUR next move from the engine line).
  if (!isYourTurn() || (S.mode !== 'game' && !S.turnConfirmed)) {
    const bestEl2 = document.getElementById('cc-best-move');
    if (bestEl2 && bestEl2.textContent !== 'Waiting…') {
      bestEl2.textContent = S.mode === 'game' ? 'Waiting for opponent…' : 'Waiting for bot…';
      bestEl2.classList.add('calculating'); bestEl2.classList.remove('ready');
    }
    const ind2 = document.getElementById('cc-arrow-indicator');
    // Keep the last-move highlight visible; renderHighlightBoxes() removes only
    // the suggestion overlay while it is not our turn.
    if (ind2) ind2.style.display = 'none';
  }
}

function updateUIState(isRunning) {
  const btn = document.getElementById('cc-toggle-btn');
  const status = document.getElementById('cc-status');
  const statusText = document.getElementById('cc-status-text');
  const bestMove = document.getElementById('cc-best-move');
  if (!btn) return;
  if (isRunning) {
    btn.classList.add('stop');
    btn.innerHTML = '<span id="cc-toggle-text">Stop analysis</span>';
    status.classList.add('active');
    statusText.textContent = 'Active';
    if (bestMove) { bestMove.classList.add('calculating'); bestMove.classList.remove('ready'); bestMove.textContent = 'Calculating...'; }
    const apRun = document.getElementById('cc-autoplay-status');
    if (apRun) apRun.textContent = autoplayStatusText();
  } else {
    btn.classList.remove('stop');
    btn.innerHTML = '<span id="cc-toggle-text">Start analysis</span>';
    status.classList.remove('active');
    statusText.textContent = 'Ready';
    if (bestMove) { bestMove.classList.remove('calculating', 'ready'); bestMove.textContent = 'Waiting...'; }
    setWhy('cc-why-main', []); setWhy('cc-why-reply', []); setWhy('cc-why-opp-last', []);
    ['cc-reply-card', 'cc-opp-last-card'].forEach(id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; });
    const ap = document.getElementById('cc-autoplay-status');
    if (ap) ap.textContent = autoplayStatusText();
  }
}

function ensureEvalRail() {
  if (document.getElementById('cc-eval-rail')) return;
  const rail = document.createElement('div');
  rail.id = 'cc-eval-rail';
  rail.className = 'cc-eval-rail';
  rail.style.display = 'none';
  const fill = document.createElement('div');
  fill.className = 'cc-eval-rail-fill';
  fill.id = 'cc-eval-rail-fill';
  const mid = document.createElement('div');
  mid.className = 'cc-eval-rail-mid';
  rail.appendChild(fill);
  rail.appendChild(mid);
  const label = document.createElement('div');
  label.className = 'cc-eval-rail-label';
  label.id = 'cc-eval-rail-label';
  label.style.display = 'none';
  document.documentElement.appendChild(rail);
  document.documentElement.appendChild(label);
}

// Built-in board eval bar: docked to the board's left edge (falls back to
// the right if there is no room), sized to the board, filled white from the
// SIDE AT THE BOTTOM of the board — exactly how Chess.com's own eval rail
// behaves when the board is flipped. Updates live from engine `info` scores
// and follows the board on scroll/resize/tick.
function renderEvalRail() {
  const rail = document.getElementById('cc-eval-rail');
  const label = document.getElementById('cc-eval-rail-label');
  if (!rail || !label) return;
  if (!evalBarEnabled) { rail.style.display = 'none'; label.style.display = 'none'; return; }
  const boardEl = activeBoardEl();
  const score = S.evalScore;
  if (!boardEl || !score) { rail.style.display = 'none'; label.style.display = 'none'; return; }
  const rect = boardEl.getBoundingClientRect();
  if (!rect.width || !rect.height) { rail.style.display = 'none'; label.style.display = 'none'; return; }
  const h = Math.round(rect.height);
  let left = Math.round(rect.left - 26);
  if (left < 6) left = Math.round(rect.right + 10); // cramped: use the right side
  rail.style.display = 'block';
  rail.style.left = left + 'px';
  rail.style.top = Math.round(rect.top) + 'px';
  rail.style.height = h + 'px';
  const whitePct = chessComEvalBarPct(score);
  const fill = document.getElementById('cc-eval-rail-fill');
  if (fill) {
    fill.style.height = whitePct + '%';
    if (S.bottomColor === 'b') { fill.style.top = '0'; fill.style.bottom = 'auto'; }
    else { fill.style.top = 'auto'; fill.style.bottom = '0'; }
  }
  label.textContent = formatScoreWhite(score);
  label.style.display = 'block';
  label.style.left = left + 'px';
  label.style.top = Math.round(rect.top - 22) + 'px';
}

function updateEvalBar(scoreWhite) {
  const fill = document.getElementById('cc-eval-fill');
  const val = document.getElementById('cc-eval-value');
  if (!fill || !val || !scoreWhite) return;
  fill.style.width = chessComEvalBarPct(scoreWhite) + '%';
  val.textContent = formatScoreWhite(scoreWhite);
  S.evalScore = scoreWhite;
  renderEvalRail();
}

/* ============================ HIGHLIGHTS ============================ */
function clearHighlights() {
  S.highlightSig = '';
  document.querySelectorAll('.cheat-highlight').forEach(el => el.remove());
}
// Highlights are FIXED-POSITION overlay divs laid over the board's current
// screen rect (not children of the board). On the current Chess.com board,
// pieces/nodes are stacked above anything appended inside wc-chess-board, so
// the previous in-board highlights were invisible. Fixed overlays with a
// high z-index always show, and they also survive board re-renders because
// every tick()/applyHighlights() call re-derives their position.
function renderHighlightBoxes() {
  const boardEl = activeBoardEl();
  if (!boardEl) return;
  const rect = boardEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  // Chess.com's board container is not always pixel-square (coord gutters,
  // borders, scaling). Use independent cell width/height instead of skipping
  // highlights whenever height/8 != width/8.
  const cellX = rect.width / 8, cellY = rect.height / 8;
  const ourTurn = isYourTurn() && (S.mode === 'game' || S.turnConfirmed);
  const last = S.lastMoveHighlight;
  const sug = (ourTurn && S.analysis && S.analysis.fenPart === S.fenPart)
    ? S.analysis.bestMove : null;
  if (!last && !sug) { clearHighlights(); return; }
  const sig = [last, sug, S.bottomColor,
    Math.round(rect.left), Math.round(rect.top), Math.round(cellX), Math.round(cellY)].join('|');
  if (sig === S.highlightSig && document.querySelector('.cheat-highlight')) return;
  S.highlightSig = sig;
  clearHighlights();
  const used = new Set();
  const paint = (uci, forceLast) => {
    if (!uci || uci.length < 4) return;
    for (const h of highlightSquares(uci, S.bottomColor === 'b')) {
      if (used.has(h.sq)) continue;
      used.add(h.sq);
      const d = document.createElement('div');
      d.className = forceLast ? 'cheat-highlight lastmove' : 'cheat-highlight ' + h.kind + '-square';
      d.style.cssText =
        `position:fixed;left:${rect.left + h.col * cellX}px;top:${rect.top + h.row * cellY}px;` +
        `width:${cellX}px;height:${cellY}px;`;
      document.documentElement.appendChild(d);
    }
  };
  // Latest move stays highlighted like Chess.com during the next search;
  // our current suggestion (green from / gold to) wins on overlapping squares.
  paint(last, true);
  paint(sug, false);
}
function applyHighlights(uci) {
  const ind = document.getElementById('cc-arrow-indicator');
  if (ind && uci && uci.length >= 4 && isYourTurn()) {
    ind.style.display = 'flex';
    document.getElementById('cc-from-square').textContent = uci.slice(0, 2);
    document.getElementById('cc-to-square').textContent = uci.slice(2, 4);
  } else if (ind) ind.style.display = 'none';
  renderHighlightBoxes();
}

/* ======================= MOVE-QUALITY BADGES ======================= */
// A badge belongs to ONE position ("this is how good the move that produced
// this position was"). It stays visible while that position is on the board
// and is replaced by the next graded move (exactly like Chess.com's own
// review symbols). Rendering is fixed-position, so it must be redrawn when
// the board moves/resizes — callers do that from tick()/resize/scroll.
function clearMoveBadge() {
  S.moveBadgeSig = '';
  S.moveBadgeKey = '';
  document.querySelectorAll('.cc-move-badge').forEach(el => el.remove());
}

function setMoveBadge(badge) {
  S.moveBadge = badge || null;
  S.moveBadgeSig = '';
  renderMoveBadge();
}

function renderMoveBadge() {
  if (!moveBadgesEnabled || !S.moveBadge || S.moveBadge.fenPart !== S.fenPart) {
    clearMoveBadge();
    return;
  }
  const boardEl = activeBoardEl();
  if (!boardEl) { clearMoveBadge(); return; }
  const rect = boardEl.getBoundingClientRect();
  if (!rect.width || !rect.height) { clearMoveBadge(); return; }
  const cellX = rect.width / 8, cellY = rect.height / 8;
  const cell = Math.min(cellX, cellY);
  const b = S.moveBadge;
  const { r, f } = sqToRC(b.sq);
  const flipped = S.bottomColor === 'b';
  const col = flipped ? 7 - f : f;
  const row = flipped ? 7 - r : r;
  const size = Math.max(18, Math.round(cell * 0.42));
  const left = Math.round(rect.left + (col + 1) * cellX - size * 0.78);
  const top = Math.round(rect.top + row * cellY + size * 0.1);
  const sig = [b.fenPart, b.sq, b.kind, Math.round(rect.left), Math.round(rect.top),
    Math.round(cellX), Math.round(cellY), flipped ? 1 : 0].join('|');
  if (sig === S.moveBadgeSig && document.querySelector('.cc-move-badge')) return;
  S.moveBadgeSig = sig;
  // Same badge, new geometry (scroll/resize): just move it, so the pop-in
  // animation does not replay while the board is being scrolled.
  const contentKey = b.fenPart + '|' + b.sq + '|' + b.kind;
  const existing = document.querySelector('.cc-move-badge');
  if (existing && S.moveBadgeKey === contentKey) {
    existing.style.left = left + 'px';
    existing.style.top = top + 'px';
    existing.style.width = size + 'px';
    existing.style.height = size + 'px';
    existing.style.fontSize = Math.round(size * 0.5) + 'px';
    return;
  }
  S.moveBadgeKey = contentKey;
  document.querySelectorAll('.cc-move-badge').forEach(el => el.remove());
  const el = document.createElement('div');
  el.className = 'cc-move-badge cc-move-badge-' + b.kind;
  el.style.left = left + 'px';
  el.style.top = top + 'px';
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.fontSize = Math.round(size * 0.5) + 'px';
  el.textContent = b.symbol;
  el.title = b.label;
  const label = document.createElement('span');
  label.className = 'cc-move-badge-label' + (col >= 4 ? ' left' : '');
  label.textContent = b.label;
  el.appendChild(label);
  document.documentElement.appendChild(el);
}

// Material context for a played move: what the moved piece gives up in the
// engine's own line, plus the en-prise case where the opponent simply declines
// the sacrifice (so the PV never captures it).
function moveSacrificeInfo(lp, continuation) {
  return moveSacrificeInfoPure(lp.boardBefore, lp.uci, continuation || [], lp.mover);
}

function showGradedBadge(lp, badge, extra) {
  lp.graded = true;
  setMoveBadge({
    fenPart: lp.resultFen, sq: lp.uci.slice(2, 4),
    kind: badge.kind, symbol: badge.symbol, label: badge.label,
  });
  console.log('[ChessCheat] Badge:', badge.label, '(' + badge.symbol + ') at', lp.uci.slice(2, 4),
    '| cpLoss', badge.cpLoss, '| epLoss', badge.epLoss != null ? badge.epLoss.toFixed(3) : '?',
    '| sacrifice', extra.sacrifice, '| enPrise', extra.enPrise,
    '| sameSearch', extra.sameSearch,
    '| depth', extra.sameSearch ? (lp.beforeDepth || 0) : (S.analysis && S.analysis.depth) || 0);
}

// Grade a move from the MultiPV search of the position it was played in — one
// search, best-vs-played, exactly like the open-source analysers. This runs at
// move-detection time, so even a fast opponent move gets a stable label before
// their next move replaces it (the old code waited for the NEXT search to
// finish, which is why opponent badges were often missing or random).
function gradeSameSearch(lp) {
  if (!lp || lp.graded) return false;
  if (lp.book) {
    const bb = classifyMove({ book: true, mover: lp.mover });
    if (bb) { showGradedBadge(lp, bb, { sacrifice: 0, enPrise: false, sameSearch: true }); return true; }
  }
  const cands = lp.candidates;
  // Depth gate: below this the MultiPV ordering itself is noise.
  if (!cands || !cands.length || (lp.beforeDepth || 0) < 12) return false;
  const hitIdx = cands.findIndex(c => c && c.uci === lp.uci);
  if (hitIdx < 0) return false;
  const hit = cands[hitIdx];
  if (!hit || hit.scoreWhite == null) return false;
  const bestScoreWhite = (cands[0] && cands[0].scoreWhite != null)
    ? cands[0].scoreWhite : lp.beforeScore;
  if (bestScoreWhite == null) return false;
  const info = moveSacrificeInfo(lp,
    (hit.pv && hit.pv.length) ? hit.pv.slice(1) : []);
  const gradeRating = humanModeEnabled ? humanElo : (brilliantModeEnabled ? 1000 : 1200);
  const bestEp = expectedPoints(bestScoreWhite, lp.mover);
  const playedEp = expectedPoints(hit.scoreWhite, lp.mover);
  const epLossNow = (bestEp != null && playedEp != null) ? Math.max(0, bestEp - playedEp) : 0;
  const oppBlunder = !!(S.oppLast && /Blunder|Mistake|Inaccuracy|Miss/.test(S.oppLast.quality || ''));
  const special = chessComSpecialFlags({
    boardBefore: lp.boardBefore, uci: lp.uci, side: lp.mover, rating: gradeRating,
    epLoss: epLossNow, bestEp, playedEp, oppBlunder,
    sacrifice: info.sacrifice, enPrise: info.enPrise,
    bestUci: cands[0] && cands[0].uci, bestPv: cands[0] && cands[0].pv,
  });
  const pvAfter = (hit.pv && hit.pv.length) ? hit.pv.slice(1) : [];
  const pawnSac = chessComPawnSac({ boardBefore: lp.boardBefore, uci: lp.uci,
    side: lp.mover, pvAfter, rating: gradeRating, epLoss: epLossNow,
    attack: brilliantAttackScore(lp.boardBefore, lp.mover, lp.uci, pvAfter) });
  const badge = classifyMove({
    mover: lp.mover, bestScoreWhite, playedScoreWhite: hit.scoreWhite,
    secondScoreWhite: cands[1] ? cands[1].scoreWhite : null,
    playedIsBest: hitIdx === 0 || !!lp.wasBest,
    sacrifice: info.sacrifice, enPrise: info.enPrise, pawnSac,
    rating: gradeRating,
    epTolerance: brilliantModeEnabled ? 0.05 : undefined,
    miss: special.miss, tricky: special.tricky,
  });
  if (!badge) return false;
  showGradedBadge(lp, badge, { sacrifice: info.sacrifice, enPrise: info.enPrise, sameSearch: true });
  return true;
}

// Cross-search fallback: the played move was outside the pre-move MultiPV
// window, so compare the two searches' evals. Only when BOTH are deep — shallow
// pairs were the source of the "random" labels. No badge beats a wrong badge.
function gradeLastPlayedMove() {
  const lp = S.lastPlayed;
  if (!lp || lp.graded || !S.analysis || S.analysis.fenPart !== lp.resultFen) return;
  if (gradeSameSearch(lp)) return;
  const beforeDepth = lp.beforeDepth || 0;
  const afterDepth = S.analysis.depth || 0;
  if (beforeDepth < 16 || afterDepth < 16) return;
  if (lp.beforeScore == null || S.analysis.scoreWhite == null) return;
  const info = moveSacrificeInfo(lp, S.analysis.pv || []);
  const badge = classifyMove({
    mover: lp.mover, bestScoreWhite: lp.beforeScore,
    playedScoreWhite: S.analysis.scoreWhite,
    secondScoreWhite: null, playedIsBest: !!lp.wasBest,
    sacrifice: info.sacrifice, enPrise: info.enPrise,
    rating: humanModeEnabled ? humanElo : (brilliantModeEnabled ? 1000 : 1200),
    epTolerance: brilliantModeEnabled ? 0.05 : undefined,
  });
  if (!badge) return;
  showGradedBadge(lp, badge, { sacrifice: info.sacrifice, enPrise: info.enPrise, sameSearch: false });
}

/* ============================ AUTOPLAY (simulated drag) ============================ */
function squareCenter(sq) {
  const boardEl = activeBoardEl();
  if (!boardEl) return null;
  const rect = boardEl.getBoundingClientRect();
  const { r, f } = sqToRC(sq);
  const flipped = S.bottomColor === 'b';
  const col = flipped ? 7 - f : f;
  const row = flipped ? 7 - r : r;
  return {
    x: rect.left + (col + 0.5) * rect.width / 8,
    y: rect.top + (row + 0.5) * rect.height / 8,
  };
}
function firePointer(type, x, y, el, buttons) {
  const target = el || document.elementFromPoint(x, y) || activeBoardEl();
  if (!target) return;
  const proto = type.startsWith('pointer') ? PointerEvent : MouseEvent;
  // `buttons` matters: during a drag Chess.com ignores moves that report no
  // held button (buttons===0), which made synthetic drags fall apart half-way
  // — the piece was "grabbed" but the drop never completed. Callers pass 1
  // for the move phase of a drag; press/release use 1/0 respectively.
  const btn = (buttons != null) ? buttons
    : (type.endsWith('down') ? 1 : 0);
  const ev = new proto(type, {
    bubbles: true, composed: true, cancelable: true, view: window,
    clientX: x, clientY: y,
    pointerId: 1, isPrimary: true, pointerType: 'mouse',
    button: 0, buttons: btn,
  });
  target.dispatchEvent(ev);
}
// The DOM piece element sitting on a square (or null if empty). Autoplay
// events are dispatched ONTO these elements directly: aiming at coordinates
// via elementFromPoint lets our own panel (or any overlay) swallow the
// event when it covers part of the board — piece-aimed events always reach
// the board's handlers through bubbling.
function pieceElementAt(sq) {
  const boardEl = activeBoardEl();
  if (!boardEl || !sq) return null;
  const { r, f } = sqToRC(sq);
  const keys = ['square-' + sq, 'square-' + (f + 1) + (8 - r)];
  for (const el of boardEl.querySelectorAll('.piece')) {
    for (const cls of el.classList) if (keys.includes(cls)) return el;
  }
  return null;
}
// The board's square element for an empty square (if the board renders one).
function squareElementAt(sq) {
  const boardEl = activeBoardEl();
  if (!boardEl || !sq) return null;
  const { r, f } = sqToRC(sq);
  const num = '' + (f + 1) + (8 - r);
  const candidates = boardEl.querySelectorAll('.square-' + sq + ', .square-' + num + ', [data-square="' + sq + '"]');
  for (const el of candidates) if (!el.classList.contains('piece')) return el;
  return candidates[0] || null;
}
// Resolve the BEST target for a square **fresh every time it is needed**.
// This matters: selecting/dragging a piece makes Chess.com re-render the
// board, replacing piece DOM nodes. A destination element captured before the
// source press is therefore often detached by the time we release on it — the
// event then goes nowhere and the move silently never happens (the classic
// "piece gets selected but never moves" autoplay failure). Always re-query.
function targetAt(sq) {
  const boardEl = activeBoardEl();
  const piece = pieceElementAt(sq);       // a real piece: events bubble to the board
  if (piece) return piece;
  const sqEl = squareElementAt(sq);       // explicit empty-square element
  if (sqEl) return sqEl;
  const c = squareCenter(sq);             // whatever is actually under that point
  if (c) {
    const hit = document.elementFromPoint(c.x, c.y);
    if (hit && !(hit.closest && hit.closest('#cc-panel'))) return hit;
  }
  return boardEl;
}
function fireAt(el, type, x, y, buttons) {
  if (el) firePointer(type, x, y, el, buttons);
}
function fireTypes(el, types, x, y, buttons) {
  for (const t of types) fireAt(el, t, x, y, buttons);
}

// Snapshot of the board's current piece DOM elements. Promotion-picker
// pieces are NEW elements created after the pawn reaches the last rank, so
// anything in this set is a real board piece and must never be "clicked as
// the picker" (the old code clicked the board's own queen/knight when no
// picker was open — that was the promotion bug).
function existingBoardPieces() {
  const set = new Set();
  const boardEl = activeBoardEl();
  if (boardEl) boardEl.querySelectorAll('.piece').forEach(el => set.add(el));
  return set;
}

// Which event families to send. Chess.com's board accepts pointer events, but
// synthetic pointers cannot be captured, so some board builds bail out of
// their pointer path when setPointerCapture() throws. That is why autoplay
// tries pointer, mouse and "both" variants instead of assuming one.
const INPUT_KINDS = {
  both: { down: ['pointerdown', 'mousedown'], move: ['pointermove', 'mousemove'], up: ['pointerup', 'mouseup'] },
  mouse: { down: ['mousedown'], move: ['mousemove'], up: ['mouseup'] },
  pointer: { down: ['pointerdown'], move: ['pointermove'], up: ['pointerup'] },
};

// Simulated drag. CASTLING: drop the king ONTO its rook (the gesture
// Chess.com recognises as castling) — dragging the king to g1/c1 instead
// just moves the king and leaves the rook behind.
// `kind` selects the event family (see INPUT_KINDS). Every element is resolved
// FRESH at the moment it is used (see targetAt) because the board re-renders
// piece nodes as soon as a drag/selection starts.
async function dragMove(uci, kind, shouldAbort) {
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const castle = castleRookMove(S.board, uci);
  const dropSq = castle ? castle.rookFrom : to;
  const a = squareCenter(from), b = squareCenter(dropSq);
  if (!a || !b) return false;
  const prePieces = uci[4] ? existingBoardPieces() : null;
  const boardEl = activeBoardEl();
  const k = INPUT_KINDS[kind] || INPUT_KINDS.both;
  const abortRequested = () => { try { return !!(shouldAbort && shouldAbort()); } catch (e) { return false; } };
  // Abort mid-drag (used by premoves when the opponent moves while our drag is
  // in flight): release on the SOURCE square (a no-op drop) and clear the
  // selection, so the stale drop can never become a real move / wrong premove.
  const abortDrag = () => {
    try { fireTypes(targetAt(from) || boardEl, k.up, a.x, a.y, 0); } catch (e) {}
    try { cancelSelection(); } catch (e) {}
    return false;
  };

  const src = targetAt(from);
  if (!src) return false;
  if (abortRequested()) return false;
  const humanLike = humanModeEnabled;
  if (humanLike) {
    // Human Mode: curved, jittered drag with variable micro-pauses. Platform
    // behavioural analysis flags perfectly straight, constant-speed synthetic
    // pointers; a little arc/overshoot + hand tremor looks like a person.
    const jx = (Math.random() - 0.5) * 4, jy = (Math.random() - 0.5) * 4;
    fireTypes(src, ['pointerover', 'mouseover'], a.x + jx, a.y + jy, 0);
    await actionSleep(35 + Math.random() * 90);
    if (abortRequested()) return false;
    fireTypes(src, k.down, a.x + jx, a.y + jy, 1);
    await actionSleep(45 + Math.random() * 80);
    if (abortRequested()) return abortDrag();
    fireTypes(boardEl, k.move, a.x + 3 + Math.random() * 3, a.y + (Math.random() - 0.5) * 3, 1);
    await actionSleep(18 + Math.random() * 30);
    if (abortRequested()) return abortDrag();
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const arc = (Math.random() < 0.5 ? -1 : 1) * (0.05 + Math.random() * 0.11) * Math.min(len, 260);
    const steps = 9 + Math.floor(Math.random() * 6);
    let px = a.x, py = a.y;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t * t * (3 - 2 * t); // ease-in-out
      const belly = Math.sin(Math.PI * e);
      const decay = i === steps ? 0 : (1 - e) * 2.2;
      px = a.x + dx * e + nx * arc * belly + (Math.random() - 0.5) * decay;
      py = a.y + dy * e + ny * arc * belly + (Math.random() - 0.5) * decay;
      fireTypes(boardEl, k.move, px, py, 1);
      await actionSleep(7 + Math.random() * 20);
      if (abortRequested()) return abortDrag();
    }
    await actionSleep(20 + Math.random() * 55); // brief hover before release
    if (abortRequested()) return abortDrag();
  } else {
    const turbo = brilliantModeEnabled && S.mode === 'game';
    fireTypes(src, ['pointerover', 'mouseover'], a.x, a.y, 0);
    fireTypes(src, k.down, a.x, a.y, 1);
    await actionSleep(turbo ? 32 : 60); // let the drag "grab" register before moving
    if (abortRequested()) return abortDrag();
    // A tiny move inside the source square crosses Chess.com's drag threshold.
    fireTypes(boardEl, k.move, a.x + 3, a.y, 1);
    await actionSleep(turbo ? 12 : 25);
    if (abortRequested()) return abortDrag();
    for (const t of [0.3, 0.55, 0.8, 1]) {
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      fireTypes(boardEl, k.move, x, y, 1);
      await actionSleep(turbo ? 14 : 35);
      if (abortRequested()) return abortDrag();
    }
  }
  if (abortRequested()) return abortDrag();
  const drop = targetAt(dropSq); // re-resolve: the source press re-rendered pieces
  if (humanLike) {
    const rx = b.x + (Math.random() - 0.5) * 3, ry = b.y + (Math.random() - 0.5) * 3;
    fireTypes(drop, k.move, rx, ry, 1);
    await actionSleep(8 + Math.random() * 18);
    if (abortRequested()) return abortDrag();
    fireTypes(drop, k.up, rx, ry, 0);
  } else {
    fireTypes(drop, k.up, b.x, b.y, 0);
  }
  // Promotion? Chess.com opens a picker; click the requested piece.
  if (uci[4]) await tryPromotionPicker(uci, prePieces, expectedFenAfter(S.board, uci));
  return true;
}

// Click-to-move fallback (Chess.com accepts click-from, click-to as well as
// drags — and click-click is far more reliable for synthetic events).
// CASTLING: click the king, then click its ROOK (Chess.com castles on
// king-then-rook clicks; king-then-g1 does not move the rook).
async function clickMove(uci, kind) {
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const castle = castleRookMove(S.board, uci);
  const secondSq = castle ? castle.rookFrom : to;
  const a = squareCenter(from), b = squareCenter(secondSq);
  if (!a || !b) return false;
  const prePieces = uci[4] ? existingBoardPieces() : null;
  const k = INPUT_KINDS[kind] || INPUT_KINDS.both;
  const humanLike = humanModeEnabled;
  // Resolve (and dispatch to) each target immediately before using it — the
  // first click makes Chess.com re-render, which detaches the old nodes.
  for (const [sq, p] of [[from, a], [secondSq, b]]) {
    const el = targetAt(sq);
    if (!el) continue;
    const jx = humanLike ? (Math.random() - 0.5) * 4 : 0;
    const jy = humanLike ? (Math.random() - 0.5) * 4 : 0;
    fireTypes(el, ['pointerover', 'mouseover'], p.x + jx, p.y + jy, 0);
    if (humanLike) await actionSleep(12 + Math.random() * 28);
    fireTypes(el, k.down, p.x + jx, p.y + jy, 1);
    await actionSleep(humanLike ? (55 + Math.random() * 70) : 70);
    fireTypes(el, k.up, p.x + jx, p.y + jy, 0);
    try {
      el.dispatchEvent(new MouseEvent('click', {
        bubbles: true, composed: true, cancelable: true, view: window,
        clientX: p.x + jx, clientY: p.y + jy, button: 0,
      }));
    } catch (e) {}
    await actionSleep(humanLike ? (110 + Math.random() * 80) : 140); // selection/picker needs a beat to register
  }
  if (uci[4]) await tryPromotionPicker(uci, prePieces, expectedFenAfter(S.board, uci));
  return true;
}

// Pick the promotion piece in Chess.com's picker.
// Safety rules (the old version violated all of them):
//  - NEVER click a piece that already existed on the board before the move
//    (`prePieces`) — picker pieces are freshly created elements.
//  - Prefer pieces inside a promotion container; otherwise require the
//    candidate to sit in the promotion file column on the board.
//  - After clicking, VERIFY the resulting position is the promoted one
//    before reporting success; if the click did nothing, keep searching
//    while the picker is open instead of giving up.
//  - If no picker ever appears (the pawn drop itself didn't register),
//    return false and let the caller retry with the other input method —
//    clicking random board pieces is how the old code "bugged out".
function promoPickerOpen() {
  const sel = '[class*="promot"], [class*="Promotion"], [class*="promo"], [data-cy*="promot"], [data-testid*="promot"]';
  // Chess.com keeps a hidden `.promotion-window` (display:none, 0x0) in the
  // board DOM even when no picker is open — only a visibly laid-out picker
  // counts, otherwise the retry/backoff logic thinks a picker is always open.
  const visible = (el) => {
    if (!el) return false;
    try { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) return true; } catch (e) {}
    try {
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    } catch (e) { return false; }
  };
  for (const el of document.querySelectorAll(sel)) if (visible(el)) return true;
  for (const el of document.querySelectorAll('wc-chess-board, [class*="promot"], [class*="Promotion"]')) {
    if (el.shadowRoot) for (const x of el.shadowRoot.querySelectorAll(sel)) if (visible(x)) return true;
  }
  return false;
}
// Collect promotion-picker options from light DOM and open shadow roots.
// Chess.com has shipped several picker designs: the live board renders the
// choices as `<div class="promotion-piece wq|wr|wb|wn">` inside
// `.promotion-window` (v6.3.2 fix — these are NOT `.piece` elements, so the
// old `.piece[class*="wq"]` selector never matched, leaving the picker open
// and autoplay stuck on every promotion), plus .piece.wq, data-piece-type,
// data-cy="promotion-queen", aria-label="Queen", centered button modals, ...
function promoChoiceElements() {
  const out = [], seen = new Set();
  const sels = [
    '[data-piece-type]', '[data-cy*="promot"]', '[data-testid*="promot"]',
    '.promo-choice', '.promotion-choice', '[class*="promotion-piece"]',
    '[class*="promot"] button, [class*="Promotion"] button, [class*="promo"] button',
    '[class*="promot"] [role="button"], [class*="Promotion"] [role="button"]',
    '.piece[class*="wq"], .piece[class*="bq"], .piece[class*="wr"], .piece[class*="br"]',
    '.piece[class*="wb"], .piece[class*="bb"], .piece[class*="wn"], .piece[class*="bn"]',
  ];
  const scan = (root) => {
    if (!root || !root.querySelectorAll) return;
    try { for (const el of root.querySelectorAll(sels.join(','))) {
      if (!seen.has(el)) { seen.add(el); out.push(el); }
    } } catch (e) {}
  };
  scan(document);
  for (const host of document.querySelectorAll('wc-chess-board, [class*="promot"], [class*="Promotion"], [class*="promo"]')) {
    if (host.shadowRoot) scan(host.shadowRoot);
  }
  return out;
}
async function tryPromotionPicker(uci, prePieces, expectedFen) {
  const wantColor = S.sideToMove === 'w' ? 'w' : 'b';
  const wantType = uci[4];
  const want = wantColor + wantType;
  const typeWord = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[wantType] || '';
  const glyph = { q: '♕', r: '♖', b: '♗', n: '♘' }[wantType] || '';
  const dest = squareCenter(uci.slice(2, 4));
  const boardEl = activeBoardEl();
  const sqSize = boardEl ? boardEl.getBoundingClientRect().width / 8 : 0;
  const promoBoxSel = '[class*="promot"], [class*="Promotion"], [class*="promo"], [data-cy*="promot"], [data-testid*="promot"]';
  const matchesWant = (el) => {
    if (!el || (prePieces && prePieces.has(el))) return false;
    if (el.closest && el.closest('#cc-panel')) return false;
    const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : (el.className || ''));
    const attrs = ['data-piece-type', 'data-cy', 'data-testid', 'aria-label', 'title', 'data-piece']
      .map(a => el.getAttribute ? String(el.getAttribute(a) || '') : '').join(' ');
    const txt = (el.textContent || '').trim();
    const hay = (cls + ' ' + attrs + ' ' + txt).toLowerCase();
    if (el.getAttribute && el.getAttribute('data-piece-type') === wantType) return true;
    if (new RegExp('(^|[^a-z])' + want + '([^a-z]|$)').test(hay)) return true;
    const inPromo = !!(el.closest && el.closest(promoBoxSel));
    if (typeWord && inPromo && (hay.includes(typeWord) || hay.includes(wantType) ||
        (glyph && txt === glyph) || txt.toLowerCase() === typeWord.slice(0, 1))) return true;
    return false;
  };
  for (let i = 0; i < 40; i++) {
    let best = null, bestScore = Infinity;
    for (const el of promoChoiceElements()) {
      if (!matchesWant(el)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const inPromo = !!(el.closest && el.closest(promoBoxSel));
      const inBoard = !!(el.closest && el.closest('wc-chess-board'));
      const inPromoFile = dest && sqSize && Math.abs(cx - dest.x) <= sqSize * 1.2;
      // Centered Chess.com promotion modals are valid even away from the file.
      if (!inPromo && inBoard && !inPromoFile) continue;
      let score = dest ? Math.hypot(cx - dest.x, cy - dest.y) : 0;
      if (inPromo) score -= 10000;
      if (inBoard && !inPromo) score += 5000;
      if (score < bestScore) { bestScore = score; best = { el, cx, cy }; }
    }
    if (best) {
      firePointer('pointerdown', best.cx, best.cy, best.el);
      firePointer('mousedown', best.cx, best.cy, best.el);
      await actionSleep(35);
      firePointer('pointerup', best.cx, best.cy, best.el);
      firePointer('mouseup', best.cx, best.cy, best.el);
      try {
        best.el.dispatchEvent(new MouseEvent('click', {
          bubbles: true, composed: true, cancelable: true, view: window,
          clientX: best.cx, clientY: best.cy, button: 0,
        }));
      } catch (e) {}
      for (let v = 0; v < 10; v++) {
        await actionSleep(80);
        const now = liveBoardFen();
        if (expectedFen ? now === expectedFen : now !== (S.fenPart || '')) return true;
      }
    } else {
      // No picker option is visible: give an animating picker a few beats to
      // appear, then bail out quickly so the caller can retry with the next
      // input method instead of spinning for 3+ seconds.
      if (i >= 6 && !promoPickerOpen()) return false;
    }
    await actionSleep(75);
  }
  return false;
}

function moveLooksPlayable(uci) {
  if (!S.board || !uci || uci.length < 4) return false;
  const { r, f } = sqToRC(uci.slice(0, 2));
  const p = S.board[r] && S.board[r][f];
  if (!p) return false;
  const isWhite = p === p.toUpperCase();
  return isWhite === (S.sideToMove === 'w');
}

// Wait for the board to reach the expected position — OR to show our move
// followed immediately by the opponent's premoved reply. A fast opponent
// answers in the same poll window, so the board jumps from startFen straight
// to [our move + their reply] and never equals expectedFen; treating that as
// "wrong" reset the autoplay key, set a 1.5s backoff and made the bot look
// like it never detected an opponent premove.
//  'played' — our move landed as planned (exactly, or followed by a legal reply)
//  'wrong'  — the position settled somewhere else (never pile more input on)
//  'none'   — nothing happened (try the next input method)
function followedByOpponentReply(expectedFen, ourMover, nowFen) {
  if (!expectedFen || !ourMover || !nowFen) return false;
  let expBoard, nb;
  try { expBoard = parseBoard(expectedFen); nb = parseBoard(nowFen); } catch (e) { return false; }
  const d = diffBoards(expBoard, nb);
  const opp = oppColor(ourMover);
  if (!d || d.mover !== opp) return false;
  // Only a legally playable opponent reply counts — not an animation frame or
  // some unrelated board jump.
  try {
    if (!legalMoves(expBoard, opp).includes(d.uci)) return false;
    return boardToFenPart(applyUci(expBoard, d.uci)) === nowFen;
  } catch (e) { return false; }
}
async function waitBoardOutcome(startFen, expectedFen, timeoutMs, ctx) {
  let lastFen = null, stable = 0;
  const deadline = Date.now() + timeoutMs;
  const startBoard = ctx && ctx.boardBefore ? ctx.boardBefore : null;
  const uci = ctx && ctx.uci ? ctx.uci : null;
  // The expected position is verified from the pre-move board so an opponent
  // who answers our move instantly (premove) is recognised as "our move
  // landed + legal reply", never as a wrong/failed input.
  const expectedFromCtx = (startBoard && uci) ? expectedFenAfter(startBoard, uci) : null;
  let ourMover = null;
  if (expectedFromCtx && uci) {
    const F = sqToRC(uci.slice(0, 2));
    ourMover = startBoard[F.r] && startBoard[F.r][F.f] ? pieceColor(startBoard[F.r][F.f]) : null;
  }
  const isPlayedFen = (f) => (expectedFen && f === expectedFen) ||
    (!!f && f !== startFen && followedByOpponentReply(expectedFromCtx, ourMover, f));
  while (Date.now() < deadline) {
    await actionSleep(90);
    const nowFen = liveBoardFen();
    if (isPlayedFen(nowFen)) return 'played';
    if (nowFen === startFen) { lastFen = null; stable = 0; continue; }
    if (nowFen === expectedFen && expectedFen) return 'played';
    // A two-ply jump (our move + their reply) is already a settled "played"
    // outcome, not an animation transient.
    if (nowFen === lastFen) stable++; else { stable = 0; lastFen = nowFen; }
  }
  // Only call it "wrong" once the board has settled somewhere that is not the
  // expected position — a transient animation frame must not abort the move.
  if (expectedFen && lastFen && lastFen !== startFen && stable >= 2) {
    if (isPlayedFen(lastFen)) return 'played';
    return 'wrong';
  }
  return 'none';
}

// Instance methods Chess.com's board can need; each is tried in turn until
// one actually produces the expected position. "none" => try the next one.
const AUTOPLAY_STRATEGIES = [
  ['drag', 'both'],
  ['click', 'mouse'],
  ['drag', 'mouse'],
  ['click', 'both'],
  ['drag', 'pointer'],
];

function cancelSelection() {
  try {
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true,
    }));
  } catch (e) {}
}

async function playBestMove(uci) {
  if (S.playing || !uci) return;
  S.playing = true;
  S.lastMoveHighlight = uci;
  S.playingSince = Date.now();
  const startFen = S.fenPart;
  const startBoard = S.board;
  const key = startFen + '|' + uci;
  S.lastAutoplayedKey = key;
  const outcomeCtx = { boardBefore: startBoard, uci };
  const ap = document.getElementById('cc-autoplay-status');
  let played = false;
  let wrongResult = false; // board changed, but not to the expected position
  try {
    // The EXACT position this move must produce. Verified after every attempt:
    // "board changed somehow" is not success — a king-only "castle" (rook left
    // behind) or an un-promoted pawn on the 8th rank must trigger a retry with
    // another input method, not be reported as played. The ONLY accepted
    // variation is the exact position followed by a legal opponent reply
    // (they premoved instantly) — see followedByOpponentReply.
    const expectedFen = expectedFenAfter(startBoard, uci);
    const castle = castleRookMove(S.board, uci);
    if (ap) ap.textContent = castle ? 'Castling…'
      : uci[4] ? 'Promoting to ' + uci[4].toUpperCase() + '…'
      : 'Playing ' + uci.slice(0, 2) + '→' + uci.slice(2, 4) + '…';
    console.log('[ChessCheat] Autoplay:', uci, castle ? '(castle)' : '', uci[4] ? '(promote=' + uci[4] + ')' : '');
    let outcome = 'none';
    // Promotions need the picker click to land: click-to-move with BOTH
    // pointer + mouse events is the strategy that works on the live board
    // (mouse-only events never select a piece on current Chess.com and used to
    // waste ~6s before the next strategy succeeded). Drag and pointer-only
    // remain as fallbacks.
    const strategies = uci[4]
      ? [['click', 'both'], ['drag', 'both'], ['click', 'pointer'], ['click', 'mouse'], ['drag', 'mouse']]
      : AUTOPLAY_STRATEGIES;
    for (let i = 0; i < strategies.length; i++) {
      // Never fire more input once the board has left the start position —
      // the previous attempt (or the site) already applied something.
      const before = liveBoardFen();
      if (before !== startFen && !promoPickerOpen()) {
        const settled = await waitBoardOutcome(startFen, expectedFen, 900, outcomeCtx);
        outcome = settled === 'played' ? 'played' : 'wrong';
        break;
      }
      if (i > 0 && !promoPickerOpen()) cancelSelection();
      const [how, kind] = strategies[i];
      console.log('[ChessCheat] Autoplay attempt ' + (i + 1) + '/' + strategies.length + ':', how, kind);
      if (how === 'drag') await dragMove(uci, kind);
      else await clickMove(uci, kind);
      outcome = await waitBoardOutcome(startFen, expectedFen,
        uci[4] ? 2400 : (i === 0 ? 1400 : 1100), outcomeCtx);
      if (outcome !== 'none') break;
      await actionSleep(120); // let the board settle before the next method
    }
    played = outcome === 'played';
    wrongResult = outcome === 'wrong';
    if (!played) {
      // If the move never applied, make sure no half-finished selection is
      // left grabbing the piece when the retry starts.
      cancelSelection();
    }
  } catch (e) {
    console.warn('[ChessCheat] autoplay move failed', e);
  } finally {
    // ALWAYS release the playing lock — an exception above must never freeze
    // autoplay permanently (it would look exactly like "the bot stopped
    // playing after the opponent moved" until the page is refreshed).
    S.playing = false;
    S.playingSince = 0;
    if (!played) {
      // Board never changed (or changed wrongly): release the key so
      // maybeAutoplay can retry later (with backoff via lastAutoplayFailAt),
      // instead of deadlocking. tick() picks up whatever position resulted.
      S.lastAutoplayedKey = null;
      S.lastAutoplayFailAt = Date.now();
      if (ap) ap.textContent = wrongResult
        ? 'Move landed differently than planned — re-analysing…'
        : 'Move did not register — retrying…';
    } else {
      S.lastAutoplayFailAt = 0;
      if (ap) ap.textContent = 'On — watching for your turn';
    }
  }
}

// Track the opponent's pace: when WE just moved their clock starts; when
// their move lands, the interval (minus typical animation/poll lag) feeds an
// EMA. Human Mode blends its think delay toward this pace so the two clocks
// stay comparable instead of drifting apart (e.g. us sitting on 8:00 while
// the opponent is down to 5:00 — that never happens between two humans).
function noteOpponentPace(mover, now) {
  if (mover === S.yourColor) { S.oppTurnStartedAt = now; return; }
  if (S.oppTurnStartedAt) {
    const sample = now - S.oppTurnStartedAt;
    if (sample >= 0 && sample <= 180000) {
      // A sub-250ms reply is a premove / instant snap (two plies can even land
      // in one poll, giving sample ~0). Feed a fast sample instead of dropping
      // it, so Human Mode actually learns a fast opponent's pace. Slow/AFK
      // samples are capped so one stall cannot pin our pace to the ceiling.
      const adjusted = sample < 250 ? 120
        : Math.min(12000, Math.max(300, sample - 350));
      // Faster EMA (0.45 weight on the latest sample) so pace replication
      // locks onto the opponent within a few moves instead of lagging behind.
      S.oppPaceMs = S.oppPaceMs == null ? adjusted
        : Math.round(S.oppPaceMs * 0.55 + adjusted * 0.45);
    }
    S.oppTurnStartedAt = 0;
  }
}

// Cancel any pending Human-mode think timeout (board changed, analysis
// restarted, mode switched, …). The token makes sure a callback that was
// already queued cannot touch the NEXT position's schedule.
function clearPlaySchedule() {
  if (S.playTimer != null) { clearTimeout(S.playTimer); S.playTimer = null; }
  S.playToken = (S.playToken || 0) + 1;
  S.playScheduledFor = null; S.playDueAt = 0;
}

function maybeAutoplay() {
  if (!autoplayEnabled || !hackRunning || S.playing) return;
  if (!isYourTurn()) return;
  // Puzzle/Rush: never move on a GUESSED turn. If the bot is about to move
  // first, a drag now would grab the bot's piece (or nothing) and can burn a
  // Puzzle Rush attempt. Wait for a proven turn: observed move diff, the
  // in-check inference, or the stable-position grace period in tick().
  if (S.mode !== 'game' && !S.turnConfirmed) return;
  const settleMs = S.mode === 'puzzle-rush' ? 200
    : (brilliantModeEnabled && S.mode === 'game') ? 160 : 300;
  if (Date.now() - S.lastChangeAt < settleMs) return; // let animations settle
  // The analysis is what tells us which move to play. If it is missing or
  // belongs to an earlier position (search interrupted by the opponent's move,
  // bestmove lost, engine just reloaded), ask for it again instead of waiting
  // forever — this is the Beast-mode "opponent moved, bot never replies" net.
  if (!S.analysis || S.analysis.fenPart !== S.fenPart) {
    if (!S.searching && !S.startTimer) {
      console.log('[ChessCheat] Your turn but analysis is stale/missing — requesting it');
      requestAnalysis();
    }
    return;
  }
  if (!promoPickerOpen() && Date.now() - S.lastAutoplayFailAt < 1500 && S.lastAutoplayFailAt) return; // retry backoff
  const uci = S.analysis.bestMove;
  // Defensive: never start a drag/click for a move that cannot exist on the
  // current board (a stale analysis would grab the wrong piece).
  if (!moveLooksPlayable(uci)) {
    if (!S.searching && !S.startTimer) {
      console.log('[ChessCheat] Analysis move is not playable on this board — re-analysing');
      requestAnalysis();
    }
    return;
  }
  const key = S.fenPart + '|' + uci;
  if (!uci || S.lastAutoplayedKey === key) return;
  if (S.playScheduledFor === key) {
    // Safety net: if the pending think timer vanished (cleared elsewhere or
    // lost), drop the stale claim so a fresh one is scheduled below instead
    // of waiting forever.
    if (S.playTimer == null) { S.playScheduledFor = null; S.playDueAt = 0; }
    else return;
  }
  let delay = S.mode === 'puzzle-rush' ? 150 : S.mode === 'puzzle' ? 250 : 800;
  let humanModelDelay = 0;
  let humanFastClockNow = false;
  if (brilliantModeEnabled && S.mode === 'game') {
    // Turbo attacking tempo: short calculation beat so moves come quickly.
    delay = 90 + Math.round(Math.random() * 140);
  }
  if (humanModeEnabled) {
    // Human think time: applies in EVERY mode (games, puzzles, Puzzle Rush).
    // Varies with the position and the move, never instant.
    // Complexity = how many engine candidates are near-equal (more choices
    // = more thinking); captures/recaptures are spotted faster.
    let complexity = 0.5;
    if (S.liveLines) {
      const cps = Object.values(S.liveLines)
        .map(l => { const v = scoreForColor(l.scoreWhite, S.sideToMove); return v == null ? null : v * 100; })
        .filter(v => v != null);
      if (cps.length > 1) {
        const bestCp = Math.max(...cps);
        complexity = Math.min(1, Math.max(0, (cps.filter(cp => Math.abs(bestCp - cp) <= 50).length - 1) / 5));
      }
    }
    const toSq = sqToRC(uci.slice(2, 4));
    const target = S.board && S.board[toSq.r] ? S.board[toSq.r][toSq.f] : null;
    const isCapture = !!target && pieceColor(target) !== S.sideToMove;
    const isCheck = S.board ? isInCheck(applyUci(S.board, uci), oppColor(S.sideToMove)) : false;
    const isRecapture = isCapture && !!(S.oppLast && S.oppLast.uci && S.oppLast.uci.slice(2, 4) === uci.slice(2, 4));
    const materialDiff = S.board
      ? materialFor(S.board, S.sideToMove) - materialFor(S.board, oppColor(S.sideToMove)) : null;
    const bookW = (S.historyFromStart && S.uciHistory)
      ? humanBookWeights(S.uciHistory, humanElo, S.humanStyle) : null;
    const moveNumber = S.historyFromStart ? Math.floor((S.uciHistory || []).length / 2) + 1 : null;
    const nonPawnNow = S.board ? boardNonPawnMaterial(S.board) : null;
    // Phase for timing: opening fast, middlegame slowest, endgame quick.
    // When attached mid-game, infer from material rather than guessing.
    let thinkPhase;
    if (moveNumber != null) {
      thinkPhase = moveNumber <= 10 ? 'opening'
        : (moveNumber > 30 || (nonPawnNow != null && nonPawnNow <= 20)) ? 'endgame' : 'middlegame';
    } else if (nonPawnNow != null) {
      thinkPhase = nonPawnNow <= 20 ? 'endgame' : (nonPawnNow >= 34 ? 'opening' : 'middlegame');
    }
    // A "critical" position is one with essentially ONE good engine move
    // (complexity near 0: <= 2 candidates within 50cp), never the opening and
    // never a quiet position with many near-equal choices. The old `> 0.55`
    // test was true almost every opening move with MultiPV 10 (many moves are
    // within 50cp), which applied the critical-think boost AND cut the reflex
    // chance by 70% on every opening move — why Human mode took many seconds
    // per opening move.
    const isCritical = thinkPhase !== 'opening' &&
      (moveNumber == null || moveNumber > 10) &&
      complexity <= 0.25 &&
      (materialDiff == null || Math.abs(materialDiff) < 2.5);
    const isFirstMove = !!(S.historyFromStart && S.uciHistory && !S.uciHistory.length);
    const hp = S.analysis && S.analysis.humanPick;
    const isBlunder = !!(hp && (hp.kind === 'blunder' ||
      (hp.kind === 'slip' && hp.slipClass === 'blunder') ||
      (hp.lossCp != null && hp.lossCp >= 200)));
    const clocksNow = readClocks();
    humanFastClockNow = clocksNow.mineMs != null && clocksNow.mineMs <= 75000;
    delay = humanThinkDelayMs({
      elo: humanElo, mode: S.mode, complexity, isCapture, isCheck, isRecapture,
      isBook: !!(bookW && bookW[uci]), isFirstMove, moveNumber, isCritical,
      phase: thinkPhase, prevThinkMs: S.humanPrevThinkMs || 0,
      materialDiff, isBlunder, tilt: S.humanTilt || 0, style: S.humanStyle,
      myTimeMs: clocksNow.mineMs, oppTimeMs: clocksNow.oppMs,
      oppPaceMs: S.mode === 'game' ? S.oppPaceMs : null,
    });
    S.humanPrevThinkMs = delay;
    humanModelDelay = delay;
    console.log('[ChessCheat] Human mode: thinking ' + delay + 'ms before ' + uci + ' (complexity ' + complexity.toFixed(2) +
      (thinkPhase ? ', ' + thinkPhase : '') +
      (S.humanPlan && S.humanPlan.kind ? ', plan ' + S.humanPlan.kind : '') + ')' +
      (clocksNow.mineMs != null ? ' | clock mine ' + Math.round(clocksNow.mineMs / 1000) + 's opp ' +
        (clocksNow.oppMs != null ? Math.round(clocksNow.oppMs / 1000) + 's' : '?') : '') +
      (S.mode === 'game' && S.oppPaceMs != null ? ' | opp pace ~' + Math.round(S.oppPaceMs / 100) / 10 + 's/move' : ''));
  }
  // Belt-and-suspenders clamp: the think delay can never stall autoplay for
  // long, whatever a future caller passes in.
  delay = Number.isFinite(delay) ? Math.max(60, Math.min(delay, 8000)) : 800;
  // Human thinking must be VISIBLE: v6.3.2 compressed the timing model to 0.5x
  // and credited the whole engine search as thinking, which made Human mode
  // play as fast as Fast mode. Now the band's calibrated think beat is waited
  // in full in normal games after the move is known (Human clearly thinks
  // longer than Fast/Beast), while on fast controls (<= 75s on the clock) the
  // time already spent in the engine search still counts so the bot never
  // burns its clock on top of the search.
  let wait = delay;
  if (humanModelDelay > 0 && (S.mode !== 'game' || humanFastClockNow)) {
    // Puzzles / Puzzle Rush and fast controls: count the analysis time already
    // spent as thinking so autoplay stays snappy; normal games wait the full beat.
    const elapsed = Math.max(0, Date.now() - (S.lastChangeAt || Date.now()));
    wait = Math.max(0, delay - elapsed);
  }
  if (S.playTimer != null) clearTimeout(S.playTimer);
  const token = ++S.playToken;
  S.playScheduledFor = key;
  S.playDueAt = Date.now() + wait;
  console.log('[ChessCheat] Autoplay scheduled:', uci, '(' + S.mode + ', think ' + wait + 'ms' +
    (wait !== delay ? ' of ' + delay + 'ms model, ' + (delay - wait) + 'ms already elapsed' : '') + ')');
  S.playTimer = setTimeout(() => {
    if (token !== S.playToken) return; // superseded/cleared schedule
    S.playTimer = null;
    S.playScheduledFor = null;
    S.playDueAt = 0;
    // An auto resign/draw click or its confirm dialog started while we were
    // "thinking": never also play a move behind the site modal. Only our own
    // pending auto-end or a REAL visible confirm dialog counts — never the
    // site's Draw/Resign trigger buttons: since v6.3.x they live inside a
    // `cc-popover-wrapper-component` (class contains "popover", text contains
    // "Draw"/"Resign"), which used to make humanConfirmDialogOpen() true on
    // every live game page and silently skip every scheduled move forever.
    if (humanModeEnabled && autoResignDrawEnabled &&
        (S.humanConfirmKind || S.humanAutoEnded ||
         humanConfirmDialogOpen('resign') || humanConfirmDialogOpen('draw'))) {
      const why = S.humanConfirmKind || (S.humanAutoEnded ? 'ended' : 'confirm dialog open');
      console.log('[ChessCheat] Autoplay timer held for auto resign/draw (' + why + ')');
      return;
    }
    if (autoplayEnabled && hackRunning && isYourTurn() &&
        (S.mode === 'game' || S.turnConfirmed) && S.fenPart && S.analysis &&
        S.analysis.fenPart === S.fenPart && !S.playing) {
      playBestMove(S.analysis.bestMove);
    }
  }, wait);
}

/* ==================== HUMAN PREMOVES (obvious replies) ==================== */
// A premove is fired while the OPPONENT is still to move, so it does not change
// the board yet — the site highlights the target and executes it the moment
// their move lands (or cancels it if it became illegal). There is nothing to
// verify afterwards, so send one clean human-speed drag (never click-spam: a
// second gesture could cancel the queued premove) and let tick()'s board-change
// handler consume the result (single ply or combined double ply).
async function playPremove(uci, meta) {
  if (S.playing || !uci || uci.length !== 4 || !S.board || !S.fenPart) return;
  if (isYourTurn()) return;
  S.playing = true; S.playingSince = Date.now();
  const ap = document.getElementById('cc-autoplay-status');
  const startFen = S.fenPart, startSide = S.sideToMove;
  let sent = false;
  try {
    cancelSelection();
    // Abort the drag if the position/turn changes mid-drag (the opponent moved
    // while we were dragging): a stale drop must never land as a real move or
    // overwrite their move with a premove queued for the wrong turn.
    const dragged = await dragMove(uci, 'both', () =>
      S.fenPart !== startFen || S.sideToMove !== startSide ||
      !S.board || !hackRunning || !humanModeEnabled || !autoplayEnabled);
    if (dragged === false) {
      console.log('[ChessCheat] Human premove drag aborted — position changed first:', uci);
      return;
    }
    // Still the opponent's turn on the same clean position → remember what we
    // sent so tick() can recognise Chess.com's immediate premove relocation as
    // a visual echo (and never as a real move).
    if (S.fenPart === startFen && S.sideToMove !== S.yourColor) {
      S.premoveSent = { uci, baseFen: startFen, at: Date.now() };
      S.premoveVisualFen = '';
      sent = true;
      if (ap) ap.textContent = 'On — premove queued ' + uci.slice(0, 2) + '→' + uci.slice(2, 4);
      console.log('[ChessCheat] Human premove sent:', uci,
        meta && meta.reason ? '(' + meta.reason + (meta.reply ? ' after ' + meta.reply : '') + ')' : '');
    }
  } catch (e) {
    console.warn('[ChessCheat] premove input failed', e);
  } finally {
    S.playing = false;
    S.playingSince = 0;
    if (!sent) S.premoveSent = null;
  }
}

// Decide once per opponent turn whether to premove. Only forced/obvious
// replies are considered (humanPickPremove: recaptures, unique forced replies
// and guaranteed mate-in-1) — no speculative book/PV/castling guesses, no
// per-Elo random gate, and no waiting for the engine's PV: when a forced
// reply exists it is queued and fired immediately (~40–120ms beat) so premoves
// are fast. The check happens once per position (S.premoveCheckedKey),
// S.premove survives until the next board change and is sent once.
function maybeHumanPremove() {
  if (!humanModeEnabled || !autoplayEnabled || !hackRunning || !humanPremoveEnabled) return;
  if (S.mode !== 'game' || S.playing || !S.board) return;
  // Only while the OPPONENT is to move, and only on a confirmed turn — a
  // guessed side could make us drag our own piece on our own turn.
  if (!S.turnConfirmed || isYourTurn()) return;
  if (S.humanAutoEnded || S.humanConfirmKind) return;
  // A premove is already queued/sent for this turn (its visual echo is on the
  // board): never plan a second one over it.
  if (S.premoveSent) return;
  // Chess.com's own "Enable Premoves" switch was checked and is off: premove
  // drags would do nothing on the board, so skip them until it is turned on.
  if (chessComPremovesKnownOff()) return;
  const now = Date.now();
  const key = S.fenPart + '|' + S.yourColor;
  if (S.premove && S.premove.key === key) {
    if (!S.premove.fired && now >= S.premove.dueAt) {
      S.premove.fired = true; S.premove.firedAt = now;
      Promise.resolve(playPremove(S.premove.uci, S.premove)).catch(e =>
        console.warn('[ChessCheat] premove execution failed', e));
    }
    return;
  }
  if (S.premoveCheckedKey === key) return;
  if (now - S.lastChangeAt < 70) return; // let the move animate/settle first
  const fromStart = !!(S.historyFromStart && S.uciHistory);
  const h = fromStart ? S.uciHistory : null;
  // Forced-only premove picker: recaptures, unique forced replies and
  // guaranteed mate-in-1. Book/PV/castling speculation is not premoved.
  const cand = humanPickPremove({
    board: S.board, side: S.yourColor, history: h, elo: humanElo,
    style: S.humanStyle, castleLost: S.castleLost, epSquare: S.epSquare,
  });
  S.premoveCheckedKey = key; // one check per opponent turn, final
  if (!cand) return;
  // Only 4-char premoves (castling / en passant included). A 5-char promotion
  // premove would open the promotion picker during the opponent's turn and can
  // hold the autoplay lock; promotions still play normally on our own turn.
  if (cand.uci.length !== 4) {
    console.log('[ChessCheat] Human premove skipped (promotion premoves not attempted):', cand.uci);
    return;
  }
  S.premove = {
    uci: cand.uci, reason: cand.reason, reply: cand.reply || null, key,
    dueAt: now + 40 + Math.round(Math.random() * 80), fired: false, firedAt: 0,
  };
  console.log('[ChessCheat] Human premove planned:', cand.uci,
    '(' + cand.reason + (cand.reply ? ' after ' + cand.reply : '') + ')');
  // Fire now — the forced premove does not need to wait for a later tick.
  const pm = S.premove;
  pm.fired = true; pm.firedAt = now;
  Promise.resolve(playPremove(pm.uci, pm)).catch(e =>
    console.warn('[ChessCheat] premove execution failed', e));
}

/* ==================== CHESS.COM PREMOVE SETTING HELPER ==================== */
// Chess.com's own "Enable Premoves" switch lives at Settings → All Settings →
// Gameplay (https://www.chess.com/settings/gameplay). A premove on our side
// does nothing unless that switch is on, so with Human premoves enabled the
// panel opens that page once with a short-lived localStorage request; the
// content script running there finds the "Enable Premoves" control, flips it,
// writes the result back and closes the tab. Fail-open: a missing DOM element
// only updates the button text — nothing else breaks.
function isChessComSettingsPage() {
  return /\/settings(\/|$)/i.test(location.pathname || '');
}
function readPremoveSetupReq() {
  try { return JSON.parse(localStorage.getItem('cc-premove-setup-req') || 'null'); } catch (e) { return null; }
}
function writePremoveSetupRes(res) {
  try { localStorage.setItem('cc-premove-setup-res', JSON.stringify(res)); } catch (e) {}
}
function chessComPremovesKnownOff() {
  try {
    const res = JSON.parse(localStorage.getItem('cc-premove-setup-res') || 'null');
    if (!res || !res.at) return false;
    // Only trust a recent check: the user may enable the switch by hand later.
    if (Date.now() - res.at > 12 * 3600 * 1000) return false;
    return res.status === 'still-off';
  } catch (e) { return false; }
}
function requestChessComPremoveSetup(force) {
  // v6.3.5: ONLY the explicit "Turn on Chess.com premoves" button may open the
  // settings tab. Automatic opening (toggling Human / premoves / autoplay)
  // stole focus from the game tab while a game was on screen; the hidden tab
  // got background-throttled and the first move sat at "Playing e2→e4…" while
  // the clock ran down (and for guests the settings URL redirects to a login
  // tab that never closes). Premoves are enabled by default on Chess.com and
  // Human premoves only ever queue forced replies, so auto-opening is not
  // worth the risk — the manual button below remains for anyone who needs it.
  if (!force) {
    console.log('[ChessCheat] Premove settings helper is manual-only — click "Turn on Chess.com premoves" if the site setting is off');
    return false;
  }
  try {
    localStorage.setItem('cc-premove-setup-req', JSON.stringify({ at: Date.now(), force: true }));
    localStorage.setItem('cc-premove-setup-auto', JSON.stringify({ at: Date.now() }));
  } catch (e) {}
  if (isChessComSettingsPage()) { runPremoveSetupHelper(); return true; }
  try {
    const w = window.open('https://www.chess.com/settings/gameplay', '_blank');
    return !!w;
  } catch (e) { return false; }
}
function deepQueryAll(selector) {
  const out = [], seen = new Set();
  const roots = [document];
  try {
    for (const el of document.querySelectorAll('*')) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
    }
  } catch (e) {}
  for (const root of roots) {
    try {
      for (const el of root.querySelectorAll(selector)) {
        if (!seen.has(el)) { seen.add(el); out.push(el); }
      }
    } catch (e) {}
  }
  return out;
}
async function tryEnableChessComPremovesOnPage() {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const textRe = /enable\s*premoves?/i;
  const isControl = (el) => {
    if (!el || (el.closest && el.closest('#cc-panel'))) return false;
    const tag = el.tagName;
    if (tag === 'INPUT') return el.type === 'checkbox' || el.getAttribute('role') === 'switch';
    const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : (el.className || ''));
    return el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'checkbox' ||
      /switch|toggle|checkbox/i.test(cls);
  };
  const stateOf = (c) => {
    if (c.tagName === 'INPUT') return !!c.checked;
    if (c.getAttribute('aria-checked') != null) return c.getAttribute('aria-checked') === 'true';
    if (c.getAttribute('aria-pressed') != null) return c.getAttribute('aria-pressed') === 'true';
    const cls = String(c.className && c.className.baseVal !== undefined ? c.className.baseVal : (c.className || ''));
    return /(^|[\s_-])(checked|enabled|on|active)([\s_-]|$)/i.test(cls);
  };
  const clickControl = (c) => {
    try { c.scrollIntoView({ block: 'center' }); } catch (e) {}
    try {
      const r = c.getBoundingClientRect();
      if (r && r.width && r.height) {
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        for (const t of ['pointerover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
          firePointer(t, cx, cy, c, t.endsWith('down') ? 1 : 0);
        }
      }
    } catch (e) {}
    try { c.click(); } catch (e) {}
  };
  const all = deepQueryAll('label, li, tr, div, section, p, span, h1, h2, h3, h4, button, [class*="setting"], [class*="Setting"]');
  const textEls = all.filter(el => !(el.closest && el.closest('#cc-panel')) &&
    textRe.test(norm(el.textContent)) && norm(el.textContent).length <= 80);
  // Deepest/shortest text node first: that is the actual label, not the page.
  textEls.sort((a, b) => norm(a.textContent).length - norm(b.textContent).length);
  for (const tx of textEls) {
    let node = tx;
    for (let up = 0; up < 5 && node; up++) {
      let controls = [];
      if (node.tagName === 'LABEL') {
        const forId = node.getAttribute('for');
        if (forId) {
          const f = document.getElementById(forId);
          if (f && isControl(f)) controls.push(f);
        }
      }
      try {
        controls = controls.concat([...node.querySelectorAll(
          'input, [role="switch"], [role="checkbox"], button, [class*="switch"], [class*="toggle"], [class*="Switch"], [class*="Toggle"]'
        )].filter(isControl));
      } catch (e) {}
      controls = controls.filter((c, i) => controls.indexOf(c) === i);
      if (!controls.length) { node = node.parentElement; continue; }
      for (const c of controls) {
        if (stateOf(c)) return { status: 'already', label: norm(tx.textContent) };
        clickControl(c);
        for (let i = 0; i < 10; i++) {
          await sleep(200);
          if (stateOf(c)) return { status: 'enabled', label: norm(tx.textContent) };
        }
        // Clicked but the UI never reflects the state: do NOT click again
        // (that could toggle it back off). If the control still reads off,
        // report it as known-off so premove scheduling skips impossible drags.
        if (!stateOf(c)) return { status: 'still-off', label: norm(tx.textContent) };
        return { status: 'clicked-unverified', label: norm(tx.textContent) };
      }
    }
  }
  return { status: textEls.length ? 'no-control' : 'not-found' };
}
async function runPremoveSetupHelper() {
  if (!isChessComSettingsPage()) return;
  const req = readPremoveSetupReq();
  if (!req || !req.at || Date.now() - req.at > 120000) return;
  let res = null;
  for (let i = 0; i < 18; i++) {
    await sleep(i === 0 ? 900 : 700);
    const r = await tryEnableChessComPremovesOnPage();
    res = r;
    if (r.status === 'enabled' || r.status === 'already' || r.status === 'clicked-unverified') break;
  }
  if (!res) return;
  writePremoveSetupRes(Object.assign({ at: Date.now(), page: location.pathname }, res));
  try {
    localStorage.setItem('cc-premove-setup-req', JSON.stringify(Object.assign({}, req, { doneAt: Date.now() })));
  } catch (e) {}
  // The helper tab was opened only to flip the switch: close it on every
  // outcome (even a miss), so it can never linger and steal focus.
  try { window.close(); } catch (e) {}
}
function syncPremoveSetupUI() {
  const btn = document.getElementById('cc-premove-setup-btn');
  if (!btn) return;
  let res = null;
  try { res = JSON.parse(localStorage.getItem('cc-premove-setup-res') || 'null'); } catch (e) {}
  if (!res || !res.at) return;
  if (res.status === 'enabled') {
    btn.textContent = 'Chess.com premoves turned on ✓';
    btn.disabled = true;
  } else if (res.status === 'already') {
    btn.textContent = 'Chess.com premoves already on ✓';
    btn.disabled = true;
  } else if (res.status === 'clicked-unverified') {
    btn.textContent = 'Chess.com premoves switch clicked — please check it is on';
  } else if (res.status === 'still-off') {
    btn.textContent = 'Chess.com premoves are off — turn on Enable Premoves in Gameplay settings';
  } else {
    btn.textContent = 'Turn on Chess.com premoves (not found — enable it in Gameplay settings)';
  }
}

/* ============================ RANK PUSH ============================ */
// After a game ends, automatically start the next game in the SAME mode:
// "New Game" keeps the rated time control/category, "New Bot" continues the
// bot ladder, "Rematch" is the last resort. Only buttons inside a visible
// game-over/modal container are considered (the page nav also has a
// "New Game" button — that one must never be clicked). One click per
// game-over modal, with a short human beat first and a retry cooldown.
function rankPushButtonOk(el) {
  if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
  // Never our own panel, never site navigation (the nav has its own
  // "New Game" entry — clicking that is not continuing this game mode).
  if (el.closest && (el.closest('#cc-panel') || el.closest('nav, header, footer'))) return false;
  const r = el.getBoundingClientRect();
  return !!(r.width && r.height);
}

const RANK_PUSH_MODAL_SELECTOR = '[class*="game-over"], [data-testid*="game-over"], [data-cy*="game-over"], [class*="gameOver"], [role="dialog"], [class*="modal"]';

// Does this element identify itself as New Game / New Bot (rather than the
// Rematch fallback)? Current Chess.com uses data-cy hooks like
// "game-over-modal-new-game-button" and labels the live-game button with the
// time control ("New 1 min"), which pure text matching can miss when the UI
// changes wording or language.
function rankPushExplicitNew(el) {
  if (!el || !el.getAttribute) return false;
  const cy = String(el.getAttribute('data-cy') || '').toLowerCase();
  const aria = normalizeRankPushLabel(el.getAttribute('aria-label') || '');
  if (/rematch|decline|reject|cancel|accept/.test(cy + ' ' + aria)) return false;
  if (/new[-_ ]?(?:game|bot)|next[-_ ]?bot/.test(cy)) return true;
  if (aria && aria !== 'rematch' && pickNewGameLabel([aria]) === 0) return true;
  return false;
}

// A visible but not-yet-clickable New Game / New Bot button (e.g. disabled
// while the game-over modal settles). While one exists, never fall back to
// Rematch — wait for New Game to become clickable instead.
function hasBlockedRankPushNewButton() {
  let found = false;
  document.querySelectorAll(RANK_PUSH_MODAL_SELECTOR).forEach(box => {
    if (found) return;
    const br = box.getBoundingClientRect ? box.getBoundingClientRect() : null;
    if (!br || !br.width || !br.height) return;
    box.querySelectorAll('button, [role="button"], a').forEach(el => {
      if (found) return;
      if (el.closest && (el.closest('#cc-panel') || el.closest('nav, header, footer'))) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      if (rankPushButtonOk(el)) return; // clickable -> detectGameOverAction picks it
      const txt = normalizeRankPushLabel(el.textContent);
      const isNew = rankPushExplicitNew(el) || (txt && txt !== 'rematch' && pickNewGameLabel([txt]) === 0);
      if (isNew) found = true;
    });
  });
  return found;
}

function gameOverModalButtons() {
  const out = [];
  const seen = new Set();
  document.querySelectorAll(RANK_PUSH_MODAL_SELECTOR)
    .forEach(box => {
      const br = box.getBoundingClientRect ? box.getBoundingClientRect() : null;
      if (!br || !br.width || !br.height) return;
      box.querySelectorAll('button, [role="button"], a').forEach(el => {
        if (seen.has(el) || !rankPushButtonOk(el)) return;
        seen.add(el);
        out.push(el);
      });
    });
  return out;
}

// Chess.com's end screen isn't always a modal: rated games can show a result
// popover/panel instead. Find a visible result headline ("You Won",
// "Checkmate", …), then climb to the smallest nearby container that also
// holds a new-game button. Bounded and nav/panel-excluded, so this can't
// wander off and click unrelated page buttons.
function resultContextButtons() {
  const out = [];
  const seen = new Set();
  const RESULT_RE = /you (won|lost|beat|drew|resigned)|checkmate|stalemate|game over|draw by|time forfeit|abandoned/i;
  document.querySelectorAll('div, span, h1, h2, h3, [class*="result"], [class*="game-over"]').forEach(h => {
    const t = (h.textContent || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 120 || !RESULT_RE.test(t)) return;
    const hr = h.getBoundingClientRect();
    if (!hr.width || !hr.height) return;
    let anc = h;
    for (let lvl = 0; lvl < 6 && anc; lvl++) {
      const btns = Array.from(anc.querySelectorAll('button, [role="button"], a'))
        .filter(rankPushButtonOk);
      if (btns.length && pickNewGameLabel(btns.map(b => b.textContent || '')) >= 0 &&
          (anc.textContent || '').length < 6000) {
        btns.forEach(b => { if (!seen.has(b)) { seen.add(b); out.push(b); } });
        break;
      }
      anc = anc.parentElement;
    }
  });
  return out;
}

function detectGameOverAction() {
  const seen = new Set();
  const btns = [];
  for (const el of [...gameOverModalButtons(), ...resultContextButtons()]) {
    if (!seen.has(el)) { seen.add(el); btns.push(el); }
  }
  if (!btns.length) return null;
  const labels = btns.map(el => el.textContent || '');
  let idx = pickNewGameLabel(labels);
  // Prefer an explicit data-cy New Game / New Bot button if text matching
  // fell through to the Rematch fallback or found nothing.
  const explicitIdx = btns.findIndex(rankPushExplicitNew);
  if (explicitIdx >= 0 && (idx < 0 || normalizeRankPushLabel(labels[idx]) === 'rematch')) idx = explicitIdx;
  if (idx < 0) return null;
  const el = btns[idx];
  const label = (labels[idx] || '').trim() || (el.getAttribute('aria-label') || '').trim();
  if (normalizeRankPushLabel(label) === 'rematch' && hasBlockedRankPushNewButton()) return null;
  const box = el.closest(RANK_PUSH_MODAL_SELECTOR);
  const key = String((box && box.textContent) || label || '')
    .replace(/\s+/g, ' ').trim().slice(0, 120) + '|' + normalizeRankPushLabel(label);
  return { el, label, key };
}

function checkRankPush() {
  // Deliberately NOT gated on hackRunning: Rank Push is on by default and
  // should work from page load (its own interval below, not just tick()).
  if (!rankPushEnabled || S.playing) return;
  const now = Date.now();
  const action = detectGameOverAction();
  if (!action) { S.rankPushPendingAt = 0; return; }
  if (action.key !== S.rankPushKey) { S.rankPushKey = action.key; S.rankPushPendingAt = 0; }
  if (now - S.rankPushClickedAt < 8000 && S.rankPushClickedAt) return; // already clicked for this modal
  if (!S.rankPushPendingAt) { S.rankPushPendingAt = now + 900; return; } // human beat first
  if (now < S.rankPushPendingAt) return;
  const r = action.el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  firePointer('pointerdown', cx, cy, action.el);
  firePointer('mousedown', cx, cy, action.el);
  firePointer('pointerup', cx, cy, action.el);
  firePointer('mouseup', cx, cy, action.el);
  action.el.dispatchEvent(new MouseEvent('click', {
    bubbles: true, composed: true, cancelable: true, view: window,
    clientX: cx, clientY: cy, button: 0,
  }));
  S.rankPushClickedAt = now;
  S.rankPushPendingAt = 0;
  console.log('[ChessCheat] Rank push: clicked "' + action.label + '" — starting the next game in the same mode');
}

/* ============================ ENGINE ============================ */
function effectiveDepth() {
  // Beast mode: the 60-depth cap in buildGoCommand() is time-limited anyway;
  // report 40 so explanations/analytics treat it as a deep search.
  if (beastModeEnabled) return 40;
  // Fast mode: depth 30 is only a cap — buildGoCommand() time-limits the
  // search, so this never actually searches to 30 in a normal position.
  if (fastModeEnabled) return 30;
  // Balanced mode: puzzles (esp. Puzzle Rush) need the exact tactical move.
  if (S.mode !== 'game' && autoplayEnabled) return Math.max(globalDepth, 13);
  if (S.mode !== 'game') return Math.max(globalDepth, 12);
  return globalDepth;
}

function handleEngineMessage(event) {
  const data = String(event.data || '');
  if (data.startsWith('info') && data.includes('score')) {
    if (!S.searching) return;
    const cp = data.match(/score cp (-?\d+)/);
    const mate = data.match(/score mate (-?\d+)/);
    const pvMatch = data.match(/\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)/);
    let scoreWhite = null;
    if (cp) { const v = parseInt(cp[1], 10) / 100; scoreWhite = S.sideToMove === 'w' ? { cp: v } : { cp: -v }; }
    if (mate) { const v = parseInt(mate[1], 10); scoreWhite = S.sideToMove === 'w' ? { mate: v } : { mate: -v }; }
    const mpvIdx = parseInt((data.match(/\bmultipv (\d+)/) || [])[1] || '1', 10);
    const infoDepth = parseInt((data.match(/\bdepth (\d+)/) || [])[1] || '0', 10);
    if (!S.liveLines) S.liveLines = {};
    const prevLine = S.liveLines[mpvIdx];
    if (!prevLine || infoDepth >= prevLine.depth) {
      S.liveLines[mpvIdx] = { pv: pvMatch ? pvMatch[1].trim().split(/\s+/) : [], scoreWhite, depth: infoDepth };
    }
    if (mpvIdx === 1) {
      if (scoreWhite) updateEvalBar(scoreWhite);
      S.livePv = pvMatch ? pvMatch[1].trim().split(/\s+/) : [];
      S.liveScore = scoreWhite;
    }
    // Live depth readout: proves the engine is really at full strength/deep
    // search rather than showing a stale "Analyzing…".
    const liveDepth = parseInt((data.match(/\bdepth (\d+)/) || [])[1] || '0', 10);
    if (liveDepth) {
      S.liveDepth = liveDepth;
      const dl = document.getElementById('cc-live-depth');
      if (dl && mpvIdx === 1) dl.textContent = 'depth ' + liveDepth + (scoreWhite ? ' · ' + formatScoreWhite(scoreWhite) : '');
    }
    // Time-limited modes (Fast/Beast) early exit: a proven mate at a
    // reasonable depth won't change with more searching — stop now and play
    // it (saves the whole budget, seconds in Beast mode).
    if ((fastModeEnabled || beastModeEnabled) && !S.fastStopped && scoreWhite && scoreWhite.mate != null) {
      const mateForMover = S.sideToMove === 'w' ? scoreWhite.mate : -scoreWhite.mate;
      const depthNum = parseInt((data.match(/\bdepth (\d+)/) || [])[1] || '0', 10);
      if (mateForMover > 0 && depthNum >= 10) {
        S.fastStopped = true;
        engine.postMessage('stop');
      }
    }
  } else if (data.startsWith('bestmove')) {
    // A bestmove always means the engine is idle again. If a new search was
    // queued while this one was running, this bestmove is the stop-reply for
    // the OLD search — discard it and start the queued search now (safe:
    // position/go are never sent while the engine is searching).
    const wasPending = S.pendingAnalysis;
    S.searching = false;
    S.stopRequested = false;
    S.pendingAnalysis = false;
    clearTimeout(S.stopWatchdog);
    clearTimeout(S.aliveWatchdog);
    clearTimeout(S.searchWatchdog);
    if (wasPending) {
      // Snapshot the aborted search for badge grading when it got deep
      // enough: the opponent often moves before their position's search
      // finishes, and without this there is no stable eval to grade their
      // move from (labels then look missing/random). Depth-gated like the
      // grader itself.
      if ((S.liveDepth || 0) >= 10 && S.liveLines && S.liveLines[1] && S.livePv && S.livePv.length) {
        const partialCands = Object.values(S.liveLines)
          .filter(l => l && l.pv && l.pv.length)
          .map(l => ({ uci: l.pv[0], scoreWhite: l.scoreWhite, pv: l.pv }));
        partialCands.sort((a, b) => {
          const x = scoreForColor(a.scoreWhite, S.searchSide) || 0;
          const y = scoreForColor(b.scoreWhite, S.searchSide) || 0;
          return y - x;
        });
        const partial = {
          fenPart: S.searchFenPart, sideToMove: S.searchSide,
          bestMove: S.livePv[0], engineBestMove: S.livePv[0],
          pv: S.livePv, scoreWhite: S.liveScore, depth: S.liveDepth || 0,
          candidates: partialCands,
        };
        S.lastAnalysis = partial;
        const lp0 = S.lastPlayed;
        if (lp0 && !lp0.graded && lp0.beforeScore == null && lp0.boardBefore &&
            boardToFenPart(lp0.boardBefore) === S.searchFenPart) {
          lp0.beforeScore = partial.scoreWhite;
          lp0.candidates = partial.candidates;
          lp0.beforeDepth = partial.depth;
          lp0.wasBest = partial.engineBestMove === lp0.uci;
          gradeSameSearch(lp0);
        }
      }
      // A position change queued a fresh search. If the board changed only an
      // instant ago it may still be animating (a fast opponent/premove), so
      // let tick()'s settle debounce start the search instead of racing it
      // with an immediate position/go burst — that burst would be aborted a
      // moment later and, in Beast mode, waste a whole engine restart.
      if (S.needsAnalysis && Date.now() - S.lastChangeAt < 400) return;
      requestAnalysis();
      return;
    }
    const bestMove = data.split(' ')[1];
    if (!bestMove || bestMove === '(none)' || bestMove === '0000') return;
    // The side to move changed under this search (e.g. a clock/move-list turn
    // resync): the result belongs to the wrong side even though the board
    // squares match. Re-analyse for the real side.
    if (searchIsStale()) {
      console.warn('[ChessCheat] Discarding stale-side bestmove', bestMove, '— re-analysing');
      requestAnalysis();
      return;
    }
    // The board may already be on a newer position while the 150ms tick loop
    // has not noticed it yet. Never finish with a move for the old board.
    const liveFen = liveBoardFen();
    if (S.fenPart && liveFen && liveFen !== S.fenPart) {
      console.warn('[ChessCheat] Board changed during search — discarding result (tick will re-analyse)');
      return;
    }
    if (!moveLooksPlayable(bestMove)) {
      // The board changed while this search was running, but the tick loop had
      // not queued a new search yet — this result belongs to the old position.
      console.warn('[ChessCheat] Discarding stale bestmove', bestMove, '— re-analysing current board');
      requestAnalysis();
      return;
    }
    finishAnalysis(bestMove);
  }
}

// Engine candidates, best first:
//  1. Bundled Stockfish Wasm (engine/stockfish-loader.js) — native-speed
//     WebAssembly, typically several times faster than asm.js, so it reaches
//     far greater depth in the same time. Needs no network.
//  2. Chess.com's OWN Stockfish 19 builds under /r2/assets-chess-engine/. The
//     old /bundles/app/js/vendor/jschessengine/... paths now return an HTML
//     fallback page (a worker built from them silently dies — that was the
//     "Stockfish engine failed to load" cause). Single-threaded + "lite" 
//     variants first: content scripts cannot use SharedArrayBuffer, so the
//     threaded builds fail in-page, and NNUE-lite starts fastest.
//  3. Legacy /bundles/ paths as a last resort (harmless if they 404).
function engineCandidateUrls() {
  const urls = [];
  const addBundledLoader = () => {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
        urls.push({ url: chrome.runtime.getURL('engine/stockfish-loader.js'), timeout: 9000 });
    } catch (e) {}
  };
  const addBundledSf19 = () => {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
        urls.push({ url: chrome.runtime.getURL('engine/sf19-lite.js'), timeout: 9000, tier: 'sf19' });
    } catch (e) {}
  };
  if (beastModeEnabled || humanModeEnabled || brilliantModeEnabled) {
    // BEAST / BRILLIANT candidates (raced in parallel by initEngine, early exit):
    //  - SF19 tier: the bundled Stockfish 19 NNUE (hosted via the engine-host
    //    iframe — content scripts cannot construct extension-URL workers),
    //    plus Chess.com's SF19 *lite-single* builds (same-origin with the
    //    page, constructed directly).
    //  - Fallback tier: the bundled classical loader (hosted), then
    //    Chess.com's 19-single and 19-asm builds — these only run if every
    //    SF19 candidate failed (e.g. the host iframe is blocked by the
    //    page's frame-src CSP). A weaker engine that completes searches is
    //    infinitely better than none: with no engine at all there are no
    //    highlights and no autoplay moves, which was the bug.
    addBundledSf19();
    const origin = (typeof location !== 'undefined' && location.origin) || '';
    const sf = origin + '/r2/assets-chess-engine/Stockfish/';
    urls.push({ url: sf + 'stockfish-19-lite-single-d82b9d9.js', timeout: 7000, tier: 'sf19' });
    urls.push({ url: sf + 'stockfish-18-lite-single-a7c6773.js', timeout: 7000, tier: 'sf19' });
    addBundledLoader();
    urls.push({ url: sf + 'stockfish-19-single-39d1a77.js', timeout: 7000 });
    urls.push({ url: sf + 'stockfish-19-asm-4e998e9.js', timeout: 9000 });
    urls.push({ url: origin + '/bundles/app/js/vendor/jschessengine/stockfish.asm.1abfa10c.js', timeout: 5000 });
    return urls;
  }
  addBundledLoader();
  // Absolute URLs: a bare path resolves against the page in most contexts,
  // but be explicit so it works regardless of initiator base.
  const origin = (typeof location !== 'undefined' && location.origin) || '';
  const sf = origin + '/r2/assets-chess-engine/Stockfish/';
  urls.push({ url: sf + 'stockfish-19-lite-single-d82b9d9.js', timeout: 7000 });
  urls.push({ url: sf + 'stockfish-19-single-39d1a77.js', timeout: 7000 });
  urls.push({ url: sf + 'stockfish-19-asm-4e998e9.js', timeout: 9000 });
  urls.push({ url: sf + 'stockfish-18-lite-single-a7c6773.js', timeout: 7000 });
  urls.push({ url: origin + '/bundles/app/js/vendor/jschessengine/stockfish.asm.1abfa10c.js', timeout: 5000 });
  urls.push({ url: origin + '/bundles/app/js/vendor/jschessengine/stockfish.js', timeout: 5000 });
  return urls;
}

function sendEngineOptions(w) {
  // Maximum Elo / full strength, always. Options are sent ONCE per worker per
  // mode: re-sending `Hash` on every move makes Stockfish reallocate/clear
  // the transposition table each search (with Beast's large hash that is a
  // long, silent stall — exactly the "stuck at analyzing" symptom).
  const key = humanModeEnabled ? 'human' : beastModeEnabled ? 'beast' : 'normal';
  if (w && w.__ccOptKey === key) { w.postMessage('isready'); return; }
  if (w) { try { w.__ccOptKey = key; } catch (e) {} }
  //  - UCI_LimitStrength false  => engine ignores any Elo cap entirely
  //  - UCI_Elo at the top of the range (engines clamp to their own max)
  //  - Skill Level 20           => no skill weakening either
  // Larger hash = deeper searches before collisions (Beast mode gets 256 MB;
  // more than enough for a 5-second search and safely within Wasm memory);
  // 1 thread keeps it deterministic and avoids thread-pool fragility.
  w.postMessage('setoption name UCI_LimitStrength value false');
  w.postMessage('setoption name UCI_Elo value 3500');
  w.postMessage('setoption name Skill Level value 20');
  w.postMessage('setoption name Hash value ' + ((beastModeEnabled || brilliantModeEnabled) ? 256 : 128));
  w.postMessage('setoption name Threads value 1');
  // Human Mode uses a wider MultiPV list so the picker can choose between
  // several human-plausible alternatives and mild errors instead of being
  // forced into the only (often catastrophic) non-best line.
  w.postMessage('setoption name MultiPV value ' + (brilliantModeEnabled ? 10 : humanModeEnabled ? 10 : 6));
  w.postMessage('isready');
}

// ---- Bundled-engine hosting (why Beast mode could never start) -------------
// A content script CANNOT construct a Worker from a chrome-extension:// URL:
// the document behind a content script is the web page, so the worker would
// be cross-origin and Chrome throws ("cannot be accessed from origin") —
// web_accessible_resources does not lift this. Every bundled engine hence
// failed instantly in the real browser (Node/vm tests can't see this), which
// is why Beast mode never produced a search, a highlight, or an autoplay
// move, while Fast mode survived on Chess.com's own same-origin workers.
// Fix: embed engine-host.html (a normal extension page) in a hidden iframe;
// THERE the origin is chrome-extension://, bundled workers are same-origin
// and legal, and UCI lines are relayed over postMessage. Chess.com https://
// workers are same-origin with the page and are still constructed directly.
const engineHost = {
  iframe: null, ready: false, readyWaiters: [],
  workers: new Map(), nextId: 1, listenerInstalled: false,
};

function ensureEngineHost() {
  if (engineHost.ready) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return; settled = true;
      engineHost.readyWaiters = engineHost.readyWaiters.filter(w => w !== done);
      resolve(ok);
    };
    engineHost.readyWaiters.push(done);
    if (!engineHost.iframe) {
      try {
        const f = document.createElement('iframe');
        f.style.display = 'none';
        f.setAttribute('aria-hidden', 'true');
        f.src = chrome.runtime.getURL('engine-host.html');
        (document.documentElement || document.body).appendChild(f);
        engineHost.iframe = f;
      } catch (e) { done(false); return; }
    }
    setTimeout(() => done(false), 8000); // frame-src/CSP blocked → fail soft
  });
}

function installEngineHostListener() {
  if (engineHost.listenerInstalled) return;
  engineHost.listenerInstalled = true;
  window.addEventListener('message', (e) => {
    const f = engineHost.iframe;
    if (!f || e.source !== f.contentWindow) return;
    const d = e.data;
    if (!d || d.__ccEngineHost !== 1) return;
    if (d.action === 'ready') {
      engineHost.ready = true;
      engineHost.readyWaiters.splice(0).forEach(w => { try { w(true); } catch (err) {} });
      return;
    }
    const rec = engineHost.workers.get(d.id);
    if (!rec) return;
    if (d.action === 'created') {
      rec.created = true;
      rec.queue.splice(0).forEach(m => hostSend(d.id, m));
    } else if (d.action === 'msg') {
      if (rec.worker.onmessage) {
        try { rec.worker.onmessage({ data: d.data }); }
        catch (err) { console.warn('[ChessCheat] engine message handler error', err); }
      }
    } else if (d.action === 'error') {
      if (rec.worker.onerror) {
        try { rec.worker.onerror({ message: d.message }); } catch (err) {}
      }
    }
  });
}

function hostPost(msg) {
  const f = engineHost.iframe;
  if (f && f.contentWindow) f.contentWindow.postMessage(Object.assign({ __ccEngineHost: 1 }, msg), '*');
}
function hostSend(id, data) { hostPost({ action: 'send', id, data: String(data) }); }

function createHostedWorker(url) {
  installEngineHostListener();
  const id = engineHost.nextId++;
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage(data) {
      const rec = engineHost.workers.get(id);
      if (!rec || rec.dead) return;
      if (!rec.created) { rec.queue.push(String(data)); return; }
      hostSend(id, data);
    },
    terminate() {
      const rec = engineHost.workers.get(id);
      if (rec) rec.dead = true;
      engineHost.workers.delete(id);
      hostPost({ action: 'terminate', id });
    },
  };
  engineHost.workers.set(id, { worker, created: false, dead: false, queue: [] });
  ensureEngineHost().then(ok => {
    const rec = engineHost.workers.get(id);
    if (!rec || rec.dead) return;
    if (!ok) {
      rec.dead = true;
      if (worker.onerror) { try { worker.onerror({ message: 'engine host page failed to load' }); } catch (e) {} }
      return;
    }
    hostPost({ action: 'create', id, url });
  });
  return worker;
}

function createEngineWorker(url) {
  if (typeof url === 'string' && url.indexOf('chrome-extension://') === 0)
    return createHostedWorker(url);
  return new Worker(url);
}

// Try one worker URL with a UCI handshake. Resolves {worker,url} on the
// first sign the engine is alive — 'uciok' is enough (options are then sent
// fire-and-forget; waiting for 'readyok' as well was one way a perfectly
// good worker got rejected). Fails fast on worker/script errors and on the
// bundled loader's 'engineerror' report. Resolves null otherwise.
function tryEngineCandidate(url, timeoutMs) {
  return new Promise((resolve) => {
    let w;
    try { w = createEngineWorker(url); } catch (e) {
      S.engineLastError = 'Worker construct failed for ' + url + ': ' + (e && e.message);
      resolve(null); return;
    }
    let done = false;
    const finish = (ok, why) => {
      if (done) return; done = true;
      clearTimeout(timer);
      if (!ok) {
        S.engineLastError = (why || 'timeout') + ' (' + url + ')';
        try { w.terminate(); } catch (e) {}
        resolve(null);
      } else resolve({ worker: w, url });
    };
    const timer = setTimeout(() => finish(false, 'handshake timeout after ' + timeoutMs + 'ms'), timeoutMs);
    w.onerror = (event) => finish(false, 'worker error: ' + ((event && event.message) || url));
    w.onmessage = (event) => {
      const data = String(event.data || '');
      if (data.startsWith('engineerror')) {
        finish(false, data.slice(0, 160));
      } else if (data.startsWith('uciok')) {
        sendEngineOptions(w); // includes isready; readyok arrives async, ignored
        finish(true);
      } else if (data.startsWith('readyok')) {
        finish(true);
      }
    };
    w.postMessage('uci');
  });
}

async function initEngine() {
  if (engine) { try { engine.terminate(); } catch (e) {} engine = null; }
  // A brand-new worker has no pending 'stop' reply and no search in flight.
  S.searching = false;
  S.stopRequested = false;
  S.pendingAnalysis = false;
  S.fastStopped = false;
  clearTimeout(S.startTimer);
  S.startTimer = null;
  clearTimeout(S.stopWatchdog);
  clearTimeout(S.aliveWatchdog);
  clearTimeout(S.searchWatchdog);
  const candidates = engineCandidateUrls();

  // Race candidates IN PARALLEL with early exit (both modes): the first
  // worker to answer the UCI handshake wins immediately and the rest are
  // abandoned. Beast previously loaded candidates SEQUENTIALLY to prefer
  // the bundled SF19 — but a candidate that hangs instead of erroring
  // burned its full timeout (up to 12s) before the next was even tried,
  // and every watchdog reload repeated the whole chain. With Beast
  // searches routinely interrupted by opponent moves, those reloads are
  // frequent; the parallel race bounds engine start to ~1s in practice
  // (candidates are local) and degrades gracefully. Beast races its
  // SF19-tier candidates first so the smaller classical loader cannot win
  // on handshake speed and silently downgrade Beast mode; the classical
  // loader is only tried if every SF19 candidate fails.
  const raceCandidates = (list) => new Promise((resolve) => {
    let pending = list.length;
    let found = null;
    if (!pending) { resolve(null); return; }
    list.forEach((c) => {
      tryEngineCandidate(c.url, c.timeout).then(hit => {
        if (!hit) console.warn('[ChessCheat] Engine candidate failed:', c.url, '|', S.engineLastError || '');
        if (found) { if (hit) { try { hit.worker.terminate(); } catch (e) {} } return; }
        if (hit) { found = { hit, url: c.url }; resolve(found); return; }
        if (--pending === 0) resolve(null);
      });
    });
  });
  let engineReady = null;
  if (beastModeEnabled || humanModeEnabled || brilliantModeEnabled) {
    engineReady = await raceCandidates(candidates.filter(c => c.tier === 'sf19'));
    if (!engineReady) engineReady = await raceCandidates(candidates.filter(c => c.tier !== 'sf19'));
  } else {
    engineReady = await raceCandidates(candidates);
  }
  if (engineReady) {
    engine = engineReady.hit.worker;
    engine.onmessage = handleEngineMessage;
    console.log('[ChessCheat] Engine ready:', engineReady.url);
    if (beastModeEnabled) console.log('[ChessCheat] Beast mode engine loaded (Stockfish 19 NNUE preferred)');
    return true;
  }

  // 2) Last-resort fallback: the ORIGINAL loading behaviour — construct
  //    Chess.com's worker and just use it (no handshake required). This is
  //    what the extension did before the bundled engine existed, so if any
  //    candidate URL loads at all, analysis works exactly as it used to.
  for (const cand of candidates) {
    if (!/chess\.com|jschessengine|\/bundles\/|\/r2\/assets-chess-engine\//.test(cand.url)) continue;
    try {
      const w = createEngineWorker(cand.url);
      engine = w;
      engine.onmessage = handleEngineMessage;
      w.postMessage('uci');
      sendEngineOptions(w);
      console.warn('[ChessCheat] Engine handshake failed everywhere; using plain worker fallback:', cand.url);
      return true;
    } catch (e) {
      S.engineLastError = 'fallback construct failed for ' + cand.url + ': ' + (e && e.message);
    }
  }

  console.error('[ChessCheat] No Stockfish worker could be started. Last error:', S.engineLastError || '(none)');
  return false;
}

// Ask for analysis of the current position. The SF19 engine is ASYNCIFY-based:
// it CRASHES (wasm 'unreachable') if `position`/`isready` is sent while a
// search is still running — OR in the same instant its bestmove is emitted,
// before its async state machine has unwound. So:
//  1. while a search is in flight we only send `stop`, remember that a new
//     search is pending, and start it once the engine has actually stopped;
//  2. every search start is deferred by one short macrotask (SCHEDULE_MS), so
//     the engine is always completely idle before it receives the command
//     burst. This is what keeps Beast mode alive move after move — without it
//     the first search of a position worked and every later one killed the
//     worker, so the bot never got a move to play.
const ENGINE_SCHEDULE_MS = 80;

// True when the engine result currently in flight was computed for a position
// (or side to move) that is no longer on the board. Board-only FENs do not
// include the turn, so both are needed.
function searchIsStale() {
  if (!S.searchFenPart) return false;
  return S.searchFenPart !== S.fenPart || S.searchSide !== S.sideToMove;
}

// Abort the search currently in flight (if any); its `bestmove` reply is then
// swallowed instead of graded. Called the moment the board changes: an SF19
// movetime search can keep running for seconds (5s in Beast mode), and left
// alone it holds the single engine worker hostage until it finishes on its own
// — so the bot's own search could not even start until then. That was the
// Beast-mode "autoplay replies far too late / never plays" bug; Fast mode's
// 0.7s budget hid it. Never send a new position while the engine is still
// searching: wait for the stop's bestmove first.
function abortSearch() {
  if (!S.searching || S.stopRequested) return;
  S.pendingAnalysis = true; // discard the bestmove this stop produces
  S.stopRequested = true;
  try { engine.postMessage('stop'); } catch (e) {}
  // If the stop is somehow ignored (or the worker died), recover quickly
  // instead of sitting on "Analyzing…" for the full search watchdog.
  clearTimeout(S.stopWatchdog);
  S.stopWatchdog = setTimeout(async () => {
    if (!S.searching || !S.stopRequested) return;
    console.warn('[ChessCheat] Engine ignored stop — reloading engine');
    S.searching = false; S.stopRequested = false; S.pendingAnalysis = false;
    clearTimeout(S.searchWatchdog);
    const ok = await initEngine();
    if (ok && hackRunning && S.fenPart) requestAnalysis();
  }, 2500);
}

function requestAnalysis() {
  if (!engine || !S.fenPart) return;
  if (S.searching) {
    abortSearch();
    return; // never send position/go here — wait for bestmove
  }
  scheduleSearch();
}

function scheduleSearch() {
  if (S.startTimer) return; // one pending start is enough; it reads the latest FEN
  S.startTimer = setTimeout(() => {
    S.startTimer = null;
    if (!engine || !S.fenPart) return;
    if (S.searching) { S.pendingAnalysis = true; return; }
    startSearch();
  }, ENGINE_SCHEDULE_MS);
}

function startSearch() {
  if (!engine || !S.fenPart) return;
  S.seq++;
  const mySeq = S.seq;
  // Real castling rights + en-passant square (never "- -"): with "- -" the
  // engine cannot generate e1g1/e1c1/e8g8/e8c8, so it shuffles the king
  // instead of castling, and it cannot see en-passant captures.
  const fenExtras = resolveFenExtras({
    board: S.board, fenPart: S.fenPart, side: S.sideToMove,
    lost: S.castleLost, lastEp: S.epSquare, pageFen: readPageFullFen(),
  });
  const fen = engineFen(S.fenPart, S.sideToMove, { castling: fenExtras.castling, ep: fenExtras.ep });
  S.searching = true;
  S.searchFenPart = S.fenPart;
  S.searchSide = S.sideToMove;
  S.stopRequested = false;
  S.pendingAnalysis = false;
  S.fastStopped = false;
  clearTimeout(S.stopWatchdog);
  S.livePv = []; S.liveScore = null; S.liveDepth = 0; S.liveLines = {};
  const depthLive = document.getElementById('cc-live-depth');
  if (depthLive) depthLive.textContent = '';
  // If this search is for OUR turn, the headline should say Analyzing (it may
  // still show "Waiting…" left over from an opponent-turn transient).
  const bestElStart = document.getElementById('cc-best-move');
  if (bestElStart && isYourTurn() && (S.mode === 'game' || S.turnConfirmed)) {
    bestElStart.textContent = 'Analyzing…';
    bestElStart.classList.add('calculating'); bestElStart.classList.remove('ready');
  }
  // Max strength is re-issued per search, but Hash is only re-sent when the
  // worker/mode changes (see sendEngineOptions) — reallocating a large hash
  // table on every move is a silent multi-second stall.
  sendEngineOptions(engine);
  engine.postMessage('position fen ' + fen);
  const searchClocks = (humanModeEnabled || brilliantModeEnabled) ? readClocks() : null;
  // Human Mode opening moves (observed move history, first 16 plies) use a
  // shorter verification search — a real player plays the opening from memory
  // and the bot's first moves must not wait a full second of engine time on
  // top of the human think beat.
  const humanOpening = humanModeEnabled &&
    !!(S.historyFromStart && S.uciHistory && S.uciHistory.length <= 16);
  const goCmd = buildGoCommand({ fast: fastModeEnabled, beast: beastModeEnabled,
    human: humanModeEnabled, brilliant: brilliantModeEnabled,
    mode: S.mode, autoplay: autoplayEnabled, depth: effectiveDepth(),
    myTimeMs: searchClocks ? searchClocks.mineMs : null, opening: humanOpening });
  engine.postMessage(goCmd);
  console.log('[ChessCheat] Analyzing', fen, '|', goCmd);

  // Stall watchdog: a crashed/hung worker would otherwise leave the panel on
  // "Analyzing…" forever (Beast mode's longer budget makes that fail-loudly
  // window bigger). If no bestmove arrives, reload the engine and retry once
  // per position; if it still fails, show the error instead of hanging.
  clearTimeout(S.aliveWatchdog);
  S.aliveWatchdog = setTimeout(async () => {
    if (!S.searching || S.seq !== mySeq) return;
    if (S.liveDepth > 0) return; // engine is clearly alive and searching
    // A healthy Stockfish emits its first info line within milliseconds of
    // `go`. Silence means the worker died on the command burst — reload now
    // rather than waiting the full 20s search watchdog.
    console.warn('[ChessCheat] Engine silent after start — reloading engine');
    S.searching = false;
    S.stopRequested = false;
    S.pendingAnalysis = false;
    clearTimeout(S.searchWatchdog);
    const ok = await initEngine();
    if (ok && hackRunning && S.fenPart) requestAnalysis();
    // Beast's budget is 5s and its first info line can be delayed by NNUE
    // init / Wasm compile on a slower machine — the margin must exceed the
    // movetime, or the watchdog reloads the engine mid-search (the reload
    // then re-triggers the same slow start: a reload loop where no search
    // ever completes and autoplay never fires).
  }, beastModeEnabled ? 9000 : 5000);

  clearTimeout(S.searchWatchdog);
  S.searchWatchdog = setTimeout(async () => {
    if (!S.searching || S.seq !== mySeq) return;
    console.warn('[ChessCheat] Engine produced no bestmove in time — reloading engine');
    S.searching = false;
    S.stopRequested = false;
    S.pendingAnalysis = false;
    if (S.stallCount >= 2) {
      S.stallCount = 0;
      const bestEl = document.getElementById('cc-best-move');
      if (bestEl) { bestEl.textContent = 'Engine stalled — press Stop, then Start.'; bestEl.classList.remove('calculating'); }
      return;
    }
    S.stallCount++;
    const ok = await initEngine();
    if (ok && hackRunning && S.fenPart) requestAnalysis();
  }, beastModeEnabled ? 20000 : 10000);
}

function finishAnalysis(bestMove) {
  clearTimeout(S.searchWatchdog);
  clearTimeout(S.aliveWatchdog);
  S.stallCount = 0;
  const prevScoreWhite = S.lastAnalysis ? S.lastAnalysis.scoreWhite : null;
  const scoreWhite = S.liveScore;
  const engineBestMove = bestMove;
  let humanPick = null;
  let pickedScoreWhite = scoreWhite;
  // MultiPV candidate lines from this search, best-first. Stored on the
  // analysis so the NEXT move can be graded same-search (best-vs-played from
  // one search — the open-source/Lichess-style method, and far more stable
  // than comparing two independent searches' evals).
  const candLinesAll = (S.liveLines ? Object.values(S.liveLines)
    .filter(l => l && l.pv && l.pv.length)
    .map(l => ({ uci: l.pv[0], scoreWhite: l.scoreWhite, pv: l.pv })) : []);
  if (candLinesAll.length && !candLinesAll.some(c => c.uci === bestMove))
    candLinesAll.push({ uci: bestMove, scoreWhite, pv: S.livePv && S.livePv.length ? S.livePv : [bestMove] });
  candLinesAll.sort((a, b) => {
    const x = scoreForColor(a.scoreWhite, S.sideToMove) || 0;
    const y = scoreForColor(b.scoreWhite, S.sideToMove) || 0;
    return y - x;
  });
  if (humanModeEnabled && S.liveLines && isYourTurn()) {
    // Sample like a human of the chosen Elo from the MultiPV candidates in
    // EVERY mode (games, puzzles, Puzzle Rush) — see humanPickMove. The engine
    // still searched at full strength; the pick (and therefore the explained/
    // played move) is the human one.
    const candLines = candLinesAll;
    if (candLines.length > 1) {
      const cpOf = (c) => { const v = scoreForColor(c.scoreWhite, S.sideToMove); return v == null ? null : v * 100; };
      const cps = candLines.map(cpOf).filter(v => v != null);
      const bestCpHere = cps.length ? Math.max(...cps) : 0;
      const complexity = cps.length
        ? Math.min(1, Math.max(0, (cps.filter(cp => Math.abs(bestCpHere - cp) <= 50).length - 1) / 5))
        : 0.5;
      // Time trouble makes humans a little sloppier. v6.3.3: the old
      // thresholds (<20s -> 1, <60s -> 0.6, <180s -> 0.3) kept a whole 1-minute
      // game at pressure 0.6-1.0 and made Human mode look random. Pressure now
      // only turns on in a genuine scramble (<40s -> 0.2, <20s -> 0.45,
      // <10s -> 0.8) and is applied with gentle multipliers in humanPickMove.
      const clocksPick = readClocks();
      let timePressure = 0;
      if (clocksPick.mineMs != null) {
        if (clocksPick.mineMs < 10000) timePressure = 0.8;
        else if (clocksPick.mineMs < 20000) timePressure = 0.45;
        else if (clocksPick.mineMs < 40000) timePressure = 0.2;
      }
      // Opening variety, natural-move priors and momentum all need the
      // observed move history and material balance (only trusted from move 1).
      const previousOwn = (S.historyFromStart && S.uciHistory && S.uciHistory.length >= 2)
        ? S.uciHistory[S.uciHistory.length - 2] : null;
      const bookW = (S.historyFromStart && S.uciHistory)
        ? humanBookWeights(S.uciHistory, humanElo, S.humanStyle) : null;
      const materialDiff = S.board
        ? materialFor(S.board, S.sideToMove) - materialFor(S.board, oppColor(S.sideToMove)) : null;
      const moveNumber = S.historyFromStart ? Math.floor((S.uciHistory || []).length / 2) + 1 : null;
      const nonPawnPick = S.board ? boardNonPawnMaterial(S.board) : null;
      // Phase error multipliers only when the phase is known: from the move
      // counter, or endgame from material. Mid-game attach stays neutral.
      let pickPhase;
      if (moveNumber != null) {
        pickPhase = moveNumber <= 10 ? 'opening'
          : (moveNumber > 30 || (nonPawnPick != null && nonPawnPick <= 20)) ? 'endgame' : 'middlegame';
      } else if (nonPawnPick != null && nonPawnPick <= 20) {
        pickPhase = 'endgame';
      }
      humanPick = humanPickMove({
        boardBefore: S.board, side: S.sideToMove, candidates: candLines,
        elo: humanElo, complexity, timePressure, tilt: S.humanTilt || 0,
        style: S.humanStyle,
        bookMoves: bookW ? Object.keys(bookW) : null,
        bookWeights: bookW,
        history: (S.historyFromStart && S.uciHistory) ? S.uciHistory : null,
        moveNumber,
        phase: pickPhase,
        plan: S.humanPlan || null,
        materialDiff,
        lastOppTo: S.oppLast && S.oppLast.uci ? S.oppLast.uci.slice(2, 4) : null,
        lastOwnFrom: previousOwn ? previousOwn.slice(0, 2) : null,
        lastOwnTo: previousOwn ? previousOwn.slice(2, 4) : null,
        castleLost: S.castleLost || '',
        epSquare: S.epSquare || '-',
      });
      if (humanPick && humanPick.uci) {
        bestMove = humanPick.uci;
        if (humanPick.plan) S.humanPlan = humanPick.plan;
        const line = candLines.find(c => c.uci === bestMove);
        if (line) { pickedScoreWhite = line.scoreWhite || scoreWhite; S.livePv = line.pv; }
        // Off-candidate slip or repertoire move: the engine's PV belongs to a
        // different move, so do not show its predicted reply or claim its eval
        // as the evaluation "after" this move.
        else { pickedScoreWhite = null; S.livePv = [bestMove]; }
      }
    }
  } else if (brilliantModeEnabled && S.mode === 'game' && S.liveLines &&
             isYourTurn() && candLinesAll.length > 1) {
    // Brilliant mode: from the SAME deep MultiPV search, choose a sound piece
    // sacrifice that satisfies the published Brilliant criteria, keeps/improves
    // the evaluation and has the most forcing attacking continuation. No
    // random or unsound sacrifices: if none qualifies, take the best attack.
    const bp = brilliantPickMove({
      boardBefore: S.board, side: S.sideToMove, candidates: candLinesAll,
      beforeScoreWhite: prevScoreWhite, rating: 1000, epTolerance: 0.05,
    });
    if (bp && bp.uci) {
      bestMove = bp.uci;
      pickedScoreWhite = bp.scoreWhite || scoreWhite;
      S.livePv = (bp.pv && bp.pv.length) ? bp.pv : [bestMove];
      console.log('[ChessCheat] Brilliant mode:', bestMove,
        '| brilliant', bp.brilliant, '| sacrifice', bp.sacrifice,
        '| attack', bp.attack.toFixed(2), '| epLoss', bp.epLoss.toFixed(3),
        '| grade', bp.badge ? bp.badge.label : '?',
        '| engine best was', engineBestMove);
    }
  }
  S.analysis = {
    fenPart: S.fenPart, sideToMove: S.sideToMove, bestMove,
    engineBestMove, humanPick: humanPick ? { collapsed: !!humanPick.collapsed, kind: humanPick.kind, lossCp: humanPick.lossCp, epLoss: humanPick.epLoss, slipClass: humanPick.slipClass || null, plan: humanPick.plan ? humanPick.plan.kind : null } : null,
    pv: (S.livePv && S.livePv.length ? S.livePv : [bestMove]),
    scoreWhite, depth: S.liveDepth || effectiveDepth(),
    candidates: candLinesAll.map(c => ({ uci: c.uci, scoreWhite: c.scoreWhite, pv: c.pv })),
  };
  const boardBefore = S.board;
  const yourTurn = isYourTurn();

  // --- main move explanation ("why we/they should play this") ---
  const main = explainMove({
    boardBefore, uci: bestMove, pv: S.analysis.pv,
    scoreWhiteBefore: pickedScoreWhite, scoreWhiteAfter: pickedScoreWhite,
    mover: S.sideToMove, depth: effectiveDepth(),
  });
  const bestEl = document.getElementById('cc-best-move');
  // Headline shows OUR move only. If it is the opponent's turn (or a puzzle
  // turn is not yet proven), the engine result for the side to move is not
  // presented as our suggestion: no headline move, no highlights (guarded in
  // applyHighlights/renderHighlightBoxes too). The predicted-reply card below
  // still shows YOUR next move from the engine line.
  const mainTurn = yourTurn && (S.mode === 'game' || S.turnConfirmed);
  if (brilliantModeEnabled && S.mode === 'game' && mainTurn) {
    const sacAmt = moveSacrificesMaterial(boardBefore, bestMove, (S.analysis.pv || []).slice(1));
    if (sacAmt >= 2) {
      main.points.unshift('Attacking sacrifice: gives up ' + sacAmt +
        ' pawns of material for a forcing initiative — the engine line keeps or improves the position.');
    } else if (main.points.length) {
      main.points.push('No sound sacrifice is available here, so this keeps the strongest attacking line.');
    }
  }
  if (bestEl) {
    if (mainTurn) {
      bestEl.textContent = bestMove.slice(0, 2) + ' → ' + bestMove.slice(2, 4) + (bestMove[4] ? '=' + bestMove[4].toUpperCase() : '');
      bestEl.classList.remove('calculating'); bestEl.classList.add('ready');
    } else {
      bestEl.textContent = S.mode === 'game' ? 'Waiting for opponent…' : 'Waiting for bot…';
      bestEl.classList.add('calculating'); bestEl.classList.remove('ready');
    }
  }
  setWhy('cc-why-main', mainTurn ? main.points : []);

  // --- predicted opponent reply (PV[1]) explained too ---
  const replyCard = document.getElementById('cc-reply-card');
  if (replyCard && S.analysis.pv.length > 1) {
    const replyUci = S.analysis.pv[1];
    const boardAfterBest = applyUci(boardBefore, bestMove);
    const reply = explainMove({
      boardBefore: boardAfterBest, uci: replyUci, pv: S.analysis.pv.slice(1),
      // No post-reply eval exists yet; explain from the tactics + engine line only,
      // rather than re-labelling the pre-move eval as the eval "after" this move.
      scoreWhiteBefore: null, scoreWhiteAfter: null,
      mover: oppColor(S.sideToMove), depth: effectiveDepth(),
    });
    document.getElementById('cc-reply-title').textContent = yourTurn
      ? 'Opponent should reply — and why'
      : 'Your predicted reply — and why';
    document.getElementById('cc-reply-move').textContent =
      replyUci.slice(0, 2) + ' → ' + replyUci.slice(2, 4);
    setWhy('cc-why-reply', reply.points);
    replyCard.style.display = 'block';
  } else if (replyCard) replyCard.style.display = 'none';

  // --- opponent's last move: now we know the resulting eval, judge it ---
  // Only judge against THIS analysis if it is the position right after their
  // move — if we already replied, this eval is two plies later and judging
  // against it would blame/credit them for our move too.
  if (S.oppLast && !S.oppLast.judged && S.analysis.fenPart === S.oppLast.resultFenPart) {
    const judged = explainMove({
      boardBefore: S.oppLast.boardBefore, uci: S.oppLast.uci, pv: [S.oppLast.uci],
      scoreWhiteBefore: S.oppLast.beforeScore, scoreWhiteAfter: scoreWhite,
      // bestMove here is our best reply to their move: the "punish" explanation
      followUpUci: bestMove,
      mover: S.oppLast.mover, depth: effectiveDepth(),
    });
    S.oppLast.points = judged.points;
    S.oppLast.quality = judged.quality;
    S.oppLast.judged = true;
    renderOppLast();
  }

  gradeLastPlayedMove();
  // Keep the eval bar in sync with the move we are actually showing/playing
  // (same search, same score used for badge grading).
  if (pickedScoreWhite || scoreWhite) updateEvalBar(pickedScoreWhite || scoreWhite);
  applyHighlights(bestMove);
  S.lastAnalysis = S.analysis;
  console.log('[ChessCheat] Analysis done:', bestMove, '| your turn:', yourTurn,
    '| autoplay:', autoplayEnabled, '| beast:', beastModeEnabled,
    humanModeEnabled ? '| human ~' + humanElo + (engineBestMove !== bestMove ? ' (engine best was ' + engineBestMove + ')' : '') : '');
  maybeAutoplay();
}

function renderOppLast() {
  const card = document.getElementById('cc-opp-last-card');
  if (!card || !S.oppLast) return;
  document.getElementById('cc-opp-last-move').textContent = S.oppLast.label;
  const q = document.getElementById('cc-opp-last-quality');
  q.textContent = S.oppLast.quality || '';
  q.className = 'cc-quality' +
    ((S.oppLast.quality || '').includes('Blunder') || (S.oppLast.quality || '').includes('Mistake') ? ' bad' :
     (S.oppLast.quality || '').includes('Inaccuracy') ? ' mid' : '');
  q.style.display = S.oppLast.quality ? 'inline-block' : 'none';
  setWhy('cc-why-opp-last', S.oppLast.points);
  card.style.display = 'block';
  // The panel body scrolls internally — bring the opponent card into view so
  // the explanation is actually seen, not hidden below the fold.
  try {
    const body = card.closest('.cc-body');
    if (body) body.scrollTop = Math.max(0, card.offsetTop - body.offsetTop - 8);
  } catch (e) {}
}

/* ==================== HUMAN AUTO RESIGN / DRAW OFFER ==================== */
// Behavioral Clone endgame habits (see humanResignDrawDecision): real players
// of each band resign lost games and offer draws when the position is equal or
// their clock is low. These helpers locate and click Chess.com's own Draw /
// Resign controls (never our panel, nav, or game-over modals) and follow up
// on the site's confirmation dialog when one appears.
function humanActionButtonVisible(el) {
  if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
  if (el.closest && (el.closest('#cc-panel') || el.closest('nav, header, footer') ||
      el.closest('[hidden], [aria-hidden="true"]'))) return false;
  const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  if (!r || !r.width || !r.height) return false;
  // Off-canvas sidebars/menus still have a size — require overlap with the viewport.
  const vw = window.innerWidth || 0, vh = window.innerHeight || 0;
  if (vw && vh && (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh)) return false;
  try {
    const cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' ||
        cs.pointerEvents === 'none' || parseFloat(cs.opacity) === 0)) return false;
  } catch (e) {}
  return true;
}
function resetHumanAutoEndState() {
  S.humanDrawPending = false; S.humanDeclinedDraw = false; S.humanResignDrawAt = 0; S.humanAutoEnded = false;
  S.humanEndKey = ''; S.humanEndAction = null; S.humanConfirmKind = null; S.humanConfirmAt = 0;
}
function clickDomElement(el) {
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  firePointer('pointerdown', cx, cy, el);
  firePointer('mousedown', cx, cy, el);
  firePointer('pointerup', cx, cy, el);
  firePointer('mouseup', cx, cy, el);
  el.dispatchEvent(new MouseEvent('click', {
    bubbles: true, composed: true, cancelable: true, view: window,
    clientX: cx, clientY: cy, button: 0,
  }));
}
function clickHumanGameAction(kind) {
  const want = kind === 'resign' ? 'resign' : 'draw';
  const els = Array.from(document.querySelectorAll(
    'button, [role="button"], [data-cy="draw-button"], [data-cy="resign-button"], ' +
    '[class*="draw-button"], [class*="resign-button"]'));
  let best = null, bestScore = 0;
  for (const el of els) {
    if (!humanActionButtonVisible(el)) continue;
    if (el.closest && el.closest('[class*="game-over"], [class*="modal"], [role="dialog"]')) continue;
    const cy = String(el.getAttribute('data-cy') || '');
    const cls = String(el.className || '');
    const aria = String(el.getAttribute('aria-label') || '');
    const title = String(el.getAttribute('title') || '');
    const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt.length > 32) continue;
    const label = [aria, title, txt].join(' ');
    const isResign = /resign/i.test(label) || /resign/i.test(cy) || /resign-button/i.test(cls);
    const isDraw = /draw/i.test(label) || /draw/i.test(cy) || /draw-button/i.test(cls);
    if (want === 'resign') {
      if (!isResign) continue;
    } else {
      if (!isDraw || isResign) continue;
      if (/(takeback|undo|rematch|new game|resign)/i.test(label)) continue;
    }
    let score = 1;
    if (new RegExp('^' + want + '(-button)?$', 'i').test(cy)) score = 6;
    if (new RegExp(want + '-button', 'i').test(cls)) score = 5.5;
    if (new RegExp('^\\s*' + want + '\\s*$', 'i').test(aria)) score = 5;
    if (new RegExp('^\\s*' + want + '\\s*$', 'i').test(txt)) score = 4.5;
    if (el.tagName === 'BUTTON') score += 0.5;
    if (score > bestScore) { best = el; bestScore = score; }
  }
  if (!best) return false;
  clickDomElement(best);
  return true;
}
const HUMAN_CONFIRM_SEL = '[role="dialog"], [class*="modal"], [class*="dialog"], [class*="popover"], [class*="popup"], [class*="confirmation"]';
// v6.3.6: Chess.com's current Draw/Resign/Abort buttons are wrapped in a
// cc-confirmation-popover whose root is `cc-popover-wrapper-component_…` —
// it matches `[class*="popover"]` AND contains the trigger button label
// ("Draw"/"Resign"), so treating every matching element as an open confirm
// dialog made humanConfirmDialogOpen() permanently true on live human games
// (stalling autoplay forever) and made clickHumanConfirm() click the trigger
// instead of the confirm button. A popover trigger wrapper is NOT a dialog:
// only the popover itself (open native [popover]) or a real visible
// modal/dialog with a confirm control for the action counts.
function humanConfirmBoxIsWrapper(box) {
  try {
    if (box.matches && box.matches('[class*="popover-wrapper-component"]')) return true;
    if (box.querySelector && box.querySelector(':scope > [popover]')) return true;
  } catch (e) {}
  return false;
}
function humanConfirmBoxVisible(box) {
  if (!box || (box.closest && box.closest('#cc-panel'))) return false;
  if (humanConfirmBoxIsWrapper(box)) return false;
  if (box.closest && box.closest('nav, header, footer, [hidden], [aria-hidden="true"]')) return false;
  // Native popover: only counts while actually open (closed popovers stay in
  // the DOM with display:none / zero size).
  try {
    if (box.matches && box.matches('[popover]')) {
      let open = false;
      try { open = box.matches(':popover-open'); } catch (e) { open = false; }
      if (!open) return false;
    }
  } catch (e) {}
  const br = box.getBoundingClientRect ? box.getBoundingClientRect() : null;
  if (!br || !br.width || !br.height) return false;
  const vw = window.innerWidth || 0, vh = window.innerHeight || 0;
  if (vw && vh && (br.right <= 0 || br.bottom <= 0 || br.left >= vw || br.top >= vh)) return false;
  try {
    const cs = window.getComputedStyle ? window.getComputedStyle(box) : null;
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' ||
        cs.pointerEvents === 'none' || parseFloat(cs.opacity) === 0)) return false;
  } catch (e) {}
  return true;
}
function humanConfirmTextMatches(box, kind) {
  const txt = (box.textContent || '').replace(/\s+/g, ' ').toLowerCase();
  // The Resign button doubles as "Abort" before the site allows resigning.
  return kind === 'resign'
    ? (txt.includes('resign') || txt.includes('abort'))
    : txt.includes('draw');
}
function humanConfirmActionButton(box, kind) {
  const want = kind === 'resign' ? 'resign' : 'draw';
  for (const el of box.querySelectorAll('button, [role="button"], a, [data-cy]')) {
    if (!humanActionButtonVisible(el)) continue;
    const label = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
    if (/(cancel|^no$|close|dismiss|back)/i.test(label)) continue;
    const cy = String(el.getAttribute('data-cy') || '');
    const ok = want === 'resign'
      ? (/^(resign|abort|yes|confirm|ok|sure)\b/i.test(label) || /resign|abort/i.test(cy))
      : (/^(offer( draw)?|draw|send|yes|confirm|ok|claim)\b/i.test(label) || /draw/i.test(cy));
    if (!ok) continue;
    return el;
  }
  return null;
}
function humanConfirmDialogOpen(kind) {
  for (const box of document.querySelectorAll(HUMAN_CONFIRM_SEL)) {
    if (!humanConfirmBoxVisible(box)) continue;
    if (!humanConfirmTextMatches(box, kind)) continue;
    // Must be an actual confirmation surface with a real confirm control —
    // not a trigger wrapper, tooltip, menu or game-over modal mentioning the word.
    if (humanConfirmActionButton(box, kind)) return true;
  }
  return false;
}
// Follow-up click for Chess.com's "Resign game?" / draw confirmation modal.
function clickHumanConfirm(kind) {
  for (const box of document.querySelectorAll(HUMAN_CONFIRM_SEL)) {
    if (!humanConfirmBoxVisible(box)) continue;
    if (!humanConfirmTextMatches(box, kind)) continue;
    const btn = humanConfirmActionButton(box, kind);
    if (btn) { clickDomElement(btn); return true; }
  }
  return false;
}
function maybeHumanAutoEnd(now) {
  // Returns true while an auto resign/draw click or its confirmation dialog
  // owns this tick, so autoplay waits instead of racing the Chess.com modal.
  if (!humanModeEnabled || !autoResignDrawEnabled || !hackRunning || S.mode !== 'game') return false;
  // A pending confirmation dialog from a click we already made.
  if (S.humanConfirmKind) {
    const kind = S.humanConfirmKind;
    if (now - S.humanConfirmAt > 4000) { S.humanConfirmKind = null; return kind === 'resign'; }
    if (now - S.humanConfirmAt < 350) return true;
    if (clickHumanConfirm(kind)) {
      console.log('[ChessCheat] Human auto-' + kind + ': confirmed');
      S.humanConfirmKind = null;
      return true;
    }
    // Resign is committed once clicked — never also play a move while the site
    // processes it. For a draw, hold autoplay only while a confirm dialog is
    // still up (some clicks send the offer with no dialog at all).
    return kind === 'resign' || humanConfirmDialogOpen(kind);
  }
  if (S.playing || S.humanAutoEnded) return false;
  if (now - S.humanResignDrawAt < 2500) return false;
  if (!isYourTurn()) return false;
  if (now - S.lastChangeAt < 700) return false; // let the opponent's move settle
  const an = (S.analysis && S.analysis.fenPart === S.fenPart && S.analysis.sideToMove === S.sideToMove)
    ? S.analysis
    : (S.lastAnalysis && S.lastAnalysis.fenPart === S.fenPart &&
       S.lastAnalysis.sideToMove === S.sideToMove ? S.lastAnalysis : null);
  if (!an || !an.scoreWhite) return false;
  const evalPov = scoreForColor(an.scoreWhite, S.yourColor);
  if (evalPov == null) return false;
  const turnKey = S.fenPart + '|' + ((S.uciHistory || []).length) + '|' + (S.humanDeclinedDraw ? 'd' : 'n');
  if (S.humanEndKey !== turnKey) {
    S.humanEndKey = turnKey;
    const clocks = readClocks();
    const moveNumber = S.historyFromStart ? Math.floor((S.uciHistory || []).length / 2) + 1 : null;
    const decision = humanResignDrawDecision({
      elo: humanElo, evalPov, moveNumber, myTimeMs: clocks.mineMs,
      declinedDraw: !!S.humanDeclinedDraw,
    });
    S.humanEndAction = decision ? { action: decision.action, reason: decision.reason } : null;
    if (decision) {
      console.log('[ChessCheat] Human auto-' + decision.action + ' decision (' + decision.reason +
        ', eval ' + evalPov.toFixed(2) + ' @ ~' + humanElo + ')');
    }
  }
  const act = S.humanEndAction;
  if (!act) return false;
  if (act.action === 'draw' && S.humanDrawPending) return humanConfirmDialogOpen('draw');
  if (act.action === 'resign') {
    if (!clickHumanGameAction('resign')) return false;
    S.humanResignDrawAt = now;
    S.humanAutoEnded = true;
    S.humanConfirmKind = 'resign'; S.humanConfirmAt = now;
    S.humanEndAction = null;
    console.log('[ChessCheat] Human auto-resign: clicked Resign (' + act.reason + ')');
    return true;
  }
  if (!clickHumanGameAction('draw')) return false;
  S.humanResignDrawAt = now;
  S.humanDrawPending = true;
  S.humanDeclinedDraw = false;
  S.humanConfirmKind = 'draw'; S.humanConfirmAt = now;
  S.humanEndAction = null;
  console.log('[ChessCheat] Human auto-draw: clicked Draw (' + act.reason + ')');
  return true;
}

/* ============================ POLLING LOOP ============================ */
// State updates for a detected two-ply jump (our move + the opponent's instant
// premove reply, or the opponent's move + our queued premove). Shared by the
// live board handler and the settled-transient recovery in tick(). Castling
// rights, en-passant square, pace, opening history, tilt and the opponent-move
// card are all derived in move order.
function applyDoublePlyState(dp, now, baseFen) {
  const m1 = dp.first, m2 = dp.second;
  S.preAmbiguousBoard = null; // clean two-ply read: transient chain over
  S.turnConfirmed = true; S.turnSource = 'double-ply';
  S.lastMoveHighlight = m2.uci; // latest move = the second ply
  console.log('[ChessCheat] Double ply detected:', m1.uci, '+', m2.uci,
    '— side to move stays', S.sideToMove, '(' + S.mode + ')');
  // Castling rights and en-passant square are computed sequentially from the
  // exact moves, so they stay correct even for a missed ply.
  S.castleLost = mergeCastleLost(S.castleLost, dp.castleLost);
  S.epSquare = dp.epSquare;
  // Pace: process both plies in order. "us then them" ends with
  // oppTurnStartedAt = 0 (our turn now); "them then us" leaves it at `now`
  // (their turn starts again). A fast reply feeds a fast sample.
  noteOpponentPace(m1.mover, now);
  noteOpponentPace(m2.mover, now);
  // Opening-book history keeps BOTH moves; >20 plies loses book claims.
  if (S.historyFromStart) {
    S.uciHistory.push(m1.uci, m2.uci);
    if (S.uciHistory.length > 20) { S.uciHistory = []; S.historyFromStart = false; }
  }
  // A two-ply jump that includes an opponent move declines a pending draw.
  if (m1.mover !== S.yourColor || m2.mover !== S.yourColor) {
    if (S.humanDrawPending) { S.humanDrawPending = false; S.humanDeclinedDraw = true; }
  }
  // Human Mode form: only grade OUR move, and only when it was the first ply —
  // the engine's last completed analysis (of the pre-jump clean position) is
  // exactly the position we chose it from.
  if (humanModeEnabled && m1.mover === S.yourColor) {
    const prevAnalysis = (S.lastAnalysis && S.lastAnalysis.fenPart === baseFen) ? S.lastAnalysis : null;
    const hp = prevAnalysis && prevAnalysis.humanPick ? prevAnalysis.humanPick : null;
    const form = humanFormUpdate({ tilt: S.humanTilt || 0, streak: S.humanStreak || 0 },
      { played: true, kind: hp ? hp.kind : null,
        slipClass: hp ? hp.slipClass : null,
        lossCp: hp && hp.lossCp != null ? hp.lossCp : null },
      humanBandParams(humanElo));
    S.humanTilt = form.tilt; S.humanStreak = form.streak;
  }
  // Badge: two plies cannot be graded from one search of the old position;
  // the fresh analysis below judges the opponent's reply via S.oppLast.
  S.lastPlayed = null; setMoveBadge(null);
  if (m2.mover !== S.yourColor) {
    const provisional = explainMove({
      boardBefore: dp.boardAfterFirst, uci: m2.uci, pv: [m2.uci],
      scoreWhiteBefore: null, scoreWhiteAfter: null, mover: m2.mover,
      depth: effectiveDepth(),
    });
    S.oppLast = {
      uci: m2.uci, label: provisional.label, mover: m2.mover,
      boardBefore: dp.boardAfterFirst, points: provisional.points,
      quality: 'Analysing why they played it…',
      beforeScore: null, judged: false, resultFenPart: boardToFenPart(dp.boardAfterSecond),
    };
    renderOppLast();
  } else {
    S.oppLast = null;
    const card = document.getElementById('cc-opp-last-card');
    if (card) card.style.display = 'none';
  }
}
function tick() {
  const boardEl = activeBoardEl();
  if (!boardEl) return;
  const now = Date.now();

  // Safety valve: a synthetic move that somehow never resolves would leave
  // S.playing true forever, silently disabling autoplay for the rest of the
  // game (the classic "it only works after a refresh" symptom). Release it.
  if (S.playing && S.playingSince && now - S.playingSince > 30000) {
    console.warn('[ChessCheat] Autoplay lock appeared stuck — releasing it');
    S.playing = false;
    S.playingSince = 0;
    S.lastAutoplayedKey = null;
  }

  // Orientation can flip between puzzles — re-read it every tick. NOTE:
  // yourColor is (re)derived from it when a NEW position loads (below), not
  // every tick — in Puzzle Rush the URL stays the same across puzzles, so a
  // pathname/mode-change check (the old approach) never fired for puzzles
  // 2..n and the solver colour/turn went stale for the whole run.
  S.bottomColor = detectFlipped(boardEl) ? 'b' : 'w';
  S.mode = detectMode();
  updateBadges();

  const domFen = getFenString();
  // MAIN-world bridge: Chess.com's own game controller gives the exact board
  // placement, side to move, castling/en-passant fields and ply count in
  // EVERY mode (games, puzzles, Puzzle Rush, analysis). DOM scraping can miss
  // a move during an animation or show a queued premove's visual relocation;
  // the bridge FEN has neither problem. When the bridge is missing/stale
  // (unsupported browser, blocked injection, no board) we fall back to the DOM
  // board and the existing diff/echo logic below.
  const bridge = readPageBridgeState();
  const bridgeActive = !!(bridge && isValidFenPart(bridge.boardFen));
  const fenPart = bridgeActive ? bridge.boardFen : domFen;
  if (!isValidFenPart(fenPart)) return;
  // Human-mode autoplay watchdog: if analysis is not running yet (board loaded
  // late, SPA navigation into a new mode, user enabled Human before a board
  // existed), start it automatically. A manual Stop sets autoStartCancelled so
  // this never fights the user.
  if (humanModeEnabled && autoplayEnabled && !hackRunning && !autoStartCancelled && !autoStartInFlight &&
      now - (S.lastHumanAutoStartAt || 0) > 4000) {
    S.lastHumanAutoStartAt = now;
    startHumanAutoplayIfNeeded(4);
  }
  // Promotion picker open (pawn parked on the back rank): not a settled
  // position — wait for the picker click to resolve the promotion, then
  // diff clean-board → promoted-board as one move.
  if (hasBackRankPawn(fenPart) || hasBackRankPawn(domFen)) {
    // A pawn parked on the back rank means the promotion picker is open.
    // Keep trying to complete the promotion automatically instead of stalling
    // until the user clicks it manually.
    if (S.analysis && S.analysis.bestMove && S.analysis.bestMove[4]) maybeAutoplay();
    return;
  }
  // Exact number of plies played since the last tracked snapshot (null when
  // the bridge was not available for the previous snapshot).
  const bridgeJump = bridgeActive && S.bridgeHistoryLen != null
    ? bridge.historyLen - S.bridgeHistoryLen : null;

  // A premove visual echo was showing and the board came back to the clean
  // base on its own (the premove was removed/cancelled before any move):
  // stop expecting the echo so the next real change is processed normally.
  if (S.premoveVisualFen && S.premoveSent && fenPart === S.fenPart) {
    S.premoveVisualFen = '';
    S.premoveSent = null;
  }
  positionChanged: if (fenPart !== S.fenPart) {
    const newBoard = parseBoard(fenPart);
    // Premove visual echo: Chess.com draws a queued premove IMMEDIATELY —
    // while the opponent is still to move our piece is shown on the premove
    // destination. That DOM change looks like one of OUR moves, but it is
    // not a move. Treating it as real flips side/analysis onto a phantom
    // position, and when the premove is later cancelled the revert + the
    // opponent's move mis-diff (diffBoards picks the long reverted move),
    // which could leave the bot believing it is the opponent's turn forever
    // — autoplay then silently stopped ("Human mode isn't moving by itself").
    // Ignore the echo and keep the clean pre-premove state (board, side,
    // analysis, lastChangeAt) so the real result is diffed against it: a
    // single opponent move if the premove was cancelled, a clean double ply
    // (their move + our premove) if it executed.
    const pendingPremove = S.premoveSent && !S.preAmbiguousBoard &&
      S.sideToMove !== S.yourColor &&
      S.premoveSent.baseFen === S.fenPart && S.board ? S.premoveSent : null;
    if (pendingPremove && S.board &&
        isPremoveVisualBoard(S.board, newBoard, pendingPremove.uci, S.yourColor)) {
      if (S.premoveVisualFen !== fenPart) {
        S.premoveVisualFen = fenPart;
        console.log('[ChessCheat] Premove visual echo ignored:', pendingPremove.uci,
          '— waiting for the real move');
      }
      break positionChanged;
    }
    // The previous snapshot may have been an animation transient (a piece
    // mid-flight is absent from the DOM). Always diff against the last CLEAN
    // board when one is remembered, so a move — or an opponent's premove reply
    // landing during our own move's animation — is read from the real position
    // instead of the transient snapshot.
    const baseBoard = S.preAmbiguousBoard || S.board;
    const baseFen = baseBoard ? boardToFenPart(baseBoard) : '';
    const trans = baseBoard ? classifyBoardTransition(baseBoard, newBoard) : { type: 'new-position', changed: 64 };
    // While our premove is queued the site may briefly render an in-between
    // frame (piece lifted / animating). Don't anchor the state on it: keep
    // waiting for a real single or double move against the clean base. (The
    // bridge FEN is always a committed position, never a mid-animation frame.)
    if (!bridgeActive && pendingPremove && trans.type === 'ambiguous') break positionChanged;
    // Any other change is real (opponent move, opponent + our premove, new
    // game): the queued premove is resolved either way.
    S.premoveSent = null;
    S.premoveVisualFen = '';
    // Premove / very fast opponent: two plies can arrive between two polls of
    // the board. The snapshot then contains moves by BOTH colours, so a
    // single-move diff would report only the furthest move (usually ours) and
    // flip the turn to the opponent — silently stopping autoplay and analysing
    // the wrong side. findDoublePly() is an exact legal 2-ply matcher (it works
    // for capture + recapture, castling, en passant and promotion too, unlike
    // the old colour heuristic) and runs in EVERY mode: games, puzzles and
    // Puzzle Rush. Two plies bring the turn back to the same player, so the
    // side to move simply stays as it was.
    const doublePly = baseBoard
      ? findDoublePly(baseBoard, newBoard, S.sideToMove, { castleLost: S.castleLost, epSquare: S.epSquare })
      : null;
    // Any observed board change resolves a pending Human premove: it fired
    // with their move (possibly in the same double-ply snapshot), is still
    // waiting as our next turn, or was cancelled because their move made it
    // illegal. Either way the next position gets a fresh premove roll.
    if (S.premove) {
      const pm = S.premove;
      const fired = doublePly
        ? (doublePly.first.uci === pm.uci || doublePly.second.uci === pm.uci)
        : (trans.type === 'move' && trans.diff.uci === pm.uci);
      if (fired) console.log('[ChessCheat] Human premove executed:', pm.uci, '(' + pm.reason + ')');
      else console.log('[ChessCheat] Human premove not executed (cancelled or never queued):', pm.uci);
      S.premove = null;
    }
    S.premoveCheckedKey = '';
    // Authoritative ply count from the MAIN-world bridge disambiguates every
    // snapshot jump without guessing from changed squares: <0 is a new game
    // (history reset), 0 with a changed board is an inconsistent read/reset,
    // 1 is a single move, 2 a two-ply exchange (usually our premove reply),
    // >2 a multi-move jump to resync. Anything the board diff cannot attribute
    // exactly falls back to a bridge resync instead of guessing a side.
    const bridgeNewPos = bridgeActive && bridgeJump != null && bridgeJump < 0;
    const bridgeResync = bridgeActive && !bridgeNewPos && (
      bridgeJump != null
        ? (bridgeJump === 0 || bridgeJump > 2 ||
           (bridgeJump === 2 && !doublePly) ||
           (bridgeJump === 1 && trans.type !== 'move'))
        : (trans.type !== 'move' && !doublePly)
    );
    if (bridgeNewPos) {
      // A brand-new game (rematch / new game) or a takeback: re-derive
      // everything for this position from the bridge snapshot.
      S.yourColor = (S.mode === 'game' && (bridge.playingAs === 'w' || bridge.playingAs === 'b'))
        ? bridge.playingAs : S.bottomColor;
      S.preAmbiguousBoard = null;
      S.oppPaceMs = null; S.oppTurnStartedAt = 0; // new game: pace re-learns
      S.humanTilt = 0; S.humanStreak = 0; S.humanPlan = null; S.humanPrevThinkMs = 0; S.humanStyle = humanNewStyle();
      resetHumanAutoEndState();
      S.uciHistory = []; S.historyFromStart = (fenPart === START_FEN_PART);
      S.lastMoveHighlight = null;
      S.castleLost = ''; S.epSquare = '-'; // brand-new position: fresh rights
      S.oppLast = null;
      S.lastPlayed = null; setMoveBadge(null);
      const card = document.getElementById('cc-opp-last-card');
      if (card) card.style.display = 'none';
      S.sideToMove = bridge.turn;
      S.turnConfirmed = true; S.turnSource = 'bridge';
      console.log('[ChessCheat] New position (bridge history reset, plies:', bridgeJump,
        ') → yourColor', S.yourColor, '| side to move', S.sideToMove,
        '| confirmed:', S.turnConfirmed, '(' + S.turnSource + ')');
    } else if (bridgeResync) {
      // The bridge ply count says moves happened that the board diff could
      // not attribute cleanly (several fast moves between polls, or an odd
      // intermediate snapshot). Resync from the authoritative game FEN and
      // let the fresh analysis below handle the new position. A missed DOM
      // diff can therefore never leave the turn stuck on the wrong side.
      S.preAmbiguousBoard = null;
      if (bridge.playingAs === 'w' || bridge.playingAs === 'b') S.yourColor = bridge.playingAs;
      else S.yourColor = S.bottomColor; // no playingAs (analysis/restored board): bottom is the player
      S.sideToMove = bridge.turn;
      S.turnConfirmed = true; S.turnSource = 'bridge';
      S.lastMoveHighlight = bridge.lastMove
        ? bridge.lastMove.from + bridge.lastMove.to : null;
      S.uciHistory = []; S.historyFromStart = false;
      S.castleLost = bridgeCastleLost(newBoard, bridge.castling);
      S.epSquare = bridge.ep;
      S.oppLast = null;
      S.lastPlayed = null; setMoveBadge(null);
      const card = document.getElementById('cc-opp-last-card');
      if (card) card.style.display = 'none';
      if (bridge.lastMove && bridge.lastMove.color && bridge.lastMove.color !== S.yourColor) {
        noteOpponentPace(bridge.lastMove.color, now);
      }
      console.log('[ChessCheat] Bridge resync (plies +' +
        (bridgeJump == null ? '?' : bridgeJump) + ') → side to move', S.sideToMove);
    } else if (doublePly) {
      applyDoublePlyState(doublePly, now, baseFen);
    } else if (trans.type === 'move') {
      S.preAmbiguousBoard = null; // clean diff: transient chain (if any) resolved
      const diff = trans.diff;
      S.sideToMove = oppColor(diff.mover); // THE reliable turn update
      S.turnConfirmed = true; S.turnSource = 'diff';
      S.lastMoveHighlight = diff.uci; // keep the latest move highlighted on the board
      console.log('[ChessCheat] Move detected:', diff.uci, 'by', diff.mover, '→ side to move', S.sideToMove);
      // Castling rights the board alone cannot know (a king/rook that moved
      // and came back home) + the en-passant square for the new position —
      // baseBoard is still the PRE-move clean board here.
      S.castleLost = mergeCastleLost(S.castleLost, castleRightsLostByMove(baseBoard, diff.uci));
      S.epSquare = epSquareAfter(baseBoard, diff.uci);
      noteOpponentPace(diff.mover, now);
      // Opening-book history: only trustworthy when this game was observed
      // from the start position (a mid-game attach never claims "Book").
      if (S.historyFromStart) {
        S.uciHistory.push(diff.uci);
        if (S.uciHistory.length > 20) S.historyFromStart = false;
      }
      // Remember the move so the on-board quality badge can be graded as soon
      // as the engine finishes the position that this move created. The
      // pre-move eval is only valid if the last completed analysis was of
      // THIS position (the clean pre-move board, not yet updated).
      const prevAnalysis = (S.lastAnalysis && S.lastAnalysis.fenPart === baseFen)
        ? S.lastAnalysis : null;
      const beforeScore = prevAnalysis ? prevAnalysis.scoreWhite : null;
      // Human Mode form: a bad move tilts the next few moves; good moves calm
      // it down. Updated only when a move is actually played (not on every
      // re-analysis of the same position, which would inflate tilt).
      if (humanModeEnabled) {
        const humanPickPrev = prevAnalysis && prevAnalysis.humanPick ? prevAnalysis.humanPick : null;
        const isUs = diff.mover === S.yourColor;
        const form = humanFormUpdate({ tilt: S.humanTilt || 0, streak: S.humanStreak || 0 },
          isUs
            ? { played: true,
                kind: humanPickPrev ? humanPickPrev.kind : null,
                slipClass: humanPickPrev ? humanPickPrev.slipClass : null,
                lossCp: humanPickPrev && humanPickPrev.lossCp != null ? humanPickPrev.lossCp : null }
            : { played: false },
          humanBandParams(humanElo));
        S.humanTilt = form.tilt; S.humanStreak = form.streak;
        // Opponent played on instead of accepting our auto draw offer →
        // mark it declined so the next own-turn decision picks play-on vs resign.
        if (!isUs && S.humanDrawPending) {
          S.humanDrawPending = false;
          S.humanDeclinedDraw = true;
        }
      }
      // The old badge described the position before this move — hide it while
      // the new position is analysed; the fresh badge replaces it once graded.
      setMoveBadge(null);
      S.lastPlayed = {
        uci: diff.uci, mover: diff.mover, boardBefore: baseBoard,
        beforeScore, wasBest: !!(prevAnalysis && prevAnalysis.engineBestMove === diff.uci),
        candidates: prevAnalysis ? (prevAnalysis.candidates || null) : null,
        beforeDepth: prevAnalysis ? (prevAnalysis.depth || 0) : 0,
        book: S.historyFromStart && isBookMove(S.uciHistory),
        resultFen: fenPart, graded: false,
      };
      // Same-search grade right now (no waiting for the next search, which a
      // fast opponent move would abort before it could finish).
      gradeSameSearch(S.lastPlayed);
      if (diff.mover !== S.yourColor) {
        // Opponent (or puzzle bot) just moved: explain WHY they played it.
        const provisional = explainMove({
          boardBefore: baseBoard, uci: diff.uci, pv: [diff.uci],
          scoreWhiteBefore: beforeScore,
          scoreWhiteAfter: null, mover: diff.mover, depth: effectiveDepth(),
        });
        S.oppLast = {
          uci: diff.uci, label: provisional.label, mover: diff.mover,
          boardBefore: baseBoard, points: provisional.points,
          quality: 'Analysing why they played it…',
          beforeScore, judged: false, resultFenPart: fenPart,
        };
        renderOppLast();
      }
    } else if (baseBoard && trans.type === 'new-position') {
      // A brand-new position (next Puzzle Rush puzzle — same URL!, new
      // puzzle, new game/rematch), NOT a move. Never just alternate the turn
      // here (the old bug): re-derive everything for this position.
      S.yourColor = (S.mode === 'game' && bridgeActive && (bridge.playingAs === 'w' || bridge.playingAs === 'b'))
        ? bridge.playingAs : S.bottomColor; // player/solver colour for THIS position
      S.preAmbiguousBoard = null;
      S.oppPaceMs = null; S.oppTurnStartedAt = 0; // new game/puzzle: pace re-learns
      S.humanTilt = 0; S.humanStreak = 0; S.humanPlan = null; S.humanPrevThinkMs = 0; S.humanStyle = humanNewStyle(); // fresh game, fresh player
      resetHumanAutoEndState();
      S.uciHistory = []; S.historyFromStart = (fenPart === START_FEN_PART);
      S.lastMoveHighlight = null;
      S.castleLost = ''; S.epSquare = '-'; // brand-new position: fresh rights
      S.oppLast = null;
      S.lastPlayed = null; setMoveBadge(null); // brand-new position: no previous move here
      const card = document.getElementById('cc-opp-last-card');
      if (card) card.style.display = 'none';
      if (S.mode !== 'game') {
        const r = resolvePuzzleSide(newBoard, S.yourColor);
        S.sideToMove = r.side; S.turnConfirmed = r.confirmed; S.turnSource = r.source;
      } else {
        S.sideToMove = voteInitialSide(fenPart, S.bottomColor, S.mode);
        S.turnConfirmed = false; S.turnSource = 'vote';
      }
      console.log('[ChessCheat] New position (changed squares:', trans.changed,
        ') → yourColor', S.yourColor, '| side to move', S.sideToMove,
        '| confirmed:', S.turnConfirmed, '(' + S.turnSource + ')');
    } else if (S.board) {
      // Ambiguous small change (mid-animation snapshot, odd diff). In games
      // these are usually TRANSIENTS of a single move being animated (piece
      // between squares: vanish, then land) — flipping the side on each one
      // (the old alternation heuristic) flips twice per ply and strands the
      // extension searching the wrong side forever ("plays one move then
      // stops"). Instead: keep the side, remember the last clean board, and
      // downgrade confirmation — once the board settles, tick() re-diffs
      // against that clean board and adopts the real move.
      if (S.mode !== 'game') {
        S.yourColor = S.bottomColor;
        const r = resolvePuzzleSide(newBoard, S.yourColor);
        S.sideToMove = r.side; S.turnConfirmed = r.confirmed; S.turnSource = 'ambiguous-' + r.source;
      } else {
        if (!S.preAmbiguousBoard) S.preAmbiguousBoard = S.board;
        S.turnConfirmed = false; S.turnSource = 'ambiguous';
      }
      S.oppLast = null;
      S.lastPlayed = null; setMoveBadge(null); // ambiguous change: cannot grade it
      const card = document.getElementById('cc-opp-last-card');
      if (card) card.style.display = 'none'; // don't leave a stale card on screen
    }
    // Bridge anchor: side to move, castling rights and en-passant square come
    // from the same authoritative FEN snapshot as the board placement, so the
    // tracked turn always agrees with the real game even if a diff was odd.
    if (bridgeActive) {
      applyBridgeAnchor(bridge, newBoard);
      S.preAmbiguousBoard = null; // bridge snapshots are never mid-animation
    }
    S.prevFenPart = S.fenPart;
    S.fenPart = fenPart;
    S.board = newBoard;
    S.lastChangeAt = now;
    // The position changed while the engine may still be searching the old one.
    // Stop it now: an SF19 movetime search would otherwise keep the single
    // worker busy for the rest of its budget (up to 5s in Beast mode) and the
    // fresh position could not be analysed until it finished — the reason
    // Beast autoplay lagged behind or never answered. The stop's bestmove is
    // discarded; this position is analysed below once it settles.
    abortSearch();
    S.analysis = null;
    // Keep the last eval on the rail while the new position is being searched
    // (Chess.com keeps the bar visible); the first deep info line replaces it.
    renderEvalRail();
    S.stallCount = 0;
    S.lastAutoplayedKey = null;
    S.lastAutoplayFailAt = 0;
    clearPlaySchedule();
    clearHighlights();
    const bestEl = document.getElementById('cc-best-move');
    if (bestEl) {
      const myTurnNow = isYourTurn() && (S.mode === 'game' || S.turnConfirmed);
      bestEl.textContent = myTurnNow ? 'Analyzing...'
        : (S.mode === 'game' ? 'Opponent to move…' : 'Bot to move…');
      bestEl.classList.add('calculating'); bestEl.classList.remove('ready');
    }
    const arrow = document.getElementById('cc-arrow-indicator');
    if (arrow) arrow.style.display = 'none';
    setWhy('cc-why-main', []);
    updateBadges();
    // Start analysis only AFTER the position settles (see the debounce check
    // below). Launching a search on every intermediate animation/fast-move
    // frame kept stopping the engine so no search ever completed.
    S.needsAnalysis = true;
    return;
  }

  // Bridge turn reconciliation (stable position): the authoritative game FEN
  // says whose turn it is. If the tracked side ever disagrees (missed diff,
  // premove cancellation, rescued transient), fix it immediately and restart
  // analysis for the real side instead of waiting for a manual move.
  if (bridgeActive && S.board) {
    const prevSide = S.sideToMove;
    const prevColor = S.yourColor;
    S.preAmbiguousBoard = null;
    applyBridgeAnchor(bridge, S.board);
    // Also keep our colour anchored to the game controller's playingAs in
    // games (a rematch can swap colours; a flipped board must not change who
    // we play). When the controller has no playingAs (analysis boards, some
    // restored/live views) or in puzzles/Rush, the bottom side is the player/
    // solver — keep yourColor synced with the CURRENT orientation so a board
    // that flips after startAnalysis can never leave autoplay waiting on the
    // wrong colour.
    if (bridge.playingAs === 'w' || bridge.playingAs === 'b') S.yourColor = bridge.playingAs;
    else S.yourColor = S.bottomColor;
    if (prevSide !== S.sideToMove || prevColor !== S.yourColor) {
      console.log('[ChessCheat] Turn resync:', prevSide, '→', S.sideToMove,
        prevColor !== S.yourColor ? '(yourColor ' + prevColor + '→' + S.yourColor + ', bridge)' : '(bridge)');
      abortSearch();
      clearPlaySchedule();
      S.analysis = null;
      S.needsAnalysis = true;
      S.lastAutoplayedKey = null; S.lastAutoplayFailAt = 0;
      S.lastChangeAt = now;
      S.premove = null; S.premoveCheckedKey = ''; // stale premove is for the old side/position
      S.premoveSent = null; S.premoveVisualFen = '';
      updateBadges();
    }
  }

  // Debounce analysis until the board has stopped changing. A premoving or
  // very fast opponent can produce two board changes between polls; with the
  // old "analyse immediately on every change" logic the engine was stopped
  // over and over (especially brutal in Beast mode's 5s searches) and the bot
  // appeared to just stop working.
  const stabilizeMs = S.mode === 'puzzle-rush' ? 120 : S.mode === 'puzzle' ? 160 : 220;
  if (S.needsAnalysis && !S.searching && !S.startTimer && S.board &&
      now - S.lastChangeAt >= stabilizeMs) {
    S.needsAnalysis = false;
    if (!S.analysis || S.analysis.fenPart !== S.fenPart) requestAnalysis();
  }

  // Puzzle/Rush grace-period confirmation: a fresh puzzle position whose
  // turn is only GUESSED (bot may move first — canned bot moves/solution
  // replies on chess.com start essentially immediately). If the board has
  // sat unchanged for >1s with no move from either colour, the bot is not
  // going to move first, so the solver-to-move assumption is safe to confirm
  // (this is what lets autoplay play the FIRST move of most Rush puzzles,
  // while the in-check/diff paths cover bot-first puzzles instantly).
  if (S.mode !== 'game' && !S.turnConfirmed && S.board && now - S.lastChangeAt > 1000) {
    const r = resolvePuzzleSide(S.board, S.yourColor);
    const sideChanged = r.side !== S.sideToMove;
    S.sideToMove = r.side;
    S.turnConfirmed = true; S.turnSource = 'grace+' + r.source;
    console.log('[ChessCheat] Turn confirmed by stable-position grace:', S.sideToMove, '(' + S.turnSource + ')');
    if (sideChanged) { S.analysis = null; updateBadges(); requestAnalysis(); }
    // else: the analysis already run for the guessed side is valid — keep it.
  }

  // Settled after an animation-transient chain: re-diff the settled board
  // against the last CLEAN board. The per-snapshot diffs along the way were
  // ambiguous (piece between squares), but clean-to-clean is a normal move
  // diff — adopt it like any observed move. This is what stops the
  // "plays one move, then searches the wrong side forever" failure: without
  // it, the kept side after a transient is simply wrong half the time.
  if (S.mode === 'game' && S.preAmbiguousBoard && S.board && now - S.lastChangeAt > 500) {
    const cleanBoard = S.preAmbiguousBoard;
    const cleanFen = boardToFenPart(cleanBoard);
    // A premove reply can land while the animation was ambiguous: settle as a
    // two-ply jump when the clean board explains two legal moves, otherwise as
    // a normal single move.
    const settledDouble = findDoublePly(cleanBoard, S.board, S.sideToMove,
      { castleLost: S.castleLost, epSquare: S.epSquare });
    if (settledDouble) {
      applyDoublePlyState(settledDouble, now, cleanFen);
      S.lastAutoplayedKey = null; S.lastAutoplayFailAt = 0;
      clearPlaySchedule();
      S.lastChangeAt = now;
      S.premoveSent = null; S.premoveVisualFen = '';
      S.analysis = null;
      S.needsAnalysis = true;
      updateBadges();
    } else {
    const settledDiff = diffBoards(cleanBoard, S.board);
    S.preAmbiguousBoard = null;
    if (settledDiff) {
      S.sideToMove = oppColor(settledDiff.mover);
      S.turnConfirmed = true; S.turnSource = 'diff';
      S.lastAutoplayedKey = null; S.lastAutoplayFailAt = 0;
      clearPlaySchedule();
      S.lastChangeAt = now;
      S.premoveSent = null; S.premoveVisualFen = '';
      console.log('[ChessCheat] Settled move recovered:', settledDiff.uci, 'by', settledDiff.mover,
        '→ side to move', S.sideToMove);
      noteOpponentPace(settledDiff.mover, now);
      S.castleLost = mergeCastleLost(S.castleLost, castleRightsLostByMove(cleanBoard, settledDiff.uci));
      S.epSquare = epSquareAfter(cleanBoard, settledDiff.uci);
      if (S.historyFromStart) {
        S.uciHistory.push(settledDiff.uci);
        if (S.uciHistory.length > 20) S.historyFromStart = false;
      }
      const prevSettled = (S.lastAnalysis &&
        S.lastAnalysis.fenPart === cleanFen) ? S.lastAnalysis : null;
      S.lastPlayed = {
        uci: settledDiff.uci, mover: settledDiff.mover, boardBefore: cleanBoard,
        beforeScore: prevSettled ? prevSettled.scoreWhite : null,
        wasBest: !!(prevSettled && prevSettled.engineBestMove === settledDiff.uci),
        candidates: prevSettled ? (prevSettled.candidates || null) : null,
        beforeDepth: prevSettled ? (prevSettled.depth || 0) : 0,
        book: S.historyFromStart && isBookMove(S.uciHistory),
        resultFen: S.fenPart, graded: false,
      };
      gradeSameSearch(S.lastPlayed);
      S.analysis = null;
      S.needsAnalysis = true;
      updateBadges();
    }
    }
  }

  // Position stable: reconcile once in a while with the running clock (or,
  // only when no clock signal exists, move-list parity) — guards against a
  // missed/ambiguous/combined diff in normal games (e.g. an opponent
  // premove landing two plies at once, or a turn left wrong by animation
  // transients). Move-list parity alone is easy to mis-count
  // (duplicate/responsive DOM, annotations), so the clock wins whenever it
  // speaks, and two hard rules apply:
  //  - a side set by an OBSERVED move diff is authoritative;
  //  - never resync while a search is in flight/starting — Beast searches
  //    run 5s, well inside this check's window, and flipping the side then
  //    aborts our own analysis (Fast's 0.7s search always finished before
  //    the window opened, which is why this only ever broke Beast mode).
  //    Deferred is fine: the next check after the search settles applies it.
  // Move-list parity is a last-resort fallback ONLY when no clock signal
  // exists and the turn is unconfirmed (e.g. after animation transients):
  // covered by !diffConfirmed + !searching above, it can no longer poison
  // an in-flight search, but it can un-stick a wrong kept side.
  // The bridge is the authoritative source in game mode, so the clock/move-
  // list fallback is only needed when the bridge is unavailable.
  const diffConfirmed = bridgeActive ||
    (S.turnConfirmed && (S.turnSource === 'diff' || S.turnSource === 'double-ply'));
  if (S.mode === 'game' && !diffConfirmed && !S.searching && !S.startTimer &&
      now - S.lastChangeAt > 1500 && now - S.clockCheckAt > 2000) {
    S.clockCheckAt = now;
    const clockSide = detectClockTurn(S.bottomColor);
    const truth = clockSide || detectMoveListTurn();
    if (truth && truth !== S.sideToMove) {
      console.log('[ChessCheat] Turn resync:', S.sideToMove, '→', truth,
        '(' + (clockSide ? 'clock' : 'move-list') + ')');
      S.sideToMove = truth;
      S.turnConfirmed = true; S.turnSource = clockSide ? 'clock' : 'move-list';
      S.analysis = null;
      S.needsAnalysis = true;
      updateBadges();
    }
  }
  // may also pause autoplay for the rest of the game once Resign was clicked.
  let humanEndBusy = false;
  if (humanModeEnabled && autoResignDrawEnabled) {
    humanEndBusy = maybeHumanAutoEnd(now) || S.humanAutoEnded;
  }
  if (!humanEndBusy) {
    // Never let a premove/autoplay scheduling error break the rest of tick()
    // (or starve the other scheduler): fail soft and retry next tick.
    try { maybeHumanPremove(); } // Human Mode: premove obvious replies while the opponent thinks
    catch (e) { console.warn('[ChessCheat] premove scheduler error', e); }
    try { maybeAutoplay(); }
    catch (e) { console.warn('[ChessCheat] autoplay scheduler error', e); }
  }
  checkRankPush();
  renderHighlightBoxes(); // keep the suggestion boxes glued to the board
  renderEvalRail();       // …and the eval rail sized to the board
  renderMoveBadge();      // …and the move-quality badge pinned to its square
}

/* ============================ START / STOP ============================ */
async function startAnalysis() {
  const boardEl = activeBoardEl();
  if (!boardEl) return { status: false, error: 'Chess board not found. Make sure you are on chess.com' };
  S.mode = detectMode();
  const domFen = getFenString();
  // Prefer the MAIN-world bridge's authoritative FEN (board, side to move,
  // castling, en passant, player colour) in EVERY mode (games, puzzles,
  // Puzzle Rush, analysis); otherwise read the DOM board as before.
  const bridge = readPageBridgeState();
  const bridgeActive = !!(bridge && isValidFenPart(bridge.boardFen));
  const fenPart = bridgeActive ? bridge.boardFen : domFen;
  if (!isValidFenPart(fenPart)) return { status: false, error: 'Could not read the board yet — wait for it to load, then try again.' };

  S.puzzlePath = location.pathname;
  S.bottomColor = detectFlipped(boardEl) ? 'b' : 'w';
  S.yourColor = (S.mode === 'game' && bridgeActive && (bridge.playingAs === 'w' || bridge.playingAs === 'b'))
    ? bridge.playingAs : S.bottomColor;
  if (bridgeActive) {
    // Bridge available: the FEN's active colour is authoritative in every
    // mode — no vote, no puzzle-side guessing, no grace-period delay.
    S.sideToMove = bridge.turn;
    S.turnConfirmed = true; S.turnSource = 'bridge';
  } else if (S.mode !== 'game') {
    // Puzzles without the bridge: do NOT assume the solver moves next (the bot
    // often moves first). In-check inference is certain; otherwise solver is
    // only a guess until tick() confirms it (observed bot move or grace
    // period) — and puzzle autoplay is gated on that confirmation, so it can
    // never drag the bot's piece on a guess.
    const r = resolvePuzzleSide(parseBoard(fenPart), S.yourColor);
    S.sideToMove = r.side; S.turnConfirmed = r.confirmed; S.turnSource = r.source;
  } else {
    S.sideToMove = voteInitialSide(fenPart, S.bottomColor, S.mode);
    S.turnConfirmed = false; S.turnSource = 'vote';
  }
  S.fenPart = fenPart;
  S.board = parseBoard(fenPart);
  S.analysis = null; S.lastAnalysis = null; S.oppLast = null;
  S.lastPlayed = null; setMoveBadge(null);
  S.lastAutoplayedKey = null; clearPlaySchedule(); S.playing = false; S.playingSince = 0; S.lastAutoplayFailAt = 0;
  S.premove = null; S.premoveCheckedKey = '';
  S.premoveSent = null; S.premoveVisualFen = '';
  S.preAmbiguousBoard = null;
  S.oppPaceMs = null;
  S.humanTilt = 0; S.humanStreak = 0; S.humanPlan = null; S.humanPrevThinkMs = 0; S.humanStyle = humanNewStyle(); // fresh game, fresh player
  resetHumanAutoEndState();
  S.uciHistory = []; S.historyFromStart = (fenPart === START_FEN_PART);
  S.lastMoveHighlight = bridgeActive && bridge.lastMove
    ? bridge.lastMove.from + bridge.lastMove.to : null;
  S.castleLost = bridgeActive ? bridgeCastleLost(S.board, bridge.castling) : '';
  S.epSquare = bridgeActive ? bridge.ep : '-';
  S.bridgeHistoryLen = bridgeActive ? bridge.historyLen : null;
  S.oppTurnStartedAt = isYourTurn() ? 0 : Date.now(); // opponent moves first: start timing them now
  S.needsAnalysis = false;
  S.lastChangeAt = Date.now(); S.clockCheckAt = 0;
  console.log('[ChessCheat] Start — mode:', S.mode, '| bottom:', S.bottomColor,
    '| side to move:', S.sideToMove, '| your turn:', isYourTurn(), '| FEN:', fenPart);
  if (humanModeEnabled) {
    try {
      console.log('[ChessCheat] Human profile ~' + humanElo + ':', JSON.stringify(humanProfileSummary(humanElo)),
        '| style:', JSON.stringify(S.humanStyle));
    } catch (e) {}
  }

  if (!(await initEngine())) return { status: false, error: 'Stockfish engine failed to load on this page.' + (S.engineLastError ? '\n\n' + S.engineLastError + '\n\nPlease reload the extension (chrome://extensions → Reload) and refresh this page, then try again.' : '') };
  updateBadges();
  requestAnalysis();

  if (getPlays) clearInterval(getPlays);
  getPlays = setInterval(tick, 150);
  // Remember the session: if Chess.com reloads/navigates after Rank Push
  // clicks New Game (common in bot games), the fresh content script resumes
  // analysis automatically instead of dropping back to "Start analysis".
  try { localStorage.setItem('cc-session', JSON.stringify({ running: true, at: Date.now() })); } catch (e) {}
  return { status: true };
}

function stopAnalysis() {
  hackRunning = false;
  autoStartCancelled = true; // manual Stop: don't let Human-mode auto-start fight it
  autoStartInFlight = false;
  try { localStorage.removeItem('cc-session'); } catch (e) {}
  if (getPlays) { clearInterval(getPlays); getPlays = null; }
  S.searching = false;
  S.stopRequested = false;
  S.pendingAnalysis = false;
  S.stallCount = 0;
  clearTimeout(S.startTimer);
  S.startTimer = null;
  clearTimeout(S.stopWatchdog);
  clearTimeout(S.aliveWatchdog);
  clearTimeout(S.searchWatchdog);
  clearPlaySchedule();
  S.premove = null; S.premoveCheckedKey = '';
  S.premoveSent = null; S.premoveVisualFen = '';
  if (engine) { try { engine.terminate(); } catch (e) {} engine = null; }
  S.evalScore = null;
  renderEvalRail();
  clearHighlights();
  clearMoveBadge();
  console.log('[ChessCheat] Analysis stopped');
}

/* ============================ PANEL WIRING ============================ */
// Hide persists across page loads and can ONLY be undone by clicking the
// extension's toolbar icon (background.js sends 'cc-show-panel').
const PANEL_HIDDEN_KEY = 'cc-panel-hidden';
function isPanelHidden() {
  try { return localStorage.getItem(PANEL_HIDDEN_KEY) === '1'; } catch (e) { return false; }
}
function setPanelHidden(hidden) {
  try { localStorage.setItem(PANEL_HIDDEN_KEY, hidden ? '1' : '0'); } catch (e) {}
}
function showPanelFromExtension() {
  const panel = document.getElementById('cc-panel');
  if (panel) panel.classList.remove('cc-hidden', 'cc-minimized');
  setPanelHidden(false);
}

function setupPanelDrag(panel) {
  const header = panel.querySelector('.cc-header');
  if (!header) return;
  let drag = null;
  header.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('.cc-win-btn')) return; // let minimize/hide buttons work
    event.preventDefault();
    const rect = panel.getBoundingClientRect();
    drag = { startX: event.clientX, startY: event.clientY, startLeft: rect.left, startTop: rect.top, transition: panel.style.transition };
    panel.style.transition = 'none';
    panel.style.left = rect.left + 'px'; panel.style.top = rect.top + 'px';
    panel.style.right = 'auto'; panel.style.bottom = 'auto';
    try { header.setPointerCapture(event.pointerId); } catch (e) {}
  });
  header.addEventListener('pointermove', (event) => {
    if (!drag) return;
    panel.style.left = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, drag.startLeft + event.clientX - drag.startX)) + 'px';
    panel.style.top = Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, drag.startTop + event.clientY - drag.startY)) + 'px';
  });
  const end = () => { if (!drag) return; panel.style.transition = drag.transition; drag = null; };
  header.addEventListener('pointerup', end);
  header.addEventListener('pointercancel', end);
}

function initialize() {
  // Running inside a Chess.com settings tab opened by the premove helper?
  // Flip the site's "Enable Premoves" switch if requested, then close. This
  // is a helper tab, not a game: never inject the panel or auto-resume a
  // remembered session here.
  if (isChessComSettingsPage()) {
    if (readPremoveSetupReq()) runPremoveSetupHelper();
    return;
  }
  injectStyles();
  const existing = document.getElementById('cc-panel');
  if (existing) existing.remove();
  const panel = document.createElement('div');
  panel.id = 'cc-panel';
  panel.className = 'cc-panel';
  panel.innerHTML = createPanelHTML();
  const mainBody = document.querySelector('.board-layout-main');
  mainBody ? mainBody.prepend(panel) : document.body.appendChild(panel);
  if (isPanelHidden()) panel.classList.add('cc-hidden');
  setupPanelDrag(panel);

  const minimizeBtn = document.getElementById('cc-minimize-btn');
  const hideBtn = document.getElementById('cc-hide-btn');
  const miniTab = document.getElementById('cc-mini-tab');
  if (minimizeBtn) minimizeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.classList.add('cc-minimized');
  });
  if (miniTab) miniTab.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.classList.remove('cc-minimized');
  });
  if (hideBtn) hideBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.classList.remove('cc-minimized');
    panel.classList.add('cc-hidden');
    setPanelHidden(true);
  });

  // Fixed-position highlights must follow the board when the window is
  // resized/scrolled (or the board re-lays-out) — not only when analysis
  // finishes.
  window.addEventListener('resize', () => { renderHighlightBoxes(); renderEvalRail(); renderMoveBadge(); });
  window.addEventListener('scroll', () => { renderHighlightBoxes(); renderEvalRail(); renderMoveBadge(); }, true);
  ensureEvalRail();

  const toggleBtn = document.getElementById('cc-toggle-btn');
  const reviewBtn = document.getElementById('cc-review-btn');
  if (reviewBtn) reviewBtn.addEventListener('click', openGameReview);
  const slider = document.getElementById('cc-depth-slider');
  const depthDisplay = document.getElementById('cc-depth-display');
  const fill = document.getElementById('cc-slider-fill');
  const autoplayToggle = document.getElementById('cc-autoplay-toggle');
  const autoplayStatus = document.getElementById('cc-autoplay-status');
  const fastToggle = document.getElementById('cc-fast-toggle');
  const fastStatus = document.getElementById('cc-fast-status');
  const beastToggle = document.getElementById('cc-beast-toggle');
  const beastStatus = document.getElementById('cc-beast-status');
  const brilliantToggle = document.getElementById('cc-brilliant-toggle');
  const brilliantStatus = document.getElementById('cc-brilliant-status');
  const humanToggle = document.getElementById('cc-human-toggle');
  const humanStatus = document.getElementById('cc-human-status');
  const humanEloInput = document.getElementById('cc-human-elo');
  const humanEloStatus = document.getElementById('cc-human-elo-status');
  const humanEloRow = document.getElementById('cc-human-elo-row');
  const autoResignToggle = document.getElementById('cc-autoresign-toggle');
  const autoResignStatus = document.getElementById('cc-autoresign-status');
  const autoResignRow = document.getElementById('cc-autoresign-row');
  const premoveToggle = document.getElementById('cc-premove-toggle');
  const premoveStatus = document.getElementById('cc-premove-status');
  const premoveRow = document.getElementById('cc-premove-row');
  const premoveSetupRow = document.getElementById('cc-premove-setup-row');
  const premoveSetupBtn = document.getElementById('cc-premove-setup-btn');
  const rankPushToggle = document.getElementById('cc-rankpush-toggle');
  const rankPushStatus = document.getElementById('cc-rankpush-status');
  const badgesToggle = document.getElementById('cc-move-badges-toggle');
  const badgesStatus = document.getElementById('cc-move-badges-status');
  const evalBarToggle = document.getElementById('cc-evalbar-toggle');
  const evalBarStatus = document.getElementById('cc-evalbar-status');
  const depthControl = document.getElementById('cc-depth-control');
  const engineLabel = document.getElementById('cc-engine-label');

  function syncFastUI() {
    if (fastToggle) fastToggle.checked = fastModeEnabled;
    if (fastStatus) fastStatus.textContent = fastModeEnabled
      ? 'On — quick, full-strength search'
      : 'Off — fixed depth';
    if (beastToggle) beastToggle.checked = beastModeEnabled;
    if (beastStatus) beastStatus.textContent = beastModeEnabled
      ? (S.mode === 'puzzle-rush'
        ? 'On — SF19 NNUE, 2.5s/move'
        : 'On — SF19 NNUE, 5s/move')
      : 'Off — use Fast or depth';
    if (brilliantToggle) brilliantToggle.checked = brilliantModeEnabled;
    if (brilliantStatus) brilliantStatus.textContent = brilliantModeEnabled
      ? 'On — sound sacrifices, Brilliant (!!) hunting'
      : 'Off';
    if (autoplayToggle) autoplayToggle.checked = autoplayEnabled;
    if (autoplayStatus) autoplayStatus.textContent = autoplayStatusText();
    if (humanToggle) humanToggle.checked = humanModeEnabled;
    if (humanStatus) humanStatus.textContent = humanModeEnabled
      ? 'On — Behavioral Clone ~' + humanElo + ' · autoplay all modes'
      : 'Off';
    if (humanEloInput) humanEloInput.value = humanElo;
    if (humanEloStatus) humanEloStatus.textContent = '~' + humanElo;
    if (humanEloRow) humanEloRow.classList.toggle('cc-disabled', !humanModeEnabled);
    if (autoResignToggle) autoResignToggle.checked = autoResignDrawEnabled;
    if (autoResignStatus) autoResignStatus.textContent = autoResignDrawEnabled
      ? (humanModeEnabled
        ? 'On — resigns lost games / offers draws like ~' + humanElo
        : 'On — active when Human mode is on')
      : 'Off';
    if (autoResignRow) autoResignRow.classList.toggle('cc-disabled', !humanModeEnabled);
    if (premoveToggle) premoveToggle.checked = humanPremoveEnabled;
    if (premoveStatus) premoveStatus.textContent = humanPremoveEnabled
      ? (humanModeEnabled
        ? 'On — premoves only forced replies'
        : 'On — active when Human mode is on')
      : 'Off';
    if (premoveRow) premoveRow.classList.toggle('cc-disabled', !humanModeEnabled);
    if (premoveSetupRow) premoveSetupRow.classList.toggle('cc-disabled', !humanModeEnabled);
    syncPremoveSetupUI();
    if (rankPushToggle) rankPushToggle.checked = rankPushEnabled;
    if (rankPushStatus) rankPushStatus.textContent = rankPushEnabled
      ? 'On — new game in the same mode after each game'
      : 'Off';
    // NOTE: the slider is NEVER disabled. In Fast/Beast mode it is only
    // dimmed; dragging it switches those modes off (see slider handler), so
    // it can never feel "stuck" — the previous disabled+pointer-events:none
    // combo is exactly what made it immovable.
    if (depthControl) depthControl.classList.toggle('cc-disabled',
      fastModeEnabled || beastModeEnabled || humanModeEnabled || brilliantModeEnabled);
    if (depthDisplay) depthDisplay.textContent =
      brilliantModeEnabled ? 'Brilliant' : humanModeEnabled ? 'Human' : beastModeEnabled ? 'Beast' : fastModeEnabled ? 'Fast' : String(globalDepth);
    if (engineLabel) engineLabel.textContent = brilliantModeEnabled
      ? 'Stockfish 19 NNUE · Brilliant mode (sound sacrifices, attacking lines)'
      : humanModeEnabled
        ? 'Stockfish · Human Behavioral Clone (~' + humanElo + ', real-game habits)'
        : beastModeEnabled
          ? 'Stockfish 19 NNUE · Beast mode (max Elo)'
          : fastModeEnabled
            ? 'Stockfish · Fast mode (max Elo, time-limited)'
            : 'Stockfish · max Elo · depth ' + globalDepth;
  }

  toggleBtn.addEventListener('click', async () => {
    if (hackRunning) {
      stopAnalysis();
      updateUIState(false);
    } else {
      toggleBtn.disabled = true;
      toggleBtn.innerHTML = '<span>Starting…</span>';
      autoStartCancelled = false;
      const result = await startAnalysis();
      if (result.status) { hackRunning = true; updateUIState(true); }
      else alert(result.error);
      toggleBtn.disabled = false;
    }
  });

  if (fastToggle) fastToggle.addEventListener('change', (e) => {
    fastModeEnabled = e.target.checked;
    if (fastModeEnabled) { beastModeEnabled = false; humanModeEnabled = false; brilliantModeEnabled = false; resetHumanAutoEndState(); } // modes are exclusive
    saveSettings();
    syncFastUI();
    clearPlaySchedule();
    if (hackRunning && S.fenPart) requestAnalysis(); // re-analyse with new budget
  });

  if (humanToggle) humanToggle.addEventListener('change', (e) => {
    humanModeEnabled = e.target.checked;
    resetHumanAutoEndState(); // fresh auto-end state per Human session
    S.premove = null; S.premoveCheckedKey = '';
    if (humanModeEnabled) {
      fastModeEnabled = false; beastModeEnabled = false; brilliantModeEnabled = false; // Human supersedes both
      if (!S.humanStyle) S.humanStyle = humanNewStyle();
      // Human mode ALWAYS enables autoplay, in every Chess.com mode.
      autoplayEnabled = true;
      if (autoplayToggle) autoplayToggle.checked = true;
      if (autoplayStatus) autoplayStatus.textContent = autoplayStatusText();
      // Note: the Chess.com premove-settings helper is manual-only (the
      // "Turn on Chess.com premoves" button) — auto-opening a tab here stole
      // focus mid-game and stalled the first move while the clock ran.
    }
    saveSettings();
    syncFastUI();
    clearPlaySchedule();
    if (hackRunning && S.fenPart) requestAnalysis(); // re-search with MultiPV candidates
    if (humanModeEnabled) {
      autoStartCancelled = false; // toggling Human mode on arms auto-start again
      startHumanAutoplayIfNeeded(6); // auto-start if not running yet
    }
  });

  if (humanEloInput) humanEloInput.addEventListener('input', (e) => {
    humanElo = Math.max(100, Math.min(3700, Math.round((parseInt(e.target.value, 10) || 1200) / 100) * 100));
    if (humanEloStatus) humanEloStatus.textContent = '~' + humanElo;
    if (humanStatus && humanModeEnabled) humanStatus.textContent = 'On — Behavioral Clone ~' + humanElo;
    // Re-evaluate the next auto resign/draw with the new band's thresholds.
    S.humanEndKey = ''; S.humanEndAction = null;
    syncFastUI();
    saveSettings();
  });

  if (autoResignToggle) autoResignToggle.addEventListener('change', (e) => {
    autoResignDrawEnabled = e.target.checked;
    if (!autoResignDrawEnabled) resetHumanAutoEndState();
    saveSettings();
    syncFastUI();
  });

  if (premoveToggle) premoveToggle.addEventListener('change', (e) => {
    humanPremoveEnabled = e.target.checked;
    if (!humanPremoveEnabled) { S.premove = null; S.premoveCheckedKey = ''; }
    saveSettings();
    syncFastUI();
  });

  if (premoveSetupBtn) premoveSetupBtn.addEventListener('click', () => {
    const ok = requestChessComPremoveSetup(true);
    if (!ok) {
      premoveSetupBtn.textContent = 'Popup blocked — open chess.com/settings/gameplay → Gameplay → Enable Premoves';
    } else {
      premoveSetupBtn.textContent = 'Opening Chess.com Gameplay settings…';
    }
  });

  if (beastToggle) beastToggle.addEventListener('change', async (e) => {
    beastModeEnabled = e.target.checked;
    if (beastModeEnabled) { fastModeEnabled = false; humanModeEnabled = false; brilliantModeEnabled = false; resetHumanAutoEndState(); } // Beast supersedes Fast/Human
    saveSettings();
    syncFastUI();
    clearPlaySchedule();
    if (!hackRunning || !S.fenPart) return;
    if (beastModeEnabled) {
      // Swap to the strongest engine we have (bundled Stockfish 19 NNUE)
      // before analysing — the previous worker may be the older classical one.
      if (beastStatus) beastStatus.textContent = 'On — loading Stockfish 19 NNUE…';
      const ok = await initEngine();
      if (ok) requestAnalysis();
      else if (beastStatus) beastStatus.textContent = 'Engine reload failed — press Stop, then Start';
    } else {
      requestAnalysis(); // keep current engine; just re-search at the new budget
    }
  });

  if (brilliantToggle) brilliantToggle.addEventListener('change', async (e) => {
    brilliantModeEnabled = e.target.checked;
    if (brilliantModeEnabled) {
      fastModeEnabled = false; beastModeEnabled = false; humanModeEnabled = false; // Brilliant supersedes all
      resetHumanAutoEndState();
    }
    saveSettings();
    syncFastUI();
    clearPlaySchedule();
    if (!hackRunning || !S.fenPart) return;
    if (brilliantModeEnabled) {
      if (brilliantStatus) brilliantStatus.textContent = 'On — loading Stockfish 19 NNUE…';
      const ok = await initEngine();
      if (ok) requestAnalysis();
      else if (brilliantStatus) brilliantStatus.textContent = 'Engine reload failed — press Stop, then Start';
    } else {
      requestAnalysis();
    }
  });

  slider.addEventListener('input', (e) => {
    // Manually choosing a depth means "search to this depth" — that IS
    // Balanced mode, so dragging the slider turns Fast/Beast mode off (and
    // the toggles in syncFastUI reflect it). Elo stays at max either way.
    if (fastModeEnabled) fastModeEnabled = false;
    if (beastModeEnabled) beastModeEnabled = false;
    if (humanModeEnabled) { humanModeEnabled = false; resetHumanAutoEndState(); }
    if (brilliantModeEnabled) brilliantModeEnabled = false;
    globalDepth = parseInt(e.target.value, 10);
    depthDisplay.textContent = globalDepth;
    fill.style.width = (globalDepth / 40 * 100) + '%';
    saveSettings();
    syncFastUI();
    clearPlaySchedule();
    if (hackRunning && S.fenPart) requestAnalysis(); // re-analyse at new depth
  });

  autoplayToggle.addEventListener('change', (e) => {
    // In Human mode autoplay is mandatory (it drives the human-paced play in
    // every mode), so the switch cannot be turned off while Human mode is on.
    const want = e.target.checked || humanModeEnabled;
    if (want !== e.target.checked) e.target.checked = want;
    autoplayEnabled = want;
    if (!autoplayEnabled) clearPlaySchedule();
    saveSettings();
    autoplayStatus.textContent = autoplayStatusText();
    if (autoplayEnabled) {
      maybeAutoplay();
    }
  });

  if (rankPushToggle) rankPushToggle.addEventListener('change', (e) => {
    rankPushEnabled = e.target.checked;
    if (!rankPushEnabled) { S.rankPushPendingAt = 0; }
    saveSettings();
    syncFastUI();
    if (rankPushEnabled) checkRankPush(); // act immediately if a game-over modal is already up
  });

  if (badgesToggle) badgesToggle.addEventListener('change', (e) => {
    moveBadgesEnabled = e.target.checked;
    saveSettings();
    if (badgesStatus) badgesStatus.textContent = moveBadgesEnabled
      ? 'On — Chess.com-style grades on the moved piece'
      : 'Off';
    if (moveBadgesEnabled) renderMoveBadge();
    else clearMoveBadge();
  });

  if (evalBarToggle) evalBarToggle.addEventListener('change', (e) => {
    evalBarEnabled = e.target.checked;
    saveSettings();
    if (evalBarStatus) evalBarStatus.textContent = evalBarEnabled
      ? 'On — evaluation beside the board'
      : 'Off';
    renderEvalRail();
  });

  syncFastUI();
  updateBadges();

  // Rank Push runs on its own timer so tick() early-returns at game end
  // (new-position handling, promotion guard, …) can't starve it.
  setInterval(checkRankPush, 800);
  // Pick up the result written by the settings tab that enabled premoves.
  setInterval(syncPremoveSetupUI, 1500);
  // Human mode auto-start watchdog (independent of tick): starts analysis/
  // autoplay even when no board existed during initialize()'s retry window —
  // e.g. SPA navigation into a game/puzzle after a long matchmaking wait, a
  // late-rendered or restored board. Respects a manual Stop; shares the 4s
  // throttle with tick()'s watchdog so the two never race.
  setInterval(() => {
    if (!humanModeEnabled || !autoplayEnabled || hackRunning || autoStartCancelled || autoStartInFlight) return;
    const now = Date.now();
    if (now - (S.lastHumanAutoStartAt || 0) < 4000) return;
    try {
      const boardEl = activeBoardEl();
      if (!boardEl) return;
      const bridge = readPageBridgeState();
      const fen = (bridge && isValidFenPart(bridge.boardFen)) ? bridge.boardFen : getFenString();
      if (!isValidFenPart(fen)) return;
      S.lastHumanAutoStartAt = now;
      startHumanAutoplayIfNeeded(3);
    } catch (e) {}
  }, 2000);

  // Auto-resume a remembered session (Rank Push clicks New Game → Chess.com
  // may reload the board page → fresh content script). Without this the
  // panel resets to "Start analysis" on the new game and Rank Push/autoplay
  // silently stop working until the user presses Start again.
  let sessionRunning = false;
  try { sessionRunning = !!(JSON.parse(localStorage.getItem('cc-session') || '{}').running); } catch (e) {}
  if (humanModeEnabled) {
    // Human mode auto-starts autoplay on every page/mode (games, live, daily,
    // puzzles, Puzzle Rush, analysis); the retry loop waits for the board.
    startHumanAutoplayIfNeeded(10);
  } else if (sessionRunning) {
    // A remembered session resumes after Rank Push / navigation even outside
    // Human mode.
    const resume = (attempt) => {
      if (hackRunning) return;
      startAnalysis().then(result => {
        if (result.status) {
          hackRunning = true;
          updateUIState(true);
          console.log('[ChessCheat] Auto-resumed analysis after navigation');
        } else if (attempt === 0) {
          setTimeout(() => resume(1), 2500); // board may not be ready yet; one retry
        }
      }).catch(() => { if (attempt === 0) setTimeout(() => resume(1), 2500); });
    };
    resume(0);
  }
}

// Toolbar icon click is the ONLY way to bring back a hidden panel.
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || msg.type !== 'cc-show-panel') return;
    showPanelFromExtension();
    if (respond) respond({ ok: true });
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
else initialize();
