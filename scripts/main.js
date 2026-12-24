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
var humanModeEnabled = false; // play like a human at humanElo (sampled from engine candidates)
var humanElo = 1200;          // target rating for Human mode (400–2400)
var brilliantModeEnabled = false; // attacking sacrifice / Brilliant (!!) hunting mode
var rankPushEnabled = true;   // auto-start the next game (same mode) after game over
var moveBadgesEnabled = true; // on-board move-quality symbols (brilliant/best/blunder…)
var evalBarEnabled = true; // built-in eval rail beside the board

// Persisted settings (depth + autoplay + fast/beast mode + board display)
try {
  const saved = JSON.parse(localStorage.getItem('cc-settings') || '{}');
  if (saved.depth) globalDepth = Math.max(1, Math.min(40, saved.depth));
  autoplayEnabled = !!saved.autoplay;
  if (saved.fast != null) fastModeEnabled = !!saved.fast;
  beastModeEnabled = !!saved.beast;
  humanModeEnabled = !!saved.human;
  if (saved.humanElo) humanElo = Math.max(400, Math.min(2400, Math.round(saved.humanElo / 100) * 100 || 1200));
  brilliantModeEnabled = !!saved.brilliant;
  if (saved.rankPush != null) rankPushEnabled = !!saved.rankPush;
  if (saved.badges != null) moveBadgesEnabled = !!saved.badges;
  if (saved.evalBar != null) evalBarEnabled = !!saved.evalBar;
  // Modes are mutually exclusive. Brilliant supersedes Human/Beast/Fast on
  // load so the last-enabled mode persisted in settings is always the active one.
  if (brilliantModeEnabled) { fastModeEnabled = false; beastModeEnabled = false; humanModeEnabled = false; }
  else if (humanModeEnabled) { fastModeEnabled = false; beastModeEnabled = false; }
  else if (beastModeEnabled) fastModeEnabled = false;
} catch (e) {}
function saveSettings() {
  try {
    localStorage.setItem('cc-settings', JSON.stringify({
      depth: globalDepth, autoplay: autoplayEnabled, fast: fastModeEnabled,
      beast: beastModeEnabled, human: humanModeEnabled, humanElo, brilliant: brilliantModeEnabled,
      rankPush: rankPushEnabled, badges: moveBadgesEnabled, evalBar: evalBarEnabled,
    }));
  } catch (e) {}
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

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
  lastAutoplayedKey: null,
  lastAutoplayFailAt: 0,  // backoff after a drag/click that didn't register
  retryCount: 0,
  turnConfirmed: false,   // sideToMove is proven (diff/check/grace), not just guessed
  turnSource: 'vote',     // how sideToMove was determined: diff|check|vote|grace|clock|move-list
  highlightSig: '',       // last rendered highlight geometry (skip redundant rebuilds)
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
  humanTilt: 0,           // 0..1 Human Mode "form": rises after a blunder (see humanFormUpdate)
  humanStreak: 0,         // consecutive Human Mode bad moves (feeds humanFormUpdate)
  humanStyle: null,       // per-game Human Mode personality (humanNewStyle)
  humanPlan: null,        // active short human plan (humanPlanUpdate: develop/attack/defend/convert/…)
  humanPrevThinkMs: 0,    // previous own think time (AR(1) autocorrelation in humanThinkDelayMs)
  rankPushKey: '',        // identity of the game-over modal last acted on (click once per game)
  rankPushClickedAt: 0,   // last Rank Push click time (cooldown between retries)
  evalScore: null,        // latest {cp}|{mate} in White's POV (board eval rail)
  stallCount: 0,          // consecutive engine stalls for this position (watchdog)
};

/* ============================ PURE CHESS LOGIC ============================ */
// ==== PURE-CHESS-START ====
// Everything in this block is DOM-free so it can be unit-tested under Node
// (see tests/explain.test.js). Board rows: row 0 = rank 8, row 7 = rank 1.
// Cols: 0 = file a .. 7 = file h. Pieces: 'PNBRQK' white, 'pnbrqk' black.

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const FILES = 'abcdefgh';
const START_FEN_PART = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

function parseBoard(fenPart) {
  const board = [];
  const ranks = String(fenPart || '').split('/');
  for (let r = 0; r < 8; r++) {
    const row = new Array(8).fill(null);
    let f = 0;
    for (const ch of (ranks[r] || '')) {
      if (ch >= '1' && ch <= '8') f += parseInt(ch, 10);
      else if (f < 8) row[f++] = ch;
    }
    board.push(row);
  }
  return board;
}
function cloneBoard(board) { return board.map(row => row.slice()); }
function pieceColor(p) { return !p ? null : (p === p.toUpperCase() ? 'w' : 'b'); }
function oppColor(c) { return c === 'w' ? 'b' : 'w'; }
function sqToRC(sq) { return { r: 8 - parseInt(sq[1], 10), f: FILES.indexOf(sq[0]) }; }
function rcToSq(r, f) { return FILES[f] + (8 - r); }
function inBoard(r, f) { return r >= 0 && r < 8 && f >= 0 && f < 8; }
function uciParts(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promo: uci[4] || null };
}

// Squares a piece attacks (pseudo-legal: ignores pins / own-king safety,
// which is exactly what we want for "threatens / defends" explanations).
function attackSquares(board, r, f) {
  const piece = board[r][f];
  if (!piece) return [];
  const type = piece.toLowerCase();
  const out = [];
  const push = (rr, ff) => { if (inBoard(rr, ff)) out.push({ r: rr, f: ff }); };
  if (type === 'p') {
    const dir = pieceColor(piece) === 'w' ? -1 : 1;
    push(r + dir, f - 1); push(r + dir, f + 1);
  } else if (type === 'n') {
    for (const [dr, df] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) push(r + dr, f + df);
  } else if (type === 'k') {
    for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
      if (dr || df) push(r + dr, f + df);
    }
  } else {
    const dirs = [];
    if (type === 'b' || type === 'q') dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
    if (type === 'r' || type === 'q') dirs.push([-1,0],[1,0],[0,-1],[0,1]);
    for (const [dr, df] of dirs) {
      let rr = r + dr, ff = f + df;
      while (inBoard(rr, ff)) {
        out.push({ r: rr, f: ff });
        if (board[rr][ff]) break;
        rr += dr; ff += df;
      }
    }
  }
  return out;
}
function isAttacked(board, r, f, byColor) {
  for (let rr = 0; rr < 8; rr++) for (let ff = 0; ff < 8; ff++) {
    const p = board[rr][ff];
    if (p && pieceColor(p) === byColor) {
      if (attackSquares(board, rr, ff).some(s => s.r === r && s.f === f)) return true;
    }
  }
  return false;
}
function attackedBy(board, r, f, byColor) {
  const res = [];
  for (let rr = 0; rr < 8; rr++) for (let ff = 0; ff < 8; ff++) {
    const p = board[rr][ff];
    if (p && pieceColor(p) === byColor &&
        attackSquares(board, rr, ff).some(s => s.r === r && s.f === f)) res.push(p);
  }
  return res;
}
function findKing(board, color) {
  const k = color === 'w' ? 'K' : 'k';
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++)
    if (board[r][f] === k) return { r, f };
  return null;
}
function isInCheck(board, color) {
  const k = findKing(board, color);
  return k ? isAttacked(board, k.r, k.f, oppColor(color)) : false;
}

// Apply a UCI move (handles captures, en passant, castling, promotion).
function applyUci(board, uci) {
  const b = cloneBoard(board);
  if (!uci || uci.length < 4) return b;
  const { from, to, promo } = uciParts(uci);
  const F = sqToRC(from), T = sqToRC(to);
  const piece = b[F.r][F.f];
  if (!piece) return b;
  const color = pieceColor(piece);
  const captured = b[T.r][T.f];
  b[F.r][F.f] = null;
  if (piece.toLowerCase() === 'p' && F.f !== T.f && !captured) {
    b[F.r][T.f] = null; // en passant victim sits beside the origin square
  }
  b[T.r][T.f] = promo ? (color === 'w' ? promo.toUpperCase() : promo.toLowerCase()) : piece;
  if (piece.toLowerCase() === 'k' && Math.abs(T.f - F.f) === 2) {
    const rank = F.r;
    if (T.f === 6) { b[rank][5] = b[rank][7]; b[rank][7] = null; }
    if (T.f === 2) { b[rank][3] = b[rank][0]; b[rank][0] = null; }
  }
  return b;
}

// Board -> FEN board-part (no side/castling fields, matching getFenString()).
// Used to verify an autoplayed move landed EXACTLY as intended (e.g. a
// castle really moved the rook too, a promotion really promoted).
function boardToFenPart(board) {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = board[r][f];
      if (!p) empty++;
      else { if (empty) { row += empty; empty = 0; } row += p; }
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return rows.join('/');
}
function expectedFenAfter(boardBefore, uci) {
  return boardBefore && uci ? boardToFenPart(applyUci(boardBefore, uci)) : null;
}

// If `uci` castles on `board`, return the rook's move {rookFrom, rookTo}.
// Chess.com only castles when the king is dropped ONTO (or clicked onto) its
// rook — dragging the king two squares to g1/c1 moves just the king, which
// is the castling bug this fixes. Returns null for non-castling moves.
function castleRookMove(board, uci) {
  if (!board || !uci || uci.length < 4) return null;
  const { from, to } = uciParts(uci);
  const F = sqToRC(from), T = sqToRC(to);
  const piece = board[F.r][F.f];
  if (!piece || piece.toLowerCase() !== 'k' || Math.abs(T.f - F.f) !== 2) return null;
  const kingside = T.f === 6;
  return {
    rookFrom: rcToSq(F.r, kingside ? 7 : 0),
    rookTo: rcToSq(F.r, kingside ? 5 : 3),
  };
}

// Castling rights that still exist purely from piece placement, minus any
// rights already forfeited (`lost`: subset of 'KQkq'). A right only exists
// while the king sits on e1/e8 and the matching rook on its home corner.
function castlingField(board, lost) {
  if (!board) return '-';
  const l = String(lost || '');
  const at = (r, f, p) => !!(board[r] && board[r][f] === p);
  let out = '';
  if (at(7, 4, 'K')) {
    if (at(7, 7, 'R') && l.indexOf('K') < 0) out += 'K';
    if (at(7, 0, 'R') && l.indexOf('Q') < 0) out += 'Q';
  }
  if (at(0, 4, 'k')) {
    if (at(0, 7, 'r') && l.indexOf('k') < 0) out += 'k';
    if (at(0, 0, 'r') && l.indexOf('q') < 0) out += 'q';
  }
  return out || '-';
}

// Castling rights no longer available purely from `board`'s placement (the
// complement of castlingField(board, '')). A snapshot that skipped a move
// (double-ply) can still record a king/rook that is gone for good this way,
// so a later piece returning home cannot resurrect a forfeited right.
function castleRightsMissing(board) {
  const placed = castlingField(board, '');
  let out = '';
  for (const ch of 'KQkq') if (placed.indexOf(ch) < 0) out += ch;
  return out;
}

// Union of two revoked-rights strings ('KQ' + 'k' => 'KQk').
function mergeCastleLost(a, b) {
  let out = '';
  for (const ch of String(a || '') + String(b || '')) {
    if ('KQkq'.indexOf(ch) >= 0 && out.indexOf(ch) < 0) out += ch;
  }
  return out;
}

// Which castling rights `uci` permanently forfeits when played on
// `boardBefore`: moving the king (from any square) kills both rights for that
// colour; moving a rook off its home corner, or any piece landing on that
// corner (capturing the rook), kills that corner's right. Pure: unit-tested.
function castleRightsLostByMove(boardBefore, uci) {
  if (!boardBefore || !uci || uci.length < 4) return '';
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const F = sqToRC(from);
  const p = boardBefore[F.r] && boardBefore[F.r][F.f];
  let lost = '';
  if (p) {
    const c = pieceColor(p), t = p.toLowerCase();
    if (t === 'k') lost += c === 'w' ? 'KQ' : 'kq';
    else if (t === 'r') {
      if (c === 'w' && from === 'h1') lost += 'K';
      if (c === 'w' && from === 'a1') lost += 'Q';
      if (c === 'b' && from === 'h8') lost += 'k';
      if (c === 'b' && from === 'a8') lost += 'q';
    }
  }
  const corner = { h1: 'K', a1: 'Q', h8: 'k', a8: 'q' }[to];
  if (corner) lost += corner;
  return mergeCastleLost('', lost);
}

// The en-passant target square a two-square pawn push leaves behind, else '-'.
function epSquareAfter(boardBefore, uci) {
  if (!boardBefore || !uci || uci.length < 4) return '-';
  const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
  const p = boardBefore[F.r] && boardBefore[F.r][F.f];
  if (!p || p.toLowerCase() !== 'p' || F.f !== T.f || Math.abs(T.r - F.r) !== 2) return '-';
  return rcToSq((F.r + T.r) / 2, F.f);
}

// Full UCI position string for the engine. The castling and en-passant fields
// are NOT optional decorations: with '-' castling rights Stockfish never
// generates e1g1/e1c1 (so the bot "just moves the king" instead of castling),
// and with '-' en passant it cannot see en-passant captures.
function engineFen(fenPart, side, opts) {
  const o = opts || {};
  const castle = o.castling && /^(K?Q?k?q?|-)$/.test(o.castling) && o.castling !== '' ? o.castling : '-';
  const ep = o.ep && /^([a-h][1-8]|-)$/.test(o.ep) ? o.ep : '-';
  const half = o.halfmove != null ? o.halfmove : 0;
  const full = o.fullmove != null ? o.fullmove : 1;
  return fenPart + ' ' + (side === 'b' ? 'b' : 'w') + ' ' + castle + ' ' + ep + ' ' + half + ' ' + full;
}

// Castling + en-passant fields from a full FEN (Chess.com's game.getFEN() via
// page-fen.js) — trusted only when its board part matches the DOM-read board,
// so a stale page probe can never inject another position's rights.
function fullFenExtras(fullFen, boardPart) {
  if (!fullFen || !boardPart || typeof fullFen !== 'string') return null;
  const f = fullFen.trim().split(/\s+/);
  if (f.length < 4 || f[0] !== boardPart) return null;
  if (!/^(K?Q?k?q?|-)$/.test(f[2]) || !/^([a-h][1-8]|-)$/.test(f[3])) return null;
  if (f[1] !== 'w' && f[1] !== 'b') return null;
  return { castling: f[2], ep: f[3], side: f[1] };
}

// Final castling/en-passant fields for the engine position. `pageFen` (from the
// page's own game object) wins only when its board part AND side match what we
// are searching; otherwise use the board placement + tracked move revocation
// (`lost`) and the last observed double-push square (`lastEp`). Page rights are
// intersected with what the board placement actually permits so a quirky page
// build can never ask Stockfish for castling with a missing rook/king.
function resolveFenExtras(args) {
  const a = args || {};
  const placed = castlingField(a.board, '');
  let page = null;
  try { page = fullFenExtras(a.pageFen, a.fenPart); } catch (e) { page = null; }
  if (page && page.side === (a.side === 'b' ? 'b' : 'w')) {
    let valid = '';
    for (const ch of 'KQkq') {
      if (page.castling.indexOf(ch) >= 0 && placed.indexOf(ch) >= 0) valid += ch;
    }
    return { castling: valid || '-', ep: page.ep || '-', source: 'page' };
  }
  return {
    castling: castlingField(a.board, a.lost),
    ep: /^[a-h][1-8]$/.test(String(a.lastEp || '')) ? a.lastEp : '-',
    source: 'inferred',
  };
}

// Screen grid position (col,row 0..7 from top-left as displayed) for a UCI
// move's from/to squares, honouring board orientation. Pure: unit-tested.
// Highlight rendering uses this + the board's live rect in fixed-position
// overlay divs, so highlights cannot end up hidden under/behind the board's
// own piece layers (the old in-board appended divs were swallowed that way
// on the current Chess.com board, whose pieces render above them).
function highlightSquares(uci, flipped) {
  if (!uci || uci.length < 4) return [];
  const out = [];
  for (const [kind, sq] of [['from', uci.slice(0, 2)], ['to', uci.slice(2, 4)]]) {
    const { r, f } = sqToRC(sq); // r0=rank8 .. r7=rank1, f0=a-file
    out.push({ kind, sq, col: flipped ? 7 - f : f, row: flipped ? 7 - r : r });
  }
  return out;
}

// Reconstruct the played UCI move by diffing two board snapshots.
// This is what makes turn detection reliable in puzzles / puzzle rush,
// where there is no clock and the board orientation/duplicity doesn't map
// neatly to "player colour": whoever's piece moved tells us whose turn is next.
function diffBoards(prev, next) {
  if (!prev || !next) return null;
  const changed = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    if (prev[r][f] !== next[r][f]) changed.push({ r, f, before: prev[r][f], after: next[r][f] });
  }
  if (!changed.length || changed.length > 5) return null; // animating / new game

  // Destination candidates: a square that gained a piece.
  const dests = changed.filter(c => c.after &&
    (!c.before || pieceColor(c.before) !== pieceColor(c.after)));
  let best = null;
  for (const d of dests) {
    const color = pieceColor(d.after);
    const type = d.after.toLowerCase();
    // Origin: a square that lost a piece of the same colour/type
    // (pawn origins match promoted destinations; castling matches the king).
    let origin = changed.find(c => c.before && pieceColor(c.before) === color && !c.after &&
      (c.before.toLowerCase() === type || c.before.toLowerCase() === 'p'));
    if (!origin && type === 'k') { // castling rook also moved; king origin still emptied
      origin = changed.find(c => c.before === (color === 'w' ? 'K' : 'k') && !c.after);
    }
    if (!origin) continue;
    // Prefer the destination that is not the castling rook hop (rook lands on f-file
    // next to king; king destination is 2 files from origin).
    const dist = Math.abs(d.f - origin.f) + Math.abs(d.r - origin.r);
    const cand = {
      from: rcToSq(origin.r, origin.f), to: rcToSq(d.r, d.f),
      mover: color, uci: rcToSq(origin.r, origin.f) + rcToSq(d.r, d.f) +
        (type !== 'p' && d.before === null && origin.before && origin.before.toLowerCase() === 'p'
          ? d.after.toLowerCase() : ''),
      captured: d.before, piece: origin.before, dist, dest: d, origin,
    };
    if (type === 'k' && Math.abs(d.f - origin.f) === 2) cand.isCastle = d.f === 6 ? 'O-O' : 'O-O-O';
    if (!best || (cand.isCastle && !best.isCastle) || cand.dist > best.dist) best = cand;
  }
  if (!best) return null;
  return { uci: best.uci, from: best.from, to: best.to, mover: best.mover,
           captured: best.captured, piece: best.piece, isCastle: best.isCastle || null };
}

// How many squares differ between two snapshots. A single move touches at
// most 4 squares (castling); a new puzzle/game position touches far more.
function countChanged(prev, next) {
  if (!prev || !next) return 64;
  let n = 0;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++)
    if (prev[r][f] !== next[r][f]) n++;
  return n;
}

// A pawn on the first/last rank is never a settled legal position: it means
// the promotion picker is open mid-move. Tick() must wait for the picker to
// resolve instead of diffing/analysing that illegal snapshot (which flips
// the turn, clears analysis, and leaves autoplay stuck with the picker open).
function hasBackRankPawn(fenPart) {
  if (!fenPart) return false;
  const ranks = fenPart.split('/');
  if (ranks.length !== 8) return false;
  return /[Pp]/.test(ranks[0]) || /[Pp]/.test(ranks[7]);
}

// Classify a board transition — this is what separates "a move was played"
// from "a brand-new position was loaded" (next Puzzle Rush puzzle, new game,
// rematch). The old code treated a failed diff as "alternate the turn",
// which is wrong for a fresh position: the turn must be re-derived, because
// e.g. the next Rush puzzle may flip the board and the bot may move first.
function classifyBoardTransition(prev, next) {
  const changed = countChanged(prev, next);
  if (changed === 0) return { type: 'none', changed };
  const diff = diffBoards(prev, next);
  if (diff) return { type: 'move', diff, changed };
  if (changed > 5) return { type: 'new-position', changed };
  return { type: 'ambiguous', changed };
}

// Opponents who PREMOVE (or move very fast) can make TWO plies land between
// two polls of the board: our move and their instant reply. The resulting
// diff contains moves by BOTH colours, and diffBoards() then reports only the
// furthest-moving one — which is usually OURS, so the turn was flipped to the
// opponent, autoplay stopped and the position was analysed for the wrong side.
// Detecting "both colours moved" lets the caller keep the side to move as it
// was (two plies bring it back to the same player).
function detectDoublePly(prev, next) {
  if (!prev || !next) return false;
  const changed = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    if (prev[r][f] !== next[r][f]) changed.push({ before: prev[r][f], after: next[r][f] });
  }
  if (changed.length < 3 || changed.length > 8) return false;
  const gained = new Set();
  for (const c of changed) {
    if (!c.after) continue;                                  // a square emptied
    if (c.before && pieceColor(c.before) === pieceColor(c.after)) continue; // same piece stayed
    gained.add(pieceColor(c.after));                          // a piece arrived here
  }
  return gained.size >= 2;
}

// In any legal position at most ONE king can be in check, and it must be the
// king of the side to move (you cannot end your move leaving the enemy king
// in check, and you cannot leave your own king in check at move start).
// So "exactly one king in check" identifies the side to move with certainty
// — a strong signal for puzzle starts, where the bot's first move/check is
// exactly what makes the turn hard to guess from orientation alone.
// Returns 'w' | 'b' | null (neither or both in check => no certainty).
function inferSideToMoveFromCheck(board) {
  if (!board) return null;
  const wIn = isInCheck(board, 'w');
  const bIn = isInCheck(board, 'b');
  if (wIn === bIn) return null;
  return wIn ? 'w' : 'b';
}

// Initial side to move for a puzzle position. The board is always oriented
// with the solver at the bottom, so `yourColor` is the bottom colour — but
// the BOT moves first in a good share of puzzles/Rush positions, so the
// bottom colour alone does NOT mean "you move next". Guessing wrong feeds
// Stockfish the wrong side in the FEN and highlights the bot's piece as
// "your best move". Resolution:
//   - exactly one king in check  => that side, CONFIRMED (legal-position fact)
//   - otherwise                  => solver (`yourColor`) as the default guess,
//                                   NOT confirmed: it only becomes confirmed
//                                   when a move is observed (diff) or the
//                                   position has sat stable long enough that
//                                   the bot clearly is not going to move first
//                                   (see tick()'s grace-period confirmation).
function resolvePuzzleSide(board, yourColor) {
  const fromCheck = inferSideToMoveFromCheck(board);
  if (fromCheck) return { side: fromCheck, confirmed: true, source: 'check' };
  return { side: yourColor, confirmed: false, source: 'solver-default' };
}

function scoreEquiv(score) {
  // score: {cp: pawns-from-White, mate: mate-in-for-White} | null
  if (!score) return null;
  if (score.mate != null) return score.mate > 0 ? 100 - score.mate : -100 - score.mate;
  return score.cp;
}
function scoreForColor(score, color) {
  const v = scoreEquiv(score);
  return v == null ? null : (color === 'w' ? v : -v);
}
function formatScoreWhite(score) {
  if (!score) return '';
  if (score.mate != null) {
    if (score.mate === 0) return 'mate';
    return (score.mate > 0 ? '+' : '-') + 'M' + Math.abs(score.mate);
  }
  const v = score.cp;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}
function classifyLoss(lossPawns) {
  if (lossPawns == null) return 'unknown quality';
  if (lossPawns <= 0.15) return 'Best move';
  if (lossPawns <= 0.5) return 'Excellent move';
  if (lossPawns <= 1.0) return 'Good move';
  if (lossPawns <= 2.0) return 'Inaccuracy (?)';
  if (lossPawns <= 4.0) return 'Mistake (?)';
  return 'Blunder (??)';
}

// --- Fast mode search budgeting (pure, unit-tested) ------------------------
// Fast mode never weakens the engine (no Skill/Elo reduction — sendEngineOptions
// pins Skill 20 / UCI_LimitStrength off / UCI_Elo max). Instead it searches at
// FULL strength for a fixed time budget: iterative deepening means the time
// limit simply stops the search at whatever depth was reached, so the move is
// always the best found so far — 'max speed at highest strength'. Budgets are
// sized per mode: ~0.7s reaches very deep search with the Wasm/NNUE engines
// (and shows live in the footer), puzzles get a fuller second to find the
// exact tactic.
function fastMovetimeMs(mode) {
  if (mode === 'puzzle-rush') return 700;
  if (mode === 'puzzle') return 1000;
  return 700;
}
// --- Beast mode search budgeting (pure, unit-tested) ----------------------
// Beast mode is aimed at beating Chess.com's strongest (3200) bot: it uses
// the newest Stockfish available (19, NNUE) and gives it real thinking time
// instead of Fast mode's sub-second budget. 5s/move is already far beyond any
// human or bot at that level (Chess.com's 3200 bot is deliberately limited);
// Puzzle Rush gets less so it is still playable, puzzles a bit more.
function beastMovetimeMs(mode) {
  if (mode === 'puzzle-rush') return 2500;
  if (mode === 'puzzle') return 5000;
  return 5000;
}
// Human mode search budget. It needs enough depth for honest MultiPV
// candidate grades, but in a 1-minute (bullet) game a full second of engine
// time on every move burns the whole clock. Fast clock readings (<= 75s) get
// a shorter budget; the last 15 seconds get shorter still.
function humanMovetimeMs(mode, myTimeMs) {
  if (mode === 'puzzle-rush') return 700;
  if (mode !== 'game') return 1000;
  if (myTimeMs != null) {
    if (myTimeMs < 15000) return 350;
    if (myTimeMs <= 75000) return 600;
  }
  return 1000;
}
// Brilliant mode needs deep MultiPV to spot sound sacrifices and their
// follow-up tactics; 5s in normal games (2.5s in Puzzle Rush), shortened on
// 1-minute bullet clocks so the whole game still fits on the clock.
function brilliantMovetimeMs(mode, myTimeMs) {
  if (mode === 'puzzle-rush') return 4000;
  if (mode === 'puzzle') return 6000;
  if (mode === 'game' && myTimeMs != null) {
    if (myTimeMs < 15000) return 350;
    if (myTimeMs <= 75000) return 800;
  }
  return 8000;
}
// Build the UCI `go` command. Fast/Beast/Brilliant: high depth CAP + movetime
// budget (the budget is the real limiter; the cap only guards quiet positions).
// Balanced: fixed depth as before. Priority ensures mutually exclusive modes
// even if two flags somehow get set.
function buildGoCommand(opts) {
  if (opts && opts.brilliant) return 'go depth 60 movetime ' + brilliantMovetimeMs(opts.mode, opts.myTimeMs);
  if (opts && opts.beast) return 'go depth 60 movetime ' + beastMovetimeMs(opts.mode);
  if (opts && opts.human) return 'go depth 24 movetime ' + humanMovetimeMs(opts.mode, opts.myTimeMs);
  if (opts && opts.fast) return 'go depth 30 movetime ' + fastMovetimeMs(opts.mode);
  return 'go depth ' + ((opts && opts.depth) || 11);
}

// --- Human mode move choice (pure, unit-tested) ------------------------------
// Research (research/human-mode-research.md): attenuated Stockfish does NOT
// play like a human at any Skill Level — it matches human moves only ~35-40%
// and its errors are context-free. A human at a given Elo instead USUALLY
// plays the best/natural move, SOMETIMES a near-equal alternative, and
// OCCASIONALLY makes a mistake or blunder with a probability that falls as
// rating rises and never reaches zero. So Human Mode searches at full strength
// with MultiPV and then samples from pools of the real engine candidates:
//   top     — engine best / equal (loss <= 10cp)
//   near    — plausible alternative (10..60cp)
//   mistake — a real but human-sized error (60..200cp: a pawn, a small tactic)
//   blunder — a decisive error (>200cp), probability falling STEEPLY with Elo
// Plus a tiny share of plausible off-candidate "slips" (a natural capture/
// check/developing move that turns out to lose to a tactic — never a random
// legal move, king stroll or rook shuffle: see humanSlipMoves). Error
// candidates are weighted by exp(-(loss - bandFloor) / temp) and by the human
// move prior, so mild errors dominate and catastrophes are rare; the severity
// spread tightens with rating and the total error rate falls.
function humanBandParams(elo) {
  const e = Math.max(300, Math.min(2600, Math.round(elo) || 1200));
  // Empirical Human Mode anchors (interpolated linearly). The first 10
  // columns are the original move-quality parameters; the rest come from the
  // v5 research pass (research/human-mode-research.md §10.5):
  //  quickRate: reflex/near-instant moves (rises with Elo: pattern
  //    recognition; chess.com 3+0 instant-move rate 32% @1200 -> 53% @2800)
  //  thinkSigma: log-normal spread; stronger players are MORE variable
  //    (time-management variability rises ~53% across the rating ladder)
  //  openingErrMul / endgameErrMul: phase error multipliers relative to the
  //    middlegame. Openings get safer as Elo rises; endgames stay a human
  //    blind spot (blunder rate 45.9% @low -> 39% even @1700, vs opening
  //    19.6% -> 7.1%).
  //  bookDepth: plies a typical player follows theory
  //  thinkBaseMs: quiet-middlegame think scale (plus clock/time-control scale)
  const anchors = [
    // elo, nearTemp, slipProb, captureBonus, checkBonus, topProb,
    // mistakeProb, blunderProb, mistakeTemp, blunderTemp,
    // quickRate, thinkSigma, openingErrMul, endgameErrMul, bookDepth, thinkBaseMs
    [600,  46, 0.0080, 0.90, 0.70, 0.32, 0.300, 0.0380, 110, 120, 0.07, 0.40, 0.72, 1.08,  8,  430],
    [1000, 41, 0.0050, 0.60, 0.50, 0.42, 0.280, 0.0240, 100, 105, 0.10, 0.46, 0.64, 1.16, 12,  590],
    [1400, 36, 0.0030, 0.40, 0.35, 0.52, 0.240, 0.0140,  90,  90, 0.13, 0.51, 0.55, 1.22, 16,  760],
    [1800, 31, 0.0015, 0.25, 0.25, 0.62, 0.190, 0.0070,  80,  78, 0.16, 0.56, 0.46, 1.28, 20,  950],
    [2200, 26, 0.0006, 0.12, 0.15, 0.72, 0.100, 0.0030,  70,  66, 0.20, 0.60, 0.38, 1.33, 24, 1160],
    [2600, 22, 0.0002, 0.08, 0.10, 0.78, 0.065, 0.0012,  60,  55, 0.24, 0.64, 0.34, 1.36, 28, 1380],
  ];
  let lo = anchors[0], hi = anchors[0];
  if (e >= anchors[anchors.length - 1][0]) { lo = hi = anchors[anchors.length - 1]; }
  else {
    for (let i = 0; i < anchors.length - 1; i++) {
      if (e >= anchors[i][0] && e <= anchors[i + 1][0]) { lo = anchors[i]; hi = anchors[i + 1]; break; }
    }
  }
  const t = hi[0] === lo[0] ? 0 : (e - lo[0]) / (hi[0] - lo[0]);
  const lerp = (a, b) => a + (b - a) * t;
  const mistakeProb = lerp(lo[6], hi[6]);
  const blunderProb = lerp(lo[7], hi[7]);
  return {
    elo: e,
    temperatureCp: lerp(lo[1], hi[1]),   // spread across near-equal moves
    collapseProb: lerp(lo[2], hi[2]),    // plausible off-candidate slip rate
    captureBonus: lerp(lo[3], hi[3]),
    checkBonus: lerp(lo[4], hi[4]),
    topProb: lerp(lo[5], hi[5]),
    mistakeProb,
    blunderProb,
    errorProb: mistakeProb + blunderProb,
    mistakeTempCp: lerp(lo[8], hi[8]),
    blunderTempCp: lerp(lo[9], hi[9]),
    errorTempCp: lerp(lo[9], hi[9]),     // historical alias (= blunder severity)
    quickRate: lerp(lo[10], hi[10]),
    thinkSigma: lerp(lo[11], hi[11]),
    openingErrMul: lerp(lo[12], hi[12]),
    endgameErrMul: lerp(lo[13], hi[13]),
    bookDepth: Math.round(lerp(lo[14], hi[14])),
    thinkBaseMs: lerp(lo[15], hi[15]),
  };
}
function humanBookDepthPlies(elo) {
  return humanBandParams(elo).bookDepth;
}
// Structured profile (one source of truth per Elo) used by panel logs and
// tests to describe the human bot: opening mix, error rates, book depth,
// thinking variability, phase weaknesses.
function humanProfileSummary(elo) {
  const p = humanBandParams(elo);
  const fm = humanFirstMoveShares(p.elo);
  const pct = (v) => Math.round(v * 100);
  return {
    elo: p.elo,
    firstMove: {
      e4: pct(fm.e2e4 || 0), d4: pct(fm.d2d4 || 0),
      c4: pct(fm.c2c4 || 0), nf3: pct(fm.g1f3 || 0),
      other: pct(1 - (fm.e2e4 || 0) - (fm.d2d4 || 0) - (fm.c2c4 || 0) - (fm.g1f3 || 0)),
    },
    topMoveRate: +p.topProb.toFixed(2),
    mistakeRate: +(p.mistakeProb + p.blunderProb).toFixed(3),
    blunderRate: +p.blunderProb.toFixed(3),
    slipRate: +p.collapseProb.toFixed(4),
    bookDepthPlies: p.bookDepth,
    thinkSigma: +p.thinkSigma.toFixed(2),
    quickRate: +p.quickRate.toFixed(2),
    phase: { openingErr: +p.openingErrMul.toFixed(2), endgameErr: +p.endgameErrMul.toFixed(2) },
  };
}

// Non-pawn material still on the board (both sides, kings/pawns excluded):
// the start position is 62. Lets the choice model recognise the opening/early
// middlegame even when the game was joined mid-way (no move counter/history).
function boardNonPawnMaterial(board) {
  if (!board) return 0;
  let m = 0;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = board[r][f];
    if (!p) continue;
    const t = p.toLowerCase();
    if (t === 'p' || t === 'k') continue;
    m += PIECE_VALUE[t] || 0;
  }
  return m;
}
// Opening/early phase: first ~16 moves when history exists, otherwise most
// pieces still on the board (>= 5 minor pieces + a queen worth of material).
function isOpeningPhase(board, moveNumber) {
  if (moveNumber != null) return moveNumber <= 16;
  return boardNonPawnMaterial(board) >= 34;
}

// Per-game "personality": two players at the same rating are not the same
// player. Speed changes how fast they move all game; aggression changes how
// much they chase captures/checks/attacks; errorBias nudges them above/below
// their band; patience changes long thinks; planStickiness keeps a plan alive
// for more moves; gambitTendency biases club/trap lines; openingSeed picks a
// primary first move for this game (so a player tends to stick to a
// repertoire instead of picking a random first move every game). Regenerated
// for every new game so no two games feel identical, even at the same Elo.
function humanNewStyle(rng) {
  const r = typeof rng === 'function' ? rng : Math.random;
  return {
    speed: 0.78 + r() * 0.62,      // 0.78 .. 1.40
    aggression: 0.72 + r() * 0.56, // 0.72 .. 1.28
    errorBias: 0.82 + r() * 0.36,  // 0.82 .. 1.18
    patience: 0.80 + r() * 0.50,   // 0.80 .. 1.30
    planStickiness: 0.75 + r() * 0.55, // 0.75 .. 1.30
    gambitTendency: 0.50 + r() * 1.10, // 0.50 .. 1.60
    openingSeed: r(),              // 0..1, picks this game's primary first move
  };
}

// --- Empirical opening repertoire by Elo ------------------------------------
// Source: Lumen Lab's count of 174,931,775 rated Lichess blitz/rapid/classical
// games (Aug-Oct 2026), plus the 2.4B-game opening explorer study. Players do
// NOT pick uniformly from an opening book: 1.e4 dominates at every level and
// falls with rating (66.1% <1200 -> 52.3% 2000+), 1.d4 rises (21.6 -> 30.2),
// while 1.Nf3 / 1.c4 stay small and grow only at the top (2.6 -> 6.3 / 1.4 ->
// 5.2). Low-rated players also have a real tail of e3/g3/d3/f4/b3/Nc3/b4/g4.
// Nodes are [400, 600, 1000, 1400, 1800, 2200, 2400]; rows are interpolated
// and normalised, so the first-move mix changes smoothly with the Elo slider.
const HUMAN_OPENING_ELO_NODES = [400, 600, 1000, 1400, 1800, 2200, 2400];
const HUMAN_FIRST_MOVE_TABLE = {
  e2e4: [0.690, 0.670, 0.655, 0.641, 0.598, 0.523, 0.485],
  d2d4: [0.190, 0.205, 0.220, 0.240, 0.267, 0.302, 0.325],
  g1f3: [0.018, 0.022, 0.024, 0.024, 0.031, 0.063, 0.075],
  c2c4: [0.010, 0.012, 0.017, 0.023, 0.035, 0.052, 0.060],
  e2e3: [0.040, 0.030, 0.024, 0.018, 0.012, 0.0067, 0.0050],
  g2g3: [0.012, 0.011, 0.011, 0.012, 0.011, 0.0096, 0.0090],
  b2b3: [0.007, 0.008, 0.009, 0.010, 0.012, 0.013, 0.014],
  d2d3: [0.008, 0.007, 0.006, 0.005, 0.004, 0.004, 0.0035],
  f2f4: [0.006, 0.007, 0.008, 0.009, 0.012, 0.011, 0.011],
  b1c3: [0.006, 0.007, 0.006, 0.004, 0.004, 0.0056, 0.0060],
  b2b4: [0.004, 0.004, 0.004, 0.004, 0.004, 0.0036, 0.0030],
  g2g4: [0.004, 0.004, 0.003, 0.0025, 0.002, 0.0019, 0.0015],
  c2c3: [0.006, 0.005, 0.005, 0.004, 0.004, 0.003, 0.003],
  b1a3: [0.003, 0.0025, 0.0015, 0.001, 0.0008, 0.0005, 0.0004],
  a2a3: [0.002, 0.0015, 0.001, 0.0008, 0.0007, 0.0006, 0.0005],
  h2h3: [0.002, 0.0015, 0.001, 0.0008, 0.0007, 0.0006, 0.0005],
};
// First-reply / early-opening frequencies (same Elo nodes). These are the
// positions where humans differ most from a line-count book: 1...e5 is the
// default at low Elo; the Sicilian grows from ~6% of 1.e4 games to ~31% at
// 2000+; Scandinavian is a beginner favourite; Bishop's Opening / 2.Qh5 are
// common below 1400 and nearly vanish at the top.
const HUMAN_REPLY_TABLE = {
  e2e4: {
    e7e5: [0.560, 0.580, 0.570, 0.540, 0.490, 0.400, 0.380],
    c7c5: [0.070, 0.080, 0.100, 0.120, 0.165, 0.230, 0.255],
    d7d5: [0.120, 0.110, 0.100, 0.095, 0.090, 0.075, 0.070],
    e7e6: [0.018, 0.020, 0.026, 0.033, 0.045, 0.060, 0.065],
    c7c6: [0.022, 0.025, 0.032, 0.040, 0.050, 0.060, 0.065],
    g8f6: [0.014, 0.016, 0.020, 0.024, 0.030, 0.036, 0.040],
    d7d6: [0.022, 0.019, 0.016, 0.013, 0.010, 0.008, 0.007],
    g7g6: [0.014, 0.015, 0.016, 0.017, 0.019, 0.022, 0.023],
    b8c6: [0.022, 0.018, 0.013, 0.010, 0.007, 0.005, 0.004],
    b7b6: [0.010, 0.010, 0.010, 0.008, 0.006, 0.004, 0.003],
  },
  'e2e4 e7e5': {
    g1f3: [0.450, 0.460, 0.490, 0.540, 0.580, 0.620, 0.625],
    f1c4: [0.170, 0.155, 0.140, 0.140, 0.135, 0.120, 0.115],
    b1c3: [0.090, 0.085, 0.080, 0.075, 0.070, 0.068, 0.067],
    d2d4: [0.070, 0.070, 0.072, 0.075, 0.080, 0.088, 0.090],
    d1h5: [0.090, 0.070, 0.040, 0.015, 0.004, 0.001, 0.0006],
    f2f4: [0.020, 0.024, 0.028, 0.032, 0.034, 0.020, 0.017],
  },
  'e2e4 e7e5 g1f3': {
    b8c6: [0.730, 0.720, 0.700, 0.675, 0.635, 0.585, 0.565],
    g8f6: [0.095, 0.100, 0.110, 0.125, 0.145, 0.165, 0.180],
    d7d6: [0.085, 0.082, 0.080, 0.078, 0.075, 0.070, 0.068],
    d7d5: [0.003, 0.003, 0.003, 0.003, 0.003, 0.0025, 0.002],
    f7f5: [0.010, 0.008, 0.006, 0.004, 0.003, 0.002, 0.001],
    f7f6: [0.020, 0.018, 0.010, 0.004, 0.0005, 0, 0], // Damiano: low-Elo blunder
  },
  'e2e4 c7c5': {
    g1f3: [0.650, 0.680, 0.710, 0.740, 0.760, 0.780, 0.785],
    b1c3: [0.120, 0.110, 0.095, 0.080, 0.070, 0.065, 0.064],
    c2c3: [0.080, 0.080, 0.080, 0.080, 0.080, 0.075, 0.074],
    d2d4: [0.110, 0.100, 0.085, 0.072, 0.062, 0.055, 0.052],
    d2d3: [0.030, 0.024, 0.018, 0.012, 0.008, 0.005, 0.004],
  },
  'e2e4 e7e6': {
    d2d4: [0.780, 0.800, 0.830, 0.860, 0.880, 0.900, 0.905],
    d2d3: [0.050, 0.040, 0.030, 0.022, 0.015, 0.010, 0.009],
    b1c3: [0.030, 0.028, 0.024, 0.020, 0.016, 0.012, 0.011],
    f1e2: [0.020, 0.017, 0.014, 0.012, 0.010, 0.008, 0.007],
  },
  'e2e4 c7c6': {
    d2d4: [0.800, 0.820, 0.850, 0.875, 0.895, 0.910, 0.915],
    e4e5: [0.080, 0.070, 0.055, 0.045, 0.038, 0.032, 0.030],
    b1c3: [0.040, 0.035, 0.028, 0.022, 0.018, 0.015, 0.014],
  },
  d2d4: {
    d7d5: [0.430, 0.420, 0.405, 0.395, 0.390, 0.390, 0.390],
    g8f6: [0.300, 0.315, 0.335, 0.355, 0.375, 0.400, 0.410],
    e7e6: [0.085, 0.090, 0.095, 0.100, 0.105, 0.105, 0.105],
    d7d6: [0.060, 0.055, 0.048, 0.040, 0.032, 0.024, 0.021],
    f7f5: [0.025, 0.028, 0.032, 0.036, 0.040, 0.036, 0.034],
    g7g6: [0.020, 0.022, 0.026, 0.032, 0.040, 0.052, 0.056],
    e7e5: [0.025, 0.022, 0.019, 0.016, 0.012, 0.010, 0.009],
    c7c5: [0.010, 0.010, 0.011, 0.012, 0.012, 0.011, 0.011],
    c7c6: [0.010, 0.010, 0.011, 0.012, 0.013, 0.014, 0.014],
    b7b6: [0.008, 0.007, 0.006, 0.005, 0.004, 0.003, 0.003],
  },
  'd2d4 d7d5': {
    c2c4: [0.650, 0.680, 0.710, 0.740, 0.765, 0.790, 0.795],
    g1f3: [0.150, 0.140, 0.125, 0.110, 0.100, 0.092, 0.090],
    c1f4: [0.100, 0.100, 0.095, 0.090, 0.085, 0.080, 0.079],
    e2e4: [0.025, 0.025, 0.023, 0.021, 0.019, 0.017, 0.016],
    b1c3: [0.025, 0.022, 0.020, 0.018, 0.016, 0.015, 0.014],
  },
  'd2d4 g8f6': {
    c2c4: [0.640, 0.660, 0.690, 0.715, 0.740, 0.765, 0.770],
    g1f3: [0.100, 0.095, 0.090, 0.085, 0.080, 0.076, 0.075],
    c1g5: [0.060, 0.058, 0.055, 0.050, 0.045, 0.040, 0.039],
    c1f4: [0.070, 0.068, 0.065, 0.062, 0.058, 0.054, 0.052],
    e2e3: [0.050, 0.047, 0.043, 0.040, 0.036, 0.032, 0.031],
  },
  c2c4: {
    e7e5: [0.310, 0.330, 0.340, 0.340, 0.330, 0.310, 0.300],
    g8f6: [0.260, 0.270, 0.280, 0.290, 0.300, 0.310, 0.315],
    c7c5: [0.160, 0.160, 0.165, 0.170, 0.175, 0.180, 0.182],
    e7e6: [0.070, 0.070, 0.072, 0.075, 0.078, 0.080, 0.081],
    g7g6: [0.065, 0.065, 0.068, 0.070, 0.072, 0.075, 0.076],
    c7c6: [0.030, 0.030, 0.031, 0.032, 0.033, 0.034, 0.034],
    f7f5: [0.030, 0.028, 0.025, 0.022, 0.020, 0.018, 0.017],
    b7b6: [0.025, 0.022, 0.018, 0.015, 0.012, 0.010, 0.009],
  },
  g1f3: {
    d7d5: [0.400, 0.410, 0.420, 0.430, 0.430, 0.420, 0.415],
    g8f6: [0.360, 0.360, 0.355, 0.350, 0.350, 0.355, 0.357],
    c7c5: [0.070, 0.075, 0.080, 0.085, 0.090, 0.095, 0.097],
  },
};
function humanInterpRow(nodes, row, elo) {
  if (elo <= nodes[0]) return row[0];
  if (elo >= nodes[nodes.length - 1]) return row[row.length - 1];
  for (let i = 0; i < nodes.length - 1; i++) {
    if (elo >= nodes[i] && elo <= nodes[i + 1]) {
      const t = (elo - nodes[i]) / (nodes[i + 1] - nodes[i]);
      return row[i] + (row[i + 1] - row[i]) * t;
    }
  }
  return row[row.length - 1];
}
// How much this player likes club gambits/traps vs mainlines. Low Elo and
// high gambitTendency personalities enter them more; strong players mostly
// stay in mainlines (though they still play King's Gambit ~1% of games).
function humanGambitInterest(elo, style) {
  const e = Math.max(300, Math.min(2600, Math.round(elo) || 1200));
  const t = Math.max(0, Math.min(1, (e - 400) / 2000));
  const base = 1.35 - 0.65 * t; // ~1.24 @600 .. ~0.72 @2200
  const g = style && style.gambitTendency != null ? 0.55 + 0.55 * style.gambitTendency : 1;
  return Math.max(0.40, Math.min(1.70, base * g));
}
const HUMAN_GAMBIT_LINE_RE = /^e2e4 e7e5 f2f4|^e2e4 c7c6 d2d4 d7d5 b1[cd][23]|^e2e4 e7e5 d2d4 e5d4 c2c3|^e2e4 e7e5 g1f3 b8c6 f3e5|^e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5|^e2e4 e7e5 g1f3 g8f6 f3e5|^d2d4 e7e5|^d2d4 g8f6 c2c4 e7e5|^d2d4 g8f6 c2c4 c7c5 d4d5 b7b5|^e2e4 c7c5 d2d4 c5d4 c2c3|^e2e4 e7e5 g1f3 f7f5|^e2e4 e7e5 g1f3 d7d5|^e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4|^e2e4 e7e5 b1c3 g8f6 f2f4|^d2d4 d7d5 e2e4|^d2d4 d7d5 c2c4 e7e5/;
function humanIsGambitLine(line) { return HUMAN_GAMBIT_LINE_RE.test(line); }
function humanFirstMoveShares(elo) {
  const e = Math.max(300, Math.min(2600, Math.round(elo) || 1200));
  const raw = {};
  let total = 0;
  for (const u of Object.keys(HUMAN_FIRST_MOVE_TABLE)) {
    const v = Math.max(0, humanInterpRow(HUMAN_OPENING_ELO_NODES, HUMAN_FIRST_MOVE_TABLE[u], e));
    raw[u] = v; total += v;
  }
  if (total <= 0) return { e2e4: 1 };
  const out = {};
  for (const u of Object.keys(raw)) out[u] = raw[u] / total;
  return out;
}
function humanPrimaryFirstFromSeed(elo, seed) {
  const shares = humanFirstMoveShares(elo);
  let x = Math.max(0, Math.min(0.999999, seed == null ? 0.5 : seed));
  for (const u of Object.keys(shares)) {
    x -= shares[u];
    if (x <= 0) return u;
  }
  return 'e2e4';
}
// Returns {uci: weight} for the side to move, or null when the observed
// history is not a prefix of a known mainline (mid-game attach, or an
// opponent who left the book). `elo` and `style` are optional for backwards
// compatibility (default ~1400, neutral personality).
function humanBookWeights(history, elo, style) {
  const h = (history || []).filter(Boolean);
  const e = Math.max(300, Math.min(2600, Math.round(elo) || 1400));
  if (h.length > 16) return null;
  let out = null;
  if (!h.length) {
    out = humanFirstMoveShares(e);
  } else {
    const prefix = h.join(' ');
    const table = HUMAN_REPLY_TABLE[prefix];
    if (table) {
      out = {};
      for (const u of Object.keys(table)) {
        const v = humanInterpRow(HUMAN_OPENING_ELO_NODES, table[u], e);
        if (v >= 0.0003) out[u] = v;
      }
      if (!Object.keys(out).length) return null;
    } else {
      out = {};
      const gambitMul = humanGambitInterest(e, style);
      for (const line of OPENING_BOOK_LINES) {
        if (!line.startsWith(prefix + ' ')) continue;
        const next = line.slice(prefix.length + 1).split(/\s+/)[0];
        if (!next) continue;
        const add = humanIsGambitLine(line) ? gambitMul : 1;
        out[next] = (out[next] || 0) + add;
      }
      const keys = Object.keys(out);
      if (!keys.length) return null;
      // Line-count fallback off the empirical table: keep the spread mild.
      for (const k of keys) out[k] = 0.7 + Math.min(1.2, out[k] * 0.25);
    }
  }
  const keys = Object.keys(out || {});
  if (!keys.length) return null;
  // Per-game repertoire consistency: this game's primary first move gets a
  // boost. Across games the openingSeed is uniform so the overall distribution
  // still matches the empirical shares above, but one game looks like one
  // player's repertoire rather than a fresh random draw on move 1.
  if (!h.length && style && style.openingSeed != null) {
    const primary = humanPrimaryFirstFromSeed(e, style.openingSeed);
    if (out[primary] != null) out[primary] *= 2.6;
  }
  return out;
}

// How much a player of `elo` actually follows theory. Beginners know 1.e4 and
// 1.d4 but not eight moves of a mainline; strong players stay in the book much
// longer. Used to scale the opening book bonus (and the opening error damping).
function humanBookTrust(elo) {
  const e = Math.max(300, Math.min(2600, Math.round(elo) || 1200));
  return Math.max(0.35, Math.min(1, 0.4 + 0.6 * (e - 400) / 1800));
}

// Signature openings Human Mode keeps in its repertoire: the King's Gambit,
// Alien Gambit, Queen's Gambit, English (1.c4) and the popular online gambits
// (Danish, Evans, Halloween, Fried Liver, Stafford, Budapest, Benko, …).
// `history` is the observed UCI move list from the start position. Returns the
// set of next moves that stay inside one of these named lines (empty when the
// game has left them). Pure: unit-tested.
function humanRepertoireMoves(history) {
  const h = (history || []).filter(Boolean);
  const out = new Set();
  if (h.length > 16) return out;
  const prefix = h.join(' ');
  for (const line of HUMAN_REPERTOIRE_LINES) {
    const rest = !prefix ? line : (line.startsWith(prefix + ' ') ? line.slice(prefix.length + 1) : '');
    if (!rest) continue;
    const next = rest.split(/\s+/)[0];
    if (next) out.add(next);
  }
  return out;
}

// --- Human plans, threats and "going with the flow" -------------------------
// Bots are often spotted because they lack fear and switch between unrelated
// engine plans every move. Real players pick a simple plan (develop, attack a
// king, improve the worst piece, defend, simplify when ahead, complicate when
// behind, activate the king in the endgame), stick with it for several moves
// even when a slightly better engine move appears, and react when their own
// king or pieces are under threat.
function humanPhaseOf(board, moveNumber, explicit) {
  if (explicit) return explicit;
  if (moveNumber != null) {
    if (moveNumber <= 10) return 'opening';
    if (moveNumber > 30) return 'endgame';
    return 'middlegame';
  }
  if (board && boardNonPawnMaterial(board) <= 20) return 'endgame';
  return 'neutral';
}
// Loose danger estimate: how exposed is our king, and how much material is
// currently en prise to a cheaper/undefended attacker? Used by the plan
// chooser and the "fear" part of the human prior.
function humanThreatInfo(board, side) {
  const out = { danger: 0, kingDanger: 0, hangingValue: 0, inCheck: false };
  if (!board || !side) return out;
  const enemy = oppColor(side);
  out.inCheck = isInCheck(board, side);
  const king = findKing(board, side);
  if (king) {
    let attackedRing = 0;
    for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
      if (!dr && !df) continue;
      const rr = king.r + dr, ff = king.f + df;
      if (!inBoard(rr, ff)) continue;
      const p = board[rr][ff];
      if ((!p || pieceColor(p) === side) && isAttacked(board, rr, ff, enemy)) attackedRing++;
    }
    const kingAttackers = attackedBy(board, king.r, king.f, enemy).length;
    out.kingDanger = Math.min(1, kingAttackers * 0.20 + attackedRing * 0.07 + (out.inCheck ? 0.25 : 0));
  }
  let hang = 0;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = board[r][f];
    if (!p || pieceColor(p) !== side) continue;
    const t = p.toLowerCase();
    if (t === 'p' || t === 'k') continue;
    const val = PIECE_VALUE[t] || 0;
    const att = attackedBy(board, r, f, enemy);
    if (!att.length) continue;
    const def = attackedBy(board, r, f, side);
    if (!def.length) hang += val;
    else {
      const minAtt = Math.min(...att.map(x => PIECE_VALUE[x.toLowerCase()] || 0));
      if (minAtt < val) hang += val - minAtt;
    }
  }
  out.hangingValue = hang;
  out.danger = Math.max(0, Math.min(1, out.kingDanger + Math.min(0.55, hang / 14)));
  return out;
}
// Decide (or keep) a short human plan. `prevPlan` is the plan from our last
// turn; it survives 2-5 full moves so the bot finishes an idea instead of
// hopping to a new engine plan every move. Pure and idempotent for the same
// move number (re-analysing the same position returns the same plan).
function humanPlanUpdate(prevPlan, board, side, opts) {
  const o = opts || {};
  const style = o.style || {};
  const band = humanBandParams(o.elo);
  const moveNumber = o.moveNumber != null ? o.moveNumber : null;
  const nonPawn = board ? boardNonPawnMaterial(board) : 32;
  const phase = o.phase || (moveNumber != null
    ? (moveNumber <= 12 ? 'opening' : moveNumber > 30 || nonPawn <= 20 ? 'endgame' : 'middlegame')
    : (nonPawn <= 20 ? 'endgame' : nonPawn >= 34 ? 'opening' : 'middlegame'));
  const startMove = moveNumber != null ? moveNumber
    : (o.ply != null ? Math.floor(o.ply / 2) + 1 : 1);
  if (!board || !side) {
    return { kind: 'improve', side, startMove, untilMove: startMove + 2, targetSide: 'center', phase };
  }
  if (prevPlan && prevPlan.side === side && prevPlan.startMove === startMove &&
      prevPlan.untilMove >= startMove) return prevPlan;
  const enemy = oppColor(side);
  const threat = o.threatBefore || humanThreatInfo(board, side);
  const mat = o.materialDiff != null ? o.materialDiff
    : (materialFor(board, side) - materialFor(board, enemy));
  const ek = findKing(board, enemy);
  let enemyShield = 0;
  if (ek) {
    const dir = side === 'w' ? 1 : -1; // enemy pawns sit on the rank in front of their king
    for (let f = Math.max(0, ek.f - 1); f <= Math.min(7, ek.f + 1); f++) {
      const p = board[ek.r + dir] && board[ek.r + dir][f];
      if (p && p.toLowerCase() === 'p' && pieceColor(p) === enemy) enemyShield++;
    }
  }
  const enemyHomeRow = side === 'w' ? 0 : 7;
  const enemyExposed = !!ek && (enemyShield <= 1 || ek.r !== enemyHomeRow);
  const aggression = style.aggression != null ? style.aggression : 1;
  let desired = 'improve';
  if (threat.inCheck || threat.danger >= 0.55) desired = 'defend';
  else if (phase === 'opening') desired = 'develop';
  else if (mat >= 2.2) desired = 'convert';
  else if (mat <= -2.2) desired = 'complicate';
  else if (phase === 'endgame') desired = 'endgame';
  else if (enemyExposed && aggression >= 0.80) desired = 'attack';
  else if (aggression >= 1.18 && (startMove % 4) === 0) desired = 'attack';
  let kind = desired;
  let keptPrev = null;
  const stick = style.planStickiness != null ? style.planStickiness : 1;
  if (prevPlan && prevPlan.side === side && prevPlan.untilMove >= startMove) {
    const urgent = desired === 'defend' ||
      (desired === 'convert' && prevPlan.kind !== 'convert') ||
      (desired === 'complicate' && prevPlan.kind !== 'complicate');
    const phaseChanged = (prevPlan.kind === 'develop' && phase !== 'opening') ||
      (prevPlan.kind === 'endgame' && phase !== 'endgame') ||
      (prevPlan.kind === 'attack' && phase === 'endgame');
    const defendResolved = prevPlan.kind === 'defend' && desired !== 'defend';
    if (!urgent && !phaseChanged && !defendResolved) { kind = prevPlan.kind; keptPrev = prevPlan; }
  }
  const dur = Math.max(2, Math.round((2 + 3 * stick) *
    (kind === 'defend' ? 0.7 : kind === 'convert' ? 1.15 : 1)));
  // Keeping a plan preserves its original start/expiry so it cannot renew
  // forever; the expiry is what makes the bot eventually move on.
  return {
    kind, side,
    startMove: keptPrev ? keptPrev.startMove : startMove,
    untilMove: keptPrev ? keptPrev.untilMove : startMove + dur,
    targetSide: ek ? (ek.f >= 4 ? 'kingside' : 'queenside') : 'center',
    phase,
  };
}
function humanPlanPrior(plan, boardBefore, after, uci, side, opts) {
  const o = opts || {};
  if (!plan || !plan.kind || !boardBefore || !after || !uci) return 1;
  const band = humanBandParams(o.elo);
  const eNorm = Math.max(0, Math.min(1, (band.elo - 400) / 1800));
  const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
  const mover = boardBefore[F.r] && boardBefore[F.r][F.f];
  if (!mover || pieceColor(mover) !== side) return 1;
  const type = mover.toLowerCase();
  const target = boardBefore[T.r] && boardBefore[T.r][T.f];
  const targetType = target ? target.toLowerCase() : '';
  const isCapture = !!target && pieceColor(target) !== side;
  const isCastle = type === 'k' && Math.abs(T.f - F.f) === 2;
  const givesCheck = isInCheck(after, oppColor(side));
  const enemy = oppColor(side);
  const ek = findKing(boardBefore, enemy);
  let m = 1;
  const kind = plan.kind;
  if (kind === 'develop') {
    if ((type === 'n' || type === 'b') && (F.r === 0 || F.r === 7)) m *= 1.06;
    if (isCastle) m *= 1.10;
  } else if (kind === 'attack') {
    if (ek) {
      const d0 = Math.max(Math.abs(F.r - ek.r), Math.abs(F.f - ek.f));
      const d1 = Math.max(Math.abs(T.r - ek.r), Math.abs(T.f - ek.f));
      if (d1 < d0) m *= 1.10;
      else if (d1 > d0 && !isCapture && !givesCheck) m *= 0.90;
      const atk = attackSquares(after, T.r, T.f);
      if (atk.some(s => Math.abs(s.r - ek.r) <= 1 && Math.abs(s.f - ek.f) <= 1)) m *= 1.14;
      if (type === 'p') {
        const dir = side === 'w' ? -1 : 1;
        if (Math.abs(T.f - ek.f) <= 1 && (T.r - F.r) === dir) m *= 1.10;
      }
      if (type === 'q' && !isCapture && !givesCheck && d1 > d0) m *= 0.86;
    }
    if (givesCheck) m *= 1.06;
  } else if (kind === 'improve') {
    const central = T.f >= 2 && T.f <= 5 && T.r >= 2 && T.r <= 5;
    if ((type === 'n' || type === 'b') && central) m *= 1.06;
    if ((type === 'n' || type === 'b') && (T.f === 0 || T.f === 7)) m *= 0.90;
    if (type === 'r') {
      let ownP = 0, oppP = 0;
      for (let r = 0; r < 8; r++) {
        const p = after[r][T.f];
        if (p && p.toLowerCase() === 'p') { if (pieceColor(p) === side) ownP++; else oppP++; }
      }
      if (ownP === 0 && oppP === 0) m *= 1.12;
      else if (oppP === 0) m *= 1.06;
      if (!isCapture && !givesCheck && (T.r === 0 || T.r === 7)) m *= 0.90;
    }
    if (type === 'p' && T.f >= 2 && T.f <= 5) {
      const dir = side === 'w' ? -1 : 1;
      if ((T.r - F.r) === dir) m *= 1.04;
    }
  } else if (kind === 'defend') {
    const before = o.threatBefore || humanThreatInfo(boardBefore, side);
    const afterThreat = humanThreatInfo(after, side);
    const relief = before.danger - afterThreat.danger;
    if (relief >= 0.08) m *= 1.30;
    else if (relief >= 0.03) m *= 1.12;
    if (before.hangingValue >= 3) {
      const fromAttacked = attackedBy(boardBefore, F.r, F.f, enemy).length > 0;
      if (fromAttacked && type !== 'k' &&
          (relief > 0 || !isAttacked(after, T.r, T.f, enemy))) m *= 1.22;
      if (isCapture && target && pieceColor(target) === enemy && relief > 0) m *= 1.15;
    }
    if (before.inCheck && !isInCheck(after, side)) m *= 1.15;
    if (relief < 0.01 && !givesCheck && !isCapture && before.danger >= 0.45) m *= 0.65;
    if (isCastle) m *= 1.20;
  } else if (kind === 'convert') {
    const isTrade = isCapture && (PIECE_VALUE[targetType] || 0) >= (PIECE_VALUE[type] || 0);
    if (isTrade) m *= 1.18;
    else if (isCapture) m *= 1.10;
    if (givesCheck) m *= 1.06;
    if (type === 'p') m *= 1.04;
    if (type === 'q' && !isCapture && !givesCheck) m *= 0.92;
    if (isCastle) m *= 1.08;
  } else if (kind === 'complicate') {
    if (givesCheck) m *= 1.14;
    if (isCapture) m *= 1.06;
    if (ek) {
      const d0 = Math.max(Math.abs(F.r - ek.r), Math.abs(F.f - ek.f));
      const d1 = Math.max(Math.abs(T.r - ek.r), Math.abs(T.f - ek.f));
      if (d1 < d0) m *= 1.10;
      if (!isCapture && !givesCheck && type !== 'p' && d1 > d0) m *= 0.92;
    }
  } else if (kind === 'endgame') {
    const dir = side === 'w' ? -1 : 1;
    if (type === 'k') {
      const centerT = T.f >= 2 && T.f <= 5 && T.r >= 2 && T.r <= 5;
      const centerF = F.f >= 2 && F.f <= 5 && F.r >= 2 && F.r <= 5;
      if (centerT && !centerF) m *= 1.08 + 0.14 * eNorm;
      else if (!centerT && centerF) m *= 0.94;
    }
    if (type === 'p' && T.f === F.f) {
      let passed = true;
      for (let r = T.r + dir; r >= 0 && r < 8; r += dir) {
        for (let df = -1; df <= 1; df++) {
          const f2 = T.f + df;
          const q = (f2 >= 0 && f2 < 8) ? after[r][f2] : null;
          if (q && q.toLowerCase() === 'p' && pieceColor(q) === enemy) passed = false;
        }
      }
      if (passed) m *= 1.12 + 0.10 * eNorm;
    }
    if (type === 'r' && T.r === (side === 'w' ? 1 : 6)) m *= 1.06;
  }
  // Fear response applies under every non-forcing plan: if our king or a
  // piece is seriously threatened, moves that reduce the danger are preferred
  // and oblivious quiet moves on the other wing are damped.
  const beforeThreat = o.threatBefore || humanThreatInfo(boardBefore, side);
  if (beforeThreat.danger >= 0.35 && kind !== 'defend') {
    const afterThreat = humanThreatInfo(after, side);
    const relief = beforeThreat.danger - afterThreat.danger;
    if (relief >= 0.08) m *= 1.16;
    else if (relief < 0.02 && !givesCheck && !isCapture && kind !== 'attack' && kind !== 'complicate') m *= 0.82;
  }
  return m;
}

// How natural a move looks to a human of `elo`, as a multiplicative prior on
// the engine candidates. This is what stops Human Mode from playing "engine
// moves" that no human would consider in that position: early king/queen
// wandering, undeveloped-piece shuffling, ignoring free material, declining
// trades when ahead, etc. Kept deliberately mild — the engine eval still has
// the final say; the prior only breaks ties the way a person would.
function humanMovePrior(opts) {
  const o = opts || {};
  const board = o.boardBefore, uci = o.uci, side = o.side;
  if (!board || !uci || uci.length < 4) return 1;
  const band = humanBandParams(o.elo);
  const style = o.style || null;
  const aggression = style ? style.aggression : 1;
  const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
  if (!F || !T) return 1;
  const mover = board[F.r] && board[F.r][F.f];
  if (!mover || pieceColor(mover) !== side) return 1;
  const target = board[T.r] && board[T.r][T.f];
  const type = mover.toLowerCase();
  const targetType = target ? target.toLowerCase() : '';
  const isCapture = !!target && pieceColor(target) !== side;
  const isEp = type === 'p' && F.f !== T.f && !target;
  const isCastle = type === 'k' && Math.abs(T.f - F.f) === 2;
  const inCheckNow = isInCheck(board, side);
  const after = applyUci(board, uci);
  const givesCheck = isInCheck(after, oppColor(side));
  const moveNumber = o.moveNumber != null ? o.moveNumber : 1;
  const nonPawn = boardNonPawnMaterial(board);
  const opening = moveNumber <= 12 && nonPawn >= 30;
  const early = moveNumber <= 16;
  const endgame = moveNumber > 30 || nonPawn <= 20;
  let w = 1;

  // Material: humans grab, especially at low Elo, and prefer recaptures.
  if (isCapture || isEp) {
    const val = PIECE_VALUE[targetType] || 1;
    w *= 1 + band.captureBonus * (0.55 + 0.65 * val / 9) * aggression;
    if (o.lastOppTo) {
      const rec = sqToRC(o.lastOppTo);
      if (rec && T.r === rec.r && T.f === rec.f) w *= 1.5;
    }
    // Ahead? Trade down. Behind? Keep pieces on and create chances.
    if (o.materialDiff != null) {
      if (o.materialDiff >= 1.5) w *= 1.16;
      else if (o.materialDiff <= -1.5 && val <= (PIECE_VALUE[type] || 0)) w *= 0.8;
    }
  }
  if (givesCheck) w *= 1 + band.checkBonus * (0.8 + 0.4 * aggression);
  if (isCastle) w *= 1.7;
  if (uci[4]) w *= 1.6; // promotion: always take it

  // Opening: play a book move, develop, don't wander with king/queen/rooks.
  // Book trust scales with rating: a 600 knows the first move or two, not a
  // full mainline; a 2200 stays in theory much longer.
  if (opening) {
    const trust = humanBookTrust(band.elo);
    if (o.bookWeights) {
      const bw = o.bookWeights[uci];
      if (bw != null && bw > 0) {
        // Scale the opening bonus by the move's share of the empirical opening
        // mix: 1.e4 (share 1.0) gets the full boost, 1.a3 (share ~0.002) is
        // treated as the rare sideline it is instead of being boosted like a
        // mainline just because it appears in the book.
        const vals = Object.keys(o.bookWeights).map(k => o.bookWeights[k]);
        const maxW = Math.max.apply(null, vals.concat([1e-9]));
        const rel = bw / maxW;
        w *= 1 + trust * (0.35 + 0.85 * Math.sqrt(rel));
        if (rel < 0.05) w *= 0.55;
      } else {
        w *= (1 - trust * 0.72);
      }
    } else if (o.bookMoves && o.bookMoves.length)
      w *= o.bookMoves.indexOf(uci) >= 0 ? (1 + trust * 1.4) : (1 - trust * 0.60);
    if ((type === 'n' || type === 'b') && (F.r === 0 || F.r === 7)) w *= 1.28;
    if (type === 'q') w *= 0.45 + 0.4 * Math.min(1, Math.max(0, (band.elo - 400) / 2000));
    if (type === 'k' && !isCastle) w *= inCheckNow ? 1 : 0.18;
    if (type === 'r') w *= (isCapture || givesCheck) ? 0.85 : 0.5;
    if (type === 'p' && (F.f === 0 || F.f === 7) && T.f === F.f && !isCapture) w *= 0.75;
  } else if (!endgame && !inCheckNow && type === 'k' && !isCastle && !isCapture && !givesCheck) {
    // Aimless king strolls outside the endgame are a bot tell, not a human plan.
    w *= 0.35;
  }
  if (type === 'r' && !isCapture && !givesCheck && !isCastle) {
    if (early) w *= 0.6; // early rook lifts/rook shuffles are rarely human
    else if (o.lastOwnFrom && o.lastOwnFrom === uci.slice(0, 2)) w *= 0.7;
  }
  if (type === 'q' && !isCapture && !givesCheck && early) w *= 0.78;

  // Avoid shuffling the same piece / aimless retreats.
  if (o.lastOwnFrom && o.lastOwnFrom === uci.slice(0, 2) && !isCapture && !givesCheck) w *= 0.65;
  if (o.lastOwnTo && o.lastOwnTo === uci.slice(2, 4) && !isCapture && !givesCheck) w *= 0.6;

  // Natural square choices: knights belong near the centre, not on the rim.
  if (type === 'n' && (T.f === 0 || T.f === 7)) w *= 0.75;
  if ((type === 'n' || type === 'b') && T.f >= 2 && T.f <= 5 && T.r >= 2 && T.r <= 5) w *= 1.12;

  // Endgame king activity: strong players walk the king in, weak ones forget.
  if (endgame && type === 'k' && !isCastle)
    w *= 0.7 + 0.5 * Math.min(1, Math.max(0, (band.elo - 600) / 1600));
  // Clearly lost: humans look for complications (checks) rather than quiet.
  if (o.materialDiff != null && o.materialDiff <= -3 && !isCapture && !givesCheck) w *= 0.85;

  // Plan / flow prior: stick to one idea for several moves, react to threats
  // (fear), simplify when winning, complicate when losing, activate the king
  // and push passed pawns in the endgame.
  const plan = o.plan || humanPlanUpdate(null, board, side, {
    elo: band.elo, style, moveNumber: o.moveNumber, phase: o.phase,
    materialDiff: o.materialDiff, threatBefore: o.threatBefore,
  });
  w *= humanPlanPrior(plan, board, after, uci, side, {
    elo: band.elo, threatBefore: o.threatBefore,
  });

  return Math.max(0.04, Math.min(6, w));
}

// Tilt / momentum. Humans do not blunder at a constant rate: one bad move
// makes the next one likelier (frustration, clock drain, a plan that just
// failed), and a run of good moves calms them down. A trivial pure state
// machine so games have momentum instead of independent random errors.
function humanFormUpdate(form, ev) {
  const prev = (typeof form === 'number') ? form : (form && form.tilt) || 0;
  const e = ev || {};
  const loss = e.lossCp != null ? e.lossCp : 0;
  let tilt = Math.max(0, Math.min(1, prev));
  let streak = (form && form.streak) || 0;
  if (e.collapsed || loss >= 200) {
    tilt = Math.min(1, tilt * 0.55 + 0.5 + (e.collapsed ? 0.1 : 0));
    streak += 1;
  } else if (e.played && loss >= 60) {
    // A normal mistake (not a full blunder) also rattles a human a little.
    tilt = Math.min(1, tilt * 0.80 + 0.16);
    streak += 1;
  } else if (e.played) {
    tilt = Math.max(0, tilt * 0.72 - 0.015);
    streak = 0;
  } else {
    tilt = Math.max(0, tilt * 0.9); // opponent's move: a little time passes
  }
  return { tilt, streak };
}

// Legal moves for `color` from a board-only position. Promotions expand to
// all four pieces; castling is generated when the king and rook still sit on
// their home squares, the path is empty and none of the crossed squares is
// attacked (rights that were lost by an earlier king/rook move can be passed
// via opts.castleLost). En passant is still not generated (it depends on the
// opponent's previous move, which a board-only helper cannot know). Legality
// = own king not left in check. Used for plausible Human Mode slips and
// unit-tested against known counts.
function legalMoves(board, color, opts) {
  if (!board || !color) return [];
  const o = opts || {};
  const out = [];
  const push = (from, to, promo) => out.push(from + to + (promo || ''));
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = board[r][f];
    if (!p || pieceColor(p) !== color) continue;
    const type = p.toLowerCase(), from = rcToSq(r, f);
    if (type === 'p') {
      const dir = color === 'w' ? -1 : 1;
      const startRow = color === 'w' ? 6 : 1;
      const lastRow = color === 'w' ? 0 : 7;
      const oneR = r + dir;
      const addPawn = (tr, tf) => {
        if (tr === lastRow) { for (const pr of ['q', 'r', 'b', 'n']) push(from, rcToSq(tr, tf), pr); }
        else push(from, rcToSq(tr, tf), '');
      };
      if (inBoard(oneR, f) && !board[oneR][f]) {
        addPawn(oneR, f);
        const twoR = r + 2 * dir;
        if (r === startRow && !board[twoR][f]) push(from, rcToSq(twoR, f), '');
      }
      for (const df of [-1, 1]) {
        const tf = f + df, tr = oneR;
        if (!inBoard(tr, tf)) continue;
        const tgt = board[tr][tf];
        if (tgt && pieceColor(tgt) !== color) addPawn(tr, tf);
      }
    } else {
      for (const s of attackSquares(board, r, f)) {
        const tgt = board[s.r][s.f];
        if (!tgt || pieceColor(tgt) !== color) push(from, rcToSq(s.r, s.f), '');
      }
    }
  }
  // Castling from the placement-implied rights (minus any revoked mask).
  const rights = castlingField(board, o.castleLost);
  if (rights !== '-' && !isInCheck(board, color)) {
    const homeR = color === 'w' ? 7 : 0;
    const kingCh = color === 'w' ? 'K' : 'k';
    const kingRight = color === 'w' ? 'K' : 'k';
    const queenRight = color === 'w' ? 'Q' : 'q';
    if (board[homeR][4] === kingCh) {
      const opp = oppColor(color);
      if (rights.indexOf(kingRight) >= 0 && !board[homeR][5] && !board[homeR][6] &&
          !isAttacked(board, homeR, 5, opp) && !isAttacked(board, homeR, 6, opp))
        out.push(rcToSq(homeR, 4) + rcToSq(homeR, 6));
      if (rights.indexOf(queenRight) >= 0 && !board[homeR][1] && !board[homeR][2] && !board[homeR][3] &&
          !isAttacked(board, homeR, 3, opp) && !isAttacked(board, homeR, 2, opp))
        out.push(rcToSq(homeR, 4) + rcToSq(homeR, 2));
    }
  }
  return out.filter(u => !isInCheck(applyUci(board, u), color));
}

// Plausible off-candidate human slips. Research §7.5 bans injecting random
// legal moves: a human's out-of-the-blue error is a natural capture, check,
// recapture, castle or developing move that turns out to lose to a tactic —
// NEVER an aimless king stroll, early rook shuffle, or a piece hung for
// nothing in one move. Returns [{uci, weight}] of such legal moves that are
// not already engine candidates (`considered`). Empty when no natural move
// exists (the caller then plays from the real candidate pools instead).
function humanSlipMoves(board, side, opts) {
  const o = opts || {};
  if (!board || !side) return [];
  const band = humanBandParams(o.elo);
  const style = o.style || null;
  const aggression = style ? style.aggression : 1;
  const considered = o.considered || new Set();
  const moveNumber = o.moveNumber != null ? o.moveNumber : 1;
  const out = [];
  for (const uci of legalMoves(board, side, { castleLost: o.castleLost })) {
    if (considered.has(uci)) continue;
    const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
    const mover = board[F.r] && board[F.r][F.f];
    if (!mover || pieceColor(mover) !== side) continue;
    const type = mover.toLowerCase();
    const target = board[T.r] && board[T.r][T.f];
    const isCapture = !!target && pieceColor(target) !== side;
    const isEp = type === 'p' && F.f !== T.f && !target;
    const isCastle = type === 'k' && Math.abs(T.f - F.f) === 2;
    if (type === 'k' && !isCastle) continue; // never a king stroll as a slip
    const after = applyUci(board, uci);
    const givesCheck = isInCheck(after, oppColor(side));
    if (type === 'r' && !isCapture && !givesCheck &&
        (moveNumber <= 24 || (o.lastOwnFrom && o.lastOwnFrom === uci.slice(0, 2)))) continue;
    // Immediate material risk on the destination square: if attackers exist
    // and either there is no defender or a cheaper attacker, the move drops
    // material. Slips may drop a pawn (human), never hand over a piece for nothing.
    let risk = 0;
    if (!isCastle) {
      const attackers = attackedBy(after, T.r, T.f, oppColor(side));
      const defenders = attackedBy(after, T.r, T.f, side);
      if (attackers.length) {
        const moverVal = PIECE_VALUE[type] || 0;
        const capVal = isCapture ? (PIECE_VALUE[target.toLowerCase()] || 0) : (isEp ? 1 : 0);
        const aVal = Math.min(...attackers.map(p => PIECE_VALUE[p.toLowerCase()] || 0));
        if (!defenders.length) risk = Math.max(0, moverVal - capVal);
        else if (aVal < moverVal) risk = Math.max(0, moverVal - aVal - capVal);
      }
    }
    if (risk >= 3) continue;
    let w = 1;
    if (isCastle) w *= 1.8;
    if (isCapture || isEp) {
      const val = isCapture ? (PIECE_VALUE[target.toLowerCase()] || 1) : 1;
      w *= 1 + band.captureBonus * (0.55 + 0.65 * val / 9) * aggression;
      if (o.lastOppTo && uci.slice(2, 4) === o.lastOppTo) w *= 1.5;
    }
    if (givesCheck) w *= 1 + band.checkBonus * (0.8 + 0.4 * aggression);
    if (uci[4]) w *= 1.6;
    if (type === 'p') w *= (T.f >= 2 && T.f <= 5) ? 1.15 : 0.85;
    if ((type === 'n' || type === 'b') && T.r >= 2 && T.r <= 5 && T.f >= 2 && T.f <= 5) w *= 1.2;
    if (type === 'q' && !isCapture && !givesCheck) w *= 0.65;
    if (o.lastOwnTo && uci.slice(2, 4) === o.lastOwnTo && !isCapture && !givesCheck) w *= 0.5;
    out.push({ uci, weight: w });
  }
  return out;
}

// Pick a move like a human of `elo` from engine candidates
// ([{uci, scoreWhite}]). opts: {boardBefore, side, candidates, elo, rng,
// complexity (0..1), timePressure (0..1), tilt (0..1), style (humanNewStyle),
// bookWeights (humanBookWeights), moveNumber, materialDiff, lastOppTo,
// lastOwnFrom, lastOwnTo, castleLost, collapseProb (slip override, tests)}.
// Returns {uci, collapsed, kind, lossCp} or null when there are no candidates;
// `kind` is 'top' | 'near' | 'mistake' | 'blunder' | 'slip' | 'book' (the
// last one chosen directly from the opening repertoire, possibly outside the
// engine's MultiPV candidates), and `collapsed` is true only for an
// off-candidate slip (no engine loss for those).
function humanPickMove(opts) {
  const o = opts || {};
  const boardBefore = o.boardBefore, side = o.side;
  const candsIn = (o.candidates || []).filter(c => c && c.uci && c.uci.length >= 4);
  if (!candsIn.length) return null;
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  const params = humanBandParams(o.elo);
  const style = Object.assign({ aggression: 1, errorBias: 1, speed: 1, patience: 1,
    planStickiness: 1, gambitTendency: 1 }, o.style || {});
  const tilt = Math.max(0, Math.min(1, o.tilt != null ? o.tilt : (o.form && o.form.tilt) || 0));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const scoreCp = (c) => { const v = scoreForColor(c.scoreWhite, side); return v == null ? 0 : v * 100; };

  // De-duplicate (the bestmove can repeat a MultiPV line) and sort best-first.
  const seen = new Set();
  const scored = [];
  for (const c of candsIn) {
    if (seen.has(c.uci)) continue;
    seen.add(c.uci);
    scored.push({ uci: c.uci, cp: scoreCp(c) });
  }
  scored.sort((a, b) => b.cp - a.cp);
  const bestCp = scored[0].cp;
  const complexity = clamp(o.complexity != null ? o.complexity : 0.5, 0, 1);
  const pressure = clamp(o.timePressure || 0, 0, 1);
  const moveNumber = o.moveNumber != null ? o.moveNumber : null;
  const phase = o.phase || humanPhaseOf(boardBefore, moveNumber, null);
  const threatBefore = boardBefore && side ? humanThreatInfo(boardBefore, side) : null;
  // Human plan: keep the previous idea alive when it still makes sense, and
  // fall back to a sensible opening/middlegame/endgame plan otherwise.
  const plan = (boardBefore && side)
    ? humanPlanUpdate(o.plan || null, boardBefore, side, {
        elo: params.elo, style, moveNumber, phase: o.phase,
        materialDiff: o.materialDiff, threatBefore,
        ply: o.history ? o.history.length : null,
      })
    : null;

  // Opening repertoire: humans play known opening moves from memory, weighted
  // by what players of this Elo actually choose (first moves/replies match
  // the Lichess 174M-game frequencies; named gambits are rare and
  // personality-dependent). This is the only path that may deliberately pick
  // a legal book move outside the engine candidates. It is still allowed
  // when the history leaves the engine's MultiPV window, and it uses the
  // Elo-dependent book depth: beginners leave theory after a few plies,
  // stronger players follow it much longer.
  if (o.bookWeights && boardBefore && side && !o.noBook) {
    const legal = legalMoves(boardBefore, side, { castleLost: o.castleLost });
    if (legal.length) {
      const legalSet = new Set(legal);
      const bookChoices = Object.keys(o.bookWeights)
        .filter(u => o.bookWeights[u] > 0 && legalSet.has(u));
      if (bookChoices.length) {
        const trust = humanBookTrust(params.elo);
        const histLen = (o.history || []).length;
        const inDepth = histLen < humanBookDepthPlies(params.elo);
        const bookProb = clamp((0.56 + 0.40 * trust) * (inDepth ? 1 : 0.55), 0, 0.94);
        if (rng() < bookProb) {
          let sum = 0;
          const ws = bookChoices.map(u => {
            const w = Math.max(0.0001, o.bookWeights[u]);
            sum += w; return w;
          });
          let roll = rng() * sum, chosenBook = bookChoices[bookChoices.length - 1];
          for (let i = 0; i < bookChoices.length; i++) {
            roll -= ws[i];
            if (roll <= 0) { chosenBook = bookChoices[i]; break; }
          }
          return { uci: chosenBook, collapsed: false, kind: 'book', lossCp: null, book: true, plan };
        }
      }
    }
  }

  // Phase / time-pressure / fatigue error multipliers. `neutral` (unknown
  // phase, e.g. the fixed-position acceptance harness) leaves the calibrated
  // baseline untouched.
  const phaseErr = phase === 'opening' ? params.openingErrMul
    : phase === 'endgame' ? params.endgameErrMul : 1;
  const fatigue = moveNumber != null ? clamp((moveNumber - 30) / 50, 0, 1) : 0;
  const compScale = 0.85 + 0.30 * complexity;

  // Plausible off-candidate "slips" (see humanSlipMoves) are more likely in
  // messy positions, in time trouble, and while tilted — but they are ALWAYS
  // natural human moves, never a random legal move or king/rook shuffle.
  let slipP = o.collapseProb != null ? o.collapseProb
    : params.collapseProb * (0.5 + complexity) * (1 + 2 * pressure) *
      style.errorBias * (1 + 0.9 * tilt) * phaseErr * (1 + 0.25 * fatigue);
  slipP = clamp(slipP, 0, 0.3);

  // Natural-move prior for every engine candidate (includes plan/flow and fear).
  const priorOf = (uci) => humanMovePrior({
    boardBefore, uci, side, elo: params.elo, style, plan,
    bookMoves: o.bookMoves, bookWeights: o.bookWeights, moveNumber: o.moveNumber,
    phase: phase === 'neutral' ? undefined : phase,
    materialDiff: o.materialDiff, lastOppTo: o.lastOppTo,
    lastOwnFrom: o.lastOwnFrom, lastOwnTo: o.lastOwnTo,
    threatBefore,
  });

  // Engine candidates are classified into severity pools. Error candidates
  // that only an engine would consider (aimless king strolls, early rook
  // shuffles) are kept out of the error pools entirely: humans do not make
  // those "mistakes", they make smaller understandable ones.
  const inCheckNow = boardBefore && side ? isInCheck(boardBefore, side) : false;
  const endgamePhase = moveNumber != null ? (moveNumber > 30 || (boardBefore && boardNonPawnMaterial(boardBefore) <= 20))
    : (boardBefore ? boardNonPawnMaterial(boardBefore) <= 20 : false);
  const openingPhase = moveNumber != null ? moveNumber <= 16
    : (boardBefore ? boardNonPawnMaterial(boardBefore) >= 34 : false);
  const implausibleError = (uci) => {
    if (!boardBefore || !side) return false;
    const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
    const mv = boardBefore[F.r] && boardBefore[F.r][F.f];
    if (!mv || pieceColor(mv) !== side) return false;
    const t = mv.toLowerCase();
    const isCastle = t === 'k' && Math.abs(T.f - F.f) === 2;
    if (t === 'k' && !isCastle && !inCheckNow && !endgamePhase) return true;
    if (t === 'r' && openingPhase) {
      const tg = boardBefore[T.r] && boardBefore[T.r][T.f];
      const isCap = !!tg && pieceColor(tg) !== side;
      if (!isCap && !isInCheck(applyUci(boardBefore, uci), oppColor(side))) return true;
    }
    return false;
  };
  const topPool = [], nearPool = [], mistakePool = [], blunderPool = [];
  for (const s of scored) {
    const loss = Math.max(0, bestCp - s.cp);
    const item = { uci: s.uci, loss, prior: priorOf(s.uci) };
    if (loss <= 10) topPool.push(item);
    else if (loss <= 60) nearPool.push(item);
    else if (implausibleError(s.uci)) continue; // not a human "mistake"
    else if (loss <= 200) mistakePool.push(item);
    else blunderPool.push(item);
  }

  const pickWeighted = (arr, temp, floor) => {
    if (arr.length === 1) return arr[0];
    const base = floor || 0;
    let sum = 0;
    const ws = arr.map(it => {
      // Within a band, prefer the smaller loss (above the band floor) but let
      // the human move prior speak — captures/checks/book/plan get their due.
      const w = it.prior * Math.exp(-Math.max(0, it.loss - base) / Math.max(1, temp));
      sum += w;
      return w;
    });
    if (sum <= 0) return arr[0];
    let roll = rng() * sum;
    for (let i = 0; i < arr.length; i++) {
      roll -= ws[i];
      if (roll <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  };

  // Tilt shifts mass from the top pool into the error pools; a confident run
  // does the opposite. Error bands are separate so catastrophes stay rare at
  // every Elo even when the engine's list of alternatives is sharp. Time
  // pressure and fatigue add errors (especially blunders) the way they do for
  // humans; a quiet book opening damps them.
  let topProb = clamp(params.topProb * (1 - 0.35 * tilt) *
    (1 - 0.10 * pressure) * (1 - 0.05 * fatigue), 0.08, 0.92);
  const errScale = style.errorBias * (1 + 0.8 * tilt) * phaseErr *
    compScale * (1 + 1.25 * pressure) * (1 + 0.25 * fatigue);
  let mistakeProb = params.mistakeProb * errScale;
  let blunderProb = params.blunderProb * errScale * (1 + 0.35 * pressure);
  let slipProb = clamp(slipP, 0, 0.25);
  const errBudget = Math.max(0, 0.94 - topProb);
  const errTot = mistakeProb + blunderProb + slipProb;
  if (errTot > errBudget && errTot > 0) {
    const k = errBudget / errTot;
    mistakeProb *= k; blunderProb *= k; slipProb *= k;
  }
  // In the opening, humans follow a repertoire: more top-line picks, far fewer
  // outright errors, and book moves (already boosted by humanMovePrior) decide
  // which first move they play. Off-book "plausible" moves get almost no room.
  const openingBook = !!(o.bookWeights && moveNumber != null && moveNumber <= 8);
  const hasBookCand = !!(o.bookWeights && scored.some(s => o.bookWeights[s.uci] != null));
  if (openingBook && hasBookCand) {
    const trust = humanBookTrust(params.elo);
    topProb = clamp(topProb + 0.12 * trust, 0.08, 0.92);
    const damp = 1 - 0.4 * trust;
    mistakeProb *= damp; blunderProb *= damp; slipProb *= damp;
    const nearHasBook = nearPool.some(it => o.bookWeights[it.uci] != null);
    if (nearPool.length && !nearHasBook) {
      const errNow = mistakeProb + blunderProb + slipProb;
      topProb = clamp(topProb + Math.max(0, 1 - topProb - errNow) * 0.72 * trust, 0.08, 0.92);
    }
  }

  // Weights of every category (sum starts at 1). A category with no available
  // pick hands its allocation to the top-move pool rather than inflating a
  // worse error band — in sharp positions with only catastrophic alternatives
  // a human plays the best move more often, they do not blunder more.
  let wTop = topProb;
  let wNear = Math.max(0, 1 - topProb - mistakeProb - blunderProb - slipProb);
  let wMis = mistakeProb, wBl = blunderProb;
  if (!nearPool.length) { wTop += wNear; wNear = 0; }
  if (!mistakePool.length) { wTop += wMis; wMis = 0; }
  if (!blunderPool.length) { wTop += wBl; wBl = 0; }
  const u = rng();
  let chosen = null, chosenKind = 'top';
  if (u < wTop) { chosen = pickWeighted(topPool, 10); chosenKind = 'top'; }
  else if (u < wTop + wNear) { chosen = pickWeighted(nearPool, params.temperatureCp, 10); chosenKind = 'near'; }
  else if (u < wTop + wNear + wMis) { chosen = pickWeighted(mistakePool, params.mistakeTempCp, 60); chosenKind = 'mistake'; }
  else if (u < wTop + wNear + wMis + wBl) { chosen = pickWeighted(blunderPool, params.blunderTempCp, 200); chosenKind = 'blunder'; }
  else {
    // Plausible off-candidate slip (if any natural safe move exists).
    const slips = boardBefore && side ? humanSlipMoves(boardBefore, side, {
      elo: params.elo, style, considered: new Set(scored.map(s => s.uci)),
      moveNumber: o.moveNumber, lastOppTo: o.lastOppTo,
      lastOwnFrom: o.lastOwnFrom, lastOwnTo: o.lastOwnTo, castleLost: o.castleLost,
    }) : [];
    if (slips.length) {
      let sum = 0;
      const ws = slips.map(it => { sum += it.weight; return it.weight; });
      let roll = rng() * sum, pickU = slips[slips.length - 1].uci;
      for (let i = 0; i < slips.length; i++) {
        roll -= ws[i];
        if (roll <= 0) { pickU = slips[i].uci; break; }
      }
      return { uci: pickU, collapsed: true, kind: 'slip', lossCp: null, plan };
    }
    chosen = pickWeighted(topPool, 10); chosenKind = 'top';
  }
  return { uci: chosen.uci, collapsed: false, kind: chosenKind, lossCp: chosen.loss, plan };
}

// How long a human of this Elo "thinks" before playing a move. Research
// (Chess.com 3+0 study, Oxi 30k-position study, 12M-game clock analysis):
//  - humans are heavily right-skewed (log-normal): mostly quick, occasional
//    genuine tanks
//  - inverted-U by phase: opening fast (and faster still at high Elo),
//    middlegame slowest, endgame quicker
//  - stronger players have MORE timing variability (higher sigma, more
//    reflex/instant moves) and a longer critical-think tail
//  - think times are autocorrelated (AR(1), rho ~0.35-0.42): quick streaks
//    and slow streaks happen
//  - easy recaptures/book moves are near-instant; blunders are banged out;
//    critical positions get a real think
//  - time trouble (<20-30s) speeds up and suppresses long thinks; being
//    ahead on the clock buys longer thinks
//  - longer time controls use more real clock per move (time-management is
//    the strongest rating signal in the 1M-game Lichess study)
// opts: {elo, mode, complexity, isCapture, isCheck, isRecapture, isBook,
// isFirstMove, isCritical, moveNumber, phase, materialDiff, isBlunder, tilt,
// style, myTimeMs, oppTimeMs, oppPaceMs, prevThinkMs, rng}. Returns ms.
// The floor is 160ms (80ms only in a genuine scramble, <15s left), so moves
// are never truly instant, while a reflex mixture makes many moves 160-420ms.
function humanThinkDelayMs(opts) {
  const o = opts || {};
  const params = humanBandParams(o.elo);
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  const style = Object.assign({ speed: 1, patience: 1 }, o.style || {});
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const complexity = clamp(o.complexity != null ? o.complexity : 0.5, 0, 1);
  const modeScale = o.mode === 'puzzle-rush' ? 0.45 : o.mode === 'puzzle' ? 0.8 : 1;
  const myMs = o.myTimeMs != null ? o.myTimeMs : null;
  const oppMs = o.oppTimeMs != null ? o.oppTimeMs : null;
  const fastClock = myMs != null && myMs <= 75000;
  const timeShort = myMs != null && myMs < 15000;
  const floorMs = timeShort ? 80 : 160;
  const eNorm = clamp((params.elo - 400) / 2000, 0, 1);
  const base = params.thinkBaseMs; // ~430ms @600 .. ~1160ms @2200 .. 1380 @2600
  let median = base * (0.6 + complexity * 1.35) * modeScale;

  // Inverted-U phase timing: opening fast (more so at high Elo — pattern
  // recognition), middlegame slowest, endgame faster again. When no phase is
  // supplied (fixed-position tests/harness) this stays 1.0.
  if (o.phase === 'opening') median *= 0.86 - 0.28 * eNorm;
  else if (o.phase === 'middlegame') median *= 1.04;
  else if (o.phase === 'endgame') median *= 0.64 - 0.04 * eNorm;

  // Book/opening moves are fast — humans know them; recaptures are reflexes.
  const earlyMove = o.moveNumber != null && o.moveNumber <= 2;
  if (o.isBook || earlyMove) median *= 0.55;
  if (o.isFirstMove) median *= 1.15; // settling into the game
  if (o.isRecapture) median *= 0.30;
  else if (o.isCapture || o.isCheck) median *= 0.68;
  // Critical positions get a real think; dead-won/dead-lost ones get rushed.
  if (o.isCritical) median *= 1.55;
  if (o.materialDiff != null && Math.abs(o.materialDiff) >= 3) median *= 0.82;
  if (o.isBlunder) median *= 0.72; // humans bang out their blunders
  if (o.tilt) median *= (1 - 0.18 * clamp(o.tilt, 0, 1)); // frustrated = quicker
  median *= style.speed;

  // Time-control scale: with 5/10-minute clocks humans think noticeably longer
  // per move than in 3+0, without touching the 1-minute bullet scaling below.
  let tcFactor = 1;
  if (myMs != null && !fastClock) {
    tcFactor = clamp(1 + (myMs - 75000) / 300000 * 0.85, 1, 2.7);
  } else if (myMs == null) {
    tcFactor = o.mode === 'game' ? 1.15 : 1;
  }
  median *= tcFactor;

  // Clock pressure: absolute remaining time first, then relative to opponent.
  // <30s is the documented panic zone (Oxi: humans play faster and worse
  // under 20s); <=75s is the 1-minute bullet range.
  let clockFactor = 1;
  if (myMs != null) {
    if (myMs < 15000) clockFactor = 0.30;
    else if (myMs < 30000) clockFactor = 0.45;
    else if (fastClock) clockFactor = 0.45;
    else if (myMs < 180000) clockFactor = 0.85;
    if (oppMs != null && oppMs > 0) {
      const ratio = myMs / oppMs;
      if (ratio < 0.5) clockFactor *= 0.55;
      else if (ratio < 0.8) clockFactor *= 0.8;
      else if (ratio > 2) clockFactor *= 1.25;
      else if (ratio > 1.3) clockFactor *= 1.1;
    }
  }
  median *= clockFactor;

  // Reflex / near-instant mixture: humans "just play" obvious moves, book
  // moves, recaptures and forced replies. The rate rises with Elo (instant
  // moves 32% @1200 -> 53% @2800 in 3+0) and in fast clocks / simple endgames.
  let quickChance = params.quickRate;
  if (o.isBook || earlyMove) quickChance += 0.20;
  if (o.isRecapture) quickChance += 0.34;
  else if (o.isCapture || o.isCheck) quickChance += 0.14;
  if (o.isFirstMove) quickChance *= 0.45;
  if (o.isCritical) quickChance *= 0.30;
  if (o.isBlunder) quickChance += 0.10;
  if (timeShort || fastClock) quickChance += 0.14;
  if (o.phase === 'opening') quickChance += 0.04;
  if (o.phase === 'endgame') quickChance += 0.05;
  quickChance = clamp(quickChance, 0.02, 0.62);
  const quick = rng() < quickChance;
  let delay;
  if (quick) {
    // Snap/reflex move: very short but still above the human floor.
    delay = floorMs + rng() * (timeShort ? 140 : 260);
    if (fastClock) delay = Math.min(delay, Math.max(400, myMs * 0.08));
    return Math.round(Math.max(floorMs, Math.min(900, delay)));
  }

  // Log-normal think time: real human clocks are right-skewed with a heavy
  // tail — mostly quick, sometimes a genuine tank — not a symmetric bell.
  // Sigma rises with Elo (time-management variability +53% across the ladder).
  const u1 = Math.max(1e-6, rng()), u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const sigma = params.thinkSigma;
  delay = median * Math.exp(sigma * z - 0.5 * sigma * sigma);

  // An occasional deliberate tank, suppressed when short of time or when the
  // move is a reflex (recapture/book). Stronger players tank a little more
  // selectively; personality scales how often. In a fast clock (bullet)
  // tanks stay short — long thinks there lose on time.
  const tankChance = (0.025 + complexity * 0.05) * style.patience * (0.8 + 0.4 * eNorm);
  if ((fastClock || clockFactor >= 0.55) && !timeShort && !o.isRecapture && !o.isBook && rng() < tankChance)
    delay *= fastClock ? 1.35 + rng() * 1.25 : 1.9 + rng() * 2.3;

  // AR(1) autocorrelation: people have quick streaks and slow streaks. Each
  // move's log-time is pulled toward the previous own think time
  // (rho ~0.34 @600 -> ~0.42 @2200), without flattening the move-level noise.
  if (o.prevThinkMs != null && o.prevThinkMs > 0) {
    const rho = 0.32 + 0.10 * eNorm;
    const prev = clamp(o.prevThinkMs, 100, 30000);
    delay = Math.exp((1 - rho) * Math.log(Math.max(40, delay)) + rho * Math.log(prev));
  }

  // Pace matching: keep the opponent's tempo without flattening our own
  // variation — if they average 800ms/move we don't spend 5s, and if they
  // think for 4s we don't blitz every move. Blend is deliberately under half
  // so the two players' timing patterns never synchronise. Clock drift
  // correction: a big time surplus gets spent a little each move. With a
  // fast clock, a slow opponent must not drag our own clock down.
  if (o.oppPaceMs != null && o.oppPaceMs > 0) {
    let paceDelay = delay * 0.62 + o.oppPaceMs * 0.38;
    if (fastClock) paceDelay = Math.min(paceDelay, delay * 1.25 + 100);
    if (myMs != null && oppMs != null) {
      const gap = myMs - oppMs;
      if (gap > 30000) paceDelay += Math.min(fastClock ? 200 : 2500, gap * 0.02);
      else if (gap < -30000) paceDelay *= 0.8;
    }
    delay = paceDelay;
  }
  // Final human jitter (after pace blending, so times never march in lockstep).
  delay *= 0.85 + rng() * 0.32;
  const cap = o.mode === 'puzzle-rush' ? 2600 : o.mode === 'puzzle' ? 6000
    : (myMs != null && myMs > 180000 ? 12000 : 9000);
  // A single bullet move should never eat a large slice of the remaining
  // clock (at most ~8% when under 75s, with a 400ms floor for quick turns).
  if (fastClock) delay = Math.min(delay, Math.max(400, myMs * 0.08));
  return Math.round(Math.max(floorMs, Math.min(cap, delay)));
}

// Elo expected score (0..1) of a player rated `elo` against `oppElo` — the
// long-run average result (win=1, draw=0.5) the Elo system predicts. Human
// Mode's per-band mistake rates are calibrated so this is roughly what its
// results average out to against equal/stronger/weaker opposition, with
// normal game-to-game variance around it (never the same result twice).
function humanExpectedScore(elo, oppElo) {
  const diff = (oppElo || 0) - (elo || 0);
  return 1 / (1 + Math.pow(10, diff / 400));
}

function moveLabel(boardBefore, uci) {
  const { from, to, promo } = uciParts(uci);
  const F = sqToRC(from), T = sqToRC(to);
  const piece = boardBefore[F.r][F.f];
  if (!piece) return from + '→' + to;
  const type = piece.toLowerCase();
  if (type === 'k' && Math.abs(T.f - F.f) === 2) return T.f === 6 ? 'O-O' : 'O-O-O';
  const name = PIECE_NAME[type];
  const isEp = type === 'p' && F.f !== T.f && !boardBefore[T.r][T.f] &&
    boardBefore[F.r][T.f] && boardBefore[F.r][T.f].toLowerCase() === 'p';
  const cap = boardBefore[T.r][T.f] ? ' x' + PIECE_NAME[boardBefore[T.r][T.f].toLowerCase()] : (isEp ? ' x pawn (en passant)' : '');
  const promoTxt = promo ? '=' + PIECE_NAME[promo] : '';
  return name + ' ' + from + '→' + to + cap + promoTxt;
}

// Pieces of `kingColor` that are pinned to their king by an enemy slider:
// [{sq, piece, by, bySq}] — the first friendly piece on a king-to-slider line.
function pinnedPieces(board, kingColor) {
  const out = [];
  const k = findKing(board, kingColor);
  if (!k) return out;
  for (const [dr, df] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]) {
    const diag = dr !== 0 && df !== 0;
    let rr = k.r + dr, ff = k.f + df, first = null;
    while (inBoard(rr, ff)) {
      const p = board[rr][ff];
      if (p) {
        if (!first) {
          if (pieceColor(p) !== kingColor) break; // enemy piece shields the king, no pin
          first = { r: rr, f: ff, p };
        } else {
          const t = p.toLowerCase();
          if (pieceColor(p) === oppColor(kingColor) &&
              (diag ? (t === 'b' || t === 'q') : (t === 'r' || t === 'q')))
            out.push({ sq: rcToSq(first.r, first.f), piece: first.p,
                       by: p, bySq: rcToSq(rr, ff) });
          break;
        }
      }
      rr += dr; ff += df;
    }
  }
  return out;
}

// Build the human explanation for a move.
// opts: {boardBefore, uci, pv, scoreWhiteBefore, scoreWhiteAfter, mover, depth,
//        followUpUci} — followUpUci: the engine's best reply AFTER this move
//        (used to explain what punishes the move the opponent just played).
function explainMove(opts) {
  const { boardBefore, uci, pv, scoreWhiteBefore, scoreWhiteAfter, mover } = opts;
  const points = [];
  if (!boardBefore || !uci) return { points: ['Engine move.'], quality: 'unknown quality', label: uci || '' };
  const { from, to, promo } = uciParts(uci);
  const F = sqToRC(from), T = sqToRC(to);
  const enemy = oppColor(mover);
  const piece = boardBefore[F.r][F.f];
  const type = piece ? piece.toLowerCase() : '?';
  const isEp = type === 'p' && F.f !== T.f && !boardBefore[T.r][T.f] &&
    boardBefore[F.r][T.f] && boardBefore[F.r][T.f].toLowerCase() === 'p';
  const captured = boardBefore[T.r][T.f] || (isEp ? (mover === 'w' ? 'p' : 'P') : null);
  const after = applyUci(boardBefore, uci);
  const label = moveLabel(boardBefore, uci);
  const who = mover === 'w' ? 'White' : 'Black';

  const beforePov = scoreForColor(scoreWhiteBefore, mover);
  const afterPov = scoreForColor(scoreWhiteAfter, mover);
  const cpLoss = (beforePov != null && afterPov != null) ? Math.max(0, beforePov - afterPov) : null;

  // --- mate / check ---------------------------------------------------
  const givesCheck = isInCheck(after, enemy);
  const mateForMover = scoreWhiteAfter && scoreWhiteAfter.mate != null
    ? (mover === 'w' ? scoreWhiteAfter.mate : -scoreWhiteAfter.mate) : null;
  if (mateForMover != null && mateForMover > 0) {
    points.push('Forces checkmate in ' + mateForMover +
      ' — the opponent has no defence against the coming mate threat.');
  }
  if (givesCheck && !(mateForMover > 0)) {
    points.push('Gives check: the enemy king must respond, so ' + who +
      ' dictates the next move and gains a tempo.');
  }
  const wasInCheck = isInCheck(boardBefore, mover);
  if (wasInCheck && !isInCheck(after, mover) && type !== 'k' && !captured) {
    points.push('Blocks the check on ' + to + ' — interposing a piece deals with the attack first.');
  } else if (wasInCheck && !isInCheck(after, mover)) {
    points.push('Gets the king out of check — the position had to be dealt with first.');
  }

  // --- capture --------------------------------------------------------
  if (captured) {
    const gain = PIECE_VALUE[captured.toLowerCase()] - (type === 'p' ? 0 : 0);
    const targetDefended = attackedBy(after, T.r, T.f, enemy).length > 0;
    const recaptureValue = targetDefended ? PIECE_VALUE[type] : 0;
    if (gain > recaptureValue) {
      points.push('Captures the ' + PIECE_NAME[captured.toLowerCase()] + ' (' + from + '→' + to +
        ')' + (isEp ? ' en passant' : '') + ', winning material.');
    } else if (isEp) {
      points.push('Captures the pawn en passant on ' + to + ' — a pawn that just pushed two squares can be taken as if it pushed one.');
    } else if (type === captured.toLowerCase()) {
      points.push('Trades ' + PIECE_NAME[type] + 's on ' + to +
        (gain >= recaptureValue ? ' — a fair and simplifying exchange.' :
         ', even though it is defended, because the resulting position is better.'));
    } else {
      points.push('Captures the ' + PIECE_NAME[captured.toLowerCase()] + ' on ' + to + '.');
    }
  }

  // --- promotion / castling -------------------------------------------
  if (promo) points.push('Promotes to a ' + PIECE_NAME[promo] + ' — a huge material swing.');
  if (type === 'k' && Math.abs(T.f - F.f) === 2) {
    points.push('Castles ' + (T.f === 6 ? 'kingside' : 'queenside') +
      ': the king tucks behind its pawn shield and the rook joins the fight.');
  }

  // --- escape: the moving piece was under attack -----------------------
  const wasAttacked = isAttacked(boardBefore, F.r, F.f, enemy);
  const destAttackers = attackedBy(after, T.r, T.f, enemy);
  const destValueAtRisk = destAttackers.length ? PIECE_VALUE[type] : 0;
  if (wasAttacked && (PIECE_VALUE[type] || 0) >= 1 && destValueAtRisk < (PIECE_VALUE[type] || 0)) {
    points.push('The ' + PIECE_NAME[type] + ' on ' + from + ' was under attack — this moves it to safety' +
      (destAttackers.length ? ' (it is still watched, but the trade favours ' + who + ').' : '.'));
  }

  // --- attacks after the move (value targets / fork) -------------------
  const myAttacks = attackSquares(after, T.r, T.f);
  const targets = myAttacks
    .map(s => after[s.r][s.f])
    .filter(p => p && pieceColor(p) === enemy);
  const valuable = targets.filter(p => PIECE_VALUE[p.toLowerCase()] >= 5);
  const forkTargets = targets.filter(p => PIECE_VALUE[p.toLowerCase()] >= 3);
  const queenSq = myAttacks.find(s => after[s.r][s.f] && after[s.r][s.f].toLowerCase() === 'q' &&
    pieceColor(after[s.r][s.f]) === enemy);
  if (queenSq && type !== 'q') {
    points.push('Attacks the queen on ' + rcToSq(queenSq.r, queenSq.f) + ' — the queen has to give ground.');
  } else if (valuable.length) {
    points.push('Attacks the ' + PIECE_NAME[valuable[0].toLowerCase()] + ' — ' + who +
      ' wins a tempo while the opponent defends.');
  }
  if (forkTargets.length >= 2) {
    points.push('Fork! The ' + PIECE_NAME[type] + ' on ' + to + ' attacks ' + forkTargets.length +
      ' valuable pieces at once — they cannot all be defended.');
  }

  // --- pin: a newly pinned enemy piece cannot move without exposing its king ---
  const pinsBeforeKeys = new Set(pinnedPieces(boardBefore, enemy).map(p => p.sq + '|' + p.bySq));
  const newPin = pinnedPieces(after, enemy).find(p =>
    !pinsBeforeKeys.has(p.sq + '|' + p.bySq) && PIECE_VALUE[p.piece.toLowerCase()] >= 3);
  if (newPin) {
    points.push('Pin! The ' + PIECE_NAME[newPin.piece.toLowerCase()] + ' on ' + newPin.sq +
      ' is pinned to its king by the ' + PIECE_NAME[newPin.by.toLowerCase()] + ' on ' + newPin.bySq +
      ' — it cannot move without exposing the king.');
  }

  // --- skewer: a slider attacks a valuable piece with another behind it ---
  if (['b', 'r', 'q'].includes(type)) {
    const sDirs = [];
    if (type !== 'r') sDirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
    if (type !== 'b') sDirs.push([-1,0],[1,0],[0,-1],[0,1]);
    let skewer = null;
    for (const [dr, df] of sDirs) {
      let rr = T.r + dr, ff = T.f + df, first = null;
      while (inBoard(rr, ff)) {
        const p = after[rr][ff];
        if (p) {
          if (!first) {
            if (pieceColor(p) !== enemy) break;
            first = p;
          } else {
            if ((first.toLowerCase() === 'k' || PIECE_VALUE[first.toLowerCase()] >= 5) &&
                pieceColor(p) === enemy && PIECE_VALUE[p.toLowerCase()] >= 3)
              skewer = { front: first, behind: p };
            break;
          }
        }
        rr += dr; ff += df;
      }
      if (skewer) break;
    }
    if (skewer) {
      points.push('Skewer! The ' + PIECE_NAME[type] + ' lines up ' +
        (skewer.front.toLowerCase() === 'k' ? 'the king' : 'the ' + PIECE_NAME[skewer.front.toLowerCase()]) +
        ' with the ' + PIECE_NAME[skewer.behind.toLowerCase()] +
        ' behind it — if the front piece moves, the one behind it is hit.');
    }
  }

  // --- defends a threatened friendly piece -----------------------------
  for (const s of myAttacks) {
    const p = after[s.r][s.f];
    if (p && pieceColor(p) === mover && PIECE_VALUE[p.toLowerCase()] >= 3 &&
        isAttacked(boardBefore, s.r, s.f, enemy)) {
      points.push('Defends the ' + PIECE_NAME[p.toLowerCase()] + ' on ' + rcToSq(s.r, s.f) +
        ', which was under attack.');
      break;
    }
  }

  // --- discovered attack ----------------------------------------------
  const ortho = [[-1,0],[1,0],[0,-1],[0,1]], diag = [[-1,-1],[-1,1],[1,-1],[1,1]];
  let discovered = false;
  for (const [dr, df] of [...ortho, ...diag]) {
    const isDiag = dr !== 0 && df !== 0;
    // friendly slider behind the moving piece, enemy target beyond it
    let rr = F.r - dr, ff = F.f - df, slider = null;
    while (inBoard(rr, ff)) { if (boardBefore[rr][ff]) { slider = boardBefore[rr][ff]; break; } rr -= dr; ff -= df; }
    rr = F.r + dr; ff = F.f + df; let target = null;
    while (inBoard(rr, ff)) { if (boardBefore[rr][ff]) { target = boardBefore[rr][ff]; break; } rr += dr; ff += df; }
    if (slider && target && pieceColor(slider) === mover && pieceColor(target) === enemy &&
        ((isDiag && ['b','q'].includes(slider.toLowerCase())) ||
         (!isDiag && ['r','q'].includes(slider.toLowerCase()))) &&
        (target.toLowerCase() === 'k' || PIECE_VALUE[target.toLowerCase()] >= 3)) {
      discovered = true; break;
    }
  }
  if (discovered) {
    points.push('Discovered attack: moving this piece uncovers a ' + who +
      ' slider aimed at the enemy pieces behind it' +
      (isInCheck(after, enemy) ? ' — and that gives check.' : '.'));
  }

  // --- centre / development / king safety ------------------------------
  const CENTRE = ['d4','e4','d5','e5','c4','c5','f4','f5'];
  if (CENTRE.includes(to)) {
    points.push('Grabs space in the centre (' + to + ') — central pieces control more squares and open lines for the other pieces.');
  }
  if ((type === 'n' || type === 'b') && mover === 'w' && F.r >= 6 && T.r <= 5) {
    points.push('Develops the ' + PIECE_NAME[type] + ' toward the centre instead of leaving it on the back rank.');
  }
  if ((type === 'n' || type === 'b') && mover === 'b' && F.r <= 1 && T.r >= 2) {
    points.push('Develops the ' + PIECE_NAME[type] + ' toward the centre instead of leaving it on the back rank.');
  }
  if (type === 'k' && Math.abs(T.f - F.f) !== 2) {
    const cornerish = T.f <= 1 || T.f >= 6;
    const wasExposed = isAttacked(boardBefore, F.r, F.f, enemy);
    if (cornerish || wasExposed) {
      points.push('Improves king safety by moving the king to ' + to + '.');
    }
  }

  // --- engine verdict / principal variation ----------------------------
  if (scoreWhiteAfter) {
    const povTxt = formatScoreWhite(mover === 'w' ? scoreWhiteAfter :
      (scoreWhiteAfter.mate != null
        ? { mate: -scoreWhiteAfter.mate } : { cp: -scoreWhiteAfter.cp }));
    const mateHere = mateForMover != null && mateForMover > 0;
    if (!mateHere && afterPov != null) {
      points.push('Engine evaluation after this move: ' + povTxt + ' for ' + who +
        (afterPov > 1 ? ' — a clearly winning edge.' :
         afterPov > 0.3 ? ' — a comfortable pull.' :
         afterPov > -0.3 ? ' — the position stays balanced.' :
         afterPov > -1 ? ' — ' + who + ' is slightly worse but alive.' :
         ' — the opponent keeps the advantage, so accuracy matters.'));
    }
  }
  if (Array.isArray(pv) && pv.length > 1) {
    let b = cloneBoard(boardBefore);
    const seq = [];
    for (const m of pv.slice(0, 4)) {
      if (!uciParts(m) || !b[sqToRC(m.slice(0, 2)).r][sqToRC(m.slice(0, 2)).f]) break;
      seq.push(moveLabel(b, m));
      b = applyUci(b, m);
    }
    if (seq.length > 1) points.push('Engine line: ' + seq.join(', ') + ' — that is the plan to follow.');
  }

  // --- what punishes / follows this move (e.g. judging the opponent's move) ---
  if (opts.followUpUci && opts.followUpUci !== uci && (cpLoss == null || cpLoss >= 0.5)) {
    const sub = explainMove({
      boardBefore: after, uci: opts.followUpUci, pv: [opts.followUpUci],
      scoreWhiteBefore: null, scoreWhiteAfter: null,
      mover: enemy, depth: opts.depth,
    });
    const first = sub.points.find(p => !/^Best move at depth/.test(p));
    if (first) {
      points.push((cpLoss != null && cpLoss >= 1 ? 'Punished by ' : 'The engine replies ') +
        sub.label + ' — ' + first.charAt(0).toLowerCase() + first.slice(1));
    }
  }

  if (!points.length) {
    points.push('Best move at depth ' + (opts.depth || '') +
      ': it improves the position without giving the opponent anything concrete — follow the engine line.');
  }
  return { points, quality: classifyLoss(cpLoss), cpLoss, label };
}

// ---- Move classification (Chess.com Expected Points model) ------------------
// Chess.com publishes its exact cutoffs ("How are moves classified?", support
// article 8572705): evals become expected points (winning chance), and a move
// is graded by the expected points it gave up:
//   Best 0.00–0.00 | Excellent 0.00–0.02 | Good 0.02–0.05 |
//   Inaccuracy 0.05–0.10 | Mistake 0.10–0.20 | Blunder 0.20–1.00
// "Best" means the engine's TOP move only. A different move with the same
// evaluation is Excellent — exactly how Chess.com's review marks it. (The old
// code handed Best to every zero-loss move, which is why the badges looked
// nothing like Chess.com.)
// Special classes use their published definitions:
//   Brilliant — best/nearly best + a real piece sacrifice + not already
//               completely winning + not a bad position afterwards.
//   Great     — a critical move: the only good move in the position.
//   Book      — a known opening move.
// The Lichess cp→win% curve converts cp → expected points; lower ratings get
// the special classes more generously, matching Chess.com's rating rules.
const MOVE_BADGES = {
  brilliant:  { symbol: '!!', label: 'Brilliant' },
  great:      { symbol: '!',  label: 'Great' },
  best:       { symbol: '★',  label: 'Best' },
  excellent:  { symbol: '✓',  label: 'Excellent' },
  good:       { symbol: '✓',  label: 'Good' },
  book:       { symbol: '📖', label: 'Book' },
  inaccuracy: { symbol: '?!', label: 'Inaccuracy' },
  mistake:    { symbol: '?',  label: 'Mistake' },
  blunder:    { symbol: '??', label: 'Blunder' },
};

// Human Mode's signature opening repertoire. These are the recognisable
// standard and "viral" lines a human actually plays online — King's Gambit,
// Alien Gambit, Queen's Gambit, English (1.c4), Danish, Evans, Halloween,
// Fried Liver, Stafford, Budapest, Benko, Smith-Morra, … Kept in a separate
// list so Human Mode can deliberately enter them (see humanRepertoireMoves)
// while they are also part of OPENING_BOOK_LINES for Book grading.
const HUMAN_REPERTOIRE_LINES = [
  // King's Gambit (the "regular kings" gambit: 1.e4 e5 2.f4)
  'e2e4 e7e5 f2f4 e5f4 g1f3 g7g5',              // King's Knight Gambit
  'e2e4 e7e5 f2f4 e5f4 f1c4 g8f6',              // Bishop's Gambit
  'e2e4 e7e5 f2f4 e5f4 g1f3 d7d6',              // Modern Defense
  'e2e4 e7e5 f2f4 e5f4 g1f3 g8f6',              // KGA 3...Nf6
  'e2e4 e7e5 f2f4 d7d5 e4d5 e5e4',              // Falkbeer Countergambit
  // Alien Gambit against the Caro-Kann (1.e4 c6 2.d4 d5 3.Nc3/Nd2 dxe4
  // 4.Nxe4 Nf6 5.Ng5 h6 6.Nxf7 Kxf7 7.Nf3) — the viral Witty_Alien line
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4g5 h7h6 g5f7 e8f7 g1f3',
  'e2e4 c7c6 d2d4 d7d5 b1d2 d5e4 d2e4 g8f6 e4g5 h7h6 g5f7 e8f7 g1f3',
  // Queen's Gambit (the "queens" opening: 1.d4 d5 2.c4)
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6',              // QGD
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7',    // Orthodox
  'd2d4 d7d5 c2c4 e7e6 b1c3 c7c5',              // Tarrasch
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6',              // Slav
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4',    // Slav main line
  'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6',              // QGA
  'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5',
  'd2d4 d7d5 c2c4 e7e5 d4e5 d5d4',              // Albin Countergambit
  'd2d4 d7d5 c2c4 e7e5 d4e5 d5d4 g1f3 b8c6',
  // English Opening (the "c4" opening: 1.c4)
  'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6',              // English
  'c2c4 g8f6 b1c3 e7e6 g1f3 d7d5',
  'c2c4 e7e5 b1c3 g8f6 g2g3 d7d5 c4d5 f6d5 f1g2',
  'c2c4 c7c5 g1f3 g8f6 b1c3 b8c6 g2g3',         // Symmetrical English
  'c2c4 g7g6 b1c3 f8g7 g2g3 g8f6 f1g2 e8g8',    // English vs Modern
  'c2c4 f7f5',                                  // English vs Dutch
  // Viral / club gambits
  'e2e4 e7e5 d2d4 e5d4 c2c3 d4c3 f1c4 c3b2 c1b2', // Danish Gambit
  'e2e4 e7e5 g1f3 b8c6 f3e5 c6e5 d2d4',          // Halloween Gambit
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7 e8f7 d1f3', // Fried Liver
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 f8c5',     // Traxler Counterattack
  'e2e4 e7e5 g1f3 g8f6 f3e5 b8c6 e5c6 d7c6',     // Stafford Gambit
  'd2d4 e7e5 d4e5 b8c6 g1f3 d8e7',               // Englund Gambit
  'd2d4 g8f6 c2c4 e7e5 d4e5 f6g4',               // Budapest Gambit
  'd2d4 g8f6 c2c4 c7c5 d4d5 b7b5',               // Benko Gambit
  'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3',          // Smith-Morra Gambit
  'e2e4 e7e5 g1f3 f7f5',                         // Latvian Gambit
  'e2e4 e7e5 g1f3 d7d5',                         // Elephant Gambit
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4',     // Evans Gambit
  'e2e4 e7e5 b1c3 g8f6 f2f4 d7d5',               // Vienna Gambit
  'd2d4 d7d5 e2e4 d5e4 b1c3 g8f6',               // Blackmar-Diemer Gambit
  'b1c3 d7d5 e2e4 d5e4 c3e4',                    // Dunst Opening
  // King's Indian Attack / King's Indian setups
  'g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1 f8e7',
];

// A compact opening book of mainstream and viral lines in UCI. Membership is
// checked against the observed move history, so a game attached mid-play (no
// history) never claims a move is "Book". Every line is legality-tested in
// tests/explain.test.js, and transpositions are the one thing this misses —
// the book only covers move-order-exact mainlines.
const OPENING_BOOK_LINES = [
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5',              // Italian
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6', // Italian Pianissimo
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6',              // Two Knights
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6',              // Ruy Lopez
  'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6',
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7', // Ruy Morphy
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4',              // Scotch
  'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6',              // Petrov
  'e2e4 e7e5 g1f3 d7d6 d2d4 g8f6',              // Philidor
  'e2e4 e7e5 d2d4 e5d4 c2c3 d4c3',              // Center Game
  'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6',              // Four Knights
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4',         // Open Sicilian
  'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4',
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6', // Najdorf
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6', // Dragon
  'e2e4 c7c5 b1c3 b8c6 g1f3 g7g6',              // Closed Sicilian
  'e2e4 c7c5 c2c3 d7d5 e4d5 d8d5',              // Alapin
  'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6',              // French
  'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5',
  'e2e4 e7e6 d2d4 d7d5 b1c3 f8b4',              // French Winawer
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4',              // Caro-Kann
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5',
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6',    // Caro Advance
  'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5',              // Scandinavian
  'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6',              // Pirc
  'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6',              // Alekhine
  'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6',              // Modern
  'd2d4 d7d5 g1f3 g8f6 c1f4 c7c5',              // London
  'd2d4 d7d5 c1f4 g8f6 e2e3 c7c5',
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7',              // King's Indian
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4',              // Nimzo-Indian
  'd2d4 g8f6 c2c4 e7e6 g1f3 b7b6',              // Queen's Indian
  'd2d4 g8f6 c2c4 e7e6 g2g3 d7d5',              // Catalan
  'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5',              // Grünfeld
  'd2d4 g8f6 c2c4 c7c5 d4d5 e7e6',              // Benoni
  'd2d4 f7f5 g2g3 g8f6 f1g2 e7e6',              // Dutch
  'g1f3 d7d5 c2c4 e7e6 b2b3 g8f6',              // Réti
  'g1f3 g8f6 c2c4 g7g6 b1c3 f8g7',
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6',    // Ruy exchange
  // Popular replies / early systems (empirical opening weights cover these)
  'e2e4 e7e5 f1c4 g8f6 d2d3 c7c6',              // Bishop's Opening
  'e2e4 e7e5 d1h5 b8c6 f1c4 g7g6 g1f3 f8g7',    // Wayward Queen Attack (sound ...g6)
  'e2e4 e7e5 g1f3 f7f6 d2d4 d7d6',              // Damiano Defense
  'e2e4 e7e5 g1f3 d7d5 e4d5 d8d5',              // Elephant (queen recapture)
  'e2e4 c7c5 d2d3 g8f6 g1f3 d7d6',              // Sicilian 2.d3
  'e2e4 e7e6 d2d3 d7d5 b1d2 g8f6',              // French 2.d3
  'e2e4 e7e6 b1c3 d7d5 d2d4 g8f6',              // French 2.Nc3
  'e2e4 e7e6 f1e2 d7d5 e4e5 c7c5',              // French 2.Be2
  'e2e4 c7c6 b1c3 d7d5 g1f3 c8g4',              // Caro-Kann 2.Nc3
  'e2e4 b8c6 d2d4 d7d5',                        // Nimzowitsch Defense
  'e2e4 b7b6 d2d4 c8b7 b1c3 e7e6',              // Owen Defense
  'd2d4 e7e6 c2c4 d7d5 b1c3 g8f6',              // Queen's Pawn 1...e6
  'd2d4 d7d6 c2c4 g8f6 b1c3 e7e5',              // Old Indian
  'd2d4 g7g6 c2c4 f8g7 b1c3 d7d6',              // Modern Defense / Indian setup
  'd2d4 c7c5 d4d5 e7e6 c2c4 g8f6',              // Benoni / Czech setup
  'd2d4 c7c6 c2c4 d7d5 g1f3 g8f6',              // Slav via 1...c6
  'd2d4 b7b6 c2c4 c8b7 b1c3 e7e6',              // Queen's Indian setup
  'd2d4 d7d5 b1c3 g8f6 c1f4',                   // Chigorin/London hybrid
  'd2d4 g8f6 g1f3 e7e6 c2c4 d7d5',              // Indian move order
  'd2d4 g8f6 c1g5 e7e6 e2e3 c7c5',              // Trompowsky Attack
  'd2d4 g8f6 c1f4 e7e6 e2e3 c7c5',              // London vs Indian
  'd2d4 g8f6 e2e3 e7e6 f1d3 c7c5',              // Colle System
  'c2c4 e7e6 g1f3 d7d5 b1c3 g8f6',              // English 1...e6
  'c2c4 c7c6 g1f3 d7d5 b1c3 g8f6',              // English 1...c6
  'c2c4 b7b6 b1c3 c8b7 g1f3 g8f6',              // English 1...b6
  'g1f3 c7c5 c2c4 g8f6 b1c3 e7e6',              // Réti vs Sicilian
  // Low-rated first-move tail (small but real shares in the Lichess data)
  'e2e3 d7d5 d2d4 g8f6 b1d2 e7e6',              // Van't Kruijs / Colle
  'g2g3 d7d5 f1g2 g8f6 g1f3 e7e6',              // Hungarian / King's Fianchetto
  'b2b3 d7d5 c1b2 g8f6 g1f3 e7e6',              // Nimzo-Larsen Attack
  'd2d3 d7d5 g1f3 g8f6 b1d2 e7e6',              // Mieses Opening
  'f2f4 d7d5 g1f3 g8f6 e2e3 c7c5',              // Bird Opening
  'b2b4 d7d5 c1b2 g8f6 e2e3 e7e6',              // Polish Opening
  'g2g4 d7d5 f1g2 c8g4 c2c4',                   // Grob Opening
  'c2c3 d7d5 d2d4 g8f6 g1f3 e7e6',              // Saragossa-ish 1.c3
  'b1a3 d7d5 d2d4 g8f6 g1f3 e7e6',              // Durkin-ish 1.Na3
  'a2a3 d7d5 d2d4 g8f6 g1f3 e7e6',              // Anderssen's Opening
  'h2h3 d7d5 d2d4 g8f6 g1f3 e7e6',              // Clemenz Opening
  ...HUMAN_REPERTOIRE_LINES,
];
const OPENING_BOOK = (() => {
  const set = new Set();
  for (const line of OPENING_BOOK_LINES) {
    const moves = line.trim().split(/\s+/);
    for (let i = 1; i <= moves.length; i++) set.add(moves.slice(0, i).join(' '));
  }
  return set;
})();
function isBookMove(history) {
  if (!history || !history.length || history.length > 20) return false;
  return OPENING_BOOK.has(history.join(' '));
}

function materialFor(board, color) {
  if (!board) return 0;
  let total = 0;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = board[r][f];
    if (!p || pieceColor(p) !== color) continue;
    total += PIECE_VALUE[p.toLowerCase()] || 0;
  }
  return total;
}

// How much material the mover gives up by playing `uci`: net material balance
// for the mover once the moved piece's exchange is over. Track the moved piece
// while it is on the board, then keep following recaptures on the square where
// it was taken: an equal trade (Nf3 ...Bxf3 Qxf3) nets 0, a real piece
// sacrifice nets the piece minus any recapture. Captures elsewhere in the PV
// are still ignored, so ordinary developing/capturing moves never count.
function moveSacrificesMaterial(boardBefore, uci, pvAfter) {
  if (!boardBefore || !uci || uci.length < 4) return 0;
  const from = sqToRC(uci.slice(0, 2));
  const piece = boardBefore[from.r][from.f];
  const mover = pieceColor(piece);
  if (!mover) return 0;
  const balanceFor = (bd) => {
    const b = materialFor(bd, 'w') - materialFor(bd, 'b');
    return mover === 'w' ? b : -b;
  };
  const startBalance = balanceFor(boardBefore);
  let board = applyUci(boardBefore, uci);
  let trackedSq = uci.slice(2, 4);
  let captured = false;
  const pv = pvAfter || [];
  for (let i = 0; i < pv.length && i < 6; i++) {
    const m = pv[i];
    if (!m || m.length < 4) break;
    const f = sqToRC(m.slice(0, 2)), t = sqToRC(m.slice(2, 4));
    if (!board[f.r][f.f]) break; // unusable PV entry — stop
    const toSq = rcToSq(t.r, t.f);
    if (captured) {
      // Once the tracked piece is gone, only the recapture exchange on its
      // square matters (a quiet move or a capture elsewhere ends it).
      if (toSq !== trackedSq) break;
      board = applyUci(board, m);
      continue;
    }
    const trc = sqToRC(trackedSq);
    const tracked = board[trc.r][trc.f];
    if (!tracked || pieceColor(tracked) !== mover) break;
    const movedFromTracked = rcToSq(f.r, f.f) === trackedSq;
    board = applyUci(board, m);
    if (movedFromTracked && board[t.r][t.f] && pieceColor(board[t.r][t.f]) === mover) {
      trackedSq = toSq; // the tracked piece moved on (possibly promoting)
      continue;
    }
    const after = board[trc.r][trc.f];
    if (!after || pieceColor(after) !== mover) captured = true; // taken (incl. en passant)
  }
  if (!captured) return 0;
  return Math.max(0, startBalance - balanceFor(board));
}

// Winning chance (0..1) of a position from `color`'s point of view, via the
// Lichess cp→win% curve (mate scores saturate at the clamp). Chess.com's own
// EP model also factors ratings in; win% is the closest public proxy.
function expectedPoints(score, color) {
  const v = scoreForColor(score, color); // pawns (mate scores pre-transformed)
  if (v == null) return null;
  const cp = Math.max(-1500, Math.min(1500, v * 100));
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

// Rank Push: button labels that start the next game in the SAME mode, in
// priority order. "New Game" (ranked queue, same time control) and the bot
// equivalents come first. Chess.com's live game-over modal often shows the
// time control instead of the words "New Game" ("New 1 min", "New 3 min",
// "New 10+5"), so those labels are matched too. "Rematch" (same opponent) is
// only a last resort when no New Game button is offered.
// Pure: unit-tested against label lists harvested from the game-over modal.
const NEW_GAME_LABELS = ['new game', 'next bot', 'new bot', 'play again', 'next puzzle'];
const NEW_GAME_TIME_RE = /^(?:new|play)\s+\d+\s*(?:(?:\+|\|)\s*\d+|(?:min|mins|minute|minutes|sec|secs|second|seconds|m|s)\b|$)/;
function normalizeRankPushLabel(t) {
  return String(t || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
function pickNewGameLabel(texts) {
  if (!texts || !texts.length) return -1;
  const norm = texts.map(normalizeRankPushLabel);
  for (const want of NEW_GAME_LABELS) {
    const i = norm.indexOf(want);
    if (i >= 0) return i;
  }
  // Fallback: label variants like "New Game (10+5)" — prefix match, but never
  // for bare "next" (too generic to trust outside a game-over modal).
  for (const want of NEW_GAME_LABELS) {
    if (want.length <= 4) continue;
    const i = norm.findIndex(t => t.startsWith(want));
    if (i >= 0) return i;
  }
  // "New 1 min", "New 3 min", "New 10+5", "New 1|0", "Play 3 min" — the
  // current Chess.com live-game button includes the time control in its text.
  const timeIdx = norm.findIndex(t => NEW_GAME_TIME_RE.test(t));
  if (timeIdx >= 0) return timeIdx;
  return norm.indexOf('rematch');
}

// Classify a played move from ONE engine search (the same-search data the
// open-source tools use). opts:
//   { book, mover, bestScoreWhite, playedScoreWhite, secondScoreWhite,
//     playedIsBest, sacrifice, enPrise, rating }
// Returns { kind, symbol, label, cpLoss, epLoss } or null when the data is
// insufficient (caller shows no badge rather than a made-up one).
function classifyMove(opts) {
  opts = opts || {};
  const mover = opts.mover;
  const styleOf = (kind) => ({
    kind, symbol: MOVE_BADGES[kind].symbol, label: MOVE_BADGES[kind].label,
  });
  if (opts.book) return Object.assign(styleOf('book'), { cpLoss: 0, epLoss: 0 });
  const bestEp = expectedPoints(opts.bestScoreWhite, mover);
  const playedEp = expectedPoints(opts.playedScoreWhite, mover);
  if (bestEp == null || playedEp == null) return null;
  const epLoss = Math.max(0, bestEp - playedEp);
  const bestPov = scoreForColor(opts.bestScoreWhite, mover);
  const playedPov = scoreForColor(opts.playedScoreWhite, mover);
  const cpLoss = (bestPov == null || playedPov == null)
    ? null : Math.max(0, bestPov - playedPov);
  const rating = opts.rating == null ? 1200 : (Number(opts.rating) || 1200);
  // Published grades keep the 0.02 EP window for Best/Excellent. Brilliant
  // mode widens ONLY the nearly-best window for genuine sacrifices to 0.05 EP
  // (Good-or-better), the way commentators call a sound attacking piece offer
  // brilliant even when Stockfish prefers a quiet move by a few centipawns.
  const epsTol = opts.epTolerance != null ? opts.epTolerance : 0.02;
  const nearlyBest = !!opts.playedIsBest || epLoss <= epsTol;
  const sacrifice = opts.sacrifice || 0;
  const isSacrifice = sacrifice >= 2 || !!opts.enPrise;
  // Chess.com: a Brilliant move must not come from a position that is already
  // completely winning even without it, and must not leave you worse. Lower
  // ratings are treated more generously, like Chess.com does.
  const completelyWinning = bestEp >= (rating < 1200 ? 0.95 : rating < 1800 ? 0.92 : 0.89);
  const badAfter = playedEp < 0.45;
  let kind;
  if (nearlyBest && isSacrifice && !completelyWinning && !badAfter) {
    kind = 'brilliant';
  } else if (nearlyBest && opts.secondScoreWhite != null) {
    // Great = critical: every alternative gives up real expected points. The
    // bar is deliberately high — a merely clear best move is "Best", not
    // "Great" (Chess.com reserves Great for game-changing, only-move moments).
    const secondEp = expectedPoints(opts.secondScoreWhite, mover);
    const gap = secondEp == null ? 0 : bestEp - secondEp;
    const need = rating < 1000 ? 0.12 : rating < 1600 ? 0.15 : rating < 2200 ? 0.18 : 0.22;
    kind = gap >= need ? 'great' : (opts.playedIsBest ? 'best' : 'excellent');
  } else if (opts.playedIsBest) {
    kind = 'best';
  } else if (epLoss <= 0.02) {
    kind = 'excellent';
  } else if (epLoss <= 0.05) {
    kind = 'good';
  } else if (epLoss <= 0.10) {
    kind = 'inaccuracy';
  } else if (epLoss <= 0.20) {
    kind = 'mistake';
  } else {
    kind = 'blunder';
  }
  return Object.assign(styleOf(kind), { cpLoss, epLoss });
}

// --- Brilliant mode: sound attacking sacrifices (pure, unit-tested) ---------
// The en-prise half of moveSacrificeInfo, kept DOM-free so Brilliant mode can
// evaluate candidate lines with the exact same criteria as badge grading.
function brilliantEnPrise(boardBefore, side, uci, pvAfter) {
  if (!boardBefore || !side || !uci) return false;
  const T = sqToRC(uci.slice(2, 4));
  const after = applyUci(boardBefore, uci);
  const moved = after[T.r] && after[T.r][T.f];
  const captured = boardBefore[T.r] && boardBefore[T.r][T.f];
  if (!moved) return false;
  const movedVal = PIECE_VALUE[moved.toLowerCase()] || 0;
  const capVal = captured ? (PIECE_VALUE[captured.toLowerCase()] || 0) : 0;
  const attackers = attackedBy(after, T.r, T.f, oppColor(side))
    .map(p => PIECE_VALUE[p.toLowerCase()] || 0);
  const defenders = attackedBy(after, T.r, T.f, side)
    .map(p => PIECE_VALUE[p.toLowerCase()] || 0);
  const minDefender = defenders.length ? Math.min.apply(null, defenders) : 99;
  const maxAttacker = attackers.length ? Math.max.apply(null, attackers) : 0;
  return movedVal >= 3 && (movedVal - capVal) >= 2 &&
    maxAttacker > 0 && maxAttacker <= movedVal - 2 &&
    (defenders.length === 0 || minDefender <= maxAttacker);
}
// How forcing / attacking is the continuation after a candidate move? Counts
// our checks, attacks on the enemy king zone and captures in the first few
// plies of the engine's own PV. Used to rank sound sacrifices by attack value
// (never to justify an unsound one).
function brilliantAttackScore(boardBefore, side, uci, pvAfter) {
  if (!boardBefore || !side || !uci) return 0;
  let b = applyUci(boardBefore, uci);
  const pv = pvAfter || [];
  let score = 0;
  for (let i = 0; i < Math.min(5, pv.length); i++) {
    const m = pv[i];
    if (!m || m.length < 4) break;
    const F = sqToRC(m.slice(0, 2)), T = sqToRC(m.slice(2, 4));
    const p = b[F.r] && b[F.r][F.f];
    if (!p) break;
    const mover = pieceColor(p);
    const target = b[T.r] && b[T.r][T.f];
    const isCapture = !!target && pieceColor(target) !== mover;
    const isEp = p.toLowerCase() === 'p' && F.f !== T.f && !target;
    const after = applyUci(b, m);
    const givesCheck = isInCheck(after, oppColor(mover));
    if (mover === side) {
      if (givesCheck) score += 1.0;
      if ((isCapture || isEp) && (target ? (PIECE_VALUE[target.toLowerCase()] || 0) : 1) >= 3) score += 0.35;
      const king = findKing(b, oppColor(side));
      if (king) {
        const atk = attackSquares(after, T.r, T.f);
        if (atk.some(s => Math.abs(s.r - king.r) <= 1 && Math.abs(s.f - king.f) <= 1)) score += 0.40;
      }
    } else if (givesCheck && p.toLowerCase() === 'k') {
      score += 0.20; // opponent forced to respond with the king
    }
    b = after;
  }
  return Math.min(4, score);
}
// Choose a "brilliant path" from one deep MultiPV search: find the strongest
// move that satisfies the published Brilliant criteria (best/nearly best,
// genuine piece sacrifice or en prise, not from an already completely winning
// position, and not leaving a bad position), AND does not give back the eval
// relative to the position before the move. Among qualifying lines prefer the
// biggest sound sacrifice with the most forcing attacking follow-up. If no
// sound sacrifice exists, play the strongest attacking engine move — NEVER a
// stronger attacking engine move — NEVER a random or unsound sacrifice.
// opts: {boardBefore, side, candidates: [{uci, scoreWhite, pv}], beforeScoreWhite, rating}
// returns {uci, scoreWhite, pv, brilliant, sacrifice, enPrise, attack, badge, epLoss, rankScore}
function brilliantPickMove(opts) {
  const o = opts || {};
  const board = o.boardBefore, side = o.side;
  const lines = (o.candidates || []).filter(l => l && l.uci && l.uci.length >= 4 && l.scoreWhite);
  if (!lines.length || !board || !side) return null;
  const rating = o.rating == null ? 1000 : (Number(o.rating) || 1000);
  const epTolerance = o.epTolerance != null ? o.epTolerance : 0.05;
  const seen = new Map();
  for (const l of lines) {
    const cur = seen.get(l.uci);
    const p = scoreForColor(l.scoreWhite, side);
    const cp = cur ? scoreForColor(cur.scoreWhite, side) : null;
    if (!cur || (p != null && (cp == null || p > cp))) seen.set(l.uci, l);
  }
  const scored = [];
  for (const l of seen.values()) {
    const pov = scoreForColor(l.scoreWhite, side);
    if (pov == null) continue;
    scored.push({ uci: l.uci, scoreWhite: l.scoreWhite,
      pv: Array.isArray(l.pv) && l.pv.length ? l.pv : [l.uci], pov });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.pov - a.pov);
  const best = scored[0];
  const bestEp = expectedPoints(best.scoreWhite, side);
  if (bestEp == null) return null;
  const beforeScore = o.beforeScoreWhite || null;
  const beforePov = beforeScore ? scoreForColor(beforeScore, side) : null;
  const beforeEp = beforeScore ? expectedPoints(beforeScore, side) : null;
  const winningBar = rating < 1200 ? 0.95 : rating < 1800 ? 0.92 : 0.89;
  const completelyWinning = bestEp >= winningBar;
  let bestBrilliant = null, fallback = null;
  for (let i = 0; i < scored.length; i++) {
    const it = scored[i];
    const pvAfter = it.pv.slice(1);
    const sacrifice = moveSacrificesMaterial(board, it.uci, pvAfter);
    const enPrise = brilliantEnPrise(board, side, it.uci, pvAfter);
    const attack = brilliantAttackScore(board, side, it.uci, pvAfter);
    const badge = classifyMove({
      mover: side, bestScoreWhite: best.scoreWhite, playedScoreWhite: it.scoreWhite,
      secondScoreWhite: scored[1] ? scored[1].scoreWhite : null,
      playedIsBest: i === 0, sacrifice, enPrise, rating, epTolerance,
    });
    if (!badge) continue;
    const playedEp = expectedPoints(it.scoreWhite, side);
    // The sacrifice must keep at least equal chances, not give back more than
    // a small engine-noise margin vs the pre-move eval, and have a forcing
    // attacking continuation (not a dry / random piece offer).
    const holdsAdvance = beforeEp == null ? true : playedEp >= Math.min(bestEp, beforeEp) - 0.05;
    const notWorsePov = beforePov == null ? true : it.pov >= beforePov - 0.35;
    const brilliant = !completelyWinning && badge.kind === 'brilliant' &&
      playedEp >= 0.45 && holdsAdvance && notWorsePov && attack >= 0.30 &&
      (sacrifice >= 2 || enPrise);
    const rankScore = it.pov * 10 - badge.epLoss * 35 + attack * 0.12;
    const cand = { uci: it.uci, scoreWhite: it.scoreWhite, pv: it.pv,
      sacrifice, enPrise, attack, badge, epLoss: badge.epLoss,
      brilliant: !!brilliant, rankScore };
    if (!fallback || rankScore > fallback.rankScore) fallback = cand;
    if (brilliant) {
      const bScore = rankScore + 1.5 + Math.min(6, sacrifice) * 0.18 +
        attack * 0.45 + (beforePov == null ? 0 : Math.max(0, it.pov - beforePov) * 0.15);
      if (!bestBrilliant || bScore > bestBrilliant.brilliantScore) {
        bestBrilliant = Object.assign({}, cand, { brilliantScore: bScore });
      }
    }
  }
  return bestBrilliant || fallback;
}
// ==== PURE-CHESS-END ====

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

  .cheat-highlight { position: fixed; pointer-events: none; z-index: 900000; border-radius: 4px;
    box-sizing: border-box; margin: 0; padding: 0; }
  .cheat-highlight.from-square { background: rgba(129,182,76,.42) !important;
    box-shadow: inset 0 0 0 3px rgba(129,182,76,.95) !important; }
  .cheat-highlight.to-square { background: rgba(245,197,66,.42) !important;
    box-shadow: inset 0 0 0 3px rgba(245,197,66,.95) !important; }
  @keyframes spin { from { transform: rotate(0deg);} to { transform: rotate(360deg);} }
  .spin { animation: spin 1s linear infinite; }
  @media (prefers-reduced-motion: reduce) { .cc-panel, .cc-toggle, .cc-switch .track, .cc-switch .track::after, .cc-eval-fill { transition: none; } .cc-move-badge { animation: none; } }
  @media (prefers-reduced-transparency: reduce) {
    .cc-panel { background: #272522; -webkit-backdrop-filter: none; backdrop-filter: none; }
    .cc-panel::before { display: none; }
  }
  @media (max-width: 768px) { .cc-panel { width: calc(100% - 24px); right: 12px; left: 12px; top: auto; bottom: 12px; } }
`;

function injectStyles() {
  if (document.getElementById('cc-styles')) return;
  const styleEl = document.createElement('style');
  styleEl.id = 'cc-styles';
  styleEl.textContent = STYLES;
  document.head.appendChild(styleEl);
}

/* ============================ BOARD READING ============================ */
function getFenString() {
  let fen = '', empty = 0;
  const boardEl = document.querySelector('wc-chess-board');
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

// Full FEN from Chess.com's own game controller when the page exposes it
// (`wc-chess-board.game.getFEN()`). Content scripts run in an isolated world,
// so this can legitimately be unavailable — resolveFenExtras() falls back to
// castling rights inferred from piece placement + tracked move revocation and
// the en-passant square from the last observed double push. Anything read here
// is still validated against the DOM board before use.
function readPageFullFen() {
  try {
    const el = document.querySelector('wc-chess-board');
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
  // DOM fallbacks — ignore nav/menu links advertising Puzzle Rush (they exist
  // on ordinary puzzle and game pages too); only in-layout, visible,
  // non-anchor elements count.
  const inLayoutHit = (sel) => {
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest('a, nav, header, footer')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return true;
    }
    return false;
  };
  if (inLayoutHit('[data-testid*="puzzle-rush"], [class*="puzzle-rush"], [class*="puzzleRush"], [data-testid*="rush-timer"], [class*="rush-streak"]')) return 'puzzle-rush';
  if (inLayoutHit('[data-testid*="puzzle"], [class*="daily-puzzle"], [class*="puzzle-board"]')) return 'puzzle';
  return 'game';
}

// Moving clock = that side to move (normal games only).
function detectClockTurn(bottomColor) {
  const clocks = Array.from(document.querySelectorAll('[class*="clock"]'))
    .filter(el => /\d+:\d+/.test(el.textContent || '') && el.getBoundingClientRect().height > 0);
  if (clocks.length < 2) return null;
  clocks.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const pickActive = (el) => {
    const hay = (el.className && el.className.baseVal !== undefined ? '' : String(el.className || '')) + ' ' +
      (el.closest('[class*="active"],[class*="running"]') ? 'active' : '');
    return /active|running/.test(hay);
  };
  const topEl = clocks[0], botEl = clocks[clocks.length - 1];
  if (pickActive(botEl)) return bottomColor;
  if (pickActive(topEl)) return oppColor(bottomColor);
  return null;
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

// Remaining time for both sides (top clock = opponent, bottom = us, matching
// detectClockTurn's geometry). Either value may be null when unreadable —
// e.g. puzzles/Rush have no paired clocks, in which case Human Mode simply
// falls back to the mode-based think times.
function readClocks() {
  const clocks = Array.from(document.querySelectorAll('[class*="clock"]'))
    .filter(el => /\d+:\d+/.test(el.textContent || '') && el.getBoundingClientRect().height > 0)
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  if (clocks.length < 2) return { mineMs: null, oppMs: null };
  return {
    oppMs: parseClockMs(clocks[0].textContent),
    mineMs: parseClockMs(clocks[clocks.length - 1].textContent),
  };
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
function createPanelHTML() {
  return `
    <div class="cc-header">
      <div class="cc-logo">
        <div class="cc-logo-text">Chess Analysis</div>
      </div>
      <div class="cc-header-right">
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
          <span class="cc-ap-status" id="cc-human-status">${humanModeEnabled ? 'On — plays like ~' + humanElo : 'Off'}</span>
        </span>
        <label class="cc-switch" title="Pick moves the way a player at the chosen Elo would — sampled from the engine's candidate moves, mistakes included">
          <input type="checkbox" id="cc-human-toggle" ${humanModeEnabled ? 'checked' : ''}>
          <span class="track"></span>
        </label>
      </div>

      <div class="cc-autoplay" id="cc-human-elo-row">
        <span class="cc-ap-text">
          <span class="cc-ap-label">Human Elo</span>
          <span class="cc-ap-status" id="cc-human-elo-status">~${humanElo}</span>
        </span>
        <input type="range" id="cc-human-elo" min="400" max="2400" step="100" value="${humanElo}" title="Target playing strength for Human mode" style="width:132px;accent-color:#81b64c">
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
    <div class="cc-footer"><span id="cc-engine-label">Stockfish</span><span id="cc-live-depth"></span></div>`;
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
        : humanModeEnabled && S.mode === 'game'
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
    if (ind2) ind2.style.display = 'none';
    if (document.querySelector('.cheat-highlight')) clearHighlights();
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
  } else {
    btn.classList.remove('stop');
    btn.innerHTML = '<span id="cc-toggle-text">Start analysis</span>';
    status.classList.remove('active');
    statusText.textContent = 'Ready';
    if (bestMove) { bestMove.classList.remove('calculating', 'ready'); bestMove.textContent = 'Waiting...'; }
    setWhy('cc-why-main', []); setWhy('cc-why-reply', []); setWhy('cc-why-opp-last', []);
    ['cc-reply-card', 'cc-opp-last-card'].forEach(id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; });
    const ap = document.getElementById('cc-autoplay-status');
    if (ap) ap.textContent = autoplayEnabled ? 'On — will move for you' : 'Off';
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
  const boardEl = document.querySelector('wc-chess-board');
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
  const equiv = Math.max(-10, Math.min(10, scoreEquiv(score)));
  const whitePct = Math.max(2, Math.min(98, 50 + equiv * 5));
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
  const equiv = Math.max(-10, Math.min(10, scoreEquiv(scoreWhite)));
  fill.style.width = (50 + equiv * 5) + '%';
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
  const boardEl = document.querySelector('wc-chess-board');
  if (!boardEl || !S.analysis || !S.analysis.bestMove) return;
  // Highlights are OUR suggestion only: never draw boxes for the opponent's
  // engine move while it is their turn (or while a puzzle turn is unproven).
  if (!isYourTurn() || (S.mode !== 'game' && !S.turnConfirmed)) { clearHighlights(); return; }
  if (S.analysis.fenPart !== S.fenPart) { clearHighlights(); return; } // stale — board moved
  const rect = boardEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const cell = rect.width / 8;
  if (Math.abs(rect.height / 8 - cell) > 2) return; // mid-layout; skip this pass
  // Cheap no-op when nothing moved: tick() calls this continuously, and
  // rebuilding the DOM on every tick would flicker.
  const sig = [S.analysis.bestMove, S.bottomColor,
    Math.round(rect.left), Math.round(rect.top), Math.round(cell)].join('|');
  if (sig === S.highlightSig && document.querySelector('.cheat-highlight')) return;
  S.highlightSig = sig;
  clearHighlights();
  for (const h of highlightSquares(S.analysis.bestMove, S.bottomColor === 'b')) {
    const d = document.createElement('div');
    d.className = 'cheat-highlight ' + h.kind + '-square';
    d.style.cssText =
      `position:fixed;left:${rect.left + h.col * cell}px;top:${rect.top + h.row * cell}px;` +
      `width:${cell}px;height:${cell}px;`;
    document.documentElement.appendChild(d);
  }
}
function applyHighlights(uci) {
  const ind = document.getElementById('cc-arrow-indicator');
  if (!isYourTurn() || (S.mode !== 'game' && !S.turnConfirmed)) {
    if (ind) ind.style.display = 'none';
    clearHighlights();
    return;
  }
  if (ind && uci && uci.length >= 4) {
    ind.style.display = 'flex';
    document.getElementById('cc-from-square').textContent = uci.slice(0, 2);
    document.getElementById('cc-to-square').textContent = uci.slice(2, 4);
  }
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
  const boardEl = document.querySelector('wc-chess-board');
  if (!boardEl) { clearMoveBadge(); return; }
  const rect = boardEl.getBoundingClientRect();
  if (!rect.width || !rect.height) { clearMoveBadge(); return; }
  const cell = rect.width / 8;
  if (Math.abs(rect.height / 8 - cell) > 2) return; // mid-layout; retry next tick
  const b = S.moveBadge;
  const { r, f } = sqToRC(b.sq);
  const flipped = S.bottomColor === 'b';
  const col = flipped ? 7 - f : f;
  const row = flipped ? 7 - r : r;
  const size = Math.max(18, Math.round(cell * 0.42));
  const left = Math.round(rect.left + (col + 1) * cell - size * 0.78);
  const top = Math.round(rect.top + row * cell + size * 0.1);
  const sig = [b.fenPart, b.sq, b.kind, Math.round(rect.left), Math.round(rect.top),
    Math.round(cell), flipped ? 1 : 0].join('|');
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
  const sacrifice = moveSacrificesMaterial(lp.boardBefore, lp.uci, continuation || []);
  const boardAfter = applyUci(lp.boardBefore, lp.uci);
  const destRC = sqToRC(lp.uci.slice(2, 4));
  const movedPiece = boardAfter[destRC.r][destRC.f];
  const capturedPiece = lp.boardBefore[destRC.r][destRC.f];
  const capturedValue = capturedPiece ? (PIECE_VALUE[capturedPiece.toLowerCase()] || 0) : 0;
  const movedValue = movedPiece ? (PIECE_VALUE[movedPiece.toLowerCase()] || 0) : 0;
  // Only a CHEAPER attacker turning the move into a real piece sacrifice
  // counts; equal-value attacks are ordinary trades, not sacrifices.
  const attackerValues = attackedBy(boardAfter, destRC.r, destRC.f, oppColor(lp.mover))
    .map(p => PIECE_VALUE[p.toLowerCase()] || 0);
  const defenders = attackedBy(boardAfter, destRC.r, destRC.f, lp.mover)
    .map(p => PIECE_VALUE[p.toLowerCase()] || 0);
  const minDefender = defenders.length ? Math.min.apply(null, defenders) : 99;
  const maxAttackerValue = attackerValues.length ? Math.max.apply(null, attackerValues) : 0;
  // Genuine en-prise offer: a cheaper enemy piece can win at least 2 pawns
  // and our cheapest defender cannot profitably punish the capture (equal or
  // lower value than the attacker). Equal-value trades never qualify.
  const enPrise = movedValue >= 3 && (movedValue - capturedValue) >= 2 &&
    maxAttackerValue > 0 && maxAttackerValue <= movedValue - 2 &&
    (defenders.length === 0 || minDefender <= maxAttackerValue);
  return { sacrifice, enPrise };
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
  const badge = classifyMove({
    mover: lp.mover, bestScoreWhite, playedScoreWhite: hit.scoreWhite,
    secondScoreWhite: cands[1] ? cands[1].scoreWhite : null,
    playedIsBest: hitIdx === 0 || !!lp.wasBest,
    sacrifice: info.sacrifice, enPrise: info.enPrise,
    rating: humanModeEnabled ? humanElo : (brilliantModeEnabled ? 1000 : 1200),
    epTolerance: brilliantModeEnabled ? 0.05 : undefined,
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
  const boardEl = document.querySelector('wc-chess-board');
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
  const target = el || document.elementFromPoint(x, y) || document.querySelector('wc-chess-board');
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
  const boardEl = document.querySelector('wc-chess-board');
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
  const boardEl = document.querySelector('wc-chess-board');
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
  const boardEl = document.querySelector('wc-chess-board');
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
  const boardEl = document.querySelector('wc-chess-board');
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
async function dragMove(uci, kind) {
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const castle = castleRookMove(S.board, uci);
  const dropSq = castle ? castle.rookFrom : to;
  const a = squareCenter(from), b = squareCenter(dropSq);
  if (!a || !b) return false;
  const prePieces = uci[4] ? existingBoardPieces() : null;
  const boardEl = document.querySelector('wc-chess-board');
  const k = INPUT_KINDS[kind] || INPUT_KINDS.both;

  const src = targetAt(from);
  if (!src) return false;
  const humanLike = humanModeEnabled && S.mode === 'game';
  if (humanLike) {
    // Human Mode: curved, jittered drag with variable micro-pauses. Platform
    // behavioural analysis flags perfectly straight, constant-speed synthetic
    // pointers; a little arc/overshoot + hand tremor looks like a person.
    const jx = (Math.random() - 0.5) * 4, jy = (Math.random() - 0.5) * 4;
    fireTypes(src, ['pointerover', 'mouseover'], a.x + jx, a.y + jy, 0);
    await sleep(35 + Math.random() * 90);
    fireTypes(src, k.down, a.x + jx, a.y + jy, 1);
    await sleep(45 + Math.random() * 80);
    fireTypes(boardEl, k.move, a.x + 3 + Math.random() * 3, a.y + (Math.random() - 0.5) * 3, 1);
    await sleep(18 + Math.random() * 30);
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
      await sleep(7 + Math.random() * 20);
    }
    await sleep(20 + Math.random() * 55); // brief hover before release
  } else {
    fireTypes(src, ['pointerover', 'mouseover'], a.x, a.y, 0);
    fireTypes(src, k.down, a.x, a.y, 1);
    await sleep(60); // let the drag "grab" register before moving
    // A tiny move inside the source square crosses Chess.com's drag threshold.
    fireTypes(boardEl, k.move, a.x + 3, a.y, 1);
    await sleep(25);
    for (const t of [0.3, 0.55, 0.8, 1]) {
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      fireTypes(boardEl, k.move, x, y, 1);
      await sleep(35);
    }
  }
  const drop = targetAt(dropSq); // re-resolve: the source press re-rendered pieces
  if (humanLike) {
    const rx = b.x + (Math.random() - 0.5) * 3, ry = b.y + (Math.random() - 0.5) * 3;
    fireTypes(drop, k.move, rx, ry, 1);
    await sleep(8 + Math.random() * 18);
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
  const humanLike = humanModeEnabled && S.mode === 'game';
  // Resolve (and dispatch to) each target immediately before using it — the
  // first click makes Chess.com re-render, which detaches the old nodes.
  for (const [sq, p] of [[from, a], [secondSq, b]]) {
    const el = targetAt(sq);
    if (!el) continue;
    const jx = humanLike ? (Math.random() - 0.5) * 4 : 0;
    const jy = humanLike ? (Math.random() - 0.5) * 4 : 0;
    fireTypes(el, ['pointerover', 'mouseover'], p.x + jx, p.y + jy, 0);
    if (humanLike) await sleep(12 + Math.random() * 28);
    fireTypes(el, k.down, p.x + jx, p.y + jy, 1);
    await sleep(humanLike ? (55 + Math.random() * 70) : 70);
    fireTypes(el, k.up, p.x + jx, p.y + jy, 0);
    try {
      el.dispatchEvent(new MouseEvent('click', {
        bubbles: true, composed: true, cancelable: true, view: window,
        clientX: p.x + jx, clientY: p.y + jy, button: 0,
      }));
    } catch (e) {}
    await sleep(humanLike ? (110 + Math.random() * 80) : 140); // selection/picker needs a beat to register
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
async function tryPromotionPicker(uci, prePieces, expectedFen) {
  const want = (S.sideToMove === 'w' ? 'w' : 'b') + uci[4];
  const dest = squareCenter(uci.slice(2, 4));
  const boardEl = document.querySelector('wc-chess-board');
  const sqSize = boardEl ? boardEl.getBoundingClientRect().width / 8 : 0;
  const promoSel = '[class*="promot"], [class*="Promotion"], [class*="promo"]';
  // Picker pieces may carry the two-letter class (wq), a type word (queen),
  // data-piece-type, or an aria label — accept any of those signals.
  const typeWord = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[uci[4]] || '';
  const matchesWant = (el) => {
    if (!el || !el.classList) return false;
    if (el.classList.contains(want)) return true;
    if (el.getAttribute && el.getAttribute('data-piece-type') === uci[4]) return true;
    const hay = (String(el.className && el.className.baseVal !== undefined ? '' : el.className || '') + ' ' +
      (el.getAttribute ? (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '') : '')).toLowerCase();
    return !!typeWord && hay.includes(typeWord);
  };
  for (let i = 0; i < 24; i++) {
    await sleep(75);
    const found = new Set();
    const consider = (el) => {
      if (!el) return;
      const cand = (el.classList && el.classList.contains('piece')) ? el
        : (el.querySelector ? el.querySelector('.piece') : null) || el;
      found.add(cand);
    };
    document.querySelectorAll('.piece.' + want).forEach(consider);
    document.querySelectorAll('[data-piece-type="' + uci[4] + '"]').forEach(el => { if (matchesWant(el)) consider(el); });
    if (typeWord) document.querySelectorAll('.piece').forEach(el => { if (matchesWant(el)) consider(el); });
    document.querySelectorAll(promoSel).forEach(box => {
      box.querySelectorAll('.piece, [data-piece-type]').forEach(el => { if (matchesWant(el)) consider(el); });
    });
    let best = null, bestScore = Infinity;
    for (const target of found) {
      if (prePieces && prePieces.has(target)) continue; // a real board piece — never click it
      const r = target.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const inPromo = !!target.closest(promoSel);
      const inBoard = !!target.closest('wc-chess-board');
      // Picker sits on the promotion file; a same-type piece elsewhere on
      // the board (e.g. your existing queen) is not in that column.
      const inPromoFile = dest && sqSize && Math.abs(cx - dest.x) <= sqSize * 0.8;
      if (!inPromo && inBoard && !inPromoFile) continue;
      if (!inPromo && !inBoard && !inPromoFile) continue;
      let score = dest ? Math.hypot(cx - dest.x, cy - dest.y) : 0;
      if (inPromo) score -= 10000;
      if (inBoard) score += 5000;
      if (score < bestScore) { bestScore = score; best = { el: target, cx, cy }; }
    }
    if (!best) {
      // No type-matched candidate: fall back to the picker piece closest to
      // the destination square inside a promotion container (the picker is
      // laid out outward from the promotion square, queen first). Container
      // only — this can never click an unrelated board piece.
      for (const box of document.querySelectorAll(promoSel)) {
        box.querySelectorAll('.piece').forEach(el => {
          if (prePieces && prePieces.has(el)) return;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const score = dest ? Math.hypot(cx - dest.x, cy - dest.y) : 0;
          if (score < bestScore) { bestScore = score; best = { el, cx, cy }; }
        });
      }
    }
    if (!best) continue; // picker not open yet — keep waiting, click nothing
    firePointer('pointerdown', best.cx, best.cy, best.el);
    firePointer('mousedown', best.cx, best.cy, best.el);
    await sleep(40);
    firePointer('pointerup', best.cx, best.cy, best.el);
    firePointer('mouseup', best.cx, best.cy, best.el);
    best.el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: best.cx, clientY: best.cy }));
    // Verify the promotion actually happened (or that the board changed at
    // all when no expected FEN was supplied).
    for (let v = 0; v < 8; v++) {
      await sleep(90);
      const now = getFenString();
      if (expectedFen ? now === expectedFen : now !== (S.fenPart || '')) return true;
      if (now !== S.fenPart && !expectedFen) return true;
    }
    // Click had no effect — picker may still be open; loop and try again
    // (possibly a different candidate element now that state may have moved).
  }
  return false;
}

// A bestmove is only playable on the CURRENT position if the from-square holds
// a piece of the side to move. This rejects a stale engine result that arrives
// after the board already changed (would otherwise make autoplay grab/click
// the wrong piece).
function moveLooksPlayable(uci) {
  if (!S.board || !uci || uci.length < 4) return false;
  const { r, f } = sqToRC(uci.slice(0, 2));
  const p = S.board[r] && S.board[r][f];
  if (!p) return false;
  const isWhite = p === p.toUpperCase();
  return isWhite === (S.sideToMove === 'w');
}

// Wait for the board to reach the exact expected position.
//  'played' — the move landed exactly as planned
//  'wrong'  — the position settled somewhere else (never pile more input on)
//  'none'   — nothing happened (try the next input method)
async function waitBoardOutcome(startFen, expectedFen, timeoutMs) {
  let lastFen = null, stable = 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(90);
    const nowFen = getFenString();
    if (expectedFen && nowFen === expectedFen) return 'played';
    if (nowFen === startFen) { lastFen = null; stable = 0; continue; }
    if (nowFen === lastFen) stable++; else { stable = 0; lastFen = nowFen; }
  }
  // Only call it "wrong" once the board has settled somewhere that is not the
  // expected position — a transient animation frame must not abort the move.
  if (lastFen && lastFen !== startFen && stable >= 2) return 'wrong';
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
  S.playingSince = Date.now();
  const startFen = S.fenPart;
  const key = startFen + '|' + uci;
  S.lastAutoplayedKey = key;
  const ap = document.getElementById('cc-autoplay-status');
  let played = false;
  let wrongResult = false; // board changed, but not to the expected position
  try {
    // The EXACT position this move must produce. Verified after every attempt:
    // "board changed somehow" is not success — a king-only "castle" (rook left
    // behind) or an un-promoted pawn on the 8th rank must trigger a retry with
    // another input method, not be reported as played.
    const expectedFen = expectedFenAfter(S.board, uci);
    const castle = castleRookMove(S.board, uci);
    if (ap) ap.textContent = castle ? 'Castling…'
      : uci[4] ? 'Promoting to ' + uci[4].toUpperCase() + '…'
      : 'Playing ' + uci.slice(0, 2) + '→' + uci.slice(2, 4) + '…';
    console.log('[ChessCheat] Autoplay:', uci, castle ? '(castle)' : '', uci[4] ? '(promote=' + uci[4] + ')' : '');
    let outcome = 'none';
    for (let i = 0; i < AUTOPLAY_STRATEGIES.length; i++) {
      // Never fire more input once the board has left the start position —
      // the previous attempt (or the site) already applied something.
      const before = getFenString();
      if (before !== startFen) {
        const settled = await waitBoardOutcome(startFen, expectedFen, 900);
        outcome = settled === 'played' ? 'played' : 'wrong';
        break;
      }
      if (i > 0) cancelSelection();
      const [how, kind] = AUTOPLAY_STRATEGIES[i];
      console.log('[ChessCheat] Autoplay attempt ' + (i + 1) + '/' + AUTOPLAY_STRATEGIES.length + ':', how, kind);
      if (how === 'drag') await dragMove(uci, kind);
      else await clickMove(uci, kind);
      outcome = await waitBoardOutcome(startFen, expectedFen, i === 0 ? 1400 : 1100);
      if (outcome !== 'none') break;
      await sleep(120); // let the board settle before the next method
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
    if (sample >= 250 && sample <= 180000) {
      const adjusted = Math.max(300, sample - 350);
      S.oppPaceMs = S.oppPaceMs == null ? adjusted
        : Math.round(S.oppPaceMs * 0.65 + adjusted * 0.35);
    }
    S.oppTurnStartedAt = 0;
  }
}

function maybeAutoplay() {
  if (!autoplayEnabled || !hackRunning || S.playing) return;
  if (!isYourTurn()) return;
  // Puzzle/Rush: never move on a GUESSED turn. If the bot is about to move
  // first, a drag now would grab the bot's piece (or nothing) and can burn a
  // Puzzle Rush attempt. Wait for a proven turn: observed move diff, the
  // in-check inference, or the stable-position grace period in tick().
  if (S.mode !== 'game' && !S.turnConfirmed) return;
  const settleMs = S.mode === 'puzzle-rush' ? 200 : 300;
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
  if (Date.now() - S.lastAutoplayFailAt < 1500 && S.lastAutoplayFailAt) return; // retry backoff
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
  if (!uci || S.lastAutoplayedKey === key || S.playScheduledFor === key) return;
  S.playScheduledFor = key;
  console.log('[ChessCheat] Autoplay scheduled:', uci, '(' + S.mode + ')');
  let delay = S.mode === 'puzzle-rush' ? 150 : S.mode === 'puzzle' ? 250 : 800;
  if (brilliantModeEnabled && S.mode === 'game') {
    // Calculation beat for a forcing sacrifice (varied, never lockstep).
    delay = 450 + Math.round(Math.random() * 650);
  }
  if (humanModeEnabled && S.mode === 'game') {
    // Human think time: varies with the position and the move, never instant.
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
    const isCritical = complexity > 0.55 && (materialDiff == null || Math.abs(materialDiff) < 2.5);
    const isFirstMove = !!(S.historyFromStart && S.uciHistory && !S.uciHistory.length);
    const hp = S.analysis && S.analysis.humanPick;
    const isBlunder = !!(hp && (hp.collapsed || hp.kind === 'blunder' ||
      (hp.lossCp != null && hp.lossCp >= 200)));
    const clocksNow = readClocks();
    delay = humanThinkDelayMs({
      elo: humanElo, mode: S.mode, complexity, isCapture, isCheck, isRecapture,
      isBook: !!(bookW && bookW[uci]), isFirstMove, moveNumber, isCritical,
      phase: thinkPhase, prevThinkMs: S.humanPrevThinkMs || 0,
      materialDiff, isBlunder, tilt: S.humanTilt || 0, style: S.humanStyle,
      myTimeMs: clocksNow.mineMs, oppTimeMs: clocksNow.oppMs,
      oppPaceMs: S.mode === 'game' ? S.oppPaceMs : null,
    });
    S.humanPrevThinkMs = delay;
    console.log('[ChessCheat] Human mode: thinking ' + delay + 'ms before ' + uci + ' (complexity ' + complexity.toFixed(2) +
      (thinkPhase ? ', ' + thinkPhase : '') +
      (S.humanPlan && S.humanPlan.kind ? ', plan ' + S.humanPlan.kind : '') + ')' +
      (clocksNow.mineMs != null ? ' | clock mine ' + Math.round(clocksNow.mineMs / 1000) + 's opp ' +
        (clocksNow.oppMs != null ? Math.round(clocksNow.oppMs / 1000) + 's' : '?') : '') +
      (S.mode === 'game' && S.oppPaceMs != null ? ' | opp pace ~' + Math.round(S.oppPaceMs / 100) / 10 + 's/move' : ''));
  }
  setTimeout(() => {
    S.playScheduledFor = null;
    if (autoplayEnabled && hackRunning && isYourTurn() &&
        (S.mode === 'game' || S.turnConfirmed) && S.fenPart && S.analysis &&
        S.analysis.fenPart === S.fenPart && !S.playing) {
      playBestMove(S.analysis.bestMove);
    }
  }, delay);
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
    // The DOM may already show a newer position while the 150ms tick loop has
    // not noticed it yet. Never finish with a move for the old board.
    const liveFen = getFenString();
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
  w.postMessage('setoption name MultiPV value ' + (brilliantModeEnabled ? 20 : humanModeEnabled ? 10 : 6));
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
  const searchClocks = (humanModeEnabled || brilliantModeEnabled) && S.mode === 'game' ? readClocks() : null;
  const goCmd = buildGoCommand({ fast: fastModeEnabled, beast: beastModeEnabled,
    human: humanModeEnabled, brilliant: brilliantModeEnabled,
    mode: S.mode, autoplay: autoplayEnabled, depth: effectiveDepth(),
    myTimeMs: searchClocks ? searchClocks.mineMs : null });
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
  if (humanModeEnabled && S.mode === 'game' && S.liveLines && isYourTurn()) {
    // Sample like a human of the chosen Elo from the MultiPV candidates
    // (see humanPickMove). The engine still searched at full strength; the
    // pick — and therefore the explained/played move — is the human one.
    const candLines = candLinesAll;
    if (candLines.length > 1) {
      const cpOf = (c) => { const v = scoreForColor(c.scoreWhite, S.sideToMove); return v == null ? null : v * 100; };
      const cps = candLines.map(cpOf).filter(v => v != null);
      const bestCpHere = cps.length ? Math.max(...cps) : 0;
      const complexity = cps.length
        ? Math.min(1, Math.max(0, (cps.filter(cp => Math.abs(bestCpHere - cp) <= 50).length - 1) / 5))
        : 0.5;
      // Time trouble makes humans sloppier: feed the picker's pressure term
      // from the actual clocks when they can be read.
      const clocksPick = readClocks();
      let timePressure = 0;
      if (clocksPick.mineMs != null) {
        if (clocksPick.mineMs < 20000) timePressure = 1;
        else if (clocksPick.mineMs < 60000) timePressure = 0.6;
        else if (clocksPick.mineMs < 180000) timePressure = 0.3;
        if (clocksPick.oppMs && clocksPick.mineMs < clocksPick.oppMs * 0.5)
          timePressure = Math.max(timePressure, 0.7);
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
    engineBestMove, humanPick: humanPick ? { collapsed: !!humanPick.collapsed, kind: humanPick.kind, lossCp: humanPick.lossCp, plan: humanPick.plan ? humanPick.plan.kind : null } : null,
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

/* ============================ POLLING LOOP ============================ */
function tick() {
  const boardEl = document.querySelector('wc-chess-board');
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

  const fenPart = getFenString();
  if (!isValidFenPart(fenPart)) return;
  // Promotion picker open (pawn parked on the back rank): not a settled
  // position — wait for the picker click to resolve the promotion, then
  // diff clean-board → promoted-board as one move.
  if (hasBackRankPawn(fenPart)) return;

  if (fenPart !== S.fenPart) {
    const newBoard = parseBoard(fenPart);
    const trans = S.board ? classifyBoardTransition(S.board, newBoard) : { type: 'new-position', changed: 64 };
    // Premove / very fast opponent: two plies can arrive between two polls of
    // the board. The snapshot then contains moves by BOTH colours, so the
    // single-move diff below would report only the furthest move (usually
    // ours) and flip the turn to the opponent — which silently stopped
    // autoplay and analysed the wrong side. Two plies bring the turn back to
    // the same player, so the side to move simply stays as it was.
    if (S.mode === 'game' && S.board && detectDoublePly(S.board, newBoard)) {
      S.preAmbiguousBoard = null; // clean two-ply read: transient chain over
      S.oppTurnStartedAt = 0; // two plies at once: no clean pace sample
      S.turnConfirmed = true; S.turnSource = 'double-ply';
      S.oppLast = null;
      S.lastPlayed = null; setMoveBadge(null); // two plies: cannot grade one move
      S.uciHistory = []; S.historyFromStart = false; // missed a ply: no book claims
      S.epSquare = '-'; // two unobserved plies: en-passant square unknown
      // A king/rook that left its home square in the skipped plies is gone for
      // good: record the revocation from placement so it cannot come back.
      S.castleLost = mergeCastleLost(S.castleLost, castleRightsMissing(newBoard));
      const card = document.getElementById('cc-opp-last-card');
      if (card) card.style.display = 'none';
      console.log('[ChessCheat] Double ply detected (premove/fast reply) — side to move stays', S.sideToMove);
    } else if (trans.type === 'move') {
      S.preAmbiguousBoard = null; // clean diff: transient chain (if any) resolved
      const diff = trans.diff;
      S.sideToMove = oppColor(diff.mover); // THE reliable turn update
      S.turnConfirmed = true; S.turnSource = 'diff';
      console.log('[ChessCheat] Move detected:', diff.uci, 'by', diff.mover, '→ side to move', S.sideToMove);
      // Castling rights the board alone cannot know (a king/rook that moved
      // and came back home) + the en-passant square for the new position —
      // S.board is still the PRE-move board here.
      S.castleLost = mergeCastleLost(S.castleLost, castleRightsLostByMove(S.board, diff.uci));
      S.epSquare = epSquareAfter(S.board, diff.uci);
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
      // THIS position (S.fenPart, not yet updated).
      const prevAnalysis = (S.lastAnalysis && S.lastAnalysis.fenPart === S.fenPart)
        ? S.lastAnalysis : null;
      const beforeScore = prevAnalysis ? prevAnalysis.scoreWhite : null;
      // Human Mode form: a bad move tilts the next few moves; good moves calm
      // it down. Updated only when a move is actually played (not on every
      // re-analysis of the same position, which would inflate tilt).
      if (humanModeEnabled) {
        const humanPickPrev = prevAnalysis && prevAnalysis.humanPick ? prevAnalysis.humanPick : null;
        const form = humanFormUpdate({ tilt: S.humanTilt || 0, streak: S.humanStreak || 0 },
          diff.mover === S.yourColor
            ? { played: true, collapsed: !!(humanPickPrev && (humanPickPrev.collapsed || humanPickPrev.kind === 'blunder')),
                lossCp: humanPickPrev && humanPickPrev.lossCp != null ? humanPickPrev.lossCp
                  : (humanPickPrev && (humanPickPrev.collapsed || humanPickPrev.kind === 'blunder') ? 250 : 0) }
            : { played: false });
        S.humanTilt = form.tilt; S.humanStreak = form.streak;
      }
      // The old badge described the position before this move — hide it while
      // the new position is analysed; the fresh badge replaces it once graded.
      setMoveBadge(null);
      S.lastPlayed = {
        uci: diff.uci, mover: diff.mover, boardBefore: S.board,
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
          boardBefore: S.board, uci: diff.uci, pv: [diff.uci],
          scoreWhiteBefore: beforeScore,
          scoreWhiteAfter: null, mover: diff.mover, depth: effectiveDepth(),
        });
        S.oppLast = {
          uci: diff.uci, label: provisional.label, mover: diff.mover,
          boardBefore: S.board, points: provisional.points,
          quality: 'Analysing why they played it…',
          beforeScore, judged: false, resultFenPart: fenPart,
        };
        renderOppLast();
      }
    } else if (S.board && trans.type === 'new-position') {
      // A brand-new position (next Puzzle Rush puzzle — same URL!, new
      // puzzle, new game/rematch), NOT a move. Never just alternate the turn
      // here (the old bug): re-derive everything for this position.
      S.yourColor = S.bottomColor; // solver/player colour for THIS puzzle
      S.preAmbiguousBoard = null;
      S.oppPaceMs = null; S.oppTurnStartedAt = 0; // new game/puzzle: pace re-learns
      S.humanTilt = 0; S.humanStreak = 0; S.humanPlan = null; S.humanPrevThinkMs = 0; S.humanStyle = humanNewStyle(); // fresh game, fresh player
      S.uciHistory = []; S.historyFromStart = (fenPart === START_FEN_PART);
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
    S.evalScore = null;
    renderEvalRail();
    S.stallCount = 0;
    S.lastAutoplayedKey = null;
    S.playScheduledFor = null;
    S.lastAutoplayFailAt = 0;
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
    const settledDiff = diffBoards(S.preAmbiguousBoard, S.board);
    const cleanBoard = S.preAmbiguousBoard;
    S.preAmbiguousBoard = null;
    if (settledDiff) {
      S.sideToMove = oppColor(settledDiff.mover);
      S.turnConfirmed = true; S.turnSource = 'diff';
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
        S.lastAnalysis.fenPart === boardToFenPart(cleanBoard)) ? S.lastAnalysis : null;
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
  const diffConfirmed = S.turnConfirmed && S.turnSource === 'diff';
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
  maybeAutoplay();
  checkRankPush();
  renderHighlightBoxes(); // keep the suggestion boxes glued to the board
  renderEvalRail();       // …and the eval rail sized to the board
  renderMoveBadge();      // …and the move-quality badge pinned to its square
}

/* ============================ START / STOP ============================ */
async function startAnalysis() {
  const boardEl = document.querySelector('wc-chess-board');
  if (!boardEl) return { status: false, error: 'Chess board not found. Make sure you are on chess.com' };
  const fenPart = getFenString();
  if (!isValidFenPart(fenPart)) return { status: false, error: 'Could not read the board yet — wait for it to load, then try again.' };

  S.mode = detectMode();
  S.puzzlePath = location.pathname;
  S.bottomColor = detectFlipped(boardEl) ? 'b' : 'w';
  S.yourColor = S.bottomColor;
  if (S.mode !== 'game') {
    // Puzzles: do NOT assume the solver moves next (the bot often moves
    // first). In-check inference is certain; otherwise solver is only a
    // guess until tick() confirms it (observed bot move or grace period) —
    // and puzzle autoplay is gated on that confirmation, so it can never
    // drag the bot's piece on a guess.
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
  S.lastAutoplayedKey = null; S.playScheduledFor = null; S.playing = false; S.playingSince = 0; S.lastAutoplayFailAt = 0;
  S.preAmbiguousBoard = null;
  S.oppPaceMs = null;
  S.humanTilt = 0; S.humanStreak = 0; S.humanPlan = null; S.humanPrevThinkMs = 0; S.humanStyle = humanNewStyle(); // fresh game, fresh player
  S.uciHistory = []; S.historyFromStart = (fenPart === START_FEN_PART);
  S.castleLost = ''; S.epSquare = '-';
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
  if (engine) { try { engine.terminate(); } catch (e) {} engine = null; }
  S.evalScore = null;
  renderEvalRail();
  clearHighlights();
  clearMoveBadge();
  console.log('[ChessCheat] Analysis stopped');
}

/* ============================ PANEL WIRING ============================ */
function setupPanelDrag(panel) {
  const header = panel.querySelector('.cc-header');
  if (!header) return;
  let drag = null;
  header.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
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
  injectStyles();
  const existing = document.getElementById('cc-panel');
  if (existing) existing.remove();
  const panel = document.createElement('div');
  panel.id = 'cc-panel';
  panel.className = 'cc-panel';
  panel.innerHTML = createPanelHTML();
  const mainBody = document.querySelector('.board-layout-main');
  mainBody ? mainBody.prepend(panel) : document.body.appendChild(panel);
  setupPanelDrag(panel);

  // Fixed-position highlights must follow the board when the window is
  // resized/scrolled (or the board re-lays-out) — not only when analysis
  // finishes.
  window.addEventListener('resize', () => { renderHighlightBoxes(); renderEvalRail(); renderMoveBadge(); });
  window.addEventListener('scroll', () => { renderHighlightBoxes(); renderEvalRail(); renderMoveBadge(); }, true);
  ensureEvalRail();

  const toggleBtn = document.getElementById('cc-toggle-btn');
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
    if (humanToggle) humanToggle.checked = humanModeEnabled;
    if (humanStatus) humanStatus.textContent = humanModeEnabled
      ? 'On — plays like ~' + humanElo + ', mistakes included'
      : 'Off';
    if (humanEloInput) humanEloInput.value = humanElo;
    if (humanEloStatus) humanEloStatus.textContent = '~' + humanElo;
    if (humanEloRow) humanEloRow.classList.toggle('cc-disabled', !humanModeEnabled);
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
        ? 'Stockfish · Human mode (~' + humanElo + ', sampled from top lines)'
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
      const result = await startAnalysis();
      if (result.status) { hackRunning = true; updateUIState(true); }
      else alert(result.error);
      toggleBtn.disabled = false;
    }
  });

  if (fastToggle) fastToggle.addEventListener('change', (e) => {
    fastModeEnabled = e.target.checked;
    if (fastModeEnabled) { beastModeEnabled = false; humanModeEnabled = false; brilliantModeEnabled = false; } // modes are exclusive
    saveSettings();
    syncFastUI();
    if (hackRunning && S.fenPart) requestAnalysis(); // re-analyse with new budget
  });

  if (humanToggle) humanToggle.addEventListener('change', (e) => {
    humanModeEnabled = e.target.checked;
    if (humanModeEnabled) {
      fastModeEnabled = false; beastModeEnabled = false; brilliantModeEnabled = false; // Human supersedes both
      if (!S.humanStyle) S.humanStyle = humanNewStyle();
    }
    saveSettings();
    syncFastUI();
    if (hackRunning && S.fenPart) requestAnalysis(); // re-search with MultiPV candidates
  });

  if (humanEloInput) humanEloInput.addEventListener('input', (e) => {
    humanElo = Math.max(400, Math.min(2400, parseInt(e.target.value, 10) || 1200));
    if (humanEloStatus) humanEloStatus.textContent = '~' + humanElo;
    if (humanStatus && humanModeEnabled) humanStatus.textContent = 'On — plays like ~' + humanElo + ', mistakes included';
    saveSettings();
  });

  if (beastToggle) beastToggle.addEventListener('change', async (e) => {
    beastModeEnabled = e.target.checked;
    if (beastModeEnabled) { fastModeEnabled = false; humanModeEnabled = false; brilliantModeEnabled = false; } // Beast supersedes Fast/Human
    saveSettings();
    syncFastUI();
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
    }
    saveSettings();
    syncFastUI();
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
    if (humanModeEnabled) humanModeEnabled = false;
    if (brilliantModeEnabled) brilliantModeEnabled = false;
    globalDepth = parseInt(e.target.value, 10);
    depthDisplay.textContent = globalDepth;
    fill.style.width = (globalDepth / 40 * 100) + '%';
    saveSettings();
    syncFastUI();
    if (hackRunning && S.fenPart) requestAnalysis(); // re-analyse at new depth
  });

  autoplayToggle.addEventListener('change', (e) => {
    autoplayEnabled = e.target.checked;
    saveSettings();
    autoplayStatus.textContent = autoplayEnabled
      ? (hackRunning ? 'On — watching for your turn' : 'On — will move for you once analysis starts')
      : 'Off';
    if (autoplayEnabled) maybeAutoplay();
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

  // Auto-resume a remembered session (Rank Push clicks New Game → Chess.com
  // may reload the board page → fresh content script). Without this the
  // panel resets to "Start analysis" on the new game and Rank Push/autoplay
  // silently stop working until the user presses Start again.
  let sessionRunning = false;
  try { sessionRunning = !!(JSON.parse(localStorage.getItem('cc-session') || '{}').running); } catch (e) {}
  if (sessionRunning) {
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

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
else initialize();
