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

// Parse the MAIN-world bridge payload (scripts/page-bridge.js) published as
// JSON on <html data-cc-game>. Strict validation: version, freshness (default
// max age 3500ms, tolerant of small clock skew), FEN board placement, side to
// move, castling/en-passant fields and move metadata. Returns a normalized
// state object or null so callers can safely fall back to DOM detection when
// the bridge is missing, stale or corrupt.
function parsePageBridge(raw, now, maxAgeMs) {
  if (raw == null) return null;
  let p = raw;
  if (typeof raw === 'string') {
    try { p = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!p || typeof p !== 'object' || p.v !== 1) return null;
  if (typeof p.fen !== 'string' || !p.fen) return null;
  const at = Number(p.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  const t = now != null ? Number(now) : Date.now();
  const maxAge = maxAgeMs != null ? Number(maxAgeMs) : 3500;
  const age = t - at;
  if (!Number.isFinite(age) || age > maxAge || age < -5000) return null;
  const parts = p.fen.trim().split(/\s+/);
  if (parts.length < 4) return null;
  const boardFen = parts[0];
  if (!/[Kk]/.test(boardFen)) return null;
  const ranks = boardFen.split('/');
  if (ranks.length !== 8) return null;
  for (const rank of ranks) {
    let n = 0;
    for (const c of rank) {
      if ('12345678'.includes(c)) n += parseInt(c, 10);
      else if ('pnbrqkPNBRQK'.includes(c)) n += 1;
      else return null;
    }
    if (n !== 8) return null;
  }
  const turn = parts[1] === 'b' ? 'b' : parts[1] === 'w' ? 'w' : null;
  if (!turn) return null;
  const castling = /^(K?Q?k?q?|-)$/.test(parts[2]) ? parts[2] : '-';
  const ep = /^([a-h][1-8]|-)$/.test(parts[3]) ? parts[3] : '-';
  let lastMove = null;
  if (p.lastMove && typeof p.lastMove === 'object' &&
      typeof p.lastMove.from === 'string' && typeof p.lastMove.to === 'string' &&
      /^[a-h][1-8]$/.test(p.lastMove.from) && /^[a-h][1-8]$/.test(p.lastMove.to)) {
    lastMove = {
      from: p.lastMove.from, to: p.lastMove.to,
      san: typeof p.lastMove.san === 'string' ? p.lastMove.san : '',
      color: p.lastMove.color === 'w' || p.lastMove.color === 'b' ? p.lastMove.color : null,
    };
  }
  const historyLen = Number.isFinite(Number(p.historyLen)) && Number(p.historyLen) >= 0
    ? Math.floor(Number(p.historyLen)) : 0;
  const sansTail = Array.isArray(p.sansTail) ? p.sansTail.slice(-12).map(x => String(x)) : [];
  const playingAs = p.playingAs === 'w' || p.playingAs === 'b' ? p.playingAs : null;
  return {
    v: 1, at, age, fen: p.fen.trim(), boardFen, turn,
    castling, ep, lastMove, historyLen, sansTail, playingAs,
    state: typeof p.state === 'string' ? p.state : null,
    gameOver: typeof p.gameOver === 'boolean' ? p.gameOver : null,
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

// Exact legal two-ply matcher: returns the pair of moves that turns
// `prevBoard` into `nextBoard` when `sideToMove` moves first, or null.
// Unlike detectDoublePly (a cheap colour heuristic) this works for EVERY fast
// premove transition — including capture + recapture where only ONE colour
// ends up gaining a square, double castling, en passant, promotions and
// puzzles. It enumerates the side-to-move's legal moves and keeps only those
// that leave the board within one legal reply of `nextBoard`, so it is cheap
// enough to run on every observed board change.
// opts: { castleLost, epSquare } (state BEFORE the first ply).
// Returns { first:{uci,mover,captured,piece,isCastle}, second:{...},
//           sideToMove, boardAfterFirst, boardAfterSecond, castleLost, epSquare }.
function findDoublePly(prevBoard, nextBoard, sideToMove, opts) {
  if (!prevBoard || !nextBoard || !sideToMove) return null;
  const changedAll = countChanged(prevBoard, nextBoard);
  if (changedAll < 2 || changedAll > 14) return null;
  const targetFen = boardToFenPart(nextBoard);
  const o = opts || {};
  const castle0 = o.castleLost || '';
  const ep0 = o.epSquare || '-';
  const firstMoves = legalMoves(prevBoard, sideToMove, { castleLost: castle0, epSquare: ep0 });
  const opp = oppColor(sideToMove);
  for (const m1 of firstMoves) {
    const b1 = applyUci(prevBoard, m1);
    const ch1 = countChanged(b1, nextBoard);
    // After the first ply, ONLY the second ply may still differ from `next`.
    if (ch1 < 1 || ch1 > 4) continue;
    const castle1 = mergeCastleLost(castle0, castleRightsLostByMove(prevBoard, m1));
    const ep1 = epSquareAfter(prevBoard, m1);
    const secondMoves = legalMoves(b1, opp, { castleLost: castle1, epSquare: ep1 });
    for (const m2 of secondMoves) {
      const b2 = applyUci(b1, m2);
      if (boardToFenPart(b2) !== targetFen) continue;
      const d1 = diffBoards(prevBoard, b1), d2 = diffBoards(b1, b2);
      return {
        first: {
          uci: m1, mover: sideToMove,
          captured: d1 ? d1.captured : null, piece: d1 ? d1.piece : null,
          isCastle: d1 ? (d1.isCastle || null) : null,
        },
        second: {
          uci: m2, mover: opp,
          captured: d2 ? d2.captured : null, piece: d2 ? d2.piece : null,
          isCastle: d2 ? (d2.isCastle || null) : null,
        },
        sideToMove,
        boardAfterFirst: b1,
        boardAfterSecond: b2,
        castleLost: mergeCastleLost(castle1, castleRightsLostByMove(b1, m2)),
        epSquare: epSquareAfter(b1, m2),
      };
    }
  }
  return null;
}

// Chess.com draws a queued premove on the board IMMEDIATELY: while the
// opponent is still to move, our piece visually relocates to the premove
// destination (its origin square is left empty / marked as the target). The
// extension reads the board from the DOM, so tick() sees a board that looks
// like one of OUR moves happened on the opponent's turn. Treating that visual
// echo as a real move corrupts the side to move, move history, castling
// rights and last-move state; worse, if the opponent then plays something
// that cancels the premove, the board jumps from "our premove visual" to
// "their move + our piece back home", and diffBoards() can attribute that
// whole change to our reverted piece — leaving the bot believing it is still
// the opponent's turn forever ("Human mode stopped moving by itself").
// Recognise the visual echo so tick() can ignore it and diff future real
// moves against the clean pre-premove board instead.
// Recognised shapes:
//  1. every changed square is within the premove's {from, to}; `from` is now
//     empty and `to` holds one of our pieces. Covers a normal premove to an
//     empty square, a premove capture of an enemy piece, and a recapture
//     premove whose destination currently holds one of our own pieces.
//  2. the board equals the completed castling position of `uci` (king + rook
//     relocated), for premove castling.
// Pure and unit-tested.
function isPremoveVisualBoard(baseBoard, newBoard, uci, side) {
  if (!baseBoard || !newBoard || !uci || uci.length < 4) return false;
  if (side !== 'w' && side !== 'b') return false;
  const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
  const piece = baseBoard[F.r] && baseBoard[F.r][F.f];
  if (!piece || pieceColor(piece) !== side) return false;
  // 2) Castling premove: the site may render the king and rook already on
  // their castled squares (exact position after the move).
  if (piece.toLowerCase() === 'k' && Math.abs(T.f - F.f) === 2) {
    try {
      if (boardToFenPart(applyUci(baseBoard, uci)) === boardToFenPart(newBoard)) return true;
    } catch (e) {}
  }
  // 1) Source must be empty and the destination must show one of our pieces.
  if (newBoard[F.r][F.f] != null) return false;
  const dest = newBoard[T.r][T.f];
  if (!dest || pieceColor(dest) !== side) return false;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    if (r === F.r && f === F.f) continue;
    if (r === T.r && f === T.f) continue;
    if (baseBoard[r][f] !== newBoard[r][f]) return false;
  }
  return true;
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
// candidate grades, but fast per-move timing matters more than a full second
// of engine time: v6.3.2 halved the budgets so a routine move (search +
// human think beat) lands around ~1s instead of 2s+. Opening moves are played
// from memory (a short verification search is plenty — the human picker is
// dominated by the observed opening book); fast clocks get shorter budgets
// and the last 15 seconds shorter still.
function humanMovetimeMs(mode, myTimeMs, opening) {
  if (mode === 'puzzle-rush') return 450;
  if (mode !== 'game') return 600;
  if (myTimeMs != null) {
    if (myTimeMs < 15000) return 200;
    if (myTimeMs <= 75000) return opening ? 250 : 350;
  }
  if (opening) return 250;
  return 500;
}
// Brilliant mode needs deep MultiPV to spot sound sacrifices and their
// follow-up tactics; 5s in normal games (2.5s in Puzzle Rush), shortened on
// 1-minute bullet clocks so the whole game still fits on the clock.
function brilliantMovetimeMs(mode, myTimeMs) {
  if (mode === 'puzzle-rush') return 1500;
  if (mode === 'puzzle') return 3000;
  if (mode === 'game' && myTimeMs != null) {
    if (myTimeMs < 15000) return 300;
    if (myTimeMs <= 75000) return 500;
  }
  return 2500;
}
// Build the UCI `go` command. Fast/Beast/Brilliant: high depth CAP + movetime
// budget (the budget is the real limiter; the cap only guards quiet positions).
// Balanced: fixed depth as before. Priority ensures mutually exclusive modes
// even if two flags somehow get set.
function buildGoCommand(opts) {
  if (opts && opts.brilliant) return 'go depth 60 movetime ' + brilliantMovetimeMs(opts.mode, opts.myTimeMs);
  if (opts && opts.beast) return 'go depth 60 movetime ' + beastMovetimeMs(opts.mode);
  if (opts && opts.human) return 'go depth 24 movetime ' + humanMovetimeMs(opts.mode, opts.myTimeMs, !!opts.opening);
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
// ==== HUMAN-BAND-DATA-START ====
// Calibrated 36-band Human Mode Behavioral Clone table (v6.2).
// Source: 38,435 sample + 57,861 band-filtered doc720 non-book moves graded
// with Stockfish 19 (MultiPV-10, depth 12), 106,978-game pool timing, ~107k
// observed opening tries. The picker columns (1-11, 15-16) were recalibrated
// in v6.2 against smooth monotone Elo curves fitted to rapid-only human games
// (rapid blitz/bullet contamination and per-band sampling noise removed, top
// bands extrapolated from the rapid trend) and solved against global context
// averages, so every +100 Elo plays consistently better instead of jumping
// between "too dumb" and "too good" bands. One row per 100-Elo band
// 100..3600; values between rows are linearly interpolated by
// humanBandParams(). Rows are flat arrays of 34 numbers in this exact order:
//   0  elo
//   1  rank1      2 rank2_3      3 rank4_5      4 rank6_10
//      calibrated clean-bucket base weights (shares of clean picks by engine
//      rank; availability-folded and renormalised by humanPickMove)
//   5  offCleanProb   6 offMistakeProb   7 offBlunderProb
//      base rates of off-top-10 natural slips by class (slip rate split into
//      clean/mistake/blunder conditional shares; the picker chooses a natural
//      off-list slip — humanSlipMoves — then assigns the class/mentality tilt)
//   8  topMistakeProb  9 topBlunderProb
//      base rates of the top-10 engine mistake (0.06<EP loss<=0.20) and
//      blunder (EP loss>0.20) pools (pre-context / pre-availability; pool
//      unavailability folds the mass into clean)
//   10 mistakeTempCp  11 blunderTempCp
//      severity-pool temperatures (exp(-max(0,cpLoss-floor)/temp))
//   12 captureBonus  13 checkBonus  14 sacAffinity
//      human move-prior capture/check/sacrifice biases (slips + error pools)
//   15 openingErrMul  16 endgameErrMul
//      smooth phase error multipliers (middlegame = 1): openings cleaner as
//      Elo rises, endgames relatively cleaner for beginners and less so at
//      the top (v6.2 smooth curve fitted to the observed trend)
//   17 bookDepth  18 bookTrust
//      opening memory depth (plies for full book probability) and adherence
//   19 quickRate  20 thinkSigma  21 thinkBaseMs  22 rapidMul  23 blitzMul
//   24 bulletMul  25 lagRho
//      timing model: reflex mixture, lognormal sigma, base think ms, clock
//      class ratios, AR(1) lag-1 correlation
//   26 tiltBlunder  27 tiltMistake  28 tiltDecay
//      tilt state machine: clean = max(0,tilt*decay-0.015), mistake/blunder =
//      min(1,tilt*decay+tiltX); rate boost = 1 + 2.2*tilt
//   29 resignEval  30 resignHazard  31 drawEval  32 drawMoveMin  33 drawHazard
//      auto resign / draw offer behavior (eval in pawns from mover POV;
//      typed with the rest of the table: drawMoveMin is an integer move)
// v6.3.3 "sane human" trim (columns 5-9): the raw graded-error rates counted
// every >6% EP-loss move as a mistake, every >20% loss as a blunder and every
// played move outside the depth-12 MultiPV-10 window as a "natural slip" of
// whichever legality category it fell into. In live play that made 1200-band
// Human mode look like a random mover: 31% non-clean moves before any context
// multiplier, 45% at the 100 band, and 60-85% under bullet time pressure.
// Columns 5-9 are scaled by an Elo-dependent trim (mistakes x(0.62..0.20),
// blunders x(0.48..0.12), slips x(0.26..0.015) from 100 to 3600, linear over
// Elo-norm; slip class proportions kept) so clean play dominates at every
// band while the Elo ladder stays strictly monotone: 100 ~80% clean, 600
// ~85%, 1200 ~89%, 1400 ~90%, 2200 ~94%, 3600 ~99.6%.
// Columns 1-4 (clean rank shares) are also top-heavy in v6.3.3: multiplied by
// 1.7 / 1.2 / 0.6 / 0.4 for ranks 1 / 2-3 / 4-5 / 6-10 and renormalised, so
// clean picks favour natural near-best moves over arbitrary MultiPV rank 4-10
// computer lines (a 1200 human now plays a top-3 engine move on ~80% of clean
// picks instead of ~60%).
const HUMAN_BAND_TABLE = [
[100,0.4284,0.3529,0.1092,0.1095,0.018,0.0171,0.0151,0.0904,0.0557,170,520,1.0098,0.9217,1.2247,1.73,0.44,8,0.45,0.0676,0.5295,1332.6307,1,0.5909,0.3182,0.407,0.8067,0.2581,0.72,-13.6783,0.1,0.9,50,0.05],
[200,0.4339,0.3521,0.1085,0.1055,0.0168,0.0158,0.0136,0.0895,0.0501,169,516,1.033,0.9284,1.2018,1.6,0.46,9,0.4629,0.065,0.5493,1423.4919,1,0.5532,0.3404,0.383,0.815,0.2608,0.72,-13.1862,0.1,0.75,49,0.05],
[300,0.4395,0.3511,0.1078,0.1015,0.0157,0.0147,0.0123,0.0881,0.0455,168,512,1.0151,1.0082,1.4252,1.49,0.48,9,0.4758,0.0642,0.5685,1635.5013,1,0.4537,0.2222,0.451,0.7844,0.251,0.72,-12.2222,0.1,0.7756,48,0.05],
[400,0.4451,0.3502,0.1071,0.0976,0.0147,0.0136,0.0111,0.0864,0.0418,167,508,1.0289,0.9081,1.2842,1.38,0.5,10,0.4887,0.1202,0.5586,1332.6307,1,0.55,0.3182,0.508,0.84,0.2688,0.72,-11.25,0.1,0.7511,51,0.05],
[500,0.4505,0.3493,0.1065,0.0937,0.0137,0.0127,0.0101,0.0844,0.0377,166,504,1.0449,1.0222,2.0261,1.29,0.52,10,0.5016,0.1038,0.5524,1181.1954,1,0.8846,0.3333,0.429,0.44,0.1408,0.72,-10.36,0.1,0.8994,54,0.05],
[600,0.4558,0.3485,0.1058,0.0899,0.0129,0.0119,0.0091,0.082,0.0346,164,500,1.0389,0.9613,1.4936,1.2,0.54,11,0.5145,0.0541,0.5617,1302.3436,1,0.6977,0.3,0.336,0.4489,0.1436,0.72,-10.1333,0.1,0.9422,58,0.05],
[700,0.4604,0.3476,0.1038,0.0881,0.0121,0.011,0.0083,0.0786,0.0328,163,497,1.0009,1.131,1.6723,1.13,0.56,12,0.5274,0.0623,0.5661,1332.6307,1,0.6591,0.3,0.343,0.38,0.1216,0.72,-10.0067,0.1,0.885,58,0.05],
[800,0.4649,0.3469,0.1018,0.0864,0.0113,0.0103,0.0075,0.076,0.0307,162,493,1.0176,1.0341,1.9808,1.06,0.58,12,0.5403,0.0778,0.5692,1181.1954,1,0.6154,0.3,0.35,0.56,0.1792,0.72,-10.2089,0.1,0.7141,58,0.05],
[900,0.4693,0.3462,0.0999,0.0846,0.0106,0.0096,0.0067,0.0724,0.0297,161,490,0.9975,0.976,1.7857,0.99,0.59,13,0.5532,0.1075,0.553,1181.1954,1,0.5897,0.2821,0.439,0.74,0.2368,0.72,-10.1944,0.1,0.5913,61,0.05],
[1000,0.4737,0.3454,0.0979,0.0829,0.0099,0.0088,0.006,0.0689,0.0286,160,487,0.9888,0.9788,1.7786,0.93,0.61,14,0.5661,0.2173,0.5413,1317.4871,1,0.5287,0.2529,0.564,0.38,0.1216,0.72,-10.2689,0.1,0.6641,63,0.05],
[1100,0.4781,0.3447,0.096,0.0812,0.0093,0.0082,0.0054,0.0652,0.0272,159,483,1.0468,0.9947,1.4378,0.88,0.62,14,0.579,0.1697,0.6126,1302.3436,1,0.7442,0.2326,0.583,0.32,0.1024,0.72,-10.1189,0.1,0.8459,61,0.05],
[1200,0.4824,0.344,0.0941,0.0795,0.0087,0.0076,0.0049,0.0626,0.0256,158,480,1.0565,1,2.2021,0.84,0.63,15,0.5919,0.0663,0.5871,1181.1954,1,0.7692,0.2051,0.407,0.42,0.1344,0.72,-10.0911,0.1,0.9459,53,0.05],
[1300,0.4858,0.3428,0.0936,0.0779,0.0081,0.007,0.0044,0.0607,0.0236,156,475,1.0167,0.9752,1.4267,0.79,0.64,15,0.6048,0.0907,0.5673,878.3248,1,0.55,0.3,0.341,0.42,0.1344,0.72,-10.3289,0.1,0.8548,45,0.05],
[1400,0.489,0.3416,0.0932,0.0762,0.0076,0.0064,0.0039,0.0589,0.0215,155,470,1.0205,0.9474,1.6453,0.75,0.66,16,0.6177,0.0768,0.5847,1060.0471,1,0.55,0.3714,0.378,0.32,0.1024,0.72,-10.7233,0.1,0.5956,41,0.05],
[1500,0.4922,0.3405,0.0927,0.0746,0.007,0.0059,0.0034,0.0566,0.0199,154,465,1.0557,0.9653,1.7975,0.72,0.67,17,0.6306,0.1003,0.6002,1120.6212,1,0.8378,0.3243,0.456,0.32,0.1024,0.72,-11.08,0.1,0.4,43,0.05],
[1600,0.4954,0.3393,0.0923,0.073,0.0065,0.0053,0.003,0.0543,0.0183,153,460,1.0408,1.071,1.3697,0.69,0.68,17,0.6435,0.0882,0.6144,1423.4919,1,0.5106,0.1702,0.409,0.48,0.1536,0.72,-10.5656,0.1,0.3,49,0.05],
[1700,0.4986,0.3382,0.0918,0.0714,0.0059,0.0048,0.0026,0.0521,0.0167,151,455,1,1.0178,1.8766,0.66,0.69,18,0.6565,0.0779,0.6101,1272.0566,1,0.5,0.2381,0.399,0.26,0.0832,0.72,-10.0033,0.1,0.3,53,0.05],
[1800,0.5017,0.3371,0.0913,0.0698,0.0054,0.0043,0.0023,0.05,0.0151,150,450,1.0089,0.9972,1.6066,0.63,0.7,19,0.6694,0.0596,0.6169,1302.3436,1,0.5116,0.2326,0.352,0.4756,0.1522,0.72,-9.3689,0.1,0.3,52,0.05],
[1900,0.5091,0.3345,0.0894,0.067,0.005,0.0039,0.002,0.0473,0.0137,149,446,1.0369,1.0025,1.6351,0.61,0.71,19,0.6823,0.0668,0.6696,1393.2048,1,0.55,0.2391,0.376,0.64,0.2048,0.72,-9.2822,0.1,0.3044,47,0.05],
[2000,0.5163,0.3319,0.0876,0.0642,0.0046,0.0035,0.0017,0.0446,0.0124,148,442,1.0156,1.03,1.7204,0.59,0.71,20,0.6952,0.0669,0.7465,1800,1,0.3,0.1613,0.418,0.44,0.1408,0.72,-9.0656,0.1,0.3433,42,0.05],
[2100,0.5236,0.3292,0.0857,0.0614,0.0042,0.0031,0.0015,0.0418,0.0113,146,438,1.0181,1.0428,1.5669,0.57,0.72,20,0.7081,0.126,0.7124,1574.9272,1,0.3,0.2115,0.469,0.32,0.1024,0.72,-9.1678,0.1,0.4822,39,0.05],
[2200,0.5307,0.3267,0.0838,0.0588,0.0037,0.0027,0.0013,0.0391,0.0102,145,433,1.0148,1.0441,1.3912,0.55,0.73,21,0.721,0.1426,0.669,1302.3436,1,0.3721,0.15,0.508,0.48,0.1536,0.72,-9.8211,0.1,0.7122,43,0.05],
[2300,0.5379,0.324,0.082,0.056,0.0034,0.0024,0.0011,0.0366,0.009,144,429,1.0145,1.0303,1.2311,0.54,0.74,22,0.7339,0.1692,0.6739,1211.4824,1,0.425,0.15,0.508,0.26,0.0832,0.72,-10.5511,0.1,0.8733,49,0.05],
[2400,0.5449,0.3214,0.0802,0.0534,0.003,0.0021,0.0009,0.0342,0.0078,143,425,1.0038,0.9752,1.3525,0.52,0.74,22,0.7468,0.2391,0.6944,1029.7601,1,0.4706,0.1765,0.535,0.74,0.2368,0.72,-10.83,0.1,0.8922,52,0.05],
[2500,0.5488,0.3207,0.0785,0.052,0.0026,0.0018,0.0007,0.0308,0.0068,141,421,0.987,0.9552,1.2619,0.51,0.75,23,0.7597,0.3467,0.6386,938.8989,1,0.4839,0.2258,0.548,0.44,0.1408,0.72,-9.8689,0.1,0.7156,49,0.05],
[2600,0.5527,0.3198,0.0768,0.0507,0.0022,0.0015,0.0006,0.0278,0.0055,140,417,1.0173,1.0212,1.6033,0.5,0.76,24,0.7726,0.3653,0.5921,802.6071,1,0.566,0.2642,0.508,0.5533,0.1771,0.72,-9.0278,0.1,0.5733,45,0.05],
[2700,0.5565,0.3191,0.0751,0.0493,0.0019,0.0012,0.0004,0.0245,0.004,139,413,1.0093,1.0155,1.4384,0.49,0.76,24,0.7855,0.4267,0.5003,1060.0471,1,0.4286,0.2,0.499,0.6044,0.1934,0.72,-8.4522,0.1,0.4156,44,0.05],
[2800,0.5603,0.3183,0.0735,0.048,0.0015,0.001,0.0003,0.0213,0.0027,138,408,1,1.0329,1.3763,0.48,0.77,25,0.7984,0.4509,0.4954,439.1624,1,0.9,0.4138,0.503,0.6933,0.2219,0.72,-8.95,0.1,0.3578,50,0.05],
[2900,0.564,0.3175,0.0718,0.0466,0.0012,0.0007,0.0002,0.0176,0.002,137,404,1.0019,0.9835,1.4301,0.47,0.77,25,0.8113,0.4723,0.514,260,1,0.9,0.6,0.515,0.74,0.2368,0.72,-9.34,0.1,0.4,52,0.05],
[3000,0.5679,0.3167,0.0702,0.0452,0.001,0.0006,0.0002,0.0143,0.0015,136,400,0.9967,0.9919,1.2132,0.46,0.78,26,0.8242,0.4827,0.5121,260,1,0.9,0.5,0.498,0.6956,0.2226,0.72,-9.7567,0.1,0.5,52,0.05],
[3100,0.5716,0.3159,0.0686,0.044,0.0008,0.0004,0.0001,0.0114,0.0012,135,397,0.9952,1.0043,1.5508,0.46,0.78,26,0.8371,0.4874,0.5208,260,1,0.9,0.6,0.48,0.56,0.1792,0.72,-9.4022,0.1,0.6022,45,0.05],
[3200,0.5753,0.3151,0.0669,0.0427,0.0006,0.0003,0.0001,0.009,0.001,134,393,0.9726,1.0389,1.5015,0.45,0.78,26,0.85,0.53,0.5289,260,1,0.9,0.5714,0.525,0.84,0.2688,0.72,-9.2189,0.1,0.5044,41,0.05],
[3300,0.5789,0.3144,0.0654,0.0414,0.0004,0.0002,0.0001,0.0071,0.0008,133,390,1.0007,1.0075,1.2789,0.44,0.79,26,0.85,0.55,0.5425,260,1,0.9,0.6,0.552,0.8089,0.2588,0.72,-8.8811,0.1,0.4067,41,0.05],
[3400,0.5826,0.3136,0.0638,0.0401,0.0003,0.0002,0,0.0056,0.0007,132,387,0.9815,1.0207,1.3367,0.44,0.79,26,0.85,0.55,0.4879,260,1,0.9,0.6,0.592,0.84,0.2688,0.72,-8.9911,0.1,0.3044,49,0.05],
[3500,0.5862,0.3128,0.0623,0.0388,0.0002,0.0001,0,0.0046,0.0006,131,383,1.002,1.0059,1.3482,0.43,0.8,26,0.85,0.55,0.5084,260,1,0.9,0.5,0.521,0.8775,0.2808,0.72,-8.87,0.1,0.3025,58,0.05],
[3600,0.5898,0.3119,0.0607,0.0376,0.0001,0.0001,0,0.0037,0.0005,130,380,0.9077,1.149,1.2788,0.43,0.8,26,0.85,0.55,0.527,260,1,0.55,0.6,0.15,0.9067,0.2901,0.72,-8.7833,0.1,0.3,64,0.05]
];
// ==== HUMAN-BAND-DATA-END ====

// ==== HUMAN-BAND-OPENINGS-START ====
// Observed opening lines per band ("Force observed band line"): keys are the
// space-separated UCI history of ALL moves so far; values are 'uci:count'
// continuation lists actually played by players of that band (even-ply keys
// from the White side's moves, odd-ply from Black's). Built from the full
// 106,978-game pool (per-player capped) plus the 720 doc720 reference games.
const HUMAN_BAND_OPENINGS = {100:{"":"e2e4:40,d2d4:10,e2e3:3,g1f3:2,c2c4:2,d2d3:1,a2a4:1,f2f4:1,h2h4:1","e2e4 e7e5":"g1f3:7,f1c4:6,d2d4:4,d1h5:3,f1b5:1,d1f3:1,g1e2:1,b1c3:1,f1e2:1,d2d3:1","e2e4":"e7e5:32,c7c5:5,d7d5:4,d7d6:4,e7e6:2,g8f6:2,b8c6:1,a7a5:1,h7h5:1","e2e4 d7d5 e4d5":"c7c6:1,e7e6:1,g8f6:1","d2d4":"c7c6:1,e7e6:1,d7d5:1,b8c6:1","e2e4 e7e5 f1c4":"d7d5:4,d8h4:2,b8c6:2,g8f6:1","e2e4 c7c5":"d2d4:1,g1f3:1,c2c4:1","d2d4 d7d5":"e2e4:1,g1f3:1,c2c3:1","d2d4 b8c6":"e2e4:1,e2e3:1,c2c3:1","e2e4 e7e5 g1f3":"f7f5:3,b8c6:2,d7d5:1,f7f6:1,g8f6:1,g8h6:1,f8c5:1","e2e4 c7c5 d2d4":"c5d4:2,d8a5:1","e2e4 e7e5 d1h5":"f8b4:1,g8f6:1,g8h6:1","e2e4 e7e5 f1c4 d8h4":"d1f3:2,g2g3:1","e2e4 e7e5 d2d4":"e5d4:4,g8f6:2,b8c6:1,d7d5:1,d8h4:1","e2e4 e7e5 d2d4 e5d4 c2c3":"g8f6:2,d4c3:1,d4d3:1","e2e4 e7e6":"g1f3:1,d2d4:1,e4e5:1"},200:{"":"e2e4:77,d2d4:13,g1f3:9,e2e3:3,g2g3:2,b1c3:2,c2c4:2,h2h4:1","e2e4 e7e5":"g1f3:26,d1h5:6,f1c4:5,d2d4:4,b1c3:3,d2d3:2,f2f3:1","e2e4":"e7e5:51,d7d5:11,c7c5:7,e7e6:3,g8f6:2,b8c6:2,f7f6:1,c7c6:1,a7a5:1,d7d6:1,g7g6:1","e2e4 e7e5 g1f3":"b8c6:16,g8f6:8,f8c5:3,d7d6:3,f7f6:2,c7c5:1,f8b4:1,d8e7:1","e2e4 e7e5 g1f3 b8c6 f1b5":"c6d4:1,d7d6:1,g7g6:1,g8f6:1,a7a6:1,f7f6:1","e2e4 e7e5 g1f3 f8c5":"f3e5:2,b1c3:1","e2e4 c7c5":"f1c4:4,d1h5:3,d1f3:2,c2c4:1,b1c3:1,d2d3:1,g1f3:1","e2e4 d7d5":"e4d5:3,b1c3:3,g1f3:2,f1b5:1,d1h5:1","e2e4 d7d5 e4d5":"d8d5:4,g8f6:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5e5:3,d5e6:1","e2e4 e7e5 g1f3 b8c6":"f1b5:3,f1c4:2,d2d4:2,f3g5:2,b1c3:1,c2c3:1,f1d3:1,b2b4:1","g1f3 d7d5":"b1c3:1,e2e4:1,g2g3:1","e2e4 e7e5 g1f3 g8f6":"b1c3:3,f3e5:2","e2e4 d7d5 e4d5 d8d5":"b1c3:3","e2e4 e7e5 d1h5":"g8f6:3,g7g6:2,d7d6:2,b8c6:1","e2e4 e7e5 d1h5 g8f6 h5e5":"f8e7:2,d8e7:1","g1f3":"e7e5:4,d7d5:2,b8c6:1,b7b5:1,e7e6:1","g1f3 e7e5":"f3e5:3,g2g3:1","e2e4 g8f6":"b1c3:2,d2d4:1,f1c4:1","e2e4 e7e5 g1f3 g8f6 f3e5":"f6e4:2,d8e7:1,f8d6:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:3","d2d4":"e7e5:3,b8c6:3,d7d5:2,e7e6:1,c7c6:1","d2d4 b8c6":"g1f3:2,b1c3:2","e2e4 e7e5 f1c4":"d8h4:2,d7d6:1","d2d4 e7e5":"b1d2:1,d4e5:1,f2f3:1,e2e3:1,e2e4:1","e2e4 c7c5 f1c4 g8f6":"b1c3:1,e4e5:1,d1f3:1","g1f3 e7e5 f3e5":"d7d6:1,f8c5:1,d8e7:1"},300:{"":"e2e4:70,d2d4:17,g1f3:10,c2c4:6,b1c3:3,g2g3:2,d2d3:2,e2e3:2,g2g4:1,b2b3:1,b2b4:1,b1a3:1","e2e4 e7e5":"g1f3:23,d1h5:11,f1c4:4,d1f3:3,b1c3:2,d2d3:2,f2f3:1,d2d4:1,a2a4:1","d2d4":"d7d5:5,e7e5:4,e7e6:2,b8c6:2,f7f5:1,h7h5:1,g8f6:1","e2e4":"e7e5:42,g8f6:8,d7d5:7,c7c6:4,c7c5:2,b8c6:1,d7d6:1,e7e6:1,b7b5:1,g7g6:1,b7b6:1","e2e4 b8c6":"g1f3:3,d1h5:1","e2e4 e7e5 f1c4 g8f6":"d1f3:2,d2d3:1","e2e4 e7e5 f1c4":"g8f6:6","e2e4 e7e5 f1c4 g8f6 d1f3":"f8b4:1,d7d6:1,b8c6:1","c2c4 e7e5":"e2e4:3,d2d4:1,g1f3:1","e2e4 e7e5 d1h5 g8f6":"h5e5:4","d2d4 e7e5":"d4e5:4,g1f3:1","e2e4 e7e5 g1f3 b8c6":"f1b5:3,c2c3:1,f1c4:1,b1c3:1,d2d4:1","g1f3 b8c6":"e2e4:3","e2e4 e7e5 d1h5":"f8c5:3,b8c6:2,g8f6:1,g7g6:1","g1f3":"d7d5:9,g8f6:5,b8c6:2,d7d6:1","g1f3 d7d5":"e2e4:4","g1f3 d7d5 e2e4":"d5e4:6,e7e6:2","e2e4 g8f6":"d2d3:2,f1c4:1,g1f3:1,f2f3:1,g1h3:1","e2e4 e7e5 g1f3 g8f6":"g2g4:1,b1c3:1,f1c4:1","d2d4 d7d5":"b1c3:3,e2e3:2,c1f4:1","c2c4":"e7e5:4,b7b6:1","e2e4 e7e5 g1f3":"b8c6:8,d7d6:5,g8f6:2,d8f6:2,d7d5:1,b8a6:1,f8c5:1,f7f6:1","e2e4 e7e5 g1f3 d7d6":"b1c3:2,f1d3:1,f3g5:1,d2d4:1","b1c3":"g8f6:1,d7d5:1,f7f5:1,e7e5:1","e2e3":"d7d5:1,b8c6:1,e7e5:1,e7e6:1","g1f3 d7d5 e2e4 d5e4 f3e5":"f7f5:3,f7f6:2,c8e6:1","e2e4 c7c5":"g1f3:2,f1c4:1,b1c3:1","e2e4 e7e5 d1h5 f8c5":"h5e5:3,f1c4:2","g1f3 d7d5 e2e4 d5e4 f3e5 f7f5 d1h5":"g7g6:3","e2e4 e7e5 g1f3 b8c6 b1c3":"f8b4:1,f8c5:1,g8f6:1","d2d4 d7d5 b1c3":"g8f6:1,e7e6:1,c7c6:1","e2e4 c7c6":"g1f3:2,f1c4:1"},400:{"":"e2e4:104,d2d4:15,e2e3:5,g2g3:3,g1f3:1,c2c4:1","e2e4 e7e5":"g1f3:26,f1c4:12,d2d3:11,d1f3:5,f2f4:4,d2d4:4,d1h5:3,b1c3:2,c2c3:1","e2e4":"e7e5:56,d7d5:13,e7e6:11,c7c6:4,g8f6:4,c7c5:3,d7d6:2,b8c6:1,g7g6:1","e2e4 d7d5 e4d5":"d8d5:4,g8f6:1","e2e4 e7e5 g1f3":"b8c6:7,d7d6:6,f8c5:2,d8f6:2,d7d5:1,f8b4:1","e2e4 e7e6":"g1f3:6,d2d3:2,f1c4:2,d2d4:1,e4e5:1,b1c3:1,d1f3:1","e2e4 e7e6 g1f3 c7c5":"b1c3:4,e4e5:1,d2d4:1","e2e4 e7e6 g1f3 c7c5 b1c3 b8c6":"f1c4:2","e2e4 e7e5 f1c4 g8f6":"d1f3:3,g2g4:1,g1h3:1,d2d3:1","e2e4 e7e5 g1f3 f8c5":"f3e5:2,b1c3:2,d2d4:1,f1c4:1","d2d4":"d7d5:5,e7e5:5,e7e6:3,b8c6:1","e2e4 e7e5 f1c4":"g8f6:8,b8c6:3,f8c5:3,c7c6:1,d7d5:1,d8h4:1","e2e4 e7e5 f1c4 g8f6 d1f3":"d7d5:2,c7c6:1,b8c6:1","e2e4 e7e5 g1f3 b8c6":"b1c3:3,f1c4:3,d2d4:2,b2b3:1","e2e4 e7e5 f1c4 f8c5":"d1f3:3,d1h5:1","e2e4 e7e5 d1f3 b8c6":"f1c4:2,b1c3:1","e2e4 e7e5 d2d3":"f8c5:3,g8f6:3,b8c6:2,d8f6:1","e2e4 e7e5 g1f3 d8f6":"f1c4:1,b1c3:1,d2d4:1","e2e4 c7c6":"d1f3:1,f1c4:1,e4e5:1","d2d4 e7e5":"d4e5:3,g1f3:2","e2e4 e7e5 f1c4 b8c6 d1f3":"f7f6:1,g8f6:1,d7d5:1","e2e4 d7d5":"e4d5:4,b1c3:2,f2f3:1,g1f3:1","d2d4 d7d5":"b1c3:3,c2c3:1,c1f4:1","e2e4 g7g6":"d2d4:1,c2c3:1,g1f3:1","d2d4 d7d5 b1c3":"e7e6:2,g8f6:1","e2e4 e7e5 d2d4":"d8f6:1,d7d6:1,d8h4:1","e2e4 e7e5 f1c4 f8c5 d1f3":"d8f6:2,g8h6:1","e2e4 c7c5":"g1f3:1,f1c4:1,b2b4:1","e2e4 e7e5 g1f3 d7d6":"d2d4:2,f1c4:1,f1b5:1","e2e4 e7e5 g1f3 d7d6 d2d4":"g8f6:1,c7c5:1,f7f6:1","e2e4 e7e6 f1c4":"f8c5:1,d8h4:1,c7c5:1","d2d4 e7e6":"b1c3:1,e2e3:1,d4d5:1","g2g3":"e7e5:1,c7c5:1,d7d5:1","e2e4 g8f6 f1c4":"f6e4:1,a7a6:1,b8c6:1","e2e4 e7e5 d2d3 g8f6":"c2c3:2,f2f3:1,b1c3:1","e2e4 e7e5 g1f3 b8c6 b1c3":"d7d6:2,g8f6:1","e2e4 e7e6 g1f3":"c7c5:4,g8f6:1","e2e4 d7d5 e4d5 d8d5":"b1c3:2,d2d3:1","e2e3 e7e5":"d2d4:3,d1h5:2","e2e4 e7e5 d2d3 f8c5":"c1d2:1,g1f3:1,c2c3:1,c1e3:1","e2e4 e7e5 d1f3":"b8c6:3","e2e4 e7e5 f1c4 g8f6 g2g4":"d7d6:1,h7h6:1,f6e4:1"},500:{"e2e4":"e7e5:40,e7e6:9,d7d5:5,g7g6:4,b8c6:3,b7b6:2,c7c5:2,c7c6:2","e2e4 e7e5 g1f3":"b8c6:19,g8f6:4,d7d6:2,f7f6:1,d7d5:1,f8c5:1,d8f6:1,g8e7:1","":"e2e4:52,d2d4:9,g1f3:1,e2e3:1,g2g3:1","e2e4 e7e5":"g1f3:17,d1h5:5,d2d4:4,d1f3:4,f1c4:2,b1c3:1,d2d3:1,f1e2:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:5,f7f6:4,d7d5:2,f8d6:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"c6d4:4","e2e4 e7e5 g1f3 b8c6":"d2d4:5,b1c3:2,f1b5:2,f1e2:1,f1c4:1","d2d4 d7d5":"c2c4:3,b1c3:2,g1f3:1,e2e3:1","d2d4":"d7d5:4,e7e5:2,e7e6:1","e2e4 e7e6":"d2d4:6,f1c4:1","e2e4 e7e6 d2d4 d7d5":"e4d5:4","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5":"g1f3:2,b1c3:2","g1f3":"d7d5:3,c7c5:1,e7e5:1","e2e4 e7e5 g1f3 b8c6 d2d4 f7f6 d4d5":"c6e7:3","e2e4 b8c6":"b1c3:1,g1f3:1,c2c3:1","e2e4 g7g6 d2d4":"f8g7:2,d7d6:1","e2e4 e7e5 d2d4 e5d4":"d1d4:4","e2e4 e7e5 d2d4 e5d4 d1d4 b8c6":"d4d1:2,d4c4:2","e2e4 e7e5 g1f3 g8f6 d2d3":"f8d6:2,f8e7:1","e2e4 e7e6 d2d4":"d7d5:4,d7d6:2","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:4","d2d4 d7d5 c2c4 d5c4":"b1c3:2,e2e4:1","e2e4 c7c5":"f1c4:2,e4e5:2","e2e4 e7e6 g1f3":"f7f6:3","e2e4 d7d5 e4d5":"d8d5:3","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d8:2,d5g5:1","e2e4 e7e5 d1f3":"b8c6:1,d7d5:1,g8f6:1"},600:{"":"e2e4:85,d2d4:43,e2e3:5,b2b3:3,g1f3:2,g2g4:1,c2c4:1,c2c3:1","e2e4 e7e5":"g1f3:22,f1c4:6,b1c3:5,d2d4:4,d1h5:3,c2c3:1,d1f3:1,f2f4:1","e2e4":"e7e5:49,d7d5:17,c7c5:9,c7c6:5,e7e6:4,b8c6:3,b7b6:3,g7g6:1,b7b5:1,d7d6:1","e2e4 e7e5 g1f3 b8c6":"f1c4:6,d2d4:3,f1b5:2,b1c3:2","e2e4 e7e5 g1f3 d7d5":"e4d5:3,d2d3:2","d2d4":"d7d5:18,e7e5:5,e7e6:5,c7c5:1,f7f5:1,b7b6:1,b8c6:1","d2d4 d7d5 c1f4":"b8c6:3,g7g6:1,c7c5:1,c8f5:1","e2e4 b7b6":"g1f3:2,d2d4:1,f2f4:1","d2d4 e7e6":"e2e4:3,c2c4:1,b1c3:1,c1f4:1","d2d4 d7d5":"c2c4:6,b1c3:6,c1f4:5,h2h3:2,g1f3:1,e2e3:1,c2c3:1","e2e4 e7e5 g1f3":"b8c6:15,d7d5:4,d7d6:2,f7f5:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:3,g8f6:3,h7h6:1,d8f6:1","e2e4 e7e5 f2f4":"g8f6:2,b8c6:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:2","b2b3":"d7d5:2,e7e5:1","e2e4 c7c5":"g1f3:7,f1c4:3,b1c3:2,g2g3:1,d2d3:1,d2d4:1,d1f3:1,e4e5:1,f2f3:1","e2e4 d7d5":"e4d5:5,e4e5:3,g1f3:1","e2e4 d7d5 e4d5 d8d5":"b1c3:4","e2e4 c7c5 g1f3 e7e6":"b1c3:2,d2d4:1","e2e4 e7e6 d2d4":"d7d5:1,c7c6:1,c7c5:1","e2e3 e7e5":"g2g3:2,d2d4:1,c2c3:1","e2e4 e7e5 f1c4":"g8f6:6,b8c6:2,d8f6:1,f8c5:1","e2e4 e7e5 f1c4 g8f6 d2d3":"f8c5:2,b8c6:2,d7d5:1","d2d4 d7d5 c2c4":"d5c4:4,f7f5:1,e7e6:1","d2d4 e7e5 d4e5":"b8c6:3,f7f6:1,d8h4:1","d2d4 e7e5 d4e5 b8c6 g1f3":"d8e7:2,f8b4:1","d2d4 e7e5":"d4e5:5","d2d4 e7e5 d4e5 b8c6":"g1f3:4","e2e4 e7e5 f1c4 g8f6":"d2d3:3","d2d4 d7d5 b1c3":"c7c6:3,e7e6:1,b8c6:1","e2e4 e7e5 b1c3":"f8c5:3,b8c6:1,g8f6:1","d2d4 d7d5 c2c4 d5c4 d1a4":"b8c6:1,c8d7:1,c7c6:1","e2e4 d7d5 e4e5":"b8c6:3,e7e6:3,d5d4:1","e2e4 d7d5 e4e5 b8c6 d2d4":"e7e6:1,f7f6:1,c8f5:1","e2e3":"e7e5:5,d7d5:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:2,d7d6:1","e2e4 d7d5 e4d5":"d8d5:8,d8d6:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5e6:3,d5d6:2,d5d8:1,d5c6:1,d5e5:1","e2e4 c7c6":"d2d4:2,f2f4:1,g1f3:1,d1f3:1","e2e4 d7d5 e4e5 e7e6 d2d4":"b8c6:1,f7f6:1,d8h4:1","e2e4 e7e5 g1f3 d7d5 e4d5":"e5e4:2,d8d5:1","g1f3":"b8c6:1,d7d5:1,f7f6:1","d2d4 e7e6 e2e4":"d7d6:1,f8b4:1,b7b6:1","e2e4 e7e5 d2d4":"e5d4:3,f7f6:1,d7d6:1","d2d4 d7d5 c1f4 b8c6 e2e3":"g8f6:2,c8f5:1","e2e3 e7e5 g2g3":"d7d5:2,d8f6:1,b8c6:1"},700:{"":"e2e4:86,d2d4:27,e2e3:14,g2g3:5,c2c3:2,g1f3:2,b2b3:2,h2h4:1,c2c4:1","e2e4 e7e5":"g1f3:25,d2d4:10,f1c4:9,d1h5:5,d2d3:4,b1c3:3,d1e2:1,d1f3:1","e2e4 d7d5":"e4e5:3,b1c3:2,e4d5:2,d2d4:1","e2e3 e7e5":"g2g3:3,g1e2:1,e3e4:1","e2e4":"e7e5:54,d7d5:17,c7c6:10,c7c5:5,b7b6:5,e7e6:5,b8c6:5,d7d6:3,g7g6:2,f7f5:1,f7f6:1","e2e4 e7e5 d2d4":"b8c6:6,e5d4:5,d7d6:3,d7d5:2,d8f6:1,f8d6:1,d8h4:1","e2e4 e7e5 d2d4 b8c6 d4d5":"c6e7:3,c6d4:2,c6b4:1","d2d4 d7d5":"c1f4:8,e2e3:4,g1f3:3,c2c4:1,h2h3:1","e2e4 e7e5 g1f3 b8c6":"f1c4:8,d2d4:4,b1c3:2,f1b5:1","e2e3":"d7d5:3,e7e5:2,e7e6:2,g8f6:1,h7h5:1,b8c6:1","e2e4 e7e5 d2d4 d7d6 d4d5":"f7f6:1,b8d7:1,c7c6:1","e2e4 e7e5 f1c4":"g8f6:9,b8c6:5,f8c5:4,d8f6:3,d7d6:2,b7b6:1,d7d5:1,g8h6:1,d8h4:1,h7h6:1","e2e4 e7e5 f1c4 f8c5 d2d3":"d7d6:4","d2d4":"d7d5:11,e7e6:4,e7e5:2,d7d6:1,g7g6:1,c7c5:1,c7c6:1","d2d4 d7d5 c1f4":"b8c6:6,c8f5:1,g8f6:1","d2d4 d7d5 c1f4 b8c6 e2e3":"f7f6:2,a7a6:1,e7e5:1,c8f5:1","d2d4 d7d5 c1f4 b8c6":"e2e3:3,g1f3:1","d2d4 d7d5 e2e3":"g8f6:3","e2e4 e7e5 g1f3 d7d5":"e4d5:5,f3e5:4,d2d3:1","e2e4 e7e5 g1f3 d7d5 e4d5 e5e4":"f3g1:2","e2e4 e7e5 g1f3":"d7d5:2,g8f6:2","e2e4 e7e5 d2d4 d7d5":"d4e5:3,e4d5:1","e2e4 c7c6":"d2d4:3,g1f3:2,e4e5:1,f2f3:1","e2e3 d7d5":"g2g3:2,c2c3:1,d2d4:1","e2e4 c7c6 g1f3":"d7d5:3","e2e4 d7d6":"d2d4:2,f1c4:1,g1f3:1","e2e4 e7e5 f1c4 g8f6 d2d3":"f8c5:3,b8c6:2,c7c6:2,d7d5:1,b7b6:1","e2e4 e7e5 d2d4 e5d4 e4e5":"b8c6:3,c7c5:1,d7d6:1","e2e4 d7d5 e4e5":"e7e6:6,b8c6:3,c8f5:2,d5d4:2,c7c5:1,h7h6:1","e2e4 e7e5 d2d3 f8c5":"g1f3:3","e2e4 e7e5 f1c4 f8c5":"d1h5:2,d1f3:1,d2d3:1","e2e4 c7c5 f1c4":"b8c6:3","e2e4 e7e5 f1c4 b8c6 d2d3":"g8f6:2,h7h6:2,d7d6:1","e2e4 d7d5 e4e5 b8c6 d2d4":"c8f5:2,f7f6:1","e2e4 d7d5 e4e5 e7e6 d2d4":"d8h4:2,b8c6:2,c7c5:1,c7c6:1","e2e4 e7e5 d1h5 d8f6":"h5d1:2,h5f3:1,b1c3:1,h5e2:1","e2e4 c7c6 d2d4 d7d5":"e4e5:2,g1f3:1","e2e4 b7b6":"d2d4:2,d1f3:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:2","e2e4 e7e6 d2d4":"d7d5:4,d7d6:1","e2e4 e7e6 d2d4 d7d5 e4e5":"b8c6:4","e2e4 e7e6 d2d4 d7d5 e4e5 b8c6 g1f3":"g8e7:3","e2e4 e7e5 b1c3 f8c5":"f1c4:1,g2g3:1,g1f3:1","d2d4 e7e5":"d4e5:3","e2e4 e7e5 d2d4 d7d5 d4e5 d5d4":"f1c4:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:4","d2d4 e7e6":"e2e4:1,c1f4:1,d4d5:1","e2e4 c7c6 d2d4":"d7d5:3","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:2,c6c5:1","d2d4 d7d5 e2e3 g8f6":"f2f4:2,g1f3:1","e2e4 b8c6 d2d4":"e7e5:2,d7d5:2"},800:{"":"e2e4:45,d2d4:35,g2g4:1,e2e3:1,g2g3:1","e2e4 e7e5":"g1f3:15,f1c4:7,d2d4:3,d1h5:2,d2d3:1,d1f3:1,f2f4:1","d2d4":"d7d5:12,g7g6:3,f7f5:3,e7e5:3,e7e6:3,c7c6:1,g8f6:1","e2e4 e7e5 g1f3 b8c6":"f1c4:10,d2d4:2,f1b5:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:4,e1g1:3,b1c3:2","d2d4 d7d5":"c1f4:14,c2c4:3,d1d3:1","d2d4 g7g6":"c1f4:3,c2c4:1","d2d4 g7g6 c1f4 f8g7":"b1c3:2,d1d2:1","e2e4 e7e5 f1c4 g8f6":"d2d3:4","e2e4 e7e5 f1c4 g8f6 d2d3 b8c6":"c1g5:2,g1f3:2","e2e4 c7c6":"g1f3:3,d2d4:3,f1c4:2,b1c3:1","e2e4 c7c6 g1f3 d7d5":"e4d5:3","e2e4":"e7e5:32,c7c6:12,c7c5:5,e7e6:4,b8c6:3,d7d5:3,g7g6:3,d7d6:2","e2e4 c7c5 f1c4":"e7e6:2,d7d6:2,b8c6:1","e2e4 e7e5 g1f3":"b8c6:9,d7d6:2","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:5","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3":"d7d6:4","e2e4 c7c6 f1c4":"d7d5:4","e2e4 c7c6 f1c4 d7d5 e4d5":"c6d5:4","d2d4 e7e6":"c2c4:2,c1f4:2","d2d4 d7d5 c1f4":"c8f5:4,b8c6:1,e7e6:1,g8f6:1,c7c5:1","d2d4 d7d5 c1f4 c8f5":"g1f3:3,e2e3:2,c2c3:2","e2e4 e7e5 f1c4":"g8f6:9,b8c6:3,d7d6:2,f8c5:1,d8g5:1","e2e4 e7e5 f1c4 g8f6 d2d3":"b8c6:5,f8c5:2,d7d5:2","e2e4 c7c6 d2d4":"d7d5:4","e2e4 e7e6 d2d4":"d7d6:2,c7c5:2","e2e4 c7c6 d2d4 d7d5":"e4e5:2,e4d5:1","d2d4 d7d5 c1f4 c8f5 g1f3 e7e6":"e2e3:2","e2e4 e7e5 f1c4 b8c6 d2d3":"g8f6:2,f8c5:1","d2d4 e7e5 d4e5":"d7d6:2,b8c6:1","e2e4 c7c6 f1c4 d7d5 e4d5 c6d5 c4b5":"b8c6:3","d2d4 f7f5":"c1f4:1,b1d2:1,c2c4:1","d2d4 e7e5":"d4e5:4","d2d4 e7e5 d4e5 d7d6":"e5d6:3","d2d4 e7e5 d4e5 d7d6 e5d6 f8d6":"g1f3:2","e2e4 e7e5 d2d4 d7d5":"d4e5:3","e2e4 e7e5 d2d4 d7d5 d4e5 d5d4":"g1f3:2","d2d4 d7d5 c1f4 b8c6":"e2e3:3,g1f3:1"},900:{"d2d4":"d7d5:17,e7e5:3,c7c6:2,e7e6:2,b8c6:1,g7g6:1,c7c5:1","d2d4 d7d5 c1f4":"c8f5:2,c7c5:1,b8c6:1,e7e6:1,g8f6:1","":"e2e4:61,d2d4:33,g1f3:6,b2b3:4,g2g3:1,h2h3:1,e2e3:1","e2e4 e7e5":"g1f3:18,f1c4:3,b1c3:2,f2f4:1,d2d3:1","e2e4 e7e5 g1f3 b8c6":"f1c4:8,f1b5:2,b1c3:2,d2d4:2","e2e4 c7c5":"e4e5:3,g1f3:1","e2e4 c7c5 e4e5 b8c6":"f2f4:2,e5e6:1","e2e4 c7c6":"b1c3:3,g1f3:2,f1c4:1","e2e4":"e7e5:21,b8c6:8,d7d5:7,d7d6:4,c7c6:4,c7c5:3,g7g6:2,b7b6:2,e7e6:1,g8f6:1","e2e4 d7d5 e4d5":"d8d5:5,c7c6:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d8:3,d5e6:1","e2e4 e7e5 g1f3":"b8c6:8,g8f6:2,g7g6:1","e2e4 e7e5 g1f3 b8c6 f1c4":"d8f6:2,c6d4:1,g8f6:1,f8c5:1","e2e4 b8c6 g1f3":"e7e5:3","d2d4 d7d5 g1f3":"b8c6:2,c8f5:1","e2e4 d7d5":"e4e5:3,e4d5:3","e2e4 b8c6":"g1f3:5,d2d4:3,f1c4:2,c2c4:1","e2e4 b8c6 g1f3 e7e5":"f1c4:3,f1b5:2","e2e4 d7d5 e4d5 d8d5":"g1f3:1,d2d4:1,b1c3:1","d2d4 d7d5":"c1f4:7,c2c4:4,g1f3:3,e2e4:3,b2b3:2,e2e3:1","e2e4 d7d6":"g1f3:1,d2d4:1,d2d3:1","d2d4 e7e5":"d4e5:3,e2e3:1","g1f3":"b8c6:3,e7e6:2,c7c6:2,g8f6:2,c7c5:2,d7d5:2,b7b6:2","e2e4 e7e5 f1c4 g8f6":"d2d3:3","e2e4 c7c6 b1c3 d7d5":"d2d3:2,e4d5:1","d2d4 d7d5 c1f4 c8f5":"g1f3:3","e2e4 b8c6 d2d4 e7e5":"d4d5:3","e2e4 b8c6 d2d4 e7e5 d4d5 c6b4":"c1d2:2","d2d4 d7d5 e2e4":"e7e5:2,e7e6:2","e2e4 e7e5 f1c4":"g8f6:4","e2e4 e7e5 f1c4 g8f6 d2d3":"f8b4:2,f8c5:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"e1g1:2","b2b3":"d7d5:2,b8c6:2","e2e4 b8c6 f1c4":"e7e5:2,e7e6:1"},1000:{"e2e4":"e7e5:77,d7d5:34,c7c5:17,c7c6:16,e7e6:13,d7d6:7,g7g6:5,b8c6:4,b7b6:3,g8f6:2,g8h6:1,a7a6:1","e2e4 d7d6 d2d4":"g7g6:1,e7e6:1,g8f6:1,c7c6:1","":"e2e4:139,d2d4:68,g1f3:6,g2g3:6,e2e3:5,c2c4:5,b2b3:4,f2f4:1,a2a4:1,b2b4:1,c2c3:1,b1c3:1","e2e4 e7e5":"g1f3:41,b1c3:20,d2d4:9,d2d3:4,f2f4:3,f1c4:2,d1e2:1,d1f3:1","e2e4 d7d5 e4d5":"d8d5:21,g8f6:3,e7e6:1,c8g4:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d8:12,d5e6:6,c8g4:1,d5e5:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 d2d4":"g8f6:3","e2e4 e7e5 b1c3":"g8f6:5,b8c6:2,f8b4:1","e2e4 e7e5 b1c3 g8f6 f2f4":"e5f4:2,d7d6:1,b8c6:1","g2g3":"e7e5:3,d7d5:1","g2g3 e7e5 f1g2":"b8c6:2,d8g5:1","d2d4 e7e6":"c2c4:4,c1f4:4,e2e3:1","e2e4 c7c5":"g1f3:8,f1c4:3,e4e5:1,d1f3:1,b1c3:1","e2e4 c7c5 g1f3 e7e6":"f1c4:3,f1b5:2,d2d4:1","e2e4 d7d5":"e4d5:8,e4e5:3,f2f3:2,g1f3:1","e2e4 d7d5 e4d5 d8d5":"b1c3:6,d1f3:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5d8":"d2d4:2","d2d4 e7e5":"d4e5:13,g1f3:4,e2e3:3,c1g5:2,b1c3:2,c2c4:1,c1f4:1","e2e4 c7c6 d2d4":"d7d5:14","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:6","e2e4 e7e6":"d2d4:6,g1f3:1","d2d4":"d7d5:30,e7e6:7,g8f6:6,e7e5:4,g7g6:4,d7d6:3,c7c6:2,c7c5:1,a7a6:1","e2e4 b8c6 d2d4":"d7d6:2,e7e5:1","e2e4 e7e6 d2d4":"b7b6:3,d7d5:2,d8f6:1,h7h5:1,d7d6:1,g8f6:1","e2e4 d7d6":"g1f3:2,d2d4:2,b1c3:1,f2f4:1","e2e4 c7c5 f1c4":"e7e6:3","e2e4 e7e5 g1f3":"b8c6:39,g8f6:9,d7d6:8,f8c5:3,f8d6:1,d7d5:1,g8h6:1","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:13,f8c5:5,d7d6:3,h7h6:3,d8f6:1","e2e4 e7e5 g1f3 b8c6":"d2d4:16,f1c4:13,b1c3:4,f1b5:2","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:7,c2c3:3,f1c4:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:3,b1c3:3,d2d3:3","d2d4 d7d5":"c1f4:9,c2c4:6,e2e3:3,g1f3:2","d2d4 d7d5 e2e3 c8f5":"c2c4:2,g1f3:1","e2e4 e7e6 g1f3":"d7d5:2,c7c6:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5":"d4c6:6","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5 d4c6 b7c6":"b1c3:4","g1f3":"d7d5:2,e7e5:1","e2e3 e7e5":"d1f3:1,g1f3:1,g1e2:1,d2d3:1","e2e4 e7e5 g1f3 f8c5 f1c4":"d7d6:2,b8c6:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:2,f8c5:1","e2e4 e7e5 d2d3 b8c6":"g1f3:2,b1c3:1","d2d4 g8f6":"c1f4:4","e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 g1f3":"e7e6:4","e2e4 e7e5 b1c3 g8f6":"f2f4:3,g1f3:2","e2e4 e7e5 b1c3 g8f6 f2f4 e5f4":"g1f3:2","e2e3":"e7e5:3,d7d5:1","d2d4 g8f6 c1f4":"f6d5:2,e7e6:1,g7g6:1,d7d6:1","b2b3 e7e5":"c1b2:4","b2b3 e7e5 c1b2 b8c6":"g2g3:2,e2e3:2","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:5,d7d6:1,f8d6:1,f7f6:1,c6d4:1","e2e4 d7d5 e4e5":"b8c6:1,d5d4:1,e7e6:1","d2d4 d7d5 c2c4 c7c6":"g1f3:2,b1c3:1","d2d4 e7e6 c1f4":"d8e7:2,d7d5:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3":"d7d6:2,g8f6:2","d2d4 e7e6 c2c4":"d7d5:2,g8f6:1,b8c6:1","e2e4 e7e5 g1f3 g8f6 f1c4":"c7c6:3,f6e4:2,f8c5:2,d7d6:1,b8c6:1","c2c4":"e7e5:3","c2c4 e7e5 e2e3":"g8f6:2,d7d6:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:3,e7e6:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"g8f6:3","e2e4 e7e5 d2d4 e5d4":"d1d4:3,g1f3:2,c2c3:1","e2e4 e7e5 d2d4 e5d4 d1d4 b8c6":"d4d1:2","d2d4 e7e5 d4e5 b8c6":"g1f3:6,b1c3:2,c1f4:1,e2e4:1","e2e4 c7c6":"d2d4:9,a2a4:1,c2c4:1,f2f4:1,g1f3:1,d1f3:1","e2e4 c7c6 d2d4 d7d5":"e4e5:7,b1c3:1,e4d5:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"c2c4:2,f1d3:2,g1f3:2","e2e4 c7c5 g1f3":"e7e6:4,b8c6:4","e2e4 e7e5 b1c3 b8c6":"g1f3:10,f1c4:1,d2d3:1,f2f4:1","e2e4 e7e5 b1c3 b8c6 g1f3 f8c5":"d2d4:5,f1b5:2,f1c4:2","e2e4 e7e5 g1f3 d7d6 f1c4":"c8g4:2,c8e6:1,h7h6:1,g8f6:1,c7c6:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d4":"e5d4:3","d2d4 d7d5 c1f4":"b8c6:6,g8f6:4,c8f5:4,e7e6:3,h7h6:2,f7f6:1","d2d4 d7d5 c1f4 g8f6 e2e3":"b8c6:4","e2e4 c7c5 f1c4 e7e6":"g1f3:1,e4e5:1,d1f3:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5e6 g1e2":"e6d7:2","d2d4 d7d5 c2c4":"c7c6:3,e7e6:2,g8f6:1","d2d4 d7d5 c1f4 b8c6":"e2e3:3,g1f3:1","e2e4 e7e5 g1f3 b8c6 d2d4 f8c5":"d4c5:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 b1c3":"f8c5:2,f6e4:2","d2d4 e7e5 g1f3 e5e4":"f3d2:3,f3g5:1","d2d4 e7e5 g1f3 e5e4 f3d2 d7d5":"e2e3:2","d2d4 d7d5 e2e3":"c8f5:2,e7e6:1","g2g3 e7e5":"f1g2:5","d2d4 e7e5 d4e5 b8c6 g1f3 d8e7":"c1f4:4,b1c3:2","c2c4 e7e5":"e2e3:3","e2e4 d7d5 e4d5 g8f6 b1c3":"f6d5:3","d2d4 d7d6":"c1f4:2,b1c3:1","e2e4 e7e6 d2d4 b7b6":"b1c3:1,f1c4:1,c2c4:1","g2g3 e7e5 f1g2 b8c6":"e2e3:3","e2e4 g7g6 d2d4":"f8g7:3","e2e4 g7g6 d2d4 f8g7 b1c3":"e7e6:3","d2d4 g7g6 c2c4":"f8g7:2,d7d6:1","d2d4 d7d5 c1f4 b8c6 e2e3":"g8f6:2,c8f5:1","g1f3 e7e5":"d2d4:1,e2e3:1,f3e5:1","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:2,b7b6:1","d2d4 d7d5 c1f4 b8c6 g1f3":"c8f5:3","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"f1b5:3"},1100:{"d2d4":"d7d5:28,e7e6:10,g8f6:9,e7e5:7,c7c5:3,c7c6:2,f7f5:2,g7g6:2,d7d6:2,b7b6:1","d2d4 d7d5 c1f4":"b8c6:10,h7h5:4,c8f5:4,g8f6:2,e7e6:1,h7h6:1,f7f5:1","":"e2e4:175,d2d4:79,g1f3:6,e2e3:6,b2b3:4,c2c4:3,g2g3:3,h2h3:2,d2d3:2,f2f4:1","e2e4 e7e5":"g1f3:46,b1c3:12,d2d4:8,f1c4:4,d1f3:3,d1h5:3,d2d3:2,c2c4:1,f2f4:1","e2e4 e7e5 f1c4 b8c6":"d2d3:1,g1f3:1,d1f3:1","e2e4":"e7e5:83,d7d5:25,c7c6:24,c7c5:18,e7e6:12,g7g6:11,d7d6:10,g8f6:2,a7a6:2,f7f5:2,b8c6:1,b7b6:1","e2e4 d7d5 e4d5":"d8d5:17,g8f6:4,c7c6:1","d2d4 d7d5 c1f4 b8c6 e2e3":"g8f6:4,a7a6:2,c8f5:2,h7h6:1,e7e6:1","d2d4 d7d5":"c1f4:19,c2c4:8,g1f3:3,e2e4:2,e2e3:2,g2g3:1","d2d4 g7g6":"e2e4:2,c1f4:1","e2e4 e7e5 g1f3":"b8c6:44,d7d6:8,g8f6:4,d8f6:3,f8c5:3,d7d5:2,f7f6:2,f8d6:1,f8e7:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:15,g8f6:3,h7h6:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3":"g8f6:5","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4":"e5d4:4","d2d4 e7e6 c1f4":"d7d6:2,c7c5:2,b7b6:2,h7h5:2,f8b4:1","e2e4 c7c6":"d2d4:22,g1f3:10,b1c3:4,f1c4:4,f2f4:2,d1f3:1","e2e4 c7c6 d2d4 d7d5":"e4e5:9,e4d5:8,b1c3:5","e2e4 e7e5 b1c3 b8c6":"f1c4:5,g1f3:4,b2b3:1,f2f4:1","e2e4 e7e5 b1c3 b8c6 f1c4 f8c5":"d2d3:2","d2d4 e7e5 d4e5":"b8c6:5,f8c5:1,d7d6:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d8:10,d5e6:3,d5a5:2,d5d7:1,d5e5:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 d2d4":"g8f6:4","e2e4 c7c6 b1c3 d7d5":"e4d5:2,d2d4:1,g1f3:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:12,f7f6:2,d7d5:2,g8f6:1,f8d6:1","e2e4 g7g6 d2d4":"f8g7:5,d7d6:1","e2e4 c7c6 g1f3 d7d5":"e4d5:6,e4e5:4","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5":"b1c3:2,d2d4:2","e2e4 c7c6 d2d4":"d7d5:13,b7b6:1","e2e4 e7e5 g1f3 b8c6":"f1c4:20,d2d4:8,b1c3:3,f1b5:2,d2d3:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:5,f1c4:2","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"g1f3:4,h2h3:3","e2e4 c7c5 g1f3":"e7e6:4,b8c6:3,g7g6:2,d7d6:1","d2d4 d7d5 c2c4":"d5c4:1,e7e6:1,g8f6:1","d2d4 d7d5 c1f4 c8f5":"e2e3:6,g1f3:1,a2a3:1","d2d4 d7d5 c1f4 c8f5 e2e3 e7e6":"g1f3:3","d2d4 d7d5 c1f4 h7h5 e2e3":"f7f6:4","e2e4 c7c6 g1f3":"d7d5:9","e2e4 c7c6 g1f3 d7d5 e4d5":"c6d5:4","e2e4 c7c5 g1f3 e7e6 f1c4":"b8c6:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d4":"e5d4:2","e2e4 d7d6":"g1f3:2,d2d4:2","e2e4 e7e5 b1c3":"b8c6:4,d7d6:2,g8f6:2,f8c5:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 c2c3":"d4c3:8","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 c2c3 d4c3 f1c4":"c3b2:2,d7d6:2","e2e4 d7d5":"e4d5:3","g1f3 e7e5":"d2d4:3,f3e5:2","g1f3 e7e5 d2d4 e5e4":"f3d2:1,f3g1:1,g2g3:1","c2c4 e7e5":"b1c3:3","e2e4 e7e5 g1f3 d7d6 d2d4":"h7h6:1,c8g4:1,e5d4:1","e2e4 c7c5":"g1f3:16,f1c4:5,c2c3:3,f2f4:3,b1c3:3,d2d4:2,e4e5:1,g2g3:1,d2d3:1,d1h5:1","e2e4 c7c5 g1f3 e7e6":"f1c4:6,b1c3:3,d2d4:1","d2d4 g8f6 c1f4":"d7d6:2,e7e6:2,b8c6:2,g7g6:1,d7d5:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:4","d2d4 e7e5 d4e5 b8c6 g1f3":"d8e7:4","d2d4 e7e5 d4e5 b8c6 g1f3 d8e7 c1f4":"e7b4:3","d2d4 e7e5":"d4e5:13,e2e4:2,c2c4:2,g1f3:2,c1f4:1,d4d5:1,e2e3:1,c1g5:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:5,d2d3:4,e1g1:3,d2d4:2","e2e4 e7e5 g1f3 d7d6":"c2c3:1,h2h3:1,f1c4:1,b1c3:1,d2d4:1","e2e4 c7c5 f1c4":"b8c6:2,e7e6:1","b2b3 e7e5":"c1b2:4","b2b3 e7e5 c1b2 b8c6":"d2d3:2,g1f3:1,b2e5:1","e2e4 c7c6 g1f3 d7d5 e4e5":"c8f5:3,e7e6:1","e2e4 c7c6 g1f3 d7d5 e4e5 c8f5 d2d4":"e7e6:3","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:7,a7a6:1,e7e6:1,c6c5:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"c8f5:3,g8f6:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 c2c3":"d7d6:2","d2d4 e7e6":"c2c4:4,c1f4:4,e2e4:2,g1f3:1","d2d4 e7e5 d4e5 b8c6":"g1f3:7,b1c3:1,f2f4:1,e2e4:1","e2e4 e7e5 g1f3 b8c6 c2c3":"f8c5:1,g8f6:1,g7g6:1","e2e4 d7d6 d2d4":"g8f6:3,e7e5:1,c8g4:1,e7e6:1,c7c6:1","e2e4 c7c5 f1c4 e7e6":"b1c3:1,d2d4:1,g1f3:1","d2d4 d7d5 c1f4 b8c6":"e2e3:4","d2d4 e7e5 d4e5 b8c6 g1f3 d8e7":"c1f4:4","e2e4 e7e6 g1f3":"c7c5:1,h7h6:1,f7f6:1,g7g6:1","d2d4 e7e6 c2c4 b7b6":"b1c3:1,g1f3:1,d4d5:1","e2e4 e7e5 d2d4 e5d4":"d1d4:2,f1c4:1,c2c3:1","d2d4 d7d5 c2c4 d5c4":"e2e4:3,d1a4:1","d2d4 c7c5":"c2c3:2,d4c5:1","e2e4 e7e6":"d2d4:3,g1f3:2,e4e5:1,f2f4:1","e2e3 e7e5":"d2d4:2,d1f3:2,b2b3:1,b1c3:1","e2e4 e7e5 g1f3 d7d6 f1c4":"f8e7:1,h7h6:1,c8e6:1","d2d4 d7d5 c2c4 d5c4 e2e4 g8f6":"b1c3:3","e2e4 e7e5 g1f3 b8c6 b1c3 f8c5":"f1c4:2","e2e4 c7c5 g1f3 e7e6 f1c4 b8c6":"c2c3:2,e1g1:2","e2e4 g7g6 g1f3":"f8g7:5","e2e4 g7g6 g1f3 f8g7 d2d4":"e7e6:2,g8f6:1","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"g1f3:5,b1c3:3","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 g1f3 a7a6":"b1c3:2,f1e2:2","e2e4 g7g6 d2d4 f8g7 b1c3":"b7b6:1,d7d5:1,h7h6:1,e7e5:1","e2e4 d7d5 e4d5 g8f6 b1c3":"f6d5:3,c8g4:1","d2d4 d7d5 c1f4 c8f5 e2e3":"e7e6:3,a7a6:1","d2d4 d7d5 c1f4 b8c6 e2e3 g8f6 g1f3":"c8g4:2","e2e4 e7e6 d2d4":"d7d5:3,b7b6:1,g8e7:1,d7d6:1","e2e4 c7c5 f2f4 e7e6":"b1c3:1,g1f3:1,f1c4:1","e2e4 d7d6 g1f3":"g8f6:3","e2e4 c7c6 f1c4 d7d5":"e4d5:4","e2e4 c7c6 f1c4 d7d5 e4d5 c6d5":"c4b3:2,c4b5:2","e2e4 c7c5 g1f3 b8c6":"f1c4:2,f1b5:1,b1c3:1","e2e4 e7e5 g1f3 b8c6 f1b5":"d7d6:2,g8e7:1","e2e4 e7e5 d2d4 b8c6":"d4d5:2,d4e5:1,c2c3:1","e2e4 e7e5 d1h5 b8c6":"d2d3:1,f1c4:1,c2c3:1"},1200:{"":"d2d4:43,e2e4:41,g2g3:1,d2d3:1,b2b3:1,e2e3:1","e2e4 c7c6":"d2d4:13,g1f3:8,f1c4:3,e4e5:1,b1c3:1,c2c3:1,c2c4:1,d2d3:1","e2e4 c7c6 d2d4 d7d5":"e4e5:9,b1c3:3,b1d2:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"f1d3:5,g1f3:3","d2d4 d7d5":"c1f4:23,c2c4:2,g1f3:1","d2d4 d7d5 c1f4 e7e6":"e2e3:3","e2e4":"c7c6:10,e7e5:9,d7d5:1,c7c5:1","d2d4 e7e6":"e2e4:4,c1f4:3,c2c4:1","d2d4 d7d5 c1f4 b8c6":"e2e3:9","d2d4 d7d5 c1f4 b8c6 e2e3 a7a6":"g1f3:2","d2d4":"d7d5:32,e7e6:7,b7b6:4,g8f6:4,e7e5:4,c7c6:2,c7c5:2,g7g6:2,d7d6:1","d2d4 e7e6 c1f4":"d7d6:1,a7a6:1,d7d5:1","e2e4 e7e5 g1f3":"d7d6:3,f7f6:1","d2d4 d7d5 c1f4 c8f5":"e2e3:5,g1f3:1","d2d4 d7d5 c1f4 c8f5 e2e3 e7e6":"c2c4:2","d2d4 d7d5 c1f4 g8f6":"e2e3:4","e2e4 c7c6 d2d4":"d7d5:6","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:3,e7e6:1","d2d4 d7d5 c1f4":"b8c6:10,g8f6:8,c8f5:7,e7e6:4,c7c6:2,g7g6:1","d2d4 d7d5 c1f4 c8f5 e2e3":"e7e6:4,g8f6:1,a7a6:1","d2d4 b7b6":"c1f4:2,e2e4:1","e2e4 e7e5 b1c3":"b8c6:1,f8c5:1,c7c6:1","d2d4 d7d5 c1f4 e7e6 e2e3":"f8d6:3,f8b4:1","d2d4 d7d5 c1f4 e7e6 e2e3 f8d6 f4g3":"d6g3:3","d2d4 e7e6 e2e4":"d7d5:2,d8e7:1,f8b4:1","d2d4 d7d5 c1f4 b8c6 e2e3":"g8f6:3,a7a6:3,c8f5:1,e7e6:1,e7e5:1,f7f6:1","d2d4 b7b6 c1f4":"c8b7:3","e2e4 e7e5":"g1f3:3,b1c3:2,f2f4:1","e2e4 c7c6 g1f3":"d7d5:3","e2e4 c7c6 g1f3 d7d5 e4d5":"c6d5:3","e2e4 c7c6 g1f3 d7d5":"e4d5:4,f1c4:1,e4e5:1,g2g3:1,b1c3:1","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5":"d2d4:2","e2e4 c7c5":"g1f3:3,b1c3:1","d2d4 d7d5 c1f4 g8f6 e2e3":"c7c5:2,e7e6:2,c8f5:2,a7a6:1,g7g6:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:3","e2e4 c7c6 f1c4 d7d5":"e4d5:3","e2e4 c7c6 f1c4 d7d5 e4d5 c6d5":"c4b5:2","d2d4 g8f6 c1f4":"d7d6:2,g7g6:2","d2d4 e7e5 d4e5":"b8c6:3"},1300:{"e2e4":"e7e5:37,c7c5:10,e7e6:3,d7d5:2,c7c6:1,g7g6:1,d7d6:1","e2e4 e7e5 f2f4":"e5f4:3","e2e4 e7e5 f2f4 e5f4 g1f3":"d7d6:3","":"e2e4:50,d2d4:9,b2b3:2,f2f4:1,e2e3:1","e2e4 c7c5":"d2d3:6,d2d4:2,g1f3:1","d2d4 e7e5":"d4e5:3","e2e4 e7e5":"g1f3:16,d2d4:6,d2d3:5,f2f4:4,f1c4:4","e2e4 e7e5 g1f3 b8c6":"f1c4:7,d2d4:2,f1b5:1","e2e4 e7e5 f2f4 e5f4":"g1f3:4","e2e4 e7e5 f2f4 e5f4 g1f3 d7d6":"d2d4:2","e2e4 e7e5 g1f3 d7d6":"f1c4:4,b1c3:1,c2c3:1","e2e4 e7e5 g1f3":"b8c6:9,d7d6:4,f8c5:1","e2e4 e7e5 g1f3 b8c6 f1c4":"c6d4:3,h7h6:2,f8c5:1,g8f6:1","e2e4 e7e5 d2d4":"e5d4:4,d7d6:1","e2e4 e7e5 d2d4 e5d4 c2c3":"d4c3:2,c7c5:1","e2e4 e7e5 g1f3 d7d6 f1c4 c8e6":"c4e6:2","e2e4 e7e5 d2d3":"b8c6:5,g8f6:3,f8c5:2,d7d6:2,f7f5:1","d2d4":"d7d5:4,e7e5:2","e2e4 e7e5 d2d3 b8c6 g1f3":"g8f6:3,f8c5:1","e2e4 e7e5 d2d3 b8c6 g1f3 g8f6 f1e2":"f8c5:2","e2e4 e7e5 f1c4 d7d6":"d2d3:1,g1f3:1,a2a3:1","d2d4 d7d5":"c2c4:4,c1f4:1,e2e3:1","d2d4 d7d5 c2c4":"d5c4:3","d2d4 d7d5 c2c4 d5c4 e2e4":"e7e6:3","d2d4 d7d5 c2c4 d5c4":"e2e4:4","e2e4 e7e5 d2d4 e5d4":"c2c3:3,d1d4:2","d2d4 d7d5 c2c4 d5c4 e2e4 e7e6":"f1c4:2","e2e4 e7e5 g1f3 d7d6 f1c4":"c8e6:3","e2e4 c7c5 d2d3":"e7e6:3,b8c6:2,g7g6:1","e2e4 e7e5 d2d3 b8c6":"g1f3:2,f1e2:1"},1400:{"":"e2e4:111,d2d4:24,c2c4:6,e2e3:2,g1f3:2,g2g3:1,f2f4:1,b2b4:1","e2e4 e7e5":"g1f3:49,d2d3:12,f1c4:12,f2f4:7,d2d4:6,b1c3:6,c2c4:1,d1h5:1,d1f3:1,f1e2:1","e2e4 e7e5 g1f3 d7d6":"f1c4:15,d2d4:7,f1b5:2,d2d3:1,h2h3:1,g2g3:1,b1c3:1,f1e2:1","e2e4 e7e5 g1f3 d7d6 f1c4 c8e6":"c4e6:8,d2d3:2,c4b3:2","e2e4 e7e5 g1f3 d7d6 f1c4 c8e6 c4e6 f7e6":"b1c3:2,d2d4:2,d2d3:2,e1g1:2","e2e4 g7g6":"d2d3:2,d2d4:1","e2e4 e7e5 d2d3 g8f6":"g1f3:4","e2e4 e7e5 d2d3 g8f6 g1f3 b8c6":"c1e3:3","e2e4 e7e5 d2d4 e5d4":"d1d4:3,g1f3:1,c2c3:1","e2e4":"e7e5:74,c7c5:18,e7e6:15,c7c6:11,d7d5:11,b7b6:5,d7d6:5,g7g6:4,b8c6:1","e2e4 e7e6 d2d3":"d7d5:9,b7b6:2,d7d6:1","e2e4 c7c5":"b1c3:2,g1f3:1","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4":"f3d4:7","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4 c7c5":"d4f3:3","e2e4 e7e5 g1f3":"b8c6:18,d7d6:5,g8f6:5","e2e4 e7e5 g1f3 b8c6 f1b5":"f8c5:2,d7d6:2,c6d4:2,g8f6:1,g8e7:1","d2d4 d7d5":"c1f4:7,b1c3:3,e2e3:3,g1f3:3,c2c4:2","d2d4 d7d5 b1c3 e7e6":"c1f4:2,e2e4:1","e2e4 e7e5 f2f4 e5f4":"g1f3:5","e2e4 e7e5 f2f4 e5f4 g1f3 d7d6":"d2d4:3","e2e4 e7e5 d2d3 b8c6":"g1f3:2,f1e2:2","e2e4 e7e5 g1f3 d7d6 f1c4":"c8e6:2,c7c5:1","d2d4 e7e5":"d4e5:5","d2d4 e7e5 d4e5 b8c6":"g1f3:5","d2d4 e7e5 d4e5 b8c6 g1f3 d8e7":"c1g5:2,c2c3:2","e2e4 e7e5 g1f3 g8f6 f1c4":"d7d6:2,f8c5:2,b8c6:1","e2e4 g7g6 d2d3":"f8g7:3","e2e4 g7g6 d2d3 f8g7 g1f3":"d7d6:2,c7c6:1","e2e4 e7e6":"d2d3:2,d2d4:1","e2e4 e7e6 d2d3 d7d5 e4d5":"e6d5:9","e2e4 e7e6 d2d3 d7d5 e4d5 e6d5 g1f3":"g8f6:4","e2e4 e7e5 d2d3":"b8c6:22,g8f6:5,d7d5:4,d7d6:4,h7h6:2,f8c5:2,c7c6:1,c7c5:1,a7a6:1","d2d4":"d7d5:3,e7e5:2","e2e4 c7c5 d2d3":"b8c6:10,e7e5:2,d7d6:1,b7b5:1,e7e6:1","e2e4 c7c6":"d2d4:3,d2d3:1,g1f3:1","e2e4 b7b6 d2d3":"c8b7:3","e2e4 b7b6 d2d3 c8b7 g1f3":"e7e6:1,g8f6:1,b8c6:1","e2e4 c7c6 d2d4 d7d5":"b1c3:3","e2e4 e7e5 d2d3 b8c6 f1e2":"g8f6:5","e2e4 e7e5 d2d3 b8c6 f1e2 g8f6 g1f3":"f8c5:2","e2e4 e7e5 f1c4 d7d6":"b1c3:3,g1f3:3,d2d3:3,d1f3:1","d2d4 d7d5 c1f4 e7e6":"e2e3:3,g1f3:2,b1c3:1,b1d2:1","e2e4 e7e5 d2d3 b8c6 g1f3":"f8c5:8,g8f6:5,d7d6:2,f8d6:1,d7d5:1","e2e4 e7e5 d2d3 b8c6 g1f3 f8c5 c1e3":"c5e3:2","e2e4 c7c6 d2d3":"d7d5:8","e2e4 c7c6 d2d3 d7d5 e4d5":"c6d5:7","e2e4 c7c6 d2d3 d7d5 e4d5 c6d5 g1f3":"c8g4:4","e2e4 e7e5 b1c3 d7d6":"g1f3:2,f1c4:2,d2d3:1,d2d4:1","d2d4 d7d5 e2e3 e7e6":"c2c4:2,g1f3:1","c2c4 e7e5":"e2e4:2,b1c3:2,g2g3:2","e2e4 c7c5 d2d3 b8c6 g1f3":"e7e6:2,g7g6:1,f7f6:1,d7d6:1,e7e5:1","d2d4 d7d5 c1f4 e7e6 e2e3 b8c6":"g1f3:2","e2e4 e7e5 g1f3 b8c6":"f1c4:7,f1b5:5,c2c3:2,d2d4:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:6","e2e4 d7d5 e4d5":"c7c6:4,g8f6:4,d8d5:3","e2e4 d7d5 e4d5 c7c6 d5c6":"b8c6:4","e2e4 e7e5 d2d3 g8f6 g1f3":"b8c6:2,d7d5:1,f8c5:1","e2e4 e7e5 d2d3 b8c6 g1f3 f8c5 f1e2":"g8f6:3","d2d4 d7d5 g1f3 e7e6":"b1c3:3","d2d4 d7d5 g1f3 e7e6 b1c3 b8c6":"c1f4:2","e2e4 d7d6 d2d3":"g8f6:1,e7e6:1,c7c6:1,e7e5:1,g7g6:1","e2e4 e7e5 d2d3 b8c6 g1f3 g8f6 f1e2":"f8c5:4","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:3,c2c3:2,a2a3:2","e2e4 e7e5 g1f3 g8f6":"f1c4:5","e2e4 d7d5 e4d5 d8d5 d2d3":"g8f6:2,e7e5:1","e2e4 c7c6 d2d4":"d7d5:3","e2e4 c7c6 d2d4 d7d5 b1c3":"e7e6:2,d5e4:1","e2e4 c7c5 d2d3 b8c6 f1e2":"e7e6:2,g7g6:1","e2e4 e7e5 d2d3 d7d6 g1f3":"c8d7:1,c8g4:1,g8f6:1,b8c6:1","e2e4 e7e5 d2d3 d7d5 e4d5":"d8d5:3"},1500:{"":"e2e4:60,d2d4:31,g1f3:4,c2c4:2,e2e3:1,g2g3:1,b2b3:1","e2e4 e7e5":"g1f3:24,d2d3:12,f1c4:5,d2d4:2,f2f4:1","g1f3 b8c6":"b1c3:1,d2d3:1,d2d4:1,g2g3:1","e2e4":"e7e5:39,c7c5:8,c7c6:5,e7e6:4,g7g6:2,h7h5:1,d7d5:1","e2e4 e7e5 g1f3":"b8c6:15,d7d6:6,g8f6:1","d2d4 g7g6":"c1f4:3","d2d4 g7g6 c1f4 f8g7":"e2e3:2,g1f3:1","d2d4 d7d5":"c1f4:9,e2e4:3,c2c4:3,g1f3:2,b1c3:1","e2e4 c7c5 g1f3":"b8c6:2,e7e6:1","d2d4":"d7d5:16,g8f6:5,e7e6:3,c7c6:2,g7g6:2,e7e5:2,d7d6:2,f7f5:1,c7c5:1","d2d4 d7d5 c1f4":"g8f6:4,e7e6:1,b8c6:1,c8g4:1,c8f5:1","e2e4 e7e5 g1f3 b8c6":"f1c4:8,b1c3:2,d2d4:2,f1b5:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"b1c3:2","e2e4 e7e5 g1f3 d7d6 d2d4":"e5d4:4","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4":"c7c5:4","e2e4 e7e5 g1f3 d7d6":"d2d4:5,b1c3:3,f1c4:1,h2h3:1,d2d3:1","d2d4 d7d5 c2c4":"e7e6:2,c7c6:1","e2e4 e7e5 g1f3 b8c6 b1c3":"f8c5:1,g8f6:1,f8b4:1","d2d4 e7e6 c1f4":"c7c5:2,d7d6:1","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4":"f3d4:5","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4 c7c5":"f1b5:3,d4f3:2","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:4,f8c5:2,h7h6:2","e2e4 c7c5":"g1f3:2,c2c3:1,f2f4:1","e2e4 e7e5 d2d3":"b8c6:4,d7d5:3,g8f6:2,f8c5:2,h7h6:1","d2d4 d7d5 c1f4 g8f6 e2e3":"b8c6:2,e7e6:1","e2e4 e7e5 d2d3 d7d5":"e4d5:3","e2e4 e7e5 d2d3 d7d5 e4d5 d8d5":"g1f3:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:2","d2d4 d7d5 c1f4 g8f6":"e2e3:2,g1f3:1","e2e4 e7e5 f1c4 d7d6":"d2d3:2,b1c3:1","e2e4 e7e5 d2d3 b8c6":"f1e2:2,c1e3:2,g1f3:1","e2e4 c7c6 d2d3":"d7d6:2,d7d5:2","e2e4 e7e5 d2d3 d7d5 e4d5":"d8d5:3","e2e4 e7e5 d2d3 d7d5 e4d5 d8d5 g1f3":"c8g4:2","e2e4 e7e6":"g1f3:3,d2d3:2","d2d4 g8f6 c1f4":"e7e6:3,d7d6:1,d7d5:1","e2e4 c7c6":"d2d3:3,g1f3:1","d2d4 g8f6 c1f4 e7e6 e2e3":"d7d5:3","d2d4 g8f6 c1f4 e7e6 e2e3 d7d5 c2c3":"f8d6:2"},1600:{"":"e2e4:111,d2d4:47,g1f3:4,b2b3:2,c2c4:2,g2g4:1,c2c3:1","e2e4 e7e5":"g1f3:49,f1c4:9,b1c3:4,d2d3:3,f2f4:3,d2d4:2,b2b3:1,d1h5:1","e2e4 e7e5 g1f3 b8c6":"f1c4:17,d2d4:11,f1b5:9,b1c3:7,c2c3:2","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"f1c4:2","e2e4":"e7e5:49,c7c5:19,c7c6:9,d7d6:7,e7e6:6,g7g6:4,b8c6:3,d7d5:2,b7b6:1","e2e4 e7e5 g1f3":"b8c6:31,d7d6:8,g8f6:3,d7d5:1","e2e4 e7e5 g1f3 b8c6 f1b5":"f8c5:3,g8e7:3","e2e4 c7c5":"g1f3:11,c2c3:3,d2d3:2,f1c4:2,g2g4:1,f2f4:1,d2d4:1","d2d4":"d7d5:22,e7e6:7,g8f6:4,c7c5:3,c7c6:3,f7f5:3,d7d6:2,g7g6:1,e7e5:1","d2d4 d7d5 c1f4":"b8c6:3,g8f6:3,c7c6:2,e7e6:2,f7f5:2,c7c5:1","e2e4 e7e5 g1f3 b8c6 f1c4 h7h6":"e1g1:5,d2d4:2","e2e4 e7e5 g1f3 b8c6 f1c4 h7h6 e1g1 g8f6":"b1c3:3,d2d4:2","d2d4 d7d5 c2c4":"e7e6:2,g8f6:1,c7c6:1","e2e4 e7e5 f1c4 b8c6":"g1f3:3,c2c3:2,a2a3:2,f2f4:1,a2a4:1","e2e4 e7e5 g1f3 d7d6 b1c3":"c8g4:1,c7c6:1,h7h6:1,b8c6:1,g8f6:1,f8e7:1","e2e4 e7e5 g1f3 b8c6 f1b5 f8c5":"e1g1:2","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:7,f8c5:5,f8b4:1,h7h6:1","d2d4 d7d5":"c1f4:12,c2c4:7,g1f3:4,e2e3:3,e2e4:2,h2h3:1,b1c3:1","d2d4 g8f6":"c1f4:2,c2c4:1,g1f3:1","e2e4 g7g6":"d2d4:3","d2d4 d7d5 c1f4 g8f6":"e2e3:4,b1c3:1","g1f3":"b8c6:3,g7g6:1,c7c6:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"f3g5:2","e2e4 d7d6 d2d4":"g8f6:2,c7c6:1,e7e6:1,g7g6:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:4","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:4,h7h6:1,f8c5:1,c6d4:1","e2e4 c7c5 g1f3":"b8c6:6,d7d6:5,e7e6:2","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1c4":"f8c5:3,f8e7:2","d2d4 d7d5 g1f3":"b8c6:3,g8f6:1","e2e4 c7c5 g1f3 b8c6":"d2d4:5,b2b3:1,c2c3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:5","d2d4 e7e6":"c1f4:4,c2c4:2","e2e4 c7c5 d2d3":"d7d5:2,e7e6:1","d2d4 g8f6 c1f4":"g7g6:2,e7e6:1","d2d4 d7d5 c1f4 b8c6":"e2e3:3,g1f3:1","e2e4 c7c6":"d2d4:4,f2f4:1,g1f3:1,c2c4:1","e2e4 c7c6 d2d4 d7d5":"e4d5:3,e4e5:1","e2e4 c7c6 d2d4":"d7d5:5","e2e4 e7e6 g1f3":"d7d5:3","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:3","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"f8d6:2","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"g1f3:2","e2e4 d7d6":"d2d4:3,g1f3:1","d2d4 d7d5 c2c4 g8f6":"b1c3:3,c4d5:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c6c5:2,c8f5:1","e2e4 c7c6 g1f3":"d7d5:3","e2e4 c7c6 g1f3 d7d5 e4d5":"c6d5:3","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5 d2d4":"b8c6:2","e2e4 e7e5 g1f3 b8c6 b1c3 f8c5 f1c4":"d7d6:2","e2e4 e7e5 b1c3 b8c6":"d2d3:1,f2f4:1,a2a3:1,g1f3:1","e2e4 g7g6 d2d4":"f8g7:3","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:3","e2e4 e7e5 d2d3 b8c6":"h2h3:3","e2e4 e7e5 f2f4 b8c6":"g1f3:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:6,f1c4:2","d2d4 e7e6 c1f4":"d7d5:2,c7c5:1,f7f5:1,f8e7:1"},1700:{"":"e2e4:178,d2d4:63,c2c4:10,g1f3:7,f2f4:5,g2g3:3,e2e3:1,b2b4:1,d2d3:1,b2b3:1","d2d4 d7d5":"g1f3:7,c2c4:6,b1c3:3,c1f4:3,e2e3:2","d2d4 d7d5 g1f3 g7g6":"c1g5:3","d2d4 d7d5 g1f3 g7g6 c1g5 f8g7":"e2e3:3","e2e4":"e7e5:60,c7c5:33,e7e6:19,d7d5:15,c7c6:12,g7g6:7,d7d6:6,b7b6:2,g8f6:1,a7a6:1","e2e4 c7c5 g1f3":"b8c6:13,d7d6:4,e7e6:2,g7g6:2","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:3,d7d6:1,a7a6:1,e7e6:1","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 f1c4":"f8g7:3","c2c4 e7e5":"b1c3:3,b2b3:1,g2g3:1","e2e4 e7e5":"g1f3:49,f1c4:8,b1c3:3,f2f4:3,d2d4:1","e2e4 e7e5 g1f3 g8f6":"b1c3:2,f3e5:1","e2e4 d7d5 e4d5":"d8d5:6,g8f6:5,c7c6:2,c8f5:1","e2e4 e7e5 g1f3":"b8c6:39,g8f6:6,d7d6:4,f8c5:2,d8e7:2,f8d6:2,d7d5:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"c6e5:3","e2e4 e7e6":"d2d4:40,g1f3:17,b1c3:4,f1c4:2,f2f4:2,e4e5:1,d2d3:1,g2g3:1,g1e2:1,d1f3:1","e2e4 e7e5 g1f3 b8c6":"f1c4:23,f1b5:8,c2c3:4,b1c3:3,d2d4:3","e2e4 e7e5 g1f3 b8c6 f1c4 h7h6":"e1g1:5,c2c3:4,d2d3:3,d2d4:3,b1c3:2","e2e4 e7e6 g1f3 d7d5":"e4d5:2,e4e5:1","e2e4 e7e6 d2d4 d7d5":"e4e5:16,e4d5:12,b1c3:6,c2c3:2,b1d2:2,f1d3:1","e2e4 e7e6 d2d4 d7d5 e4d5 d8d5":"g1f3:5,c2c4:4,b1c3:3","d2d4":"d7d5:42,g8f6:23,e7e6:9,c7c6:4,e7e5:4,c7c5:3,f7f5:3,h7h6:1,d7d6:1,a7a5:1,b7b6:1,g7g6:1","d2d4 g8f6 g1f3":"g7g6:7,e7e6:6,d7d5:3,d7d6:2,b7b6:1,c7c5:1","d2d4 g8f6 g1f3 g7g6 c1g5":"f8g7:7","d2d4 g8f6 g1f3 g7g6 c1g5 f8g7 e2e3":"e8g8:4","e2e4 d7d5":"e4d5:8,e4e5:1","d2d4 e7e6":"g1f3:6,c2c4:6,e2e4:5,c1f4:3,e2e3:1,b1c3:1,a2a3:1","d2d4 e7e6 e2e4 d7d5":"e4e5:3,b1d2:1,b1c3:1","d2d4 c7c6":"g1f3:2,c2c4:1","d2d4 c7c5":"d4d5:2,c2c3:1","d2d4 d7d5 g1f3":"g8f6:15,b8c6:6,c8f5:6,e7e6:5,g7g6:2,c7c6:2,c7c5:2,c8g4:1,h7h6:1,b7b6:1","d2d4 d7d5 g1f3 g8f6 c1g5":"e7e6:8,c8f5:3,h7h6:2,f6d7:1,b8c6:1","d2d4 d7d5 g1f3 g8f6 c1g5 e7e6 e2e3":"f8e7:5","e2e4 b7b6":"d2d4:2,g1f3:1","e2e4 e7e6 d2d4":"d7d5:4","e2e4 e7e6 d2d4 d7d5 b1c3":"c7c6:3","d2d4 c7c5 d4d5":"d7d6:1,e7e6:1,g8f6:1","e2e4 c7c5":"g1f3:5,b1c3:3,c2c3:2,f1c4:2,d2d3:2,d2d4:1,c2c4:1","e2e4 c7c5 g1f3 b8c6":"d2d4:3,b1c3:1,c2c3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:3","d2d4 f7f5 g1f3":"g8f6:2,e7e6:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:7,f8c5:3,g7g6:1,f7f5:1,d7d6:1,f8b4:1","e2e4 c7c6 d2d4":"d7d5:8,e7e6:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:4,c6c5:2","d2d4 e7e6 c1f4 d7d5":"e2e3:2,a2a3:1","e2e4 e7e6 g1f3":"d7d5:9,c7c6:3,c7c5:1","e2e4 e7e5 g1f3 b8c6 f1b5":"g8f6:1,f8c5:1,g8e7:1","e2e4 d7d5 e4d5 d8d5 g1f3":"d5d8:2,g8f6:1,c8g4:1","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:7","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"g8f6:3,c8f5:2","d2d4 e7e6 c2c4 c7c6":"b1c3:4,e2e4:1,g1f3:1","d2d4 e7e6 c2c4 c7c6 b1c3 d7d5":"e2e3:2,c4d5:2","e2e4 e7e6 g1f3 c7c6":"d2d4:9,b1c3:3,f1c4:1","e2e4 e7e6 g1f3 c7c6 d2d4 d7d5":"e4e5:5,e4d5:4","e2e4 e7e6 g1f3 c7c6 d2d4 d7d5 e4e5 c6c5":"c2c3:3","e2e4 c7c6":"d2d4:5,g1f3:3,f2f4:3,f1c4:1","e2e4 c7c6 d2d4 d7d5":"e4e5:4,b1c3:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"f1d3:2","e2e4 e7e5 g1f3 b8c6 f1c4":"h7h6:6,g8f6:6,f8c5:4,d8f6:1,c6d4:1,d7d6:1","e2e4 d7d5 e4d5 g8f6":"c2c4:2,g1f3:1","e2e4 g7g6":"d2d4:2,g1f3:1","d2d4 g8f6":"g1f3:4,c2c4:2,f2f3:1","d2d4 g8f6 g1f3 g7g6":"c1g5:3","d2d4 g8f6 g1f3 g7g6 c1g5 f8g7":"e2e3:3","d2d4 e7e6 c1f4":"d7d5:3","d2d4 e7e6 c1f4 d7d5 e2e3":"f8d6:2,c7c5:1","e2e4 e7e6 b1c3 c7c6":"d2d4:2,f1d3:1,g2g3:1","d2d4 e7e6 g1f3":"d7d5:3,a7a6:1,f7f5:1","d2d4 e7e6 g1f3 d7d5 c1g5":"f8e7:2,g8f6:1","d2d4 g8f6 c2c4":"e7e6:2,g7g6:1","e2e4 e7e5 f1c4 b8c6":"g1f3:3,d1f3:3,d2d3:1,b1c3:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:12,g1f3:3","e2e4 c7c5 b1c3 b8c6":"g1f3:2,g2g3:1","d2d4 g8f6 g1f3 e7e6 c1g5":"d7d5:3,f8e7:2","d2d4 g8f6 g1f3 e7e6 c1g5 d7d5 e2e3":"f8e7:2","d2d4 d7d5 g1f3 b8c6 c1g5":"h7h6:2,f7f6:2,c8g4:2","e2e4 d7d6 d2d4":"g8f6:3,g7g6:1","e2e4 e7e5 g1f3 b8c6 c2c3 g8f6":"d2d3:2,d2d4:2","c2c4":"g8f6:2,e7e5:1,c7c5:1","d2d4 g8f6 g1f3 d7d5 c1g5":"b8d7:1,b8c6:1,h7h6:1","d2d4 c7c6 g1f3":"d7d6:1,d7d5:1,h7h6:1,g7g6:1","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:4","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:2","e2e4 g7g6 d2d4":"f8g7:3,c7c5:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1c4":"f6e4:4","d2d4 e7e5 d4d5":"g8f6:2,f7f5:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1b5 f8c5":"b5c6:2","e2e4 c7c5 c2c3":"b8c6:2,d7d5:2","e2e4 e7e6 d2d4 d7d5 b1c3 c7c6":"f1d3:3,g1f3:2","d2d4 d7d5 g1f3 c8f5 c1g5":"h7h6:3,f7f6:1,g8f6:1,b8c6:1","e2e4 c7c6 g1f3 d7d5":"e4d5:3","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5":"d2d4:3","e2e4 e7e6 g1f3 c7c6 b1c3 d7d5":"e4d5:2","e2e4 e7e5 g1f3 d7d6 b1c3":"g8f6:1,a7a6:1,c7c6:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6":"g1f3:9,f1b5:2","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 c8d7":"f1b5:2,f1e2:2,a2a3:2","g1f3 e7e6":"e2e4:3,g2g3:2","d2d4 d7d5 g1f3 g8f6 c1g5 e7e6 e2e3 f8e7 b1d2":"e8g8:5","d2d4 d7d5 g1f3 g8f6 c1g5 e7e6 e2e3 f8e7 b1d2 e8g8 c2c4":"c7c6:2","d2d4 d7d5 g1f3 e7e6 c1g5":"f8e7:2,g8f6:1,f7f6:1,d8d7:1","e2e4 e7e5 f1c4 b8c6 d1f3 g8f6":"g1e2:3","g1f3 e7e6 e2e4 c7c6":"d2d4:2,b1c3:1","e2e4 e7e5 b1c3 b8c6":"f1c4:2,f2f4:1","d2d4 e7e6 e2e4 d7d5 e4e5 c7c5":"c2c3:3","d2d4 d7d5 g1f3 g8f6 c1g5 c8f5 e2e3":"h7h6:2","d2d4 e7e6 g1f3 c7c6":"c1f4:2,a2a3:1,c2c4:1,b1d2:1","d2d4 d7d5 c1f4 b8c6":"e2e3:1,c2c3:1,g1f3:1","d2d4 d7d5 c2c4 g8f6":"b1c3:4","e2e4 e7e5 g1f3 g8f6 b1c3":"b8c6:2,f8c5:2","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:3"},1800:{"":"e2e4:198,d2d4:87,g1f3:13,c2c4:5,f2f4:4,b2b3:2,e2e3:2,f2f3:1,g2g3:1","e2e4 d7d5":"e4d5:30,e4e5:2,f1d3:1,g1f3:1,d2d3:1","e2e4 d7d5 e4d5 d8d5":"b1c3:20,g1f3:6,d2d4:2,c2c4:2","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"d2d4:11,g1f3:5,f1c4:2","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6":"g1f3:5,c1d2:3,f1c4:2","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8g4":"f1e2:4","d2d4":"d7d5:74,g8f6:37,e7e6:17,e7e5:10,g7g6:9,f7f5:6,d7d6:5,c7c6:4,b7b6:3,c7c5:3,b8c6:2,a7a6:1","e2e4":"e7e5:60,c7c5:29,e7e6:20,c7c6:13,d7d5:9,d7d6:8,g7g6:4,b8c6:2,b7b6:1,a7a6:1,g8f6:1","e2e4 e7e6 d2d4":"d7d5:9,g8f6:1","d2d4 d7d5":"g1f3:5,c2c4:2,c1f4:1","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:3","e2e4 e7e6":"d2d4:61,g1f3:27,f1c4:4,f2f4:4,b1c3:2,d1f3:2,b2b3:1,c2c3:1,c2c4:1","d2d4 e7e6":"c2c4:11,c1f4:7,g1f3:6,e2e4:4,b1c3:1","d2d4 f7f5":"c1f4:6,b1c3:4,c2c4:3,e2e3:2,c1g5:2,g1f3:1,f2f4:1","d2d4 f7f5 c2c4 g8f6":"b1c3:3","e2e4 e7e6 g1f3 c7c6":"d2d4:16,b1c3:3,c2c4:2,c2c3:2,f1c4:2","e2e4 e7e6 g1f3 c7c6 d2d4 d7d5":"e4e5:8,e4d5:7","d2d4 g8f6":"c2c4:9,g1f3:4,b1c3:3,c1f4:3,e2e3:2,e2e4:1","d2d4 d7d5 g1f3":"g8f6:15,e7e6:15,c8f5:13,b8c6:11,g7g6:5,c7c6:4,c8g4:3,c7c5:3,f7f5:1,h7h6:1","d2d4 d7d5 g1f3 g7g6 c1g5":"f8g7:5","d2d4 d7d5 g1f3 g7g6 c1g5 f8g7 e2e3":"g8f6:3","e2e4 d7d5 e4d5":"d8d5:7,g8f6:1,c7c6:1","e2e4 d7d5 e4d5 d8d5 g1f3":"g8f6:3","e2e4 d7d5 e4d5 d8d5 g1f3 g8f6 b1c3":"d5a5:2","e2e4 e7e6 f1c4 c7c6":"g1f3:1,d2d4:1,c2c3:1,d2d3:1","e2e4 c7c5 g1f3":"b8c6:8,e7e6:7,d7d6:1","c2c4":"g8f6:2,e7e5:2,e7e6:1","d2d4 e7e6 g1f3":"d7d5:7,g8f6:2,c7c5:2,c7c6:1,d8f6:1","e2e4 c7c5 g1f3 b8c6 f1c4":"e7e6:5,g8f6:1","e2e4 e7e6 g1f3 c7c6 d2d4 d7d5 e4e5 c6c5":"c2c3:4,f1b5:4","d2d4 d7d5 g1f3 c8f5 c1g5":"h7h6:6,g8f6:4,c7c6:1,g7g6:1,f7f6:1","d2d4 d7d5 g1f3 c8f5 c1g5 g8f6 e2e3":"e7e6:4","e2e4 e7e5":"g1f3:14,f2f4:1,b1c3:1","e2e4 e7e5 g1f3 b8c6":"f1c4:7,f1b5:4","e2e4 e7e6 d2d4 d7d5 b1c3":"c7c6:3","e2e4 e7e6 f2f4":"d7d5:2,h7h6:1,d8h4:1,f8c5:1","d2d4 g8f6 g1f3":"g7g6:13,e7e6:8,d7d5:6,d7d6:2,b7b6:2,c7c5:1","d2d4 g8f6 g1f3 g7g6 c1g5":"f8g7:13","d2d4 g8f6 g1f3 g7g6 c1g5 f8g7 e2e3":"e8g8:7,d7d5:3","d2d4 g8f6 g1f3 g7g6 c1g5 f8g7 e2e3 e8g8 b1d2":"d7d6:6","d2d4 e7e6 c1f4 d7d5":"e2e3:3,g1f3:2","e2e4 e7e5 g1f3":"b8c6:41,d7d6:11,g8f6:4,f7f5:1,c7c6:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:10,d7d6:7,g8f6:4,g8e7:3,c6d4:3,f8c5:3,d8f6:2","e2e4 e7e5 g1f3 b8c6 f1b5 d7d6 c2c3":"f8e7:2","e2e4 e7e6 g1f3":"b7b6:2,c7c6:1","d2d4 c7c6 g1f3":"d7d5:4","d2d4 c7c6 g1f3 d7d5 c1g5":"c8f5:3,h7h6:1","e2e4 c7c6":"d2d4:3,g2g3:1,g1f3:1","e2e4 c7c6 d2d4 d7d5":"e4e5:2,e4d5:1","g1f3 e7e6":"d2d4:4,g2g3:1,b2b3:1,e2e4:1","d2d4 g8f6 g1f3 e7e6 c1g5":"f8e7:4,d7d5:2,h7h6:1,f8b4:1","d2d4 g8f6 g1f3 e7e6 c1g5 f8e7 e2e3":"d7d5:2","e2e4 c7c5":"g1f3:26,d2d4:4,f2f4:1,a2a3:1,e4e5:1,c2c3:1","e2e4 c7c5 g1f3 b8c6":"f1c4:6,d2d4:5,c2c3:2,f1b5:2,b1c3:2,g2g3:1","e2e4 c7c5 g1f3 b8c6 f1c4 e7e6":"c4b3:2","c2c4 e7e6":"b1c3:1,d2d4:1,g2g3:1","d2d4 f7f5 b1c3 g8f6":"c1f4:2,g1f3:1,c1g5:1","e2e4 e7e6 d2d4 d7d5":"e4e5:22,e4d5:18,b1c3:11,b1d2:5,c2c4:1,f1d3:1,g1f3:1","e2e4 e7e6 d2d4 d7d5 e4d5 d8d5":"b1c3:9,g1f3:5,c2c4:2","g1f3":"b8c6:3,d7d5:2,e7e6:1,g8f6:1","d2d4 e7e6 c2c4 c7c6":"b1c3:7,e2e4:3,g1f3:1","e2e4 e7e6 d2d4 d7d5 b1c3 c7c6":"f1d3:3,e4d5:3,g1f3:2","d2d4 g7g6 g1f3":"f8g7:9","d2d4 g7g6 g1f3 f8g7 c1g5":"d7d6:3,g8f6:2,c7c6:1,h7h6:1,b7b6:1,f7f6:1","e2e4 c7c6 d2d4":"d7d5:6","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:3,c6c5:2,h7h5:1","d2d4 d7d5 g1f3 b8c6 c1g5":"c8f5:5,g8f6:2,c8g4:2,d8d6:1,f7f6:1","e2e4 c7c5 f2f4":"e7e6:4,b8c6:2,e7e5:1,a7a6:1","e2e4 c7c5 f2f4 e7e6 g1f3":"a7a6:1,g7g6:1,d7d5:1","e2e4 c7c5 d2d4 c5d4":"c2c3:2,g1f3:1,d1d4:1","e2e4 c7c5 b1c3":"d7d6:2,e7e6:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:3","d2d4 d7d5 g1f3 g8f6 c1g5":"c8f5:5,e7e6:4,b8d7:2,c8g4:1,f6e4:1,b8c6:1,g7g6:1","d2d4 d7d5 g1f3 g8f6 c1g5 e7e6 e2e3":"h7h6:2","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:16,g1f3:4","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6":"g1f3:12,f1b5:3","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 c8d7":"f1d3:8","e2e4 e7e6 d2d4 d7d5 b1d2 c7c6":"g1f3:2","d2d4 f7f5 c1f4 g8f6":"e2e3:4","g1f3 b8c6":"e2e4:2,d2d4:1","d2d4 d7d6 g1f3":"g8f6:3,g7g6:1,c7c5:1","d2d4 d7d6 g1f3 g8f6 c1g5":"g7g6:3","d2d4 d7d6 g1f3 g8f6 c1g5 g7g6 e2e3":"f8g7:3","d2d4 e7e6 g1f3 d7d5 c1g5":"f8e7:5,g8f6:1,g8e7:1","d2d4 g8f6 g1f3 d7d5 c1g5":"f6e4:2,h7h6:2,c8g4:1,b8c6:1","e2e4 e7e6 g1f3 c7c6 d2d4 d7d5 e4d5 c6d5":"c2c4:2,b1c3:2,c1f4:2","e2e4 e7e5 g1f3 d7d6 f1c4":"c7c5:3,f8e7:2,h7h6:1,c8e6:1","e2e4 e7e5 g1f3 d7d6":"f1c4:3","e2e4 e7e5 g1f3 d7d6 f1c4 c7c5":"e1g1:2","e2e4 d7d5 e4d5 d8d5 g1f3 g8f6":"b1c3:3","e2e4 c7c6 f2f4":"d7d5:3","e2e4 c7c6 f2f4 d7d5 e4e5":"c6c5:2,f7f6:1","d2d4 g8f6 c2c4 e7e6":"b1c3:3","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5":"g1f3:3","d2d4 d7d5 g1f3 e7e6 c1g5":"f8e7:9,g8f6:6","d2d4 d7d5 g1f3 e7e6 c1g5 g8f6 e2e3":"f8e7:4","e2e4 e7e6 d2d4 d7d5 e4d5 d8d5 b1c3 d5a5":"g1f3:5,c1d2:3","e2e4 e7e6 d2d4 d7d5 e4d5 d8d5 b1c3 d5a5 g1f3 c7c6":"c1d2:2","d2d4 d7d5 g1f3 c8g4 f3e5":"g4f5:1,h7h5:1,g4h5:1","d2d4 d7d5 g1f3 c7c5 c2c3":"b8c6:2,c5d4:1","d2d4 d7d5 g1f3 c8f5 c1g5 h7h6 g5h4":"g8f6:2,g7g5:2","d2d4 c7c5 d4d5":"e7e6:1,d7d6:1,g8f6:1","d2d4 e7e6 e2e4 d7d5":"e4e5:3,e4d5:1","d2d4 e7e6 e2e4 d7d5 e4e5 c7c5":"c2c3:3","f2f4":"d7d5:2,c7c5:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"b7b5:5,g8f6:2,d7d6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 b7b5 a4b3":"f8c5:2","e2e4 e7e5 g1f3 b8c6 f1b5 c6d4 f3d4":"e5d4:3","g1f3 e7e6 d2d4 d7d5":"c2c4:3,a2a3:1","g1f3 e7e6 d2d4 d7d5 c2c4 c7c6":"c4d5:2","d2d4 e7e6 g1f3 d7d5 c1g5 f8e7 g5e7":"g8e7:3,d8e7:2","d2d4 d7d5 g1f3 g8f6 c1g5 c8f5 e2e3":"e7e6:3","d2d4 e7e5 d4d5":"d7d6:5,f8c5:3,g8f6:2","d2d4 e7e5 d4d5 f8c5 e2e3":"d7d6:2,e5e4:1","d2d4 d7d5 g1f3 e7e6 c1g5 f8e7 g5e7":"d8e7:5,g8e7:4","d2d4 d7d5 g1f3 e7e6 c1g5 f8e7 g5e7 d8e7 a2a3":"g8f6:3","e2e4 e7e6 g1f3 c7c6 b1c3 d7d5":"e4d5:2","e2e4 e7e5 g1f3 g8f6 d2d3":"b8c6:2,d7d6:1","d2d4 e7e6 c1f4 d7d5 e2e3 c7c5":"c2c3:2","d2d4 e7e5 d4d5 d7d6 c2c4":"f7f5:3,e5e4:1,g8f6:1","d2d4 e7e5 d4d5 d7d6 c2c4 f7f5 b1c3":"g8f6:3","d2d4 c7c5":"d4d5:2,c2c3:2,c2c4:1","d2d4 d7d5 g1f3 c7c6 c1g5":"f7f6:1,g8f6:1,d8b6:1,h7h6:1","d2d4 e7e6 c2c4 c7c6 b1c3 d7d5":"c4d5:3,e2e3:2,g1f3:2","e2e4 c7c5 g1f3 e7e6":"d2d4:3,g2g3:2,f1c4:2,b1c3:1","d2d4 g8f6 c2c4 g7g6":"b1c3:4","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:5","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:4,g8f6:3,f7f5:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 d2d3":"d7d6:3","d2d4 g8f6 b1c3 g7g6":"e2e4:2,c1f4:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:3","e2e4 g7g6 d2d4":"f8g7:4","d2d4 g8f6 c1f4 d7d6":"e2e3:2,g1f3:1","d2d4 g8f6 c2c4":"e7e6:4","d2d4 g8f6 c2c4 e7e6 b1c3":"d7d5:3,f8b4:1","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5 g1f3":"c7c6:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3":"f7f5:2,h7h6:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:4"},1900:{"e2e4":"e7e5:40,c7c5:40,e7e6:16,c7c6:9,d7d5:8,d7d6:3,g8f6:3,b8c6:2,g7g6:2,b7b6:1","e2e4 e7e5 g1f3":"b8c6:27,g8f6:8,d7d6:4,d8f6:1","e2e4 e7e5 g1f3 g8f6 d2d3":"f8c5:2,b8c6:2","":"e2e4:123,d2d4:27,c2c4:7,f2f4:1,g2g3:1,b2b4:1,f2f3:1,e2e3:1,b2b3:1,g1f3:1","e2e4 c7c5":"g1f3:31,f1c4:5,c2c3:4,d2d4:3,b1c3:2,f2f4:1,f1b5:1","e2e4 d7d5":"e4d5:19,e4e5:2,g1f3:1","e2e4 d7d5 e4d5 d8d5":"b1c3:10,g1f3:4,d2d4:2,f2f4:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"d2d4:5,g1f3:3","d2d4":"g8f6:11,c7c6:3,f7f5:3,d7d5:3,c7c5:2,e7e6:1","d2d4 g8f6":"c2c4:7,g1f3:2,c1g5:1,e2e3:1,c1f4:1,b1c3:1,g2g3:1","e2e4 c7c5 g1f3 d7d6":"d2d4:10,f1c4:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:10","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"f2f3:7","e2e4 e7e5":"g1f3:30,f1c4:2","e2e4 e7e5 g1f3 b8c6":"f1c4:11,f1b5:7,d2d4:1,c2c3:1,a2a3:1","e2e4 e7e6 d2d4":"d7d5:8,b7b6:1","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:6,c8d7:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:3,f8e7:3,g8f6:3,d7d6:2,h7h6:2","e2e4 c7c6":"d2d4:2,g1f3:2,f1c4:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:3","e2e4 c7c5 g1f3":"b8c6:10,d7d6:9,e7e6:4,a7a6:1","e2e4 e7e6":"g1f3:4,f2f4:3,d2d4:3","e2e4 e7e6 f2f4 d7d5":"e4e5:2,b1c3:1","e2e4 d7d5 e4d5 d8d5 g1f3 g8f6":"d2d4:3","e2e4 d7d5 e4d5":"d8d5:6,g8f6:2","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:2,d5d6:1","d2d4 g8f6 c2c4":"g7g6:3,e7e6:1","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:2,d7d5:1","e2e4 e7e6 f2f4":"d7d5:4,f8c5:1","e2e4 c7c5 g1f3 e7e6":"d2d4:2,b1c3:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:8","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:8","e2e4 e7e6 f2f4 d7d5 e4e5":"c7c5:3","d2d4 f7f5":"c2c4:3,c1g5:1","d2d4 f7f5 c2c4 g8f6":"b1c3:2,c1f4:1","e2e4 c7c5 b2b3":"d7d6:2,b8c6:2","e2e4 d7d6 d2d4":"g8f6:2,b8d7:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3":"b8c6:3","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6":"f1d3:2,c1d2:2","e2e4 e7e6 d2d4 d7d5":"e4e5:1,f1d3:1,e4d5:1","e2e4 e7e5 g1f3 g8f6":"f3e5:2,d2d3:2,c2c3:1","e2e4 c7c5 g1f3 b8c6":"d2d4:7,f1b5:3,f1c4:3,c2c3:1,b2b3:1","e2e4 e7e5 g1f3 d7d6":"f1c4:3,d2d4:1","d2d4 g8f6 g1f3":"d7d5:2,e7e6:1","e2e4 c7c6 d2d4":"d7d5:4","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 f2f3 a7a6":"c2c4:6","d2d4 g8f6 c2c4 c7c5":"d4d5:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"e1g1:2","e2e4 c7c6 b1c3":"d7d5:2,d7d6:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c6c5:2,c8f5:1","e2e4 c7c5 f1c4 b8c6":"g1f3:2,c2c3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:7","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:5","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g7g6:2,d7d6:2","e2e4 e7e5 g1f3 b8c6 f1b5":"d7d6:5,g8f6:3,a7a6:2,f8e7:1","c2c4 g8f6":"b1c3:2,d2d4:2","e2e4 c7c5 f2f4":"b8c6:2,d7d5:1,d7d6:1,g7g6:1,e7e6:1","d2d4 c7c5":"e2e3:3,d4d5:1","d2d4 g8f6 c2c4 g7g6":"b1c3:4","e2e4 e7e5 g1f3 d7d6 f1c4":"f8e7:2,h7h6:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:3","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"b8c6:3","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 d2d3":"f8c5:2","d2d4 d7d5 g1f3":"g8f6:1,e7e6:1,b8c6:1","d2d4 e7e6":"e2e3:1,c1f4:1,g1f3:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 g1f3":"b8c6:3","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 f2f3":"a7a6:6","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 f2f3 a7a6 c2c4":"e7e5:6"},2000:{"":"e2e4:89,d2d4:29,c2c4:11,g1f3:2,g2g3:1,d2d3:1,f2f4:1","e2e4 c7c6":"d2d4:8,e4e5:1","e2e4 c7c6 d2d4 d7d5":"e4e5:3,e4d5:3,b1c3:1,b1d2:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"f1d3:2","e2e4":"c7c5:41,e7e5:26,c7c6:13,e7e6:12,g8f6:4,b8c6:3,g7g6:3,d7d6:2,d7d5:2","e2e4 c7c5 b2b3":"b8c6:10,d7d6:4,e7e5:4,d7d5:2,e7e6:2,g8f6:1,g7g6:1","e2e4 c7c5 b2b3 d7d6 c1b2":"g8f6:3,e7e6:1","e2e4 c7c5 b2b3 d7d6 c1b2 g8f6 f1b5":"c8d7:3","e2e4 e7e5":"g1f3:39,b1c3:5,f1c4:2,g2g3:1","e2e4 e7e5 b1c3 b8c6":"f1c4:2,g2g3:2,d2d3:1","e2e4 c7c6 d2d4":"d7d5:6","d2d4 g8f6":"c2c4:5,e2e3:4,c1f4:3,b1c3:2,g1f3:2,b1d2:1","d2d4 g8f6 c2c4 c7c5":"d4d5:3","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5":"c4b5:2","e2e4 e7e5 g1f3 b8c6":"f1c4:18,f1b5:6,d2d4:5,b1c3:4,c2c3:2","e2e4 e7e5 g1f3 b8c6 d2d4 d7d6":"d4e5:4","c2c4 g8f6":"b1c3:5,g1f3:1,b2b3:1","e2e4 c7c5":"g1f3:9,b2b3:5,d2d4:3,c2c3:1,d2d3:1","e2e4 c7c5 g1f3":"e7e6:4,d7d6:4,b8c6:3,g7g6:1","e2e4 e7e6 d2d4":"d7d5:9,b7b6:2,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5":"d2d4:8,e4f5:3,d2d3:3","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d4 f5e4":"f3e5:7","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d4 f5e4 f3e5 d7d5":"c4b5:5,d1h5:2","e2e4 c7c5 b2b3 b8c6 c1b2":"d7d6:5,e7e5:3,e7e6:2","d2d4 c7c6":"c2c3:2,e2e3:1,c2c4:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:4","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:4","d2d4":"g8f6:3,f7f5:2,c7c6:2,c7c5:1,d7d5:1","e2e4 c7c5 g1f3 e7e6":"d2d4:2,e4e5:1","e2e4 e7e5 g1f3":"b8c6:21,d7d6:2,g8f6:1,f7f5:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:8,f8c5:3,d7d6:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 h2h3":"f8c5:3,f8b4:2","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"c2c4:2","e2e4 e7e5 g1f3 b8c6 b1c3 f8c5 f3e5":"c6e5:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:5","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f8b4":"c2c3:5","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f8b4 c2c3 b4a5":"e1g1:3,a4c6:2","c2c4":"c7c5:2,e7e6:1,g8f6:1","d2d4 c7c5":"e2e3:1,d4d5:1,g1f3:1,c2c3:1","d2d4 g8f6 c1f4 d7d6":"g1f3:1,b1d2:1,e2e3:1","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:9","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 g1f3":"b8c6:6,c5d4:2","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 g1f3 b8c6 f1d3":"d8b6:4,c8d7:2","e2e4 e7e6":"d2d4:6","e2e4 e7e6 d2d4 d7d5":"e4e5:5","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"g1f3:3,c2c3:2","c2c4 c7c5":"b1c3:2,e2e3:1","e2e4 c7c6 b1c3":"d7d5:5","e2e4 c7c6 b1c3 d7d5 d1f3":"d5e4:3,g8f6:1,g7g6:1","e2e4 c7c6 b1c3 d7d5 d1f3 d5e4 c3e4":"g8f6:3","e2e4 c7c5 b2b3 e7e5 c1b2":"b8c6:2,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f7f5:3,g8f6:1,f8c5:1","c2c4 g8f6 b1c3 g7g6":"e2e4:1,g1f3:1,d2d4:1,g2g3:1","e2e4 g8f6 b1c3":"d7d6:2,e7e5:1","e2e4 c7c5 d2d4 c5d4":"c2c3:1,d1d4:1,g1f3:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:3","e2e4 e7e5 g1f3 b8c6 b1c3 d7d6":"d2d4:2","e2e4 c7c5 b2b3 b8c6 c1b2 d7d6 f2f4":"g8f6:4","e2e4 c7c5 g1f3 b8c6":"d2d4:2,f1b5:1,c2c3:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:3"},2100:{"":"e2e4:105,d2d4:75,c2c4:4,b1c3:2,f2f4:2,g2g3:2,e2e3:2,c2c3:1,g1f3:1,b2b3:1","e2e4 c7c5":"g1f3:17,b2b3:5,b1c3:4,d2d4:2,c2c3:2,f2f4:1","e2e4 e7e5":"g1f3:44,f2f4:7,d2d4:1,c2c3:1,f1c4:1,c2c4:1","e2e4 e7e5 g1f3 b8c6":"f1c4:19,f1b5:10,d2d4:9,b1c3:5","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"h2h3:4","d2d4 g8f6":"c2c4:28,g1f3:10,b1c3:6,c1f4:6,g2g3:1,e2e3:1,c2c3:1,g2g4:1","d2d4 d7d5":"c2c4:8,g1f3:2,g2g3:1","e2e4 e7e6":"d2d4:2,b1c3:1","e2e4":"c7c5:41,e7e5:35,c7c6:15,d7d5:9,e7e6:7,g8f6:6,g7g6:4,b8c6:3,d7d6:3,b7b6:1","e2e4 e7e5 g1f3":"b8c6:30,g8f6:4","e2e4 e7e5 g1f3 b8c6 f1c4":"f7f5:5,f8c5:1","e2e4 c7c5 b2b3":"b8c6:9,g8f6:4,d7d5:4,g7g6:2,d7d6:2,e7e5:1,e7e6:1,a7a6:1","d2d4 g8f6 c2c4 c7c5":"d4d5:10,e2e3:4,g1f3:3","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d4":"f5e4:3","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:14,f8c5:4","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 h2h3":"f8c5:4,d7d5:3,f8b4:3,a7a6:2","d2d4":"g8f6:24,d7d5:14,c7c5:8,e7e6:4,f7f5:3,c7c6:2","d2d4 g8f6 g1f3":"d7d6:3,e7e6:3,d7d5:2","e2e4 c7c5 g1f3 b8c6":"d2d3:1,b1c3:1,f1b5:1,d2d4:1","d2d4 g8f6 g1f3 e7e6":"c1f4:3,c1g5:2,b1c3:1,g2g3:1","d2d4 g8f6 g1f3 e7e6 c1f4 d7d5":"e2e3:3","d2d4 c7c5 c2c3":"e7e6:3,c5d4:3","d2d4 c7c5 c2c3 e7e6 g1f3":"a7a6:1,d7d5:1,g8f6:1","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5":"d2d4:9,d2d3:5,c4g8:2","d2d4 e7e6 c2c4":"b7b6:2,c7c6:1,d7d5:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:3,d7d6:1","d2d4 g8f6 c2c4":"e7e6:8,g7g6:4,c7c5:2,e7e5:1","e2e4 e7e6 d2d4":"d7d5:6","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:4,c8d7:1","d2d4 d7d5 c2c4":"c7c6:3,e7e6:3,d5c4:2,g8f6:1,e7e5:1","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5":"c4b5:8,b2b3:2","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 e7e6":"b1c3:5,d5e6:3","e2e4 c7c5 b2b3 b8c6 c1b2":"d7d6:5,e7e5:3,g8f6:1","e2e4 c7c5 b2b3 b8c6 c1b2 e7e5 f2f4":"d7d6:3","e2e4 d7d5":"e4d5:6,b1c3:1","e2e4 d7d5 e4d5 g8f6":"d2d4:3,b1c3:2","d2d4 g8f6 c2c4 e7e6":"g1f3:6,b1c3:3","d2d4 g8f6 c2c4 c7c5 g1f3 c5d4":"f3d4:3","e2e4 c7c6":"b1c3:2,d2d4:2","e2e4 c7c5 b2b3 g8f6 e4e5":"f6d5:4","e2e4 e7e5 g1f3 b8c6 d2d4 d7d6":"d4e5:4,f1c4:2,d4d5:2","e2e4 c7c5 g1f3 e7e6":"d2d4:10,c2c3:1,d2d3:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:9","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6":"b1c3:5,c2c4:2","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7":"f1e2:2,c1e3:2","e2e4 e7e5 f2f4 e5f4":"g1f3:7","e2e4 e7e5 f2f4 e5f4 g1f3 g7g5":"f1c4:5,h2h4:2","e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 f1c4 f8g7":"d2d4:2","e2e4 e7e5 g1f3 b8c6 b1c3 f8c5 f3e5":"c6e5:2","d2d4 g8f6 c1f4 d7d6":"e2e3:3,b1c3:1","e2e4 d7d5 e4d5":"g8f6:5,d8d5:3","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d4 f5e4":"f3e5:9","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d4 f5e4 f3e5 d7d5":"c4b5:4,d1h5:4","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"g2g3:2,e2e3:2","e2e4 c7c5 b1c3":"e7e6:1,d7d6:1,g7g6:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:2,f8b4:1","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d3 f8c5":"e1g1:2","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:2,d7d5:1","e2e4 c7c5 b2b3 d7d5 e4d5":"d8d5:2,g8f6:1,e7e6:1","d2d4 g8f6 b1c3 g7g6":"h2h4:1,e2e4:1,c1g5:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:9","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f8b4":"c2c3:6,e1g1:3","e2e4 e7e5 g1f3 g8f6 b1c3":"f8c5:2,b8c6:1,f8b4:1","d2d4 d7d5 c2c4 c7c6":"b1c3:2,c4d5:2,g1f3:1","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:3,d7d5:2","e2e4 c7c5 b2b3 b8c6 c1b2 d7d6 f2f4":"g8f6:4","d2d4 c7c5":"c2c3:3,d4c5:1,e2e4:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f8b4 c2c3 b4a5":"e1g1:6","e2e4 c7c6 b1c3":"d7d5:13","e2e4 c7c6 b1c3 d7d5 d1f3":"d5e4:7,d5d4:2,g8f6:1","e2e4 c7c5 g1f3":"b8c6:5,e7e6:4","d2d4 g8f6 c2c4 c7c5 e2e3 c5d4":"e3d4:3","e2e4 g8f6 e4e5":"f6d5:3","d2d4 d7d5 g1f3":"c7c5:1,c8f5:1,g8f6:1","e2e4 d7d6 d2d4":"g8f6:3","e2e4 d7d6 d2d4 g8f6 b1c3":"g7g6:3","e2e4 d7d5 e4d5 g8f6 b1c3":"f6d5:4","e2e4 g8f6 b1c3":"d7d5:2,d7d6:1","e2e4 g7g6 d2d4":"f8g7:4","e2e4 g8f6":"b1c3:1,e4e5:1,g1f3:1","e2e4 c7c6 b1c3 d7d5 d1f3 d5e4 c3e4":"g8f6:4,b8d7:3","d2d4 c7c5 c2c3 c5d4 c3d4":"d7d5:2,g7g6:1"},2200:{"":"e2e4:148,d2d4:118,c2c4:12,g1f3:12,g2g3:4,e2e3:2,b2b3:2,b1c3:1,d2d3:1,f2f4:1","e2e4 d7d5":"e4d5:8,d2d4:1,e4e5:1","e2e4 d7d5 e4d5 g8f6":"b1c3:3,d2d4:2,c2c4:1","d2d4":"g8f6:78,d7d5:45,e7e6:12,c7c5:8,f7f5:7,g7g6:6,e7e5:3,c7c6:2,d7d6:1,a7a6:1,b7b6:1","d2d4 g8f6 b1c3":"e7e6:2,d7d5:2,g7g6:2","d2d4 g8f6 c2c4":"e7e6:24,g7g6:16,c7c5:9,e7e5:4,b7b6:2,a7a6:1","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:8,d7d5:3,d7d6:2","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3":"e8g8:6,d7d6:2","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3 e8g8 e2e4":"d7d6:6","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3 e8g8 e2e4 d7d6 f1e2":"e7e5:3,b8c6:2","e2e4 g8f6":"e4e5:6,b1c3:3","e2e4 g8f6 e4e5 f6d5":"c2c4:3,d2d4:2,b2b3:1","d2d4 d7d5":"c2c4:31,c1f4:8,g1f3:7,b1c3:2,c1g5:1","d2d4 d7d5 c2c4 e7e6":"g1f3:7,b1c3:5","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"g1f3:3","e2e4 e7e5":"g1f3:59,f2f4:6,b1c3:5,d2d4:4,f1c4:1","e2e4 e7e5 g1f3 b8c6":"f1c4:22,f1b5:20,d2d4:8,b1c3:5","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:17,b5c6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f7f5":"d2d3:7,d2d4:3,e4f5:2","e2e4":"e7e5:37,c7c5:34,c7c6:12,d7d5:12,e7e6:7,d7d6:4,g8f6:4,b8c6:3,g7g6:2","e2e4 e7e5 g1f3":"b8c6:22,g8f6:6,d7d6:2,d7d5:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f7f5:4,g8f6:1","e2e4 c7c6":"d2d4:7,b1c3:4,g1e2:1,g1f3:1","e2e4 c7c6 d2d4 d7d5":"b1c3:3,e4d5:2,e4e5:1,f2f3:1","e2e4 c7c5":"g1f3:14,b2b3:9,c2c3:3,b1c3:3,b2b4:2,f2f4:1,d2d3:1,d2d4:1","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:6","g2g3":"e7e5:3,c7c5:1,g8f6:1","g2g3 e7e5 f1g2":"e5e4:2,b8c6:1","d2d4 g8f6":"c2c4:29,g1f3:15,b1c3:4,c1g5:2,c1f4:2,e2e3:1","d2d4 g8f6 g1f3 d7d5":"c2c4:2,c1g5:1","g1f3":"e7e5:5,d7d5:3,f7f5:1,g8f6:1,c7c5:1","d2d4 d7d5 c2c4 c7c6":"g1f3:6,b1c3:6,c4d5:3,e2e3:1,g2g3:1","d2d4 d7d5 c2c4 c7c6 g1f3 g8f6":"g2g3:3,d1c2:2","e2e4 c7c5 g1f3":"e7e6:7,b8c6:6,d7d6:3","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:3","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:2","d2d4 g8f6 c2c4 c7c5":"d4d5:4,g1f3:3","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5":"c4b5:3","d2d4 g8f6 c2c4 e7e6 g1f3":"f8b4:6,d7d5:5,b7b6:4,f8e7:2","c2c4 c7c6":"b1c3:2,d2d4:1","e2e4 e7e5 g1f3 g8f6 b1c3":"b8c6:3,f8b4:2","d2d4 g8f6 c2c4 e7e6 b1c3":"d7d5:2,f8b4:2,c7c5:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:2,e1g1:2","d2d4 d7d5 c2c4":"e7e6:16,c7c6:11,d5c4:4,g8f6:3,b8c6:1,e7e5:1,c8f5:1","d2d4 d7d5 c2c4 c7c6 b1c3":"g8f6:2,c8f5:1","d2d4 g8f6 c2c4 e7e6":"g1f3:10,b1c3:5,g2g3:2,e2e3:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"g2g3:3","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"c1d2:2","d2d4 g8f6 g1f3 d7d6":"e2e3:1,c2c4:1,b1c3:1,b1d2:1","d2d4 d7d5 c2c4 c7c6 b1c3 g8f6":"c1f4:2,c4d5:2,g1f3:2","d2d4 g8f6 g1f3":"d7d5:6,e7e6:4,g7g6:3,c7c5:1,d7d6:1","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:2,c7c5:1,c7c6:1","d2d4 d7d5 c2c4 c7c6 g1f3":"g8f6:7","d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 g2g3":"c8f5:2","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:9,f8b4:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:3","g1f3 g8f6":"g2g3:2,f3g5:2","d2d4 e7e5 d4e5":"b8c6:2,d7d6:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:4,a7a6:1,f7f5:1","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:5,e7e6:1,e7e5:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"f1c4:2","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:8,c7c5:1,c7c6:1","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3":"f8b4:3","c2c4":"g8f6:3,e7e6:1","d2d4 c7c5":"b1c3:4,c2c3:2,d4c5:1,c1g5:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:6","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"b8c6:4","d2d4 e7e6 c2c4":"f7f5:5,d7d5:3,g8e7:1,g8f6:1,f8b4:1","e2e4 e7e5 d2d4 e5d4":"g1f3:3,c2c3:1","e2e4 e7e6 d2d4":"d7d5:6,b7b6:1","e2e4 e7e6 d2d4 d7d5 b1c3":"f8b4:2,g8f6:1","d2d4 d7d5 c1f4 g8f6":"b1c3:2,b1d2:2,e2e3:2","d2d4 d7d5 g1f3":"g8f6:3,c7c6:1,b8c6:1","d2d4 g8f6 c2c4 e7e6 g1f3 f8b4":"c1d2:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"e1g1:5,d2d3:4,b1c3:3,f3g5:2","d2d4 c7c5 c2c3":"c5d4:1,e7e6:1,b7b6:1,g8f6:1","e2e4 d7d6 d2d4":"g8f6:4","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:5","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"f7f5:3,f8b4:2","e2e4 e7e5 b1c3 b8c6":"f1c4:2,g2g3:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"h2h3:2","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5":"a7a6:3","d2d4 d7d5 g1f3 g8f6":"c2c4:3,e2e3:1,c1f4:1,b1d2:1,c2c3:1","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6":"b1c3:2","e2e4 c7c5 b2b3 b8c6":"c1b2:6","e2e4 c7c5 b2b3 b8c6 c1b2 e7e5":"f2f4:3","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 b1c3":"f8e7:2","d2d4 e7e6 c2c4 d7d5 g1f3":"g8f6:3","g1f3 e7e5 g2g3":"e5e4:3,b8c6:2","g1f3 d7d5":"g2g3:3,c2c4:1,e2e3:1,d2d4:1","d2d4 g7g6 c2c4":"f8g7:6","d2d4 g7g6 c2c4 f8g7 b1c3":"c7c6:2,h7h6:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:4,f1c4:3","e2e4 e7e5 f2f4 e5f4":"g1f3:5,f1c4:1","d2d4 e7e6 c2c4 f7f5 g1f3":"g8f6:4","c2c4 g8f6":"b1c3:3,g2g3:2","d2d4 g8f6 c2c4 e7e5 d4e5":"f6g4:4","d2d4 g8f6 c2c4 e7e5 d4e5 f6g4 c1f4":"b8c6:2","e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d4":"f5e4:3","d2d4 g8f6 c2c4 g7g6 b1c3":"c7c6:1,f8g7:1,d7d5:1","e2e4 c7c5 c2c3":"e7e6:2,d7d5:1","d2d4 f7f5 c2c4":"g8f6:7","d2d4 f7f5 c2c4 g8f6 g1f3":"e7e6:3,g7g6:2","g2g3 e7e5":"f1g2:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f7f5 d2d3 f5e4":"d3e4:7","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1 f8c5":"d2d4:4","g1f3 d7d5 g2g3 g8f6":"f1g2:3","e2e4 c7c6 d2d4":"d7d5:6","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:3","c2c4 e7e6":"b1c3:3","c2c4 e7e6 b1c3 d7d5":"d2d4:2,e2e3:1","e2e4 c7c5 b2b3":"b8c6:6,e7e5:1,g8f6:1,d7d6:1,a7a6:1","e2e4 c7c5 b2b3 b8c6 c1b2":"e7e5:2,e7e6:2,d7d6:2","e2e4 c7c5 b2b4":"c5b4:2,d7d6:1","e2e4 d7d5 e4d5":"g8f6:7,d8d5:4","e2e4 d7d5 e4d5 g8f6 d2d4":"c8g4:4","e2e4 d7d5 e4d5 g8f6 d2d4 c8g4 f1e2":"g4e2:4","e2e4 e7e6":"d2d4:3","e2e4 e7e6 d2d4 d7d5":"b1c3:2,f1d3:1","d2d4 c7c5 b1c3 c5d4":"d1d4:4","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:3,e7e6:2","e2e4 c7c6 b1c3 d7d5":"g1f3:2,d2d4:1","e2e4 d7d5 e4d5 g8f6 b1c3":"f6d5:2,c7c6:1","e2e4 e7e5 f2f4":"e5f4:3","e2e4 e7e5 f2f4 e5f4 g1f3":"g7g5:3","e2e4 e7e5 f2f4 e5f4 g1f3 g7g5":"f1c4:2","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:3","e2e4 c7c5 g1f3 e7e6":"d2d4:6,c2c3:3,d2d3:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:6","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6":"b1c3:3","d2d4 c7c5 b1c3 c5d4 d1d4 d7d5":"d4d1:3","e2e4 g8f6 e4e5 f6d5 c2c4 d5b6":"d2d4:2","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4":"c5d4:3","d2d4 g8f6 b1c3 e7e6":"c1f4:3,e2e4:1","d2d4 d7d5 c2c4 c7c6 c4d5 c6d5":"b1c3:3","e2e4 c7c6 b1c3":"d7d5:4","e2e4 c7c6 b1c3 d7d5 d1f3":"d5e4:2,d5d4:1","d2d4 g8f6 c2c4 e7e6 g1f3 f8b4 c1d2":"b4d2:3","d2d4 g8f6 g1f3 c7c5":"c2c3:1,d4c5:1,b2b3:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3":"f8e7:3","d2d4 g8f6 g1f3 e7e6":"c2c4:1,c1g5:1,c1f4:1"},2300:{"":"e2e4:211,d2d4:156,g1f3:28,c2c4:16,g2g3:11,f2f4:3,a2a3:3,b1c3:2,b2b3:2,b2b4:2,d2d3:1,e2e3:1,f2f3:1,c2c3:1","e2e4 e7e5":"g1f3:71,b1c3:5,f1c4:2,f2f4:2,d2d4:2","e2e4 e7e5 g1f3 b8c6":"f1c4:25,f1b5:25,d2d4:10,b1c3:7,c2c3:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:5,f1c4:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6":"d4c6:3","d2d4 d7d5":"c2c4:24,g1f3:16,c1f4:6,b1c3:3,c1g5:1,e2e3:1,g2g3:1","d2d4 d7d5 g1f3 g8f6":"c2c4:6,e2e3:4,c1f4:1,g2g3:1","d2d4 d7d5 g1f3 g8f6 e2e3 e7e6":"f1d3:2","d2d4":"g8f6:98,d7d5:55,c7c5:9,e7e6:8,f7f5:6,e7e5:2,b7b6:2,d7d6:2,c7c6:2","d2d4 g8f6 g1f3":"e7e6:14,g7g6:11,d7d5:5,c7c5:3,d7d6:1","d2d4 g8f6 g1f3 e7e6 c2c4":"b7b6:1,f8b4:1,d7d5:1","d2d4 g8f6":"c2c4:37,g1f3:21,b1c3:8,c1g5:7,c1f4:4,e2e3:1,g2g3:1","d2d4 g8f6 c2c4 g7g6":"b1c3:6,g1f3:4,g2g3:3","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:5","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6":"g1f3:3","c2c4 c7c6":"b1c3:2,g1f3:2","d2d4 g8f6 c2c4 e7e6":"b1c3:6,g1f3:5,g2g3:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"c1d2:3","d2d4 g8f6 c1g5":"f6e4:3,e7e6:2,d7d6:1,g7g6:1,d7d5:1","e2e4":"e7e5:55,c7c5:40,c7c6:27,e7e6:19,d7d5:16,g8f6:12,b8c6:5,d7d6:3,f7f5:1,g7g6:1,b7b6:1","e2e4 e7e5 g1f3":"b8c6:42,g8f6:4,d7d5:3","e2e4 e7e5 g1f3 b8c6 f1b5":"g8f6:6,a7a6:5,f7f5:2","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1":"d7d6:3,f6e4:2","d2d4 g8f6 c2c4":"g7g6:19,e7e6:14,c7c5:10,e7e5:3,d7d6:3,d7d5:1,b8c6:1","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:5,d7d5:2","e2e4 d7d5 e4d5":"d8d5:10,g8f6:2,c7c6:1","e2e4 e7e6 d2d4":"d7d5:15,b7b6:1","e2e4 e7e6 d2d4 d7d5 b1c3":"f8b4:4,g8f6:4,c7c5:1,d5e4:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5":"c7c5:2","e2e4 c7c5 g1f3":"d7d6:14,b8c6:10,e7e6:4,g7g6:3,a7a6:1,g8f6:1","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:3,g8f6:2,e7e5:2,e7e6:1,d7d6:1","c2c4 g8f6":"g1f3:2,b1c3:2,d2d4:1","d2d4 f7f5 c2c4":"g8f6:2,e7e6:1","e2e4 c7c5":"g1f3:21,d2d4:4,b1c3:4,d2d3:1,f2f4:1,c2c3:1,a2a3:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:6","d2d4 g8f6 g1f3 g7g6 b1c3":"d7d5:4,f8g7:3","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4":"d7d6:3","d2d4 e7e6 c2c4":"d7d5:2,d7d6:1,g8e7:1,f7f5:1","e2e4 d7d6 d2d4":"g8f6:2,g7g6:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:6,b7b6:3,f8b4:1,g7g6:1","d2d4 d7d5 c2c4":"e7e6:15,c7c6:12,d5c4:4,c7c5:1","e2e4 c7c5 d2d4 c5d4":"c2c3:4","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"f1b5:3","g1f3":"d7d5:18,g8f6:13,c7c5:7,g7g6:4,d7d6:3,f7f5:3,e7e5:2,c7c6:1,e7e6:1","g1f3 g8f6 c2c4":"e7e6:1,c7c5:1,g7g6:1,c7c6:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:10,f8c5:1,f8e7:1,f8b4:1","c2c4 e7e6":"b1c3:2,g2g3:1,g1f3:1,a2a3:1","d2d4 d7d5 c1f4 g8f6":"e2e3:6","d2d4 d7d5 c1f4 g8f6 e2e3 e7e6":"f1d3:2","e2e4 c7c6 d2d4":"d7d5:21","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:6,c6c5:5","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"h7h5:6","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4 h7h5 c1g5":"d8b6:4","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:4,c7c5:2,c7c6:1,f8b4:1,b8c6:1,h7h6:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 g2g3":"f8e7:2","g1f3 b7b6":"e2e4:2,b1c3:1","e2e4 g8f6 e4e5":"f6d5:5","e2e4 g8f6 e4e5 f6d5 c2c4":"d5b6:3","d2d4 g8f6 g1f3 g7g6":"c2c4:3,c1g5:2,b1c3:1,g2g3:1,e2e3:1","g1f3 d7d5":"d2d4:4,g2g3:4,c2c4:1,e2e3:1","g1f3 d7d5 d2d4 g8f6":"c2c4:3,c1g5:1","e2e4 d7d5":"e4d5:19,e4e5:1,g1f3:1","e2e4 d7d5 e4d5 d8d5":"b1c3:9,g1f3:2,c2c4:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"d2d4:4,g1f3:2","g2g3 g7g6":"f1g2:3","g2g3 g7g6 f1g2 f8g7":"g2b7:2,g1f3:1","e2e4 c7c6 b1c3":"d7d5:4","d2d4 c7c5 b1c3":"c5d4:4","d2d4 c7c5 b1c3 c5d4 d1d4":"b8c6:2,d7d5:2","d2d4 c7c5":"d4d5:5,b1c3:3,c2c4:1,g1f3:1,e2e3:1,c2c3:1","d2d4 c7c5 b1c3 c5d4":"d1d4:3","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6":"b1c3:3","g1f3 d7d5 c2c4":"c7c6:4,d5d4:2,e7e6:2","e2e4 c7c6":"d2d4:17,d2d3:2,b1c3:1","e2e4 c7c6 d2d4 d7d5":"e4e5:5,b1c3:5,b1d2:2,e4d5:2","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5":"g1f3:2","e2e4 g8f6":"e4e5:17,b1c3:8,f1c4:1","e2e4 g8f6 e4e5 f6d5":"d2d4:10,c2c4:6,b1c3:1","e2e4 g8f6 e4e5 f6d5 c2c4 d5b6":"d2d4:6","e2e4 g8f6 e4e5 f6d5 c2c4 d5b6 d2d4 d7d6":"e5d6:3,f2f4:2","e2e4 g8f6 b1c3 d7d5":"e4d5:5,e4e5:3","e2e4 g8f6 b1c3 d7d5 e4d5 f6d5":"g1f3:2,f1c4:2","d2d4 e7e6":"c2c4:3,e2e4:2,g1f3:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:8,d2d3:4","d2d4 g8f6 c2c4 c7c5":"d4d5:3,e2e3:3,g1f3:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:6","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 c3d5":"f8c5:2,d7d6:2","g2g3":"g7g6:4,c7c5:3,d7d6:2,g8f6:1,d7d5:1","g2g3 g7g6 f1g2":"f8g7:4","d2d4 d7d5 g1f3":"g8f6:7,c7c6:2,e7e6:2,c7c5:1,c8f5:1,b8c6:1","d2d4 d7d5 g1f3 c7c6":"g2g3:1,c2c3:1,e2e3:1","d2d4 d7d5 c2c4 c7c6 g1f3":"g8f6:8,e7e6:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:3","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4":"f8g7:3","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4":"c5d4:3","d2d4 g8f6 g1f3 e7e6":"c1g5:3,g2g3:2,c2c4:2","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7":"b1c3:3","d2d4 g8f6 c2c4 e7e5":"d4e5:5","d2d4 g8f6 c2c4 e7e5 d4e5 f6g4":"g1f3:2","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:5,f8c5:4","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"e1g1:5,d2d3:3","e2e4 b8c6 b1c3":"e7e5:2,g8f6:1","g1f3 g8f6 g2g3":"g7g6:5,e7e6:1","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:3","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:3","d2d4 d7d5 c2c4 e7e6":"b1c3:9,g1f3:4","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"g1f3:6,c1g5:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6":"d2d3:4,d2d4:4","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:5","d2d4 d7d5 g1f3 g8f6 c2c4":"e7e6:3,c7c6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:13,b5c6:2","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6":"g1f3:4,c2c4:3,e5d6:2","g1f3 d7d5 d2d3":"g8f6:2,c7c5:1,c7c6:1","d2d4 g8f6 g1f3 e7e6 c1g5":"d7d5:4,f8e7:4,c7c5:1,h7h6:1","d2d4 g8f6 g1f3 e7e6 c1g5 d7d5 c2c4":"f8e7:2","e2e4 e7e5 f2f4":"e5f4:2,b8c6:1","a2a3":"d7d5:2,g7g6:2,e7e5:1,a7a5:1,g8f6:1","e2e4 c7c5 g1f3 d7d6":"d2d4:10,f1b5:4,c2c3:2,b1c3:1,d2d3:1","e2e4 c7c5 g1f3 d7d6 d2d4 g8f6":"d4c5:2","d2d4 g8f6 b1c3 g7g6":"e2e4:3,c1f4:1","d2d4 d7d5 c1f4":"g8f6:7","d2d4 d7d5 c1f4 g8f6 e2e3":"e7e6:2,a7a6:1,b7b6:1,c7c5:1","e2e4 e7e6":"d2d4:17,d2d3:2,b2b3:1","e2e4 e7e6 d2d4 d7d5":"b1c3:6,e4e5:5,b1d2:3,f1d3:1,c1e3:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"f7f5:3","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:3,d5d6:2,d5d8:2","e2e4 c7c5 g1f3 d7d6 f1b5 b8d7":"e1g1:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 f7f5":"d2d3:4,d2d4:2","e2e4 c7c5 g1f3 g7g6 d2d4":"c5d4:3","g1f3 g8f6":"g2g3:6,d2d4:2","g1f3 g8f6 g2g3 g7g6":"f1g2:2,b2b3:1","e2e4 c7c6 d2d4 b7b6":"g1f3:2,c2c4:1","d2d4 d7d5 c2c4 c7c6":"b1c3:4,g1f3:3,c4d5:1","d2d4 d7d5 c2c4 c7c6 b1c3 g8f6":"g1f3:2","g2g3 d7d5":"f1g2:3","g2g3 g7g6 f1g2 f8g7 g2b7":"b8c6:2,c8b7:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:3,f7f5:1,c7c6:1","e2e4 e7e5 g1f3 g8f6 b1c3":"b8c6:2,f8b4:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5":"e1g1:3,b1c3:2","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:3","e2e4 g8f6 b1c3":"d7d5:4,d7d6:1","e2e4 g8f6 b1c3 d7d5 e4e5":"f6d7:2,d5d4:2","d2d4 g8f6 b1c3":"g7g6:2,d7d5:1","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:9,d7d5:1","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3":"e8g8:5,d7d5:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:7","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:7","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6":"c1g5:2","d2d4 g8f6 g1f3 e7e6 c1g5 f8e7 b1d2":"d7d5:3","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:10","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:10","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:8,g7g6:2","d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3":"c8a6:2","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5":"f6d7:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3":"g8f6:2","g2g3 c7c5 f1g2":"g8f6:2,e7e6:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"c1g5:3","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 b1c3":"f8e7:3","d2d4 g8f6 b1c3 d7d5":"c1f4:3","d2d4 g8f6 g1f3 g7g6 c2c4 f8g7":"b1c3:3","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6":"g2g3:2","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:3,c8d7:1","d2d4 g8f6 c2c4 c7c5 d4d5":"e7e6:5,b7b5:1","d2d4 f7f5":"c2c4:2,d1d3:1","d2d4 g8f6 g1f3 d7d5":"c2c4:2,e2e3:1,g2g3:1","e2e4 e7e5 g1f3 d7d5 e4d5":"e5e4:3","e2e4 e7e5 g1f3 d7d5 e4d5 e5e4 d1e2":"g8f6:3","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:6,c6d4:1","g1f3 d7d5 g2g3":"c7c6:1,g8f6:1,f7f6:1","g1f3 c7c5 c2c4":"g8f6:2,b8c6:1,g7g6:1","d2d4 g8f6 c2c4 g7g6 g2g3 f8g7":"f1g2:3","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3 e8g8 e2e4":"d7d6:5","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3 e8g8 e2e4 d7d6 f1e2":"e7e5:2,b8c6:2","e2e4 d7d5 e4d5 c7c6":"d2d4:2,b1c3:2","d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3":"e6d5:5","d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5":"d7d6:5","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:4","e2e4 e7e5 b1c3 g8f6":"f1c4:2,d2d4:1","b2b3":"g8f6:2,e7e5:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f2f3":"e7e5:4","e2e4 c7c6 d2d4 d7d5 f2f3":"d5e4:1,d8b6:1,g7g6:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:5","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"g8f6:4","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5 d4c5":"e7e6:4","g1f3 g8f6 g2g3 d7d5":"f1g2:2,d2d4:1","d2d4 g8f6 c1g5 f6e4 h2h4":"d7d5:2,h7h6:1","c2c4":"g8f6:4,b7b6:1,c7c6:1","d2d4 d7d5 c2c4 c7c6 g1f3 g8f6":"b1c3:2","d2d4 c7c5 d4d5 e7e6":"c2c4:2,d5e6:1","g1f3 d7d5 c2c4 c7c6 e2e3":"g8f6:3","e2e4 g8f6 b1c3 d7d5 e4e5 d5d4":"e5f6:3","d2d4 g8f6 c2c4 c7c5 g1f3":"c5d4:2,g7g6:1","g1f3 c7c5":"g2g3:2,c2c4:1","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:2,d5c4:1","e2e4 c7c5 c2c3":"g8f6:2,d7d5:1","e2e4 d7d6":"d2d4:3"},2400:{"":"e2e4:322,d2d4:216,g1f3:61,c2c4:32,g2g3:16,b1c3:8,b2b3:7,f2f4:3,a2a3:2,e2e3:2,g2g4:2,h2h4:1,f2f3:1,b2b4:1","e2e4 e7e6":"d2d4:35,g1f3:4,d2d3:2,c2c4:1","e2e4 e7e6 d2d4 d7d5":"b1c3:17,e4e5:6,e4d5:5,b1d2:5,f1d3:2","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5":"g1f3:3","e2e4":"c7c5:70,e7e5:68,c7c6:47,d7d5:21,e7e6:17,g8f6:13,d7d6:9,g7g6:5,b8c6:3,f7f5:1","e2e4 c7c5 g1f3":"b8c6:22,d7d6:19,e7e6:13,g7g6:4,d7d5:1,a7a6:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:9","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"g8f6:4,b8c6:3,a7a6:2","c2c4":"g8f6:6,c7c5:2,e7e6:2,d7d5:1,c7c6:1","c2c4 g8f6 b1c3":"d7d5:1,e7e6:1,b8c6:1","d2d4":"g8f6:118,d7d5:93,c7c5:11,c7c6:10,g7g6:9,f7f5:7,d7d6:6,e7e6:6,b7b6:1,h7h5:1,e7e5:1,b8c6:1","d2d4 g8f6 g1f3":"g7g6:31,e7e6:29,d7d5:12,c7c5:7,b7b6:2,d7d6:1","d2d4 g8f6":"c2c4:52,g1f3:21,c1g5:9,c1f4:8,b1c3:5,e2e3:4,c2c3:2,g2g3:2","d2d4 g8f6 c2c4 e7e6":"b1c3:10,g1f3:8,g2g3:4,a2a3:1","e2e4 g8f6 e4e5":"f6d5:6","e2e4 g8f6 e4e5 f6d5 d2d4":"d7d6:4","e2e4 d7d6 d2d4":"g8f6:6,g7g6:1","e2e4 d7d6 d2d4 g8f6 b1c3":"g7g6:4,c7c6:1,a7a6:1","e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3":"f8g7:3","d2d4 g8f6 g1f3 d7d5":"c2c4:2,c1f4:1,c2c3:1","e2e4 e7e5 g1f3":"b8c6:41,d7d6:5,g8f6:4,d7d5:3","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:19,f8b4:1,f8c5:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:17","g1f3 d7d5":"g2g3:8,d2d4:7,b2b3:2,c2c4:2,d2d3:2,e2e3:2,e2e4:1","e2e4 e7e6 d2d4 d7d5 b1c3 h7h6":"c1e3:3","d2d4 d7d5 g1f3":"g8f6:41,e7e6:14,c7c6:5,b8c6:3,c7c5:1","d2d4 d7d5 g1f3 g8f6 c2c4":"c7c6:19,e7e6:10,d5c4:3,c7c5:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 c3d5":"f8e7:5,d7d6:5,f6d5:3","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 c3d5 f8e7 c1f4":"d7d6:5","g1f3":"d7d5:23,g8f6:23,c7c6:8,d7d6:6,c7c5:3,b8c6:2,b7b6:2,e7e6:2,g7g6:1,f7f5:1,h7h5:1","g1f3 d7d5 c2c4":"e7e6:2,g8f6:1,c7c6:1,d5d4:1","e2e4 e7e5":"g1f3:66,b1c3:2,f1c4:2,f2f4:2,d2d3:1","e2e4 e7e5 g1f3 b8c6":"f1b5:25,f1c4:21,d2d4:10,b1c3:5,c2c4:1,c2c3:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:12,b5c6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6":"e1g1:6","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6 b1c3":"f8e7:3","d2d4 g8f6 c1g5":"d7d5:1,f6e4:1,g7g6:1","d2d4 g8f6 c2c4":"e7e6:14,g7g6:10,e7e5:2,c7c5:1,b8c6:1","d2d4 d7d5":"c2c4:35,g1f3:22,c1f4:11,b1c3:4,e2e3:1,e2e4:1,g2g3:1,b2b3:1","d2d4 d7d5 c2c4 e7e6":"b1c3:21,g1f3:7,c4d5:3,e2e3:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c4d5:10,c1g5:4","e2e4 g8f6":"e4e5:41,b1c3:21,d2d3:2,g1f3:1","e2e4 g8f6 b1c3 d7d5":"e4d5:10,e4e5:8","e2e4 g8f6 b1c3 d7d5 e4d5 f6d5":"g1f3:4,f1c4:3","e2e4 g7g6 d2d4":"f8g7:3,d7d5:1","e2e4 d7d5 d2d3":"c8g4:2,d5e4:1","e2e4 g8f6 e4e5 f6d5":"d2d4:25,c2c4:9,b1c3:4,g1f3:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6":"c2c4:14,g1f3:8,e5d6:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4":"f1e2:5,c2c4:2","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4 f1e2 b8c6":"c2c4:2","d2d4 c7c5 g1f3":"c5d4:3,g8f6:1","d2d4 d7d5 g1f3 g8f6":"c2c4:4,e2e3:4,c1f4:4,c2c3:3,g2g3:2","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6":"b1c3:3","d2d4 d7d6":"e2e4:1,b1c3:1,g1f3:1","d2d4 g8f6 g1f3 g7g6":"b1c3:6,g2g3:2,c2c4:1,c1g5:1","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5":"c1f4:4","d2d4 d7d5 c1f4 g8f6":"e2e3:7,g1f3:1","d2d4 g8f6 g1f3 g7g6 c1g5":"f8g7:3,f6e4:1","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6 b1c3":"e7e6:8,d5c4:4","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"d2d3:3,e1g1:3","e2e4 e7e5 g1f3 d7d6 d2d4":"e5d4:4,b8d7:1","c2c4 g8f6":"b1c3:5,g2g3:3,g1f3:2,d2d4:1","c2c4 g8f6 g2g3 g7g6":"f1g2:3","e2e4 g8f6 d2d3":"d7d6:1,d7d5:1,f6e4:1","e2e4 d7d5":"e4d5:13,e4e5:2,d2d4:1,b1c3:1,g1f3:1","d2d4 c7c6 g1f3":"d7d5:6,d7d6:1","d2d4 c7c6 g1f3 d7d5 c2c4":"g8f6:3","d2d4 c7c6 g1f3 d7d5 c2c4 g8f6 b1c3":"g7g6:2","d2d4 d7d5 c2c4":"e7e6:18,c7c6:7,d5c4:2","d2d4 d7d5 c2c4 e7e6 g1f3":"c7c5:2,g8f6:1,a7a6:1","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5":"c4d5:3,c1g5:2,g1f3:2","e2e4 d7d5 e4d5":"d8d5:11,c7c6:5,g8f6:2","e2e4 c7c5":"g1f3:52,c2c3:7,b1c3:6,d2d4:4,c2c4:2,d2d3:2,g2g3:1","e2e4 c7c5 g1f3 d7d6":"d2d4:26,c2c3:3,f1b5:2,c2c4:1,b1c3:1,f1c4:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:22","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:22","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6":"c1g5:3,f1c4:2","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 c3d5 d7d6 f3d4":"f6d5:2","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:13","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:13","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:8,g7g6:3,b8c6:2","d2d4 d7d5 c2c4 e7e6 c4d5 e6d5":"c1f4:2","g1f3 c7c6":"f3e5:5,e2e4:3","g1f3 c7c6 f3e5 d7d6":"e5f7:5","g1f3 c7c6 f3e5 d7d6 e5f7 e8f7":"e2e4:2,e2e3:2","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5":"c1g5:10","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5 c1g5 c7c6":"e2e3:8","d2d4 g8f6 g1f3 d7d6":"b1c3:1,g2g3:1,c1g5:1","e2e4 e7e6 d2d4 d7d5 b1d2 g8f6":"e4e5:2,f1d3:2","e2e4 c7c6 g1f3":"d7d5:8","e2e4 c7c6 g1f3 d7d5 e4d5":"c6d5:3","d2d4 g8f6 g1f3 g7g6 b1c3":"d7d5:11,f8g7:5,c7c5:2","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4":"d7d6:5","d2d4 g8f6 c2c4 e7e5":"d4e5:5,g1f3:1,b1c3:1","d2d4 g8f6 c2c4 e7e5 d4e5 f6g4":"e2e4:2,c1f4:2","d2d4 c7c5":"g1f3:5,e2e3:3,d4d5:3,c2c3:1","d2d4 g8f6 g1f3 e7e6":"c1g5:3","g1f3 g8f6 g2g3":"g7g6:5,d7d5:2","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:5","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:5","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8 c2c4":"d7d6:3,c7c6:2","d2d4 g8f6 c2c4 g7g6":"b1c3:10,g1f3:4,c1f4:1,f2f3:1,g2g3:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:9","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6":"g1f3:4,f1e2:2","g2g3":"d7d5:7,g7g6:4,e7e5:3,c7c5:2,e7e6:2,b8c6:1,f7f5:1,c7c6:1,d7d6:1","g2g3 g7g6 f1g2":"f8g7:4","e2e4 c7c5 g1f3 d7d6 d2d4 g8f6":"b1c3:3","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:8,a7a6:2,f8e7:2,c7c6:1,f7f5:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3":"f8e7:2","g1f3 c7c6 c2c4":"d7d5:2,g8f6:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"e4e5:4,c1g5:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6":"c1e3:5","e2e4 c7c6 d2d4":"d7d5:36","d2d4 g8f6 g1f3 e7e6 c1g5":"d7d5:8,c7c5:4,b7b6:4,f8e7:4,h7h6:3","d2d4 g8f6 g1f3 e7e6 c1g5 h7h6 g5f6":"d8f6:3","g2g3 c7c5":"f1g2:3","d2d4 f7f5 c2c4":"g8f6:4,g7g6:1","d2d4 f7f5 c2c4 g8f6 b1c3":"g7g6:2,e7e6:2","d2d4 c7c5 g1f3 c5d4":"c2c3:4,f3d4:1","d2d4 c7c5 g1f3 c5d4 c2c3 g8f6":"c3d4:4","d2d4 d7d6 e2e4":"g8f6:2,e7e5:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:3,d5d6:2,d5d8:1","d2d4 d7d5 g1f3 e7e6 c2c4":"g8f6:8,c7c6:2,f7f5:1","e2e4 e7e5 b1c3":"b8c6:5,g8f6:2,d7d6:1,d7d5:1","e2e4 g7g6":"d2d4:8,g1f3:4,b1c3:2,d2d3:1","e2e4 g7g6 d2d4 f8g7":"b1c3:4,c1e3:2,c2c3:1,g1f3:1","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7":"g2g3:4","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:11,c6c5:5","g1f3 g8f6":"g2g3:10,d2d4:4,c2c4:3,e2e3:1","g1f3 g8f6 g2g3 g7g6":"f1g2:5,b2b3:1","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:5","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8":"c2c4:2,d2d4:2","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:5,e7e5:5,e7e6:3,g8f6:1","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4":"c5d4:5","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4 c5d4 f3d4":"f8g7:5","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4 c5d4 f3d4 f8g7 c1e3":"g8f6:5","d2d4 d7d5 g1f3 g8f6 c2c4 d5c4 b1c3":"a7a6:2","e2e4 c7c6 g1f3 d7d5 b1c3":"d5e4:4,g8f6:1","e2e4 c7c6 g1f3 d7d5 b1c3 d5e4 c3e4":"g8f6:4","g2g3 g7g6":"f1g2:3","g2g3 g7g6 f1g2 f8g7":"g2b7:1,g1f3:1,c2c3:1","g1f3 g8f6 c2c4":"g7g6:5,c7c6:2,e7e6:2,d7d5:1","e2e4 c7c5 g1f3 b8c6":"c2c3:3,f1b5:2,d2d4:1","e2e4 g8f6 b1c3":"d7d5:2,e7e5:1","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4":"f8g7:10","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4 f8g7 e2e3":"e8g8:7","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4 f8g7 e2e3 e8g8 f1e2":"c7c5:6","d2d4 d7d6 g1f3":"b8d7:2,c7c6:1","e2e4 d7d6":"d2d4:3","e2e4 d7d6 d2d4 g8f6":"b1c3:3","e2e4 c7c6":"d2d4:15,g1f3:5,b1c3:5,f1c4:1,d2d3:1","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5":"c1e3:2","d2d4 e7e6":"c1f4:4,g1f3:4,c2c4:4,e2e4:2","e2e4 c7c6 d2d4 d7d5":"b1c3:6,e4e5:3,e4d5:3,f2f3:1,b1d2:1","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4":"g8f6:4","d2d4 g8f6 c2c4 e7e6 g2g3 d7d5":"f1g2:2","e2e4 c7c5 g1f3 g7g6 d2d4":"c5d4:3","e2e4 g8f6 b1c3 d7d5 e4e5 d5d4":"e5f6:8","e2e4 g8f6 b1c3 d7d5 e4e5 d5d4 e5f6 d4c3":"f6g7:6","e2e4 g8f6 b1c3 d7d5 e4e5 d5d4 e5f6 d4c3 f6g7 c3d2":"d1d2:4,c1d2:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6":"c1g5:2,f1e2:2","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"h7h5:7","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4 h7h5 c1g5":"d8b6:5,d8c7:2","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6 b1c3 e7e6 c1g5":"b8d7:4","e2e4 g8f6 e4e5 f6d5 c2c4 d5b6":"d2d4:6,c4c5:2","e2e4 g8f6 e4e5 f6d5 c2c4 d5b6 d2d4 d7d6":"e5d6:3,f2f4:2","g2g3 d7d5":"f1g2:3,g1f3:2,c2c4:1","g2g3 d7d5 f1g2 g8f6":"d2d4:2,g1f3:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:6,e1g1:4,c2c3:4,d2d4:2","e2e4 c7c5 g1f3 b8c6 b1c3 e7e5 f1c4":"d7d6:4","e2e4 c7c6 d2d4 d7d5 f2f3":"d5e4:2,d8b6:1","g1f3 c7c6 g2g3":"d7d5:3","g1f3 c7c6 g2g3 d7d5 f1g2":"g8f6:2,c8g4:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"g8f6:2","d2d4 g8f6 g1f3 e7e6 c1g5 d7d5 c2c4":"f8b4:3,f8e7:2","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:9","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3":"d7d6:3","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:5,d7d5:2","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:4","g1f3 d7d5 g2g3":"g8f6:7,b7b6:1,f7f5:1,c8g4:1","d2d4 g8f6 g1f3 g7g6 g2g3":"f8g7:4","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7 f1g2":"e8g8:3","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6 g2g3":"f8e7:2","e2e4 c7c6 b1c3 d7d5":"g1f3:2,d2d4:2","d2d4 g8f6 g1f3 g7g6 c2c4":"f8g7:2,d7d6:1","e2e4 c7c5 b1c3":"b8c6:3,g7g6:1,d7d6:1","e2e4 e7e5 b1c3 b8c6 g1f3":"d7d5:2,g8f6:2","e2e4 c7c5 d2d4 c5d4":"c2c3:2,g1f3:1,d1d4:1","g1f3 d7d5 d2d3":"g8f6:2,c7c5:1","d2d4 g8f6 b1c3":"d7d5:3","d2d4 g8f6 b1c3 d7d5 c1f4":"c7c5:1,a7a6:1,c7c6:1","d2d4 g8f6 g1f3 e7e6 c2c4":"d7d5:2,f8b4:1,b7b6:1","e2e4 e7e6 g1f3 d7d5":"e4e5:2,e4d5:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:3","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"g8f6:3","d2d4 g8f6 c1f4 d7d5":"e2e3:3","d2d4 g8f6 c1f4 d7d5 e2e3 c7c5":"c2c3:2","d2d4 d7d5 g1f3 e7e6 c2c4 g8f6 c1g5":"f8e7:3","a2a3":"d7d5:5,e7e5:2","d2d4 g8f6 b1c3 d7d5":"c1f4:4,c1g5:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:1,a7a6:1,b7b6:1,f8b4:1","e2e4 c7c5 g1f3 d7d6 f1b5":"c8d7:3,b8d7:1","e2e4 c7c5 g1f3 d7d6 f1b5 c8d7 b5d7":"d8d7:2","g1f3 d7d5 d2d4 g8f6":"c2c4:3,c1f4:1,c1g5:1,b1c3:1,e2e3:1","g1f3 d7d5 g2g3 g8f6 f1g2":"e7e5:3,c7c5:1,c8f5:1,c7c6:1,e7e6:1","g1f3 d7d5 d2d4":"g8f6:1,c7c5:1,b8c6:1","a2a3 d7d5 g1f3":"g8f6:3,b8d7:1,c7c5:1","a2a3 d7d5 g1f3 g8f6 e2e3":"c8f5:2,a7a6:1","b1c3":"c7c6:1,e7e6:1,d7d6:1","e2e4 c7c6 g1f3 d7d5":"e4d5:2,b1c3:1,d2d3:1","d2d4 g8f6 c1g5 g7g6":"g5f6:3","e2e4 c7c5 g1f3 e7e6":"d2d4:3,d2d3:1,c2c3:1,c2c4:1","d2d4 c7c5 d4d5":"e7e6:2,d7d6:1,e7e5:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:6,c2c3:2,f1c4:2","b2b3":"d7d5:2,g7g6:1,b7b6:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"d2d4:2","e2e4 c7c5 g1f3 g7g6":"d2d4:3,b1c3:1","e2e4 c7c5 g1f3 g7g6 d2d4 c5d4":"f3d4:2","d2d4 g8f6 c2c4 c7c5":"d4d5:2,e2e3:1","e2e4 e7e6 d2d4":"d7d5:13,c7c5:1","e2e4 e7e6 d2d4 d7d5 b1c3":"g8f6:4,f8b4:3,d5e4:2","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6 c4d5":"c6d5:3","e2e4 c7c6 d2d4 d7d5 b1d2":"d5e4:4","e2e4 c7c6 d2d4 d7d5 b1d2 d5e4 d2e4":"g8f6:4","g1f3 d7d5 g2g3 g8f6 f1g2 e7e5 e1g1":"e5e4:2","e2e4 d7d5 e4d5 d8d5 g1f3":"g8f6:2,d5d8:2,b8c6:1","e2e4 c7c5 g1f3 b8c6 f1b5":"g7g6:3,a7a6:1","e2e4 c7c5 g1f3 b8c6 f1b5 g7g6 e1g1":"f8g7:3","e2e4 d7d5 e4d5 c7c6":"b1c3:2,g1f3:2,d5c6:1,d2d4:1","e2e4 c7c5 g1f3 b8c6 c2c3 e7e5":"d2d4:2","e2e4 c7c5 b1c3 b8c6":"f2f4:3,g1e2:1,g2g3:1","e2e4 c7c5 b1c3 b8c6 f2f4 g7g6":"g1f3:3","c2c4 e7e6":"b1c3:3,d2d4:2,g2g3:1,d1a4:1,e2e4:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:4,g8f6:3,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 d2d3":"d7d6:3","d2d4 g8f6 g1f3 c7c5 d4d5":"e7e6:2,b7b5:1,d7d6:1","d2d4 g7g6 e2e4":"f8g7:4","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4 h7h5 c1g5 d8b6 f1d3":"f5d3:4","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4":"e4e5:2","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6":"f2f4:7,e5d6:6","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6 f2f4 c8f5":"b1c3:3,g1f3:2","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"b1c3:2,g2g3:2","d2d4 g8f6 g1f3 e7e6 c1g5 c7c5 g5f6":"d8f6:4","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3 g8f6":"b1c3:4","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:5","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5 g1f3":"c8g4:3","e2e4 g8f6 b1c3 d7d6":"d2d4:2,f1c4:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:3","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:8","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:3","e2e4 g8f6 e4e5 f6d5 b1c3 d5c3":"b2c3:4","g1f3 g8f6 c2c4 g7g6 b1c3":"f8g7:3","g1f3 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:2","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3":"g8f6:3,b8c6:2","d2d4 d7d5 b1c3 g8f6":"c1g5:2,c1f4:1","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"b1c3:3,g2g3:2","g1f3 g8f6 g2g3 d7d5":"f1g2:2,c2c4:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6":"d4c6:4","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:9,c7c6:1,g7g6:1","d2d4 g8f6 g1f3 d7d5 c2c4 e7e6 c1g5":"f8e7:4,c7c6:2","e2e4 d7d5 e4d5 d8d5":"b1c3:4","g1f3 g7g6":"c2c4:1,d2d3:1,e2e3:1,c2c3:1","d2d4 d7d5 g1f3 g8f6 c1f4":"e7e6:2,c7c5:1","d2d4 g8f6 g1f3 e7e6 c1g5 b7b6 e2e4":"c8b7:2","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5":"e6d5:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6 e5d6 c7d6":"b1c3:5","d2d4 e7e6 c2c4 b7b6":"b1c3:2,g1f3:1","e2e4 e7e5 g1f3 g8f6 b1c3":"f8b4:3","e2e4 e7e5 g1f3 g8f6 b1c3 f8b4 f3e5":"e8g8:2","c2c4 e7e5":"b1c3:4,g2g3:1","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:3","g2g3 e7e5 f1g2":"b8c6:2,d7d5:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5":"c7c5:2","d2d4 d7d5 c1f4 g8f6 e2e3 e7e6":"g1f3:4","d2d4 d7d5 g1f3 g8f6 c1f4 c7c5":"e2e3:2","d2d4 g8f6 g1f3 c7c5 e2e3":"g7g6:2,d7d5:1","e2e4 e7e6 d2d4 d7d5 b1d2":"c7c5:2,g8f6:1","b2b3 g8f6":"c1b2:3","d2d4 d7d5 c2c4 c7c6 g1f3":"g8f6:4,e7e6:1","d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 e2e3":"g7g6:2","e2e4 c7c5 g1f3 e7e6 c2c3":"d7d5:2,g8f6:1","e2e4 c7c5 g1f3 b8c6 b1c3 e7e6 d2d4":"c5d4:3","e2e4 g7g6 g1f3 f8g7":"d2d4:3,b1c3:1","e2e4 c7c5 c2c3 g8f6":"e4e5:4","e2e4 c7c5 c2c3 g8f6 e4e5 f6d5":"g1f3:4","g2g3 d7d5 f1g2":"g8f6:4,c7c5:1,e7e5:1,c7c6:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:5","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6":"g1f3:5","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:3","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g8f6:3","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:5,d7d5:2,d7d6:1","g1f3 d7d6":"d2d4:2,g2g3:1","g1f3 d7d5 d2d4 g8f6 c2c4 e7e6":"b1c3:2","e2e4 g8f6 e4e5 f6d5 g1f3 d7d6":"d2d4:3","d2d4 g8f6 g1f3 e7e6 c1g5 f8e7 g5f6":"e7f6:3","g1f3 g8f6 d2d4 g7g6":"c2c4:2,g2g3:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:2"},2500:{"":"e2e4:383,d2d4:227,g1f3:76,b2b3:29,c2c4:27,g2g3:26,e2e3:12,b1c3:11,a2a3:8,c2c3:8,d2d3:7,b2b4:4,f2f4:1","g2g3 h7h5":"f1g2:5,h2h3:1","g2g3 h7h5 f1g2 h5h4":"g3h4:4,g1f3:1","e2e4":"c7c5:78,e7e5:57,e7e6:37,c7c6:23,d7d5:16,g7g6:15,g8f6:14,d7d6:7,b8c6:4,b7b6:1,h7h5:1","e2e4 g7g6 g1f3":"f8g7:3","e2e4 g7g6 g1f3 f8g7 d2d4":"c7c5:3","e2e4 g7g6 g1f3 f8g7 d2d4 c7c5 b1c3":"b8c6:2","d2d4 d7d5":"c2c4:44,g1f3:21,c1f4:21,b1c3:5,c1g5:3,e2e3:3,e2e4:1,c2c3:1","d2d4 d7d5 c2c4 e7e6":"b1c3:18,g1f3:11,c4d5:5","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c4d5:9,c1g5:4,g1f3:2","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5":"c1g5:7","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5 c1g5 f8e7":"e2e3:5","d2d4 e7e6":"c2c4:6,c1f4:5,g1f3:4,c1g5:1,e2e4:1","g2g3":"d7d5:8,g7g6:5,g8f6:4,d7d6:4,e7e6:4,h7h5:2,e7e5:1,c7c6:1","g2g3 g7g6 f1g2":"f8g7:5","g2g3 g7g6 f1g2 f8g7 g2b7":"d7d6:1,c8b7:1,c7c5:1","d2d4 d7d5 g1f3 g8f6":"c2c4:5,c1f4:3,e2e3:1,c2c3:1,g2g3:1","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6":"b1c3:2,g2g3:2","g1f3 d7d6":"g2g3:2,d2d4:2,e2e3:1","g1f3 d7d5":"d2d4:7,c2c4:4,g2g3:3,e2e3:2,d2d3:1,b2b3:1","e2e4 e7e5":"g1f3:62,b1c3:7,d2d4:4,f1c4:4,g2g3:1,g1e2:1","e2e4 e7e5 g1f3 b8c6":"f1c4:16,f1b5:14,d2d4:12,b1c3:5,c2c3:2","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"d2d3:3,e1g1:2","e2e4 c7c6":"d2d4:16,b1c3:8,g1f3:3,d2d3:2,c2c4:1,e4e5:1,f1e2:1","e2e4 c7c6 d2d4 d7d5":"b1c3:5,e4e5:3,f2f3:3,b1d2:2,e4d5:1","e2e4 c7c5":"g1f3:66,b1c3:15,c2c3:5,d2d4:3,h2h4:1,d1h5:1,c2c4:1,d2d3:1","e2e4 c7c5 g1f3 b8c6":"d2d4:15,f1b5:7,b1c3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:14","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g7g6":"b1c3:3,d4c6:2","d2d4":"g8f6:113,d7d5:105,e7e6:26,c7c5:23,g7g6:22,d7d6:18,c7c6:16,b8c6:8,e7e5:7,f7f5:7,b7b5:1,h7h5:1,b7b6:1","d2d4 d7d5 g1f3":"g8f6:50,e7e6:13,c7c6:9,c7c5:4,c8f5:1,c8g4:1","d2d4 d7d5 g1f3 g8f6 c2c4":"c7c6:16,e7e6:11,d5c4:3,g7g6:3,c8g4:1","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6 b1c3":"d5c4:6,e7e6:4,a7a6:3","d2d4 d7d5 g1f3 c7c6 c2c4":"g8f6:8,d5c4:1","d2d4 d7d5 g1f3 c7c6 c2c4 g8f6 b1c3":"c8g4:2,a7a6:2","g1f3":"g8f6:38,d7d5:31,c7c5:7,c7c6:6,e7e6:4,g7g6:4,b7b6:2,e7e5:2,g7g5:2,d7d6:1,b8c6:1","g1f3 d7d5 e2e3":"g8f6:6,e7e5:1","d2d4 g8f6 c2c4":"e7e6:11,g7g6:9,c7c5:3,e7e5:3,c7c6:1","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:3","e2e4 g7g6 d2d4":"f8g7:8","e2e4 g7g6 d2d4 f8g7 b1c3":"e7e6:3,c7c5:1,c7c6:1","a2a3":"d7d5:6,b7b6:1,c7c5:1","d2d4 d7d5 g1f3 e7e6 c2c4":"g8f6:3,a7a6:2,f8e7:1","e2e4 e7e5 g1f3":"b8c6:34,g8f6:6,d7d6:1,d7d5:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:9,g8f6:4,d7d6:2,f8c5:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1":"d7d6:2","d2d4 g8f6 g1f3":"e7e6:25,g7g6:22,d7d5:9,c7c5:6,b7b6:4,d7d6:4,h7h5:1","d2d4 g8f6 g1f3 e7e6 c2c4":"d7d5:5,b7b6:4,f8b4:3,c7c5:2","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:4,g8f6:3,a7a6:1,f8d6:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3":"g8f6:3","g1f3 g8f6":"g2g3:11,c2c4:7,d2d4:6,e2e3:3,b2b3:1","d2d4 e7e6 g1f3":"d7d5:9,f8e7:6,c7c5:3,f7f5:1,b7b6:1,g8f6:1","e2e4 c7c5 g1f3":"d7d6:28,b8c6:18,e7e6:9,g7g6:3,a7a6:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:10","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:9","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:4,b8c6:2,g7g6:2","e2e4 c7c5 g1f3 d7d6 f1b5":"b8d7:4,c8d7:2,b8c6:2","g1f3 c7c6":"g2g3:2,e2e4:1,c2c4:1,b2b3:1","d2d4 d7d5 g1f3 e7e6":"c2c4:3,c1g5:1,c2c3:1,g2g3:1","e2e4 e7e5 d2d4 e5d4":"c2c3:3","e2e4 e7e5 d2d4 e5d4 c2c3 d4c3":"b1c3:3","e2e4 e7e6 d2d4":"d7d5:21,c7c5:2,a7a6:1","e2e4 e7e6 d2d4 d7d5 b1c3":"g8f6:4,f8b4:3,d5e4:1","d2d4 g8f6":"c2c4:27,g1f3:14,c1f4:7,b1c3:3,c2c3:1,c1g5:1,e2e3:1","d2d4 g8f6 g1f3 d7d5":"c2c4:2,g2g3:2,c1f4:1","d2d4 c7c5":"g1f3:4,d4d5:4,c2c3:2,c2c4:2,b1c3:1","d2d4 c7c5 g1f3 c5d4":"d1d4:2,f3d4:2","g1f3 d7d5 c2c4":"e7e6:3,d5d4:2,c7c6:1","g1f3 d7d5 c2c4 e7e6 g2g3":"g8f6:3","d2d4 b8c6":"g1f3:4,b1c3:1","d2d4 d7d5 c1f4":"c7c5:3,g8f6:2","d2d4 d7d5 c1f4 c7c5 e2e3":"b8c6:2,c5d4:1","d2d4 d7d5 c1f4 g7g6":"e2e3:7,g1f3:3","d2d4 d7d5 c1f4 g7g6 e2e3 f8g7":"g1f3:4,h2h3:3","d2d4 c7c5 g1f3":"c5d4:13","d2d4 c7c5 g1f3 c5d4 d1d4":"b8c6:10,g8f6:2","d2d4 c7c5 g1f3 c5d4 d1d4 b8c6 d4h4":"g7g6:3,g8f6:3,e7e6:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:4,c2c3:2","d2d4 g7g6 g1f3":"f8g7:11,c7c6:1,f8h6:1,c7c5:1","d2d4 g7g6 g1f3 f8g7 b1c3":"d7d6:4,c7c5:3,h7h6:1","b2b3 e7e5":"c1b2:17","b2b3 e7e5 c1b2 b8c6":"e2e3:10,g1f3:2,f2f4:1,b2e5:1,g2g3:1,c2c4:1","b2b3 e7e5 c1b2 b8c6 e2e3 a7a6":"d2d4:2,g1f3:2,f1c4:2","d2d4 d7d5 g1f3 c7c6":"c2c4:1,c1g5:1,c1f4:1","e2e4 c7c5 c2c3 d7d5":"e4d5:5","e2e4 c7c5 c2c3 d7d5 e4d5 d8d5":"d2d4:4","e2e4 g7g6":"d2d4:43,b1c3:17,g1f3:14,g2g3:1,f1c4:1,g1e2:1,d2d3:1","e2e4 g7g6 b1c3 f8g7":"d2d4:11,g1f3:3,f2f4:2","e2e4 g7g6 b1c3 f8g7 d2d4 c7c5":"g1f3:4,c1e3:3,d4c5:2","e2e4 c7c5 b1c3 b8c6":"f1b5:3,f2f4:3,g2g3:1,f1c4:1,d2d3:1","e2e4 c7c5 g1f3 e7e6":"d2d4:7,c2c3:3","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:7","e2e4 b8c6":"d2d4:3,g1f3:2,e4e5:1,b1c3:1","g1f3 g8f6 c2c4":"g7g6:4,e7e6:3,b7b6:2,c7c5:2","d2d4 g7g6 e2e4":"f8g7:4,d7d6:1","d2d4 g7g6 e2e4 f8g7 b1c3":"d7d6:3,c7c6:1","e2e4 e7e6 g1f3":"d7d5:4,c7c5:1","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:3","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"g8f6:3","g1f3 d7d5 e2e3 g8f6 c2c4":"e7e6:2,c7c6:2","d2d4 d7d5 g1f3 c7c5 c1f4":"b8c6:1,g8f6:1,c5d4:1","d2d4 d7d5 c1f4 g8f6":"e2e3:4","d2d4 d7d5 g1f3 g8f6 c2c3":"c7c5:1,e7e6:1,h7h6:1,c7c6:1","e2e4 e7e6":"d2d4:23,g1f3:7,d2d3:3,b1c3:2,c2c4:1,g2g3:1","e2e4 e7e6 d2d4 d7d5":"b1d2:8,e4e5:5,b1c3:4,e4d5:2,f1d3:1","d2d4 e7e5 g1f3":"e5e4:3,e5d4:2","e2e4 b7b6":"d2d4:2,b1c3:1","d2d4 g8f6 c2c4 e7e6":"b1c3:8,g1f3:6,g2g3:1","d2d3":"d7d5:2,e7e5:1","c2c4":"e7e5:3,e7e6:2,g7g6:2,g8f6:1,c7c6:1","d2d4 d7d5 g1f3 g8f6 c1f4":"c7c5:4,e7e6:1","d2d4 d7d5 g1f3 g8f6 c1f4 c7c5 e2e3":"b8c6:4","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:4","b2b4 c7c6":"c1b2:2,e2e3:1","e2e4 g7g6 d2d4 f8g7":"b1c3:23,g1f3:7,c2c3:3,c1e3:3,f2f4:2,h2h4:1","e2e4 c7c5 g1f3 d7d6 b1c3":"g8f6:3,g7g6:1","g1f3 g8f6 g2g3 g7g6":"f1g2:4","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:4","e2e4 c7c6 d2d4 d7d5 b1c3 a7a6":"g1f3:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:3","g1f3 g8f6 c2c4 g7g6 b1c3":"f8g7:2,d7d5:1","e2e4 e7e6 g1f3 d7d5":"e4d5:4,b1c3:3","e2e4 c7c5 b1c3 b8c6 f2f4 g7g6":"g1f3:3","d2d4 c7c5 c2c3":"c5d4:5","d2d4 c7c6":"g1f3:5,b1c3:4,c1f4:1,c2c4:1","d2d4 c7c6 g1f3 d7d5":"c1f4:1,e2e3:1,c1g5:1,c2c3:1","d2d4 c7c6 g1f3":"d7d5:7,g8f6:1,g7g6:1","g1f3 g8f6 g2g3":"g7g6:6,b7b6:3,d7d5:3,b7b5:2,e7e6:2,d7d6:1","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:6","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:6","e2e4 e7e5 g1f3 g8f6":"f3e5:8,b1c3:1,f1c4:1,d2d4:1","e2e4 e7e5 g1f3 g8f6 f3e5 d7d6":"e5f3:6","e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4":"d2d3:2,d2d4:2","d2d4 g7g6":"c2c4:7,e2e4:2,h2h4:2,g1f3:2,c1f4:1,c1g5:1,b1c3:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5":"c7c5:2","g1f3 g8f6 d2d4":"g7g6:2,e7e6:2","d2d4 g8f6 g1f3 g7g6":"b1c3:3,g2g3:1","d2d4 b8c6 g1f3":"d7d5:4,d7d6:1","e2e4 d7d6 d2d4":"e7e5:1,e7e6:1,g8f6:1,g7g6:1","e2e4 g7g6 g1f3 f8g7":"d2d4:8,b1c3:5,g2g3:1","e2e4 g7g6 g1f3 f8g7 d2d4 c7c5":"c2c3:3","e2e4 e7e5 b1c3 g8f6":"f2f4:2,g2g3:1,g1f3:1","b2b3":"g7g6:4,c7c5:4,e7e6:3,d7d5:3,g8f6:2,d7d6:1,c7c6:1,b8c6:1","b2b3 g7g6 c1b2":"g8f6:4","e2e4 e7e5 d2d3":"b8c6:3","g1f3 d7d5 d2d4 g8f6":"c2c4:3,c1f4:1,c2c3:1","g1f3 d7d5 d2d4 g8f6 c2c4 e7e6":"g2g3:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:6,f1c4:4,c2c3:2","d2d4 g8f6 c1g5":"f6e4:3,g7g6:2,e7e6:2,d7d5:2,c7c5:1","d2d4 c7c5 d4d5":"g8f6:2,e7e5:1,d7d6:1,e7e6:1","d2d4 d7d5 c1f4 c7c5":"e2e3:4","d2d4 d7d5 c1f4 c7c5 e2e3 b8c6":"g1f3:2","e2e4 d7d5":"e4d5:13,d2d3:3,d2d4:2,b1c3:2,e4e5:1","e2e4 d7d5 e4d5 g8f6":"b1c3:3,d2d4:1","d2d4 g8f6 g1f3 e7e6":"c1g5:2,c2c4:1","f2f4":"c7c5:2,d7d5:1,e7e6:1","d2d4 d7d5 c2c4":"e7e6:8,c7c6:6,d5c4:2,c8f5:1,b8c6:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:2,c7c6:2,a7a6:1","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5":"c1e3:8,d4c5:4,d4d5:3,g1f3:3","g1f3 d7d5 g2g3":"g8f6:5,c7c6:4,c7c5:2,e7e6:1","g1f3 d7d5 g2g3 g8f6 f1g2":"e7e6:2,e7e5:2,c8g4:1","e2e4 c7c5 g1f3 d7d6":"d2d4:18,f1b5:9,b1c3:2,f1e2:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:15","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:13","d2d4 e7e6 c2c4 b7b6":"b1c3:4","d2d4 e7e6 c2c4 b7b6 b1c3 c8b7":"e2e4:2","d2d4 d7d5 g1f3 e7e6 c2c4 g8f6 b1c3":"f8e7:2","e2e4 g8f6":"e4e5:15,b1c3:4,d2d3:1","e2e4 g8f6 e4e5 f6d5":"d2d4:10,c2c4:4,g2g3:1","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6":"c2c4:5,g1f3:3","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6":"f2f3:4,c1e3:3","e2e4 e7e5 f1c4 g8f6":"d2d3:3,d2d4:1","g1f3 c7c6 g2g3":"d7d5:3,d7d6:1","g1f3 c7c6 g2g3 d7d5 f1g2":"g8f6:3","d2d4 g8f6 c1g5 f6e4 g5f4":"e7e5:1,e7e6:1,d7d5:1","e2e4 c7c5 g1f3 d7d6 c2c3":"g8f6:4,b8c6:1,g7g6:1","e2e4 c7c5 d2d4 c5d4":"c2c3:3","b2b3 e7e6 c1b2":"d7d5:3","d2d4 e7e5":"d4e5:2,g1f3:1,d4d5:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:5","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6":"g1f3:5","c2c4 e7e5":"g2g3:5,b1c3:2","g1f3 g8f6 e2e3":"g7g6:3,e7e6:1","g2g3 g8f6 f1g2":"g7g6:3,e7e6:1","e2e4 d7d6":"d2d4:5,b1c3:1,e4e5:1","d2d4 g7g6 c2c4 f8g7":"b1c3:5,e2e3:1","b2b3 g7g6":"c1b2:3","b2b3 g7g6 c1b2 g8f6":"d2d4:1,g1f3:1,e2e3:1","g1f3 e7e6 g2g3":"d7d5:2,f8e7:1","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:3,c7c6:1,d5c4:1","g2g3 g7g6":"f1g2:8","g2g3 g7g6 f1g2 f8g7":"g1f3:5,g2b7:2","g1f3 d7d5 c2c4 e7e6":"g2g3:4","g1f3 d7d5 c2c4 e7e6 g2g3 g8f6":"f1g2:4","e2e4 e7e6 d2d4 d7d5 b1d2 d5e4":"d2e4:3","e2e4 g7g6 d2d4 f8g7 g1f3 c7c5":"c2c3:4","e2e4 g8f6 e4e5":"f6d5:6,b8c6:1,f6g4:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:2,d7d6:2","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6 b1c3":"c7c6:4,f8e7:2","e2e4 c7c5 g1f3 b8c6 f1b5 g7g6":"e1g1:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6":"d4c6:4","d2d3 d7d5":"g1f3:2,b1d2:1","e2e4 b8c6 d2d4 d7d5":"e4e5:3","e2e4 b8c6 d2d4 d7d5 e4e5 c8f5":"c2c3:2","d2d4 c7c6 g1f3 d7d5 c1f4":"g8f6:3,c8d7:1","d2d4 c7c6 g1f3 d7d5 c1f4 g8f6 e2e3":"c8f5:2","g1f3 g7g6":"d2d4:5,g2g3:2,c2c4:1","g1f3 g7g6 d2d4 f8g7":"c1f4:2,e2e4:1,g2g3:1,c2c4:1","d2d4 g8f6 g1f3 c7c5 b1c3":"c5d4:4,d7d5:1","d2d4 g8f6 g1f3 c7c5 b1c3 c5d4 d1d4":"b8c6:3","c2c3 c7c6":"d2d3:3,d2d4:3","c2c3 c7c6 d2d3 d7d5":"g2g3:1,b1d2:1,c1g5:1","g1f3 g8f6 c2c4 e7e6":"g2g3:3,b1c3:1,b2b3:1","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:2,e7e6:1","e2e4 c7c6 d2d4":"d7d5:13,d7d6:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:6,c6c5:2","c2c4 e7e6":"g1f3:4,g2g3:4,b1c3:2,e2e4:1","c2c4 e7e6 g1f3 d7d5":"g2g3:2,c4d5:1,e2e3:1","e2e4 c7c5 g1f3 e7e6 c2c3":"d7d5:2,g8f6:1","g2g3 d7d6 f1g2":"g8f6:2,e7e5:2","d2d4 d7d5 g1f3 g8f6 g2g3":"g7g6:2,c7c6:1,c7c5:1,e7e6:1","d2d4 d7d6 g1f3":"g8f6:7,c7c6:3,b8d7:2,g7g6:1,f7f5:1","e2e4 e7e5 b1c3 b8c6":"g2g3:2,f2f4:1","e2e4 h7h5":"b1c3:1,d2d4:1,h2h4:1","d2d4 g8f6 g1f3 g7g6 c1g5":"f8g7:3,c7c6:1","d2d4 g8f6 g1f3 g7g6 b1c3":"f8g7:11,d7d5:6","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4":"d7d6:9,e8g8:2","e2e4 d7d5 e4d5 c7c6":"d5c6:5,b1c3:1","d2d4 g8f6 g1f3 b7b6 g2g3":"c8b7:3","d2d4 g8f6 g1f3 b7b6 g2g3 c8b7 f1g2":"g7g6:3","d2d4 g7g6 c2c4 f8g7 b1c3 c7c5":"d4d5:2","d2d4 g8f6 g1f3 d7d6 b1c3":"g7g6:3,b8d7:1","d2d4 g8f6 g1f3 d7d6 b1c3 g7g6 e2e4":"f8g7:3","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4":"f8g7:6","a2a3 d7d5 g1f3":"c8f5:2,g8f6:2,c7c5:1","e2e4 c7c5 g1f3 d7d6 f1b5 c8d7":"b5d7:6","e2e4 c7c5 g1f3 d7d6 b1c3 g8f6 d2d4":"c5d4:3","g1f3 g7g6 g2g3":"f8g7:3","g1f3 g7g6 g2g3 f8g7 f1g2":"d7d6:2,g8f6:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 e7e5":"d4b5:4","d2d4 g8f6 c2c4 g7g6 b1c3":"d7d5:4,f8g7:3","d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5":"f6d5:3","d2d4 c7c5 c2c3 c5d4 g1f3":"d4c3:3,g8f6:1","d2d4 g7g6 c2c3":"f8g7:3","d2d4 g7g6 c2c3 f8g7 g1f3":"c7c5:2,d7d6:1","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:8","e2e4 e7e6 d2d4 d7d5 b1d2":"c7c5:2,b8c6:2,g8f6:2,f8e7:1,h7h6:1","e2e4 e7e6 d2d3":"d7d5:3","d2d4 c7c6 b1c3 d7d5":"c1f4:3","c2c4 g7g6":"g2g3:3,g1f3:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:7","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:3","e2e4 d7d5 b1c3":"d5e4:3,d5d4:2","e2e4 d7d5 b1c3 d5e4 c3e4":"e7e6:2,c7c5:1","g2g3 d7d5":"f1g2:5","d2d4 e7e6 g1f3 f8e7 c1f4":"d7d5:2,d7d6:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:4,b7b6:1,f8b4:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5":"f6d7:4","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4 d7d6 f1c4":"e8g8:7","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4 d7d6 f1c4 e8g8 d1e2":"b8c6:3","d2d4 c7c6 c2c3":"d7d5:3,d7d6:2","d2d4 c7c6 c2c3 d7d5 g1f3":"g8f6:2,e7e5:1","d2d4 d7d6":"c1f4:2,e2e3:1,e2e4:1","e2e4 d7d5 e4d5":"g8f6:4,d8d5:3,e7e6:2,c7c6:1","d2d4 d7d5 c2c4 c7c6 g1f3":"g8f6:4,e7e6:1","g2g3 d7d5 f1g2":"g8f6:4,c7c6:3,c8h3:1","e2e4 g8f6 b1c3":"e7e5:3,d7d5:2,b8c6:1","d2d4 d7d5 b1c3 g7g6":"g1f3:2,e2e3:1","d2d4 d7d6 g1f3 c7c6 b1c3":"h7h6:2,b8d7:1","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5":"c4d5:3","g1f3 d7d5 g2g3 c7c6 f1g2":"c8g4:3,c8f5:1","g1f3 d7d5 g2g3 c7c6 f1g2 c8g4 e1g1":"b8d7:2","g1f3 b8c6":"e2e4:1,d2d3:1,g2g3:1,e2e3:1","d2d4 d7d5 c2c4 e7e6 c4d5 e6d5":"b1c3:3","d2d4 d7d5 g1f3 e7e6 c1f4":"g8f6:3,c7c5:1","d2d4 d7d6 g1f3 g8f6 b1c3":"g7g6:4,b8d7:1","d2d4 d7d6 g1f3 g8f6 b1c3 g7g6 e2e4":"f8g7:3","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:7","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g7g6:3,g8f6:3","d2d4 g8f6 g1f3 e7e6 c1g5":"f8e7:3,d7d5:1,c7c5:1,h7h6:1,b7b6:1","d2d4 g8f6 g1f3 e7e6 c1g5 f8e7 b1d2":"d7d5:2","e2e4 c7c5 d2d4":"c5d4:4","e2e4 c7c5 d2d4 c5d4 c2c3":"g8f6:2,d4c3:2","e2e4 c7c5 b1c3 e7e6":"f2f4:2,g2g3:1","e2e4 e7e5 b1c3":"b8c6:6","e2e4 e7e5 b1c3 b8c6 f1c4":"g8f6:3,f8c5:1","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:3","e2e4 e7e6 b1c3":"d7d5:3","g1f3 d7d5 d2d3":"g8f6:2,c7c5:1","g2g3 e7e6 f1g2":"d7d5:3,g8f6:1","e2e4 c7c5 g1f3 b8c6 f1b5":"g7g6:3,d7d6:1,e7e5:1,e7e6:1","e2e4 e7e5 g1f3 g8f6 f3e5":"d7d6:4","e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3":"f6e4:4","g1f3 c7c5":"g2g3:3,e2e4:1,c2c4:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"f1c4:3,d2d4:2","g1f3 g8f6 g2g3 e7e6":"f1g2:4,b2b3:1","g1f3 g8f6 g2g3 e7e6 f1g2 d7d5":"e1g1:3","d2d4 e7e6 g1f3 d7d5 c1f4":"g8f6:4,f7f5:1","e2e4 e7e6 d2d3 d7d5":"b1d2:3","e2e4 c7c5 c2c3":"e7e5:2,d7d5:1,g8f6:1","g1f3 c7c5 c2c4":"b8c6:2,g7g6:1","b1c3 g7g6":"d2d4:1,e2e4:1,h2h4:1","d2d4 d7d5 c1f4 g7g6 g1f3 f8g7":"e2e3:3","g1f3 g8f6 d2d4 g7g6":"g2g3:2,c2c4:1","g1f3 g8f6 g2g3 b7b6 f1g2":"c8b7:3","e2e4 g7g6 d2d4 c7c6":"b1c3:3","b1c3 c7c6":"c3d5:1,g1f3:1,d2d4:1","e2e4 c7c6 b1c3 d7d5":"d2d3:4,g1f3:1,d2d4:1","e2e4 c7c6 b1c3 d7d5 d2d3 d5e4":"c3e4:2","b2b3 c7c5":"c1b2:3","b2b3 c7c5 c1b2 b8c6":"g1f3:1,e2e3:1,c2c4:1","c2c4 e7e6 g2g3 d7d5":"f1g2:3,g1f3:1","c2c4 e7e6 g2g3 d7d5 f1g2 g8f6":"g1f3:3","e2e4 g8f6 e4e5 f6d5 d2d4":"d7d6:3","b2b3 c7c5 c1b2":"b8c6:4","d2d4 e7e6 g1f3 d7d5 c2c4":"g8f6:3,f7f5:1","d2d4 e7e6 g1f3 d7d5 c2c4 g8f6 b1c3":"c7c6:3","d2d4 g8f6 c1f4":"g7g6:1,e7e6:1,f6h5:1","e2e4 g8f6 e4e5 f6d5 c2c4 d5b6":"c4c5:3","d2d4 f7f5 g1f3":"g8f6:3","e2e4 d7d6 d2d4 g8f6":"b1d2:1,b1c3:1,f2f3:1","e2e4 c7c5 b1c3":"b8c6:4,g8f6:1,b7b6:1,e7e6:1,g7g6:1","e2e4 g7g6 b1c3":"f8g7:2,d7d6:1","b2b3 g8f6":"c1b2:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6":"f2f4:4","b2b3 c7c5 c1b2 b8c6 e2e3":"g8f6:1,e7e6:1,d7d5:1","d2d4 g8f6 c2c4 g7g6":"b1c3:5,g2g3:2","d2d4 g8f6 c2c4 g7g6 b1c3 d7d5":"c4d5:2","e2e4 c7c6 g1f3":"d7d5:5,d7d6:1","e2e3 g7g6":"g1f3:2,d2d4:2,e3e4:2,b1c3:1","d2d4 d7d5 g1f3 e7e6 g2g3":"g8f6:2,f7f5:1","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5":"d2d4:4","d2d4 g8f6 c1f4 e7e6":"e2e3:4","d2d4 g8f6 c1f4 e7e6 e2e3 d7d5":"b1d2:3","d2d4 e7e6 c2c4":"b7b6:1,g8f6:1,d7d5:1","b2b3 d7d5 c1b2":"g8f6:2,c7c5:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"h7h5:2","e2e4 g7g6 d2d4 f8g7 c1e3 c7c5":"c2c3:2","e2e4 c7c6 g1f3 d7d5":"b1c3:2,e4d5:1","d2d4 g7g6 g1f3 f8g7 b1c3 c7c5 e2e4":"c5d4:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6":"d7c6:4","e2e4 d7d5 e4d5 d8d5":"b1c3:3","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:4","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3":"b8c6:3","d2d4 d7d5 c2c4 d5c4":"g1f3:5,e2e4:1","d2d4 d7d5 c2c4 d5c4 g1f3 g8f6":"e2e3:5","d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 c8e6":"b1a3:4","d2d4 g8f6 c2c4 d7d6":"b1c3:3,g2g3:1","e2e4 c7c5 g1f3 d7d6 c2c3 g8f6 f1e2":"g7g6:2","e2e4 e7e5 g1f3 b8c6 f1c4 h7h6":"d2d4:2","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:2,d7d6:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:5","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"g8f6:3","d2d4 g8f6 c2c4 d7d6 b1c3 e7e5":"d4e5:2","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"g2g3:2"},2600:{"e2e4":"c7c5:110,e7e5:65,e7e6:51,c7c6:37,g7g6:32,d7d6:16,d7d5:15,g8f6:12,b7b6:7,h7h5:4,b8c6:3","e2e4 c7c5 g1f3":"d7d6:32,b8c6:23,e7e6:17,g7g6:5,a7a6:1,d7d5:1","e2e4 c7c5 g1f3 e7e6 c2c3":"g8f6:3","e2e4 c7c5 g1f3 e7e6 c2c3 g8f6 e4e5":"f6d5:3","":"e2e4:376,d2d4:229,g1f3:87,g2g3:24,c2c4:24,b2b3:21,e2e3:13,f2f4:6,d2d3:6,b1c3:4,a2a4:4,g2g4:2,b2b4:2,h2h3:1,f2f3:1,b1a3:1,h2h4:1,c2c3:1","d2d4 g8f6":"c2c4:23,g1f3:21,c1g5:10,c1f4:2,b1c3:2,e2e3:1","d2d4 g8f6 g1f3 e7e6":"c2c4:5,c1g5:2,g2g3:1","e2e4 e7e5":"g1f3:60,b1c3:11,d2d4:6,d1h5:2,d2d3:2,b2b3:1","e2e4 e7e5 g1f3 d7d5":"b1c3:1,e4d5:1,f3e5:1","e2e4 c7c5":"g1f3:63,b1c3:9,d2d4:8,c2c3:7,f1c4:1,d1h5:1,b2b3:1,d2d3:1,b2b4:1,g1e2:1","e2e4 c7c5 b1c3 b8c6":"f1b5:3,g1f3:2,f2f4:1","d2d4":"g8f6:102,d7d5:76,c7c5:17,g7g6:16,e7e6:16,d7d6:11,c7c6:9,b8c6:5,e7e5:4,f7f5:4,a7a6:2,h7h5:1","d2d4 g8f6 c2c4":"g7g6:11,e7e6:9,c7c5:4,b8c6:1,d7d6:1","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:4,d7d5:2","e2e4 e7e5 g1f3 b8c6":"f1b5:21,f1c4:14,b1c3:6,d2d4:5","e2e4 e7e5 g1f3 b8c6 f1b5 g8e7":"e1g1:2","d2d4 d7d5":"c2c4:46,g1f3:26,c1f4:11,b1c3:5,c2c3:3,c1g5:2,e2e4:1,e2e3:1,h2h4:1","e2e4 c7c5 c2c3 d7d5":"e4d5:5","e2e4 c7c5 c2c3 d7d5 e4d5 d8d5":"d2d4:3","d2d4 b8c6 g1f3":"d7d6:1,e7e6:1,c6d4:1","d2d4 c7c6":"b1c3:6,c2c4:3,e2e4:2,d4d5:1,g1f3:1,c2c3:1","g1f3 d7d5":"g2g3:8,d2d4:3,e2e3:3,c2c4:3,b2b3:2,c2c3:1,b1c3:1","g1f3 d7d5 d2d4 g8f6":"c2c4:2,c1f4:1","e2e4 c7c5 g1f3 e7e6":"d2d4:3,b2b3:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:3","e2e4 e7e5 g1f3 g8f6":"b1c3:3,f3e5:2,f1c4:2,d2d4:1","g1f3":"g8f6:27,d7d5:25,c7c5:10,c7c6:10,d7d6:6,g7g6:5,b7b6:5,e7e5:4,e7e6:3,b8c6:1,f7f5:1,a7a6:1","g1f3 d7d6 g2g3":"e7e5:3,g8f6:1","e2e4 e7e5 g1f3":"b8c6:38,g8f6:7,d7d6:3,d7d5:2,f8c5:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:13,f8c5:2","e2e4 g7g6":"d2d4:48,g1f3:16,b1c3:8,h2h4:3,d2d3:2","e2e4 g7g6 d2d4 f8g7":"b1c3:32,g1f3:5,c2c4:3,h2h3:1,h2h4:1","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5":"d4c5:11,g1f3:7,c1e3:4,d4d5:2","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5 d4c5 d8a5":"c1d2:3,f1d3:3,g1e2:3","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:7","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"g8f6:2","g1f3 c7c5":"g2g3:4,e2e4:1,e2e3:1,c2c4:1","e2e4 g7g6 d2d4":"f8g7:14,g8f6:1,d7d5:1","e2e4 g7g6 d2d4 f8g7 b1c3":"d7d6:6,c7c5:3,b7b6:1","e2e4 c7c5 g1f3 g7g6 c2c3":"f8g7:3,d7d5:1","e2e4 c7c5 g1f3 g7g6 c2c3 f8g7 d2d4":"c5d4:3","d2d4 d7d5 c1f4":"g8f6:4,c7c5:3","d2d4 d7d5 c1f4 c7c5 e2e3":"c5d4:2,b8c6:1","e2e4 e7e6 d2d4":"d7d5:30,f8b4:1","e2e4 e7e6 d2d4 d7d5 b1c3":"d5e4:8,g8f6:7,f8b4:2","e2e4 e7e6 d2d4 d7d5 b1c3 d5e4 c3e4":"b8d7:2,h7h6:2,f8e7:2,g8f6:2","d2d4 e7e5":"d4e5:2,g1f3:1,c2c4:1","d2d4 g8f6 g1f3":"g7g6:18,e7e6:12,d7d5:6,c7c5:4,b7b6:1,d7d6:1","d2d4 c7c5":"d4d5:5,c2c4:5,g1f3:3","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:10","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"b8c6:5,g8f6:3","d2d4 c7c5 c2c4 c5d4":"d1d4:2,g1f3:1,g2g3:1,e2e3:1","e2e4 c7c6 g1f3":"d7d5:4,a7a6:1","e2e4 h7h5":"d2d4:6","e2e4 h7h5 d2d4 h5h4":"h2h3:3,b1c3:2","d2d4 d7d5 g1f3":"g8f6:24,e7e6:7,c7c6:3,c7c5:2,c8g4:1,f7f5:1,c8f5:1","d2d4 d7d5 g1f3 e7e6 c2c4":"g8f6:5,c7c6:1","d2d4 g8f6 g1f3 g7g6 b1c3":"f8g7:7,d7d5:5,d7d6:1","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4":"d7d6:4,e8g8:2","e2e4 e7e5 g1f3 g8f6 f3e5":"f6e4:3,d7d6:1","d2d4 g7g6":"g1f3:5,c2c4:3,b1c3:3,e2e4:3,h2h4:1,c1f4:1","d2d4 g7g6 c2c4 f8g7":"b1c3:1,g1f3:1,e2e4:1","e2e4 g7g6 g1f3":"f8g7:7","e2e4 g7g6 g1f3 f8g7 d2d4":"c7c5:3,d7d6:3","d2d4 d7d5 c2c4 d5c4":"e2e3:3,g1f3:1,e2e4:1","e2e4 e7e6":"d2d4:31,g1f3:4,b1c3:4,d1e2:1,d2d3:1","e2e4 e7e6 d2d4 d7d5":"b1c3:14,e4e5:6,e4d5:6,b1d2:3,f1d3:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:5","e2e4 e7e5 f1c4":"g8f6:2,d8h4:1","e2e4 c7c6":"d2d4:9,b1c3:5,e4e5:3,g1f3:3,b2b4:1,f1c4:1","e2e4 c7c6 e4e5 d7d5":"e5d6:2,e5e6:1","b2b3":"e7e5:6,g8f6:6,e7e6:5,c7c6:3,d7d6:2","b2b3 e7e5 c1b2":"b8c6:5,d7d6:1","e2e4 g8f6 b1c3":"d7d5:4,e7e5:4,f6g8:1,e7e6:1","e2e4 g8f6 b1c3 d7d5 e4e5":"f6e4:2,d5d4:1","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5":"g1f3:3","d2d4 d7d5 c2c3 e7e6":"g1f3:2,h2h3:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:17,g8f6:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:16","g2g3 d7d5":"f1g2:6","g2g3 d7d5 f1g2 g8f6":"b2b3:2,d2d3:1,g1f3:1","g1f3 g8f6 c2c4":"e7e6:4,g7g6:3,c7c5:1","e2e4 c7c5 g1f3 b8c6":"d2d4:18,f1b5:11,b1c3:5,c2c3:3,f1c4:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:18","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g7g6":"c2c4:5,b1c3:3,c1e3:2","e2e4 e7e5 b1c3 g8f6":"f1c4:3,f2f4:2,g1f3:2","d2d4 g8f6 c2c4 e7e6":"b1c3:5,g1f3:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:5,b5c6:2","g1f3 g7g6":"g2g3:3,h2h4:3,d2d3:1,c2c4:1","e2e4 d7d6 g1f3":"c7c5:1,b8d7:1,e7e6:1,g7g6:1","d2d4 d7d5 g1f3 g8f6":"c2c4:11,c1f4:6,e2e3:4,c2c3:1,g2g3:1","d2d4 g8f6 c2c4 e7e6 g2g3":"d7d5:4,c7c5:1","d2d4 c7c6 c2c4 d7d5":"b1c3:2,c4d5:1","d2d4 d7d5 c2c4":"e7e6:12,d5c4:7,c7c6:4","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:5,h7h6:1","e2e4 g7g6 d2d4 f8g7 b1c3 c7c6":"g1f3:4","d2d4 d7d5 c2c3":"c7c5:3,e7e6:1","d2d4 d7d5 c2c3 c7c5 g1f3":"c5d4:3","e2e4 c7c5 b1c3":"d7d6:8,b8c6:5,e7e6:3,g7g6:2,d7d5:1","c2c4 e7e5":"b1c3:7,g2g3:3","e2e4 c7c6 d2d4":"d7d5:23,d7d6:2,b7b6:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:10,c6c5:7","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"h7h5:8","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4 h7h5 c1g5":"d8b6:5","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4 h7h5 c1g5 d8b6 f1d3":"f5d3:3,b6d4:2","e2e4 c7c5 d2d4 c5d4":"c2c3:8","e2e4 e7e6 d2d4 d7d5 b1d2":"d5e4:4,c7c5:2","e2e4 e7e6 d2d4 d7d5 b1d2 d5e4 d2e4":"b8d7:3","d2d4 g8f6 c1g5":"d7d5:7,g7g6:5,e7e6:4,c7c5:3,f6e4:2,c7c6:1","d2d4 g8f6 c1g5 d7d5 e2e3":"c8f5:1,c7c5:1,b8d7:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"e4e5:3","d2d4 e7e6":"g1f3:5,c2c4:4,e2e3:2,e2e4:1","d2d4 e7e6 g1f3 g8f6":"g2g3:1,c2c4:1,c1f4:1","e2e3":"e7e6:2,d7d5:1,c7c6:1,d7d6:1","e2e4 c7c5 b1c3 d7d6 f2f4":"g7g6:3","e2e4 d7d5":"e4d5:12,d2d3:1,b1c3:1,c2c4:1,g1f3:1","d2d4 g8f6 g1f3 e7e6 c2c4 d7d5":"b1c3:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:12,g7g6:2","d2d4 c7c5 g1f3":"c5d4:11","d2d4 c7c5 g1f3 c5d4 d1d4":"b8c6:8,d7d6:1,g8f6:1","d2d4 c7c5 g1f3 c5d4 d1d4 b8c6 d4h4":"g8f6:5","g2g3 c7c6":"f1g2:4","g2g3 c7c6 f1g2 d7d5":"e2e3:4","g2g3 c7c6 f1g2 d7d5 e2e3 g8f6":"g1e2:3","e2e4 e7e6 g1f3":"d7d5:8,e8e7:1","g2g3":"d7d5:4,h7h5:2,g7g6:2,g8f6:2,e7e6:1,c7c6:1,b7b6:1,b8c6:1,c7c5:1","d2d4 c7c6 g1f3":"d7d5:3","c2c4 e7e6":"e2e4:3,g2g3:2,d2d4:1,b1c3:1","g1f3 e7e5":"g2g3:2,e2e3:1","e2e4 c7c5 g1f3 b8c6 f1b5":"g7g6:5,g7g5:1","e2e4 c7c5 g1f3 b8c6 f1b5 g7g6 b5c6":"d7c6:3","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"d2d4:3","d2d4 c7c6 b1c3 d7d5":"c1f4:5,g1f3:1","d2d4 c7c6 b1c3 d7d5 c1f4 e7e5":"f4g3:2","d2d4 d7d5 g1f3 g8f6 c2c4":"e7e6:8,d5c4:4,c7c6:4,c8f5:1,c7c5:1","d2d4 d7d5 g1f3 g8f6 c2c4 d5c4 e2e3":"c8e6:2,b7b5:2","b2b3 a7a5":"c1b2:2,e2e4:1","g1f3 g8f6":"g2g3:12,c2c4:4,d2d4:3,b2b3:2,e2e3:1,h1g1:1,d2d3:1","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:5,f8c5:3,h7h6:1,f7f5:1","d2d4 g8f6 g1f3 g7g6":"b1c3:2,c2c4:2,g2g3:1,c1g5:1","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5 g1f3 b8c6":"c1e3:5,d4d5:2","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5 g1f3 b8c6 c1e3 c5d4":"f3d4:5","d2d4 d7d5 c2c4 e7e6":"b1c3:26,g1f3:6,c4d5:3","d2d4 d7d5 c2c4 e7e6 b1c3 f8e7":"c4d5:2,g1f3:2","d2d4 d7d5 c1f4 g8f6":"e2e3:5,g1f3:1","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:6","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g7g6:3,e7e5:2","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f1c4:3,f3d4:2","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5 d4c5":"e7e6:3,b8c6:2","e2e4 c7c5 g1f3 d7d6 f1b5":"c8d7:3,b8d7:3","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6":"b5c6:4","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4":"g8f6:2","e2e4 c7c5 g1f3 d7d6":"d2d4:10,f1b5:3,b1c3:3,c2c3:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:9","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:7,f2f3:2","e2e4 c7c5 g1f3 d7d6 b1c3":"g8f6:5,a7a6:1","e2e4 c7c5 g1f3 d7d6 b1c3 g8f6 d2d4":"c5d4:3","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6":"b1c3:7","e2e4 e7e6 d2d4 d7d5 b1c3 d5e4":"c3e4:3","c2c4 e7e5 b1c3 b8c6":"g1f3:3,g2g3:2","d2d4 d7d5 c2c4 c7c6":"g1f3:3,b1c3:1","e2e4 c7c5 b1c3 d7d6 g2g3":"g8f6:2,b8c6:1,e7e6:1","c2c4":"c7c5:3,e7e6:2,g8f6:2,e7e5:2,b7b6:1","g1f3 c7c6":"g2g3:3,e2e4:3,f3g5:1,d2d4:1,f3e5:1,c2c4:1,h2h4:1","g1f3 g8f6 g2g3":"g7g6:7,e7e6:3,b7b5:1,d7d5:1","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:7","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:7","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8 d2d4":"d7d6:4,d7d5:2","e2e4 g7g6 b1c3":"f8g7:3","e2e4 c7c5 g1f3 b8c6 f1b5 g7g6":"e1g1:4","g2g3 g8f6":"f1g2:3","g1f3 g7g6 g2g3":"f8g7:3","g1f3 g7g6 g2g3 f8g7 f1g2":"e7e6:2,g8f6:1","d2d4 g8f6 c2c4 c7c5":"d4d5:6","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5":"c4b5:3","e2e4 b8c6":"b1c3:3,g1f3:2,d2d4:2","d2d4 d7d5 g1f3 g8f6 g2g3":"c7c5:2,c8f5:1,e7e6:1","g1f3 g8f6 g2g3 e7e6":"f1g2:5","g1f3 g8f6 g2g3 e7e6 f1g2 d7d5":"e1g1:5","g1f3 g8f6 g2g3 e7e6 f1g2 d7d5 e1g1 f8e7":"d2d3:2,d2d4:2","g1f3 g8f6 g2g3 e7e6 f1g2":"d7d5:3","g1f3 g8f6 g2g3 e7e6 f1g2 d7d5 e1g1":"f8d6:2","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:3,c7c6:2,c7c5:1","d2d4 g8f6 g1f3 d7d5 c2c4 e7e6 b1c3":"c7c5:2","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"e2e3:2","e2e4 e7e6 b1c3":"d7d5:5,c7c6:1,c7c5:1","d2d4 g8f6 g1f3 e7e6 c2c4":"d7d5:4,b7b6:3,c7c5:2,f8b4:1","g1f3 e7e5 g2g3":"e5e4:3","e2e4 c7c5 d2d3":"g7g6:2,b8c6:1,d7d6:1","e2e4 g7g6 g1f3 f8g7":"d2d4:6,b1c3:3,d2d3:1,g2g3:1,f1c4:1,c2c3:1","e2e4 g7g6 g1f3 f8g7 d2d4 c7c5":"d4c5:3,b1c3:2","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6 b1c3":"f8e7:5,c7c6:2","d2d4 g8f6 b1c3":"d7d5:3,g7g6:1","d2d4 g8f6 b1c3 d7d5 c1f4":"a7a6:1,g7g6:1,c7c5:1","d2d4 f7f5 g1f3":"g8f6:3","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:7,e7e5:2","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4":"c5d4:6","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4 c5d4 f3d4":"f8g7:5","e2e4 c7c5 g1f3 b8c6 b1c3 g7g6 d2d4 c5d4 f3d4 f8g7 c1e3":"g8f6:4","e2e4 e7e5 b1c3":"g8f6:3,b8c6:2","d2d4 g8f6 g1f3 d7d5":"c2c4:2,c1f4:1","g1f3 c7c5 e2e3":"d7d5:2,e7e6:1,g8f6:1","e2e4 c7c6 b1c3":"d7d5:3,d7d6:2","e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 c1e3":"a7a6:3","d2d4 g8f6 c1f4":"e7e6:1,d7d5:1,g7g6:1","e2e4 g7g6 d2d4 f8g7 g1f3 c7c5":"c2c3:2","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4":"f8g7:3","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:2,e7e6:1,d7d6:1","e2e4 c7c6 d2d4 d7d5":"e4e5:4,b1d2:2,e4d5:1,f2f3:1,b1c3:1","g1f3 g7g6 h2h4 f8g7":"h4h5:3","e2e4 d7d5 e4d5 d8d5":"b1c3:4","g1f3 c7c6 g2g3 d7d5":"f1g2:3","g1f3 c7c6 g2g3 d7d5 f1g2 g8f6":"e1g1:3","e2e4 e7e5 d2d4":"e5d4:2,b8c6:1","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6":"b1c3:5,e2e3:3","e2e3 c7c6":"f1c4:2,c2c4:1,f1b5:1,f2f4:1,d2d3:1","e2e4 d7d6 d2d4":"g8f6:3,b8c6:1,c7c6:1,b8d7:1,e8d7:1,e7e5:1","e2e4 d7d5 b1c3":"d5e4:2,d5d4:1","e2e4 d7d6":"d2d4:16,d2d3:1,e4e5:1","e2e4 d7d6 d2d4 g8f6":"b1c3:4","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"b1c3:2","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:3","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"b5c6:2,e1g1:2,d2d3:2","g1f3 g8f6 e2e3":"b7b6:2,d7d5:2,g7g6:1","d2d4 g7g6 c2c3":"f8g7:4","d2d4 g7g6 c2c3 f8g7 g1f3":"e7e6:4","d2d4 g7g6 c2c3 f8g7 g1f3 e7e6 b1d2":"g8e7:4","g2g3 e7e5":"f1g2:4","d2d4 g7g6 g1f3 f8g7":"b1c3:1,c2c4:1,c1f4:1,c1g5:1","e2e4 c7c5 d2d4 c5d4 c2c3 d4c3":"b1c3:3","g1f3 c7c6 g2g3":"d7d5:6,g7g6:1,d7d6:1","g1f3 c7c6 g2g3 d7d5 f1g2":"c8g4:3,h7h5:1,g8f6:1,c8f5:1","d2d4 e7e6 c2c4":"b7b6:2,f7f5:1","d2d4 d7d6":"e2e4:3,g1f3:3,c2c3:1,c2c4:1","d2d4 g8f6 c1g5 g7g6 g5f6":"e7f6:5","d2d4 g8f6 c1g5 g7g6 g5f6 e7f6 e2e3":"d7d5:2","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:8","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 c3d5":"d7d6:2,f8c5:2","g1f3 d7d5 g2g3":"c7c6:4,g8f6:4,e7e6:2,b8d7:1","g1f3 d7d5 g2g3 c7c6 f1g2":"g8f6:2,c8g4:1,c8f5:1","e2e4 g8f6":"e4e5:5,b1c3:3","d2d3":"d7d5:3,g7g6:2,e7e5:1","b2b3 c7c6 c1b2":"d7d5:3","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:5","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"g8f6:3","b2b3 g7g6":"c1b2:5","b2b3 g7g6 c1b2 g8f6":"b2f6:2,g1f3:1,d2d4:1","d2d4 g8f6 c2c4 g7g6":"b1c3:6,g2g3:1","e2e4 c7c6 b1c3 d7d5":"g1e2:1,d1f3:1,d2d4:1,g1f3:1","d2d4 g8f6 g1f3 e7e6 c2c4 d7d5 b1c3":"f8e7:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"h7h6:2","g1f3 g8f6 c2c4 g7g6":"b2b4:2,b1c3:1","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:3,c7c5:1","d2d4 d7d5 c1f4 g8f6 e2e3":"c7c5:2,e7e6:1,c8g4:1","d2d4 g8f6 c2c4 d7d6":"b1c3:3","d2d4 g8f6 c2c4 d7d6 b1c3 e7e5":"g1f3:2","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c4d5:7,c1g5:7,g1f3:5","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5":"c1g5:5","d2d4 e7e6 g1f3":"d7d5:5,f8e7:1,g8f6:1","d2d4 g8f6 c2c3":"f6e4:2,f6d5:1,e7e6:1","e2e4 d7d5 e4d5 c7c6":"d5c6:3,d2d4:1","c2c4 e7e6 e2e4 d7d5":"c4d5:3","c2c4 e7e6 e2e4 d7d5 c4d5 e6d5":"e4d5:3","e2e4 g7g6 b1c3 f8g7":"g1f3:2,f1c4:2,d2d4:2,h2h4:1,g2g3:1","b2b3 e7e6":"c1b2:2,d2d3:1","g2g4":"d7d5:3,a7a5:1","g2g4 d7d5 f1g2":"c8g4:1,c7c6:1,e7e5:1","d2d4 g7g6 g1f3":"f8g7:3","d2d4 d7d5 g1f3 e7e6 c2c4 g8f6 b1c3":"c7c5:3","f2f4":"d7d5:3,g8f6:1,c7c5:1","f2f4 d7d5 g1f3":"g8f6:3","d2d4 c7c6 c2c3":"d7d5:5","d2d4 c7c6 c2c3 d7d5 g1f3":"g8f6:4,c8f5:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4":"e4e5:2","b2b3 g8f6 c1b2":"g7g6:3,e7e6:2,d7d5:1","g1f3 b7b6 e2e4":"c8b7:3","g1f3 d7d5 g2g3 g8f6":"f1g2:5","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:4","d2d4 d7d6 e2e4":"g8f6:3,g7g6:2,e7e5:1","d2d4 g8f6 c1g5 f6e4":"h2h4:2,g5f4:1","d2d4 c7c5 g1f3 c5d4 d1d4 b8c6 d4h4 g8f6 b1c3":"e7e6:3","g1f3 g8f6 g2g3 g7g6":"f1g2:3","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:3","d2d4 d7d5 g1f3 g8f6 e2e3 g7g6":"f1e2:2","g1f3 d7d5 g2g3 g8f6 f1g2":"c7c5:1,e7e6:1,c7c6:1,g7g6:1","g1f3 d7d5 d2d4":"g8f6:3","d2d4 d7d5 c1f4 g8f6 e2e3 e7e6":"g1f3:2","e2e4 e7e5 d2d4 e5d4":"g1f3:3,c2c3:2","e2e4 e7e5 d2d4 e5d4 g1f3 b8c6":"f1c4:2","e2e4 e7e5 b1c3 b8c6":"f2f4:1,f1c4:1,d2d3:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:4,g8f6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:4","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3":"b8c6:3","d2d4 d7d5 g1f3 g8f6 c1f4 e7e6":"e2e3:5","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5":"f6d7:4","e2e4 d7d5 e4d5 g8f6":"b1c3:1,d2d4:1,c2c4:1,g1f3:1","e2e4 g7g6 d2d4 c7c6":"b1c3:5,c2c4:1","e2e4 g7g6 d2d4 c7c6 b1c3 d7d5":"e4d5:2,g1f3:2","d2d4 g8f6 c2c4 e7e6 b1c3":"d7d5:2,f8b4:1","b1c3":"e7e6:2,d7d5:2,b7b6:1,g8f6:1,e7e5:1,g7g6:1","d2d4 d7d5 b1c3":"g8f6:3","g1f3 d7d5 e2e3":"g8f6:5,c7c6:1","g1f3 d7d5 e2e3 g8f6 c2c4":"e7e6:4,c7c6:1","d2d4 e7e6 e2e4":"d7d5:6","e2e4 b7b6":"d2d4:4","e2e4 b7b6 d2d4 c8b7":"b1c3:3,f1d3:1","e2e4 d7d5 e4d5":"d8d5:7,g8f6:2,c8g4:1,c7c6:1","e2e4 d7d5 e4d5 d8d5 g1f3":"d5d8:4,d5a5:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:3","d2d4 g8f6 c1g5 d7d5 g5f6":"g7f6:3,e7f6:1","e2e4 e7e5 b1c3 g8f6 f1c4 b8c6":"d2d3:3","e2e4 g8f6 e4e5 f6d5":"c2c4:2,d2d4:2,g1f3:1","e2e4 e7e6 g1f3 d7d5":"e4d5:3,e4e5:1","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5":"d2d4:3","d2d4 d7d5 c2c4 e7e6 c4d5 e6d5":"b1c3:2","d2d4 g7g6 e2e4":"f8g7:3,g8f6:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7":"g1f3:2,c4d5:2","b2b3 e7e5":"c1b2:3","b2b3 e7e5 c1b2 b8c6":"e2e3:2,d2d4:1","d2d4 g8f6 c1g5 d7d5 g5f6 g7f6 e2e3":"e7e5:2","e2e3 e7e6":"d2d4:2,g1f3:1,f1c4:1","d2d4 d7d5 c2c4 d5c4 g1f3":"g8f6:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:3,d2d3:2","e2e4 c7c5 d2d4":"c5d4:3","e2e4 c7c5 d2d4 c5d4 c2c3":"d4c3:2,g8f6:1","e2e4 d7d6 d2d4 g7g6":"b1c3:8","e2e4 d7d6 d2d4 g7g6 b1c3 f8g7":"c1e3:3","g2g3 d7d5 f1g2":"e7e5:2,c7c6:1","e2e4 g7g6 h2h4":"f8g7:2,d7d6:1,h7h5:1","g2g3 h7h5":"f1g2:3","g2g3 h7h5 f1g2 h5h4":"g1f3:1,g3h4:1,e2e3:1","e2e4 c7c5 b1c3 b8c6 g2g3":"g7g6:3","e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2":"f8g7:3","e2e4 e7e5 g1f3 b8c6 f1b5 g7g6":"d2d4:2","d2d4 e7e6 e2e4 d7d5 b1c3":"g8f6:2,f8b4:1,d5e4:1","g1f3 d7d5 e2e3 g8f6 c2c4 e7e6 b1c3":"f8e7:2","d2d4 g8f6 c1g5 c7c5 d4d5":"f6e4:1,b7b5:1,d7d6:1","g1f3 d7d5 c2c4":"e7e6:2,d5c4:1,d5d4:1","d2d4 g7g6 c2c4":"f8g7:3","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"g1f3:2","e2e4 c7c6 g1f3 d7d5":"e4d5:1,d2d3:1,b1c3:1","c2c3":"d7d5:2,c7c5:1,a7a5:1,c7c6:1","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:3","e2e4 b7b6 d2d4":"c8b7:4","e2e4 b7b6 g1f3":"c8b7:3","e2e4 e7e6 b1c3 d7d5":"d2d4:3,e4d5:1","e2e4 e7e6 b1c3 d7d5 d2d4 d5e4":"c3e4:3","g1f3 d7d6":"g2g3:1,d2d4:1,d2d3:1,c2c4:1","c2c4 c7c6":"g2g4:1,g1f3:1,e2e3:1","g1f3 c7c5 g2g3":"b8c6:2,d7d6:1","b2b3 e7e6 c1b2":"c7c5:2,d7d5:2,a7a5:1","b2b3 d7d5":"c1b2:3","e2e4 e7e6 d2d3":"d7d5:3","d2d4 d7d5 g1f3 c7c6 c2c4":"g8f6:2,e7e6:1","d2d4 e7e6 c2c4 d7d5":"b1c3:2,g1f3:1","e2e4 c7c5 g1f3 b8c6 c2c3 d7d5":"e4d5:3","d2d4 d7d6 g1f3":"e7e5:1,g8f6:1,g7g6:1","e2e4 c7c5 b1c3 b8c6 f1b5 c6d4":"g1f3:3","d2d3 c7c6":"c1d2:3","d2d3 c7c6 c1d2 d7d5":"d2c3:2,e2e4:1","d2d4 c7c5 c2c3":"c5d4:3","d2d4 c7c5 c2c3 c5d4 g1f3":"d4c3:2,d7d5:1","d2d4 g7g6 e2e4 f8g7":"g1f3:2,b1c3:1","e2e4 d7d5 e4d5 d8d5 g1f3 d5d8 b1c3":"g8f6:4","e2e4 e7e6 b1c3 d7d5 d2d3":"c7c5:1,g8f6:1,b8c6:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:2,a7a6:2","g1f3 e7e6":"g2g3:3,e2e3:2","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:4","g1f3 c7c6 e2e4 d7d5":"e4d5:2,e4e5:1","g1f3 d7d5 g2g3 g8f6 f1g2 e7e6":"e1g1:2"},2700:{"e2e4":"c7c5:103,e7e5:80,e7e6:46,c7c6:45,g7g6:24,d7d5:23,d7d6:17,g8f6:11,b8c6:7,b7b6:7,h7h5:4,h7h6:1","d2d4":"g8f6:115,d7d5:62,e7e6:25,c7c5:17,g7g6:16,d7d6:14,c7c6:8,e7e5:6,f7f5:3,b7b6:3,b8c6:2,a7a6:2,h7h5:1,a7a5:1","d2d4 g8f6 c1g5":"f6e4:9,d7d5:7,g7g6:7,e7e6:3,c7c5:3,b7b6:1,e7e5:1,d7d6:1","d2d4 g8f6 c1g5 d7d5 g5f6":"e7f6:2,g7f6:2","d2d4 d7d5 g1f3":"g8f6:15,c7c6:4,c8f5:2,e7e6:1","":"e2e4:293,d2d4:247,g1f3:107,b2b3:32,c2c4:32,g2g3:23,e2e3:10,b1c3:7,a2a4:5,d2d3:4,f2f4:4,b2b4:2,c2c3:2,f2f3:2,a2a3:2,h2h3:1,g2g4:1","e2e4 c7c6":"d2d4:12,g1f3:7,b1c3:3,e4e5:1,d2d3:1","e2e4 c7c6 g1f3 d7d5":"e4d5:6,d2d3:1","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5":"d2d4:5","e2e4 c7c5":"g1f3:54,b1c3:20,c2c3:3,d2d4:2,f1e2:1","e2e4 c7c5 g1f3 d7d6":"d2d4:9,b1c3:5,c2c3:2,f1c4:1,f1b5:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:8","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:4","b2b3 e7e5":"c1b2:10,g2g3:1","b2b3 e7e5 c1b2 b8c6":"e2e3:4,g2g3:1,g1f3:1,c2c4:1","c2c4 e7e6":"b1c3:6,g2g3:1,g1f3:1","c2c4 e7e6 b1c3 d7d5":"d2d4:2,c4d5:2,e2e3:2","e2e4 e7e5 b1c3":"g8f6:5,b8c6:4","e2e4 e7e5 g1f3":"b8c6:49,g8f6:7,d7d5:6,d7d6:1,f7f5:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:13,g7g6:4,f8c5:1","d2d4 c7c6 c2c4":"d7d5:3","e2e4 d7d6 d2d4":"g8f6:6,g7g6:2,e7e5:1","b2b3":"e7e6:5,e7e5:4,d7d5:4,g8f6:4,a7a5:4,c7c6:2,d7d6:2,c7c5:2","b2b3 e7e5 c1b2":"b8c6:3,d7d6:1","d2d4 d7d5":"c2c4:32,g1f3:25,b1c3:8,c1g5:6,c1f4:4,c2c3:2,e2e3:1,g2g3:1","e2e4 c7c5 g1f3":"e7e6:22,d7d6:22,b8c6:16,b7b6:3,a7a6:1,g7g6:1","e2e4 c7c5 g1f3 e7e6 b1c3":"a7a6:4,b8c6:3,g8f6:1,d7d5:1,g8e7:1","e2e4 c7c5 g1f3 e7e6 b1c3 b8c6 d2d4":"c5d4:3","c2c4":"e7e6:5,h7h5:2,g8f6:2,g7g6:2,e7e5:1,c7c6:1,c7c5:1","d2d4 d7d5 g1f3 g8f6 e2e3":"c8f5:2,g7g6:1","e2e4 c7c5 b1c3":"b8c6:10,e7e6:6,d7d6:2,a7a6:2,g7g6:2,b7b6:1","e2e4 c7c5 b1c3 b8c6 f2f4":"g7g6:4,d7d6:1","e2e4 c7c6 d2d4":"d7d5:19,g7g6:2,a7a6:1","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:4","g1f3":"g8f6:28,d7d5:18,g7g6:9,c7c5:8,e7e6:8,d7d6:7,c7c6:6,e7e5:4,b7b6:3,f7f5:1,h7h6:1,f7f6:1,b8c6:1","g1f3 d7d5 c2c4":"e7e6:2,c7c6:1","e2e4 d7d6":"d2d4:9,g1f3:4,b1c3:3,d2d3:1,c2c4:1","d2d3":"g7g6:3,d7d5:2","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:8","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"b8c6:4,g8f6:2","d2d4 d7d5 c1f4":"g8f6:7,e7e6:2,g7g6:1,c7c5:1,h7h5:1,c7c6:1","e2e4 e7e6 d2d4":"d7d5:20,c7c5:2,b7b6:1","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:8","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3":"b8c6:6","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3":"d8b6:4,g8e7:2","e2e4 e7e5":"g1f3:51,b1c3:10,d2d4:8,f2f4:3,f1c4:2,h2h4:1,f2f3:1,d2d3:1,d1f3:1","e2e4 e7e5 g1f3 b8c6":"f1b5:19,f1c4:7,d2d4:6,b1c3:4,c2c3:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f1c4:4,f3d4:2","e2e4 e7e5 d2d4":"b8c6:2,e5d4:1,g8f6:1,d7d5:1","d2d3 d7d5":"g1f3:2,b1d2:1","e2e4 c7c5 g1f3 b8c6":"f1b5:5,c2c3:3,b1c3:3,d2d4:3,f1c4:1,g2g3:1","d2d4 f7f5":"c1g5:3,c2c4:1","d2d4 d7d5 c2c4 g8f6":"g1f3:1,e2e3:1,b1c3:1","d2d4 d7d5 c1f4 g8f6 e2e3":"e7e6:4,g7g6:1,c8f5:1,c7c5:1","d2d4 c7c6":"e2e3:4,c2c4:2,g1f3:1,b1c3:1,e2e4:1,c2c3:1","d2d4 c7c6 e2e3 d7d5":"g1f3:4","d2d4 c7c6 e2e3 d7d5 g1f3 g8f6":"f1e2:4","d2d4 g8f6 g1f3":"e7e6:13,g7g6:10,d7d5:10,c7c5:3,b7b6:2,d7d6:1","d2d4 d7d5 g1f3 g8f6 c2c4":"c7c6:3,e7e6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:9","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6":"e1g1:5,d2d4:2","e2e4 c7c6 d2d4 d7d5 e4e5":"c6c5:5,c8f5:5,e7e6:2,g7g6:1","d2d4 e7e6":"g1f3:7,c2c4:5,e2e4:1,c2c3:1,c1g5:1","e2e4 c7c5 b1c3 e7e6":"f2f4:3,g2g3:1,d2d4:1,g1f3:1","g1f3 c7c5":"c2c4:2,g2g3:2,d2d4:1,b2b3:1","e2e4 d7d5 e4d5":"d8d5:13,g8f6:4,c7c6:1","e2e4 d7d5 e4d5 g8f6 d2d4":"c8g4:1,e7e6:1,c7c6:1","d2d4 e7e6 e2e4":"g8f6:3,d7d5:1,g8e7:1,d7d6:1,f7f5:1","d2d4 e7e6 e2e4 g8f6 e4e5":"f6d5:3","d2d4 e7e6 e2e4 g8f6 e4e5 f6d5 c2c4":"d5b6:3","d2d4 g8f6 g1f3 g7g6 b1c3":"d7d5:4,f8g7:3","d2d4 g8f6 g1f3 g7g6 b1c3 f8g7 e2e4":"d7d5:2","e2e4 d7d6 g1f3":"g8f6:3,b8d7:1","e2e4 d7d6 g1f3 g8f6 b1c3":"g7g6:1,c7c5:1,c8g4:1","e2e3":"g8f6:2,b8c6:1,c7c6:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:5,g8f6:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"f8c5:3","e2e4 e7e6":"d2d4:15,g1f3:5,b1c3:4,d2d3:3,c2c4:1,d1e2:1","e2e4 e7e6 g1f3 d7d5":"b1c3:2,e4d5:2","e2e4 b8c6 g1f3":"e7e5:2,d7d5:1","e2e4 c7c5 g1f3 b8c6 c2c3 d7d5":"e4d5:3","e2e3 c7c6":"d2d4:1,f1e2:1,b1c3:1,d2d3:1","d2d4 g8f6 e2e3":"g7g6:2,d7d5:1","g1f3 d7d5 g2g3":"g8f6:6,c7c6:4,e7e6:1,b7b5:1","g1f3 d7d5 g2g3 c7c6 f1g2":"g7g6:2,g8f6:2","e2e4 e7e5 g1f3 d7d5":"e4d5:3","e2e4 d7d5":"e4d5:6,b1c3:4,g1f3:2,f1c4:1,d2d3:1","e2e4 c7c5 g1f3 e7e6 b1c3 a7a6 d2d4":"c5d4:4","d2d4 e7e5":"d4e5:3,g1f3:2,b1c3:1","g1f3 g8f6 g2g3":"b7b6:5,g7g6:5,e7e6:3,d7d5:1","e2e4 c7c6 b1c3":"d7d5:8,a7a6:1,b7b6:1","e2e4 c7c6 b1c3 d7d5 g1f3":"d5e4:2,c8g4:2","e2e4 g7g6 d2d4":"f8g7:16,d7d5:1,c7c6:1","e2e4 g7g6 d2d4 f8g7 g1f3":"c7c5:3,c7c6:1","e2e4 g7g6 d2d4 f8g7 g1f3 c7c5 d4c5":"d8a5:2","e2e4 g7g6 d2d4 f8g7 b1c3":"d7d6:5,c7c5:3,e7e6:1,c7c6:1","d2d4 g8f6":"c2c4:29,g1f3:24,c1g5:21,b1c3:6,e2e3:4,c1f4:4,c2c3:2,g2g4:1,b2b3:1","d2d4 g8f6 c1g5 c7c5":"d4d5:2,g5f6:1,b1c3:1","e2e4 g7g6":"d2d4:18,g1f3:10,b1c3:2,h2h4:1,c2c4:1","e2e4 g7g6 d2d4 f8g7":"b1c3:9,g1f3:2,h2h4:1,c1e3:1","d2d4 g8f6 c2c4":"e7e6:9,g7g6:5,c7c5:4,d7d6:2","d2d4 e7e6 g1f3 d7d5":"g2g3:2,c2c4:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:2","e2e4 b8c6":"d2d4:2,f1b5:1,g1f3:1,c2c3:1","d2d4 g8f6 c1g5 f6e4 g5f4":"d7d5:5,c7c5:3,d7d6:1","e2e4 c7c5 g1f3 e7e6":"d2d4:5,c2c3:3,b1c3:2,b2b3:1,d2d3:1,f1d3:1","d2d4 c7c5":"d4d5:6,c2c3:2,b1c3:2,g1f3:1,d4c5:1,c2c4:1","d2d4 d7d5 c2c4 d5c4":"e2e3:3,e2e4:2,g1f3:1","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:4","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"e8g8:2,d7d6:2","d2d4 c7c5 d4d5":"d7d6:3,g7g6:2,e7e6:1","e2e4 c7c5 b1c3 b8c6":"g2g3:3,f2f4:2,f1b5:1,g1f3:1","d2d4 d7d5 c2c4 c7c6":"b1c3:3","d2d4 d7d5 c2c4 c7c6 b1c3 g8f6":"g1f3:2","g1f3 d7d5":"g2g3:10,c2c4:9,e2e3:3,d2d3:2,b2b3:2,d2d4:1","e2e4 e7e5 g1f3 g8f6":"f3e5:5,b1c3:3,f1c4:2,d2d3:1","e2e4 e7e5 g1f3 g8f6 b1c3 b8c6":"d2d4:2","g2g3":"d7d5:8,g7g6:4,e7e6:2,h7h5:2,e7e5:1,f7f5:1,g8f6:1,d7d6:1,c7c6:1,b8c6:1","g2g3 d7d5 f1g2":"g8f6:3,c7c6:2,e7e6:1,c7c5:1","g1f3 e7e6":"g2g3:4,e2e4:2,e2e3:2,d2d4:1,c2c4:1","e2e4 c7c5 g1f3 d7d6 b1c3 g8f6":"d2d4:5","e2e4 c7c5 g1f3 d7d6 b1c3 g8f6 d2d4 c5d4":"f3d4:3,d1d4:2","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:6","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g7g6:5","e2e4 e7e6 d2d4 d7d5":"b1c3:7,e4e5:3,b1d2:3,e4d5:1","e2e4 c7c5 g1f3 g7g6":"d2d4:3,c2c3:1","e2e4 g7g6 g1f3 f8g7":"d2d4:7","e2e4 g8f6 b1c3":"d7d5:6,e7e5:2","d2d4 g8f6 c2c4 c7c5":"d4d5:3","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5":"c4b5:3","d2d4 d7d6 e2e4":"g8f6:3,b8d7:2,g7g6:2,e7e6:1,h7h6:1,c7c6:1","g1f3 g8f6":"g2g3:17,c2c4:8,d2d4:4,b2b3:2,b1c3:2,e2e3:1","g1f3 g8f6 g2g3 g7g6":"f1g2:5,d2d4:1","g1f3 c7c5 g2g3":"b8c6:3","g1f3 c7c5 g2g3 b8c6 f1g2":"g7g6:1,g8f6:1,d7d5:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:14","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:13","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:8,b8c6:2","e2e4 e7e5 g1f3 g8f6 b1c3":"b8c6:3","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"e4e5:2,c1g5:2","d2d4 g8f6 c1g5 f6e4 g5f4 c7c5 f2f3":"e4f6:3","c2c4 g8f6":"b1c3:5,g1f3:2,g2g3:2,c4c5:1,b2b3:1","c2c4 g8f6 b1c3 g7g6":"g2g3:2,d2d4:1","e2e4 e7e6 d2d4 d7d5 b1c3":"f8b4:4,c7c5:2,g8f6:2,d5e4:2","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:6,g8f6:3,g7g6:1,d7d6:1,f8e7:1","d2d4 d7d5 c2c4":"e7e6:8,c7c6:7,d5c4:5,e7e5:1,b8c6:1","d2d4 d7d5 c2c4 c7c6 c4d5":"c6d5:2,g8f6:1","d2d4 g8f6 b1c3 d7d5":"c1f4:2,g1f3:1,c1g5:1","d2d4 g8f6 c2c4 e7e6":"b1c3:12,g1f3:3,g2g3:2","d2d4 g8f6 c1g5 g7g6":"g5f6:7","d2d4 g8f6 c1g5 g7g6 g5f6 e7f6":"c2c4:4,e2e3:3","d2d4 d7d5 g1f3 g8f6":"c2c4:6,g2g3:6,c1f4:4,e2e3:3,c1g5:1","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6":"b1c3:3","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:5","d2d4 g8f6 c1g5 d7d5 e2e3":"c7c5:1,b8c6:1,f6e4:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:5","e2e4 c7c5 c2c3":"g8f6:7,d7d5:2,g7g6:2","e2e4 d7d6 b1c3":"g8f6:2,d8d7:1","g1f3 d7d5 g2g3 g8f6 f1g2":"e7e6:2,c8f5:1,c7c5:1,g7g6:1,c7c6:1","g1f3 g8f6 g2g3 d7d5":"f1g2:6","g1f3 g8f6 g2g3 d7d5 f1g2 c7c5":"e1g1:4","g1f3 e7e6 g2g3":"d7d5:1,g8f6:1,f8e7:1","d2d4 f7f5 c1g5":"h7h6:2,g8f6:1","d2d4 g7g6 e2e4":"f8g7:3,d7d5:1","e2e4 d7d5 e4d5 d8d5 g1f3":"c8g4:1,d5d8:1,e7e5:1","d2d4 g7g6":"e2e4:4,g1f3:4,b1c3:3,c2c4:2,c1f4:2,e2e3:1","d2d4 g7g6 e2e4 f8g7":"b1c3:3,g1f3:1","d2d4 g8f6 c1g5 g7g6 g5f6":"e7f6:7","d2d4 g8f6 c1g5 g7g6 g5f6 e7f6 c2c4":"f8g7:3","d2d4 d7d5 b1c3":"g8f6:2,g7g6:1","f2f4":"d7d5:2,g8h6:1,e7e5:1","g2g3 g7g6":"f1g2:3,g1f3:1","g2g3 g7g6 f1g2 f8g7":"g1f3:3","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:1,g8f6:1,e7e6:1","g1f3 g7g6":"g2g3:5,e2e3:2,d2d4:2,b2b3:1,d2d3:1,c2c4:1","g1f3 g7g6 g2g3 f8g7":"f1g2:5","g1f3 g7g6 g2g3 f8g7 f1g2 g8f6":"e1g1:3","d2d4 g8f6 c1f4":"d7d5:3,e7e6:2,g7g6:2","d2d4 g8f6 g1f3 g7g6":"g2g3:6,b1c3:3,c1g5:1","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5":"c4d5:4","g1f3 d7d5 g2g3 g8f6":"f1g2:7","g1f3 d7d5 g2g3 g8f6 f1g2 e7e6":"e1g1:4","e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 c1e3":"a7a6:3","g1f3 g8f6 c2c4 e7e6":"b1c3:2,e2e3:1,g2g3:1","d2d4 g8f6 g1f3 e7e6":"c2c4:4,g2g3:1,c1f4:1","b2b3 e7e6 c1b2":"d7d5:3,f7f5:1,f8e7:1","d2d4 g8f6 c1g5 d7d5":"g5f6:3","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"e1g1:3,d2d3:3","d2d4 d7d5 g1f3 g8f6 g2g3":"e7e6:2,c7c6:2,c8f5:1,b8c6:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:3","e2e4 e7e5 g1f3 g8f6 f3e5":"f6e4:2,d7d6:1","e2e4 c7c5 g1f3 e7e6 c2c3 g8f6":"e4e5:2","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7":"f1g2:5","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7 f1g2 e8g8":"e1g1:5","g1f3 g7g6 e2e4":"f8g7:3","e2e4 e7e6 g1f3":"d7d5:7,f8e7:1","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:3","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"g8f6:2","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1":"g8f6:4","e2e4 e7e5 b1c3 b8c6":"g1f3:1,f1c4:1,g2g3:1","g2g3 g7g6 f1g2":"f8g7:4","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:6,c7c5:1,c7c6:1","d2d4 g8f6 g1f3 d7d5 c2c4 e7e6 b1c3":"f8b4:2,h7h6:2","d2d4 g8f6 g1f3 g7g6 b1c3 d7d5 c1f4":"f8g7:4","e2e4 e7e6 b1c3":"d7d5:10","e2e4 g7g6 g1f3":"f8g7:3,d7d5:1","e2e4 g7g6 g1f3 f8g7 d2d4":"c7c6:2,d7d6:1","e2e4 g8f6 b1c3 d7d5 e4d5":"f6d5:5","e2e4 c7c6 g1f3":"d7d5:9","e2e4 c7c6 g1f3 d7d5 e4d5":"c6d5:5","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5 d2d4":"b8c6:3","e2e4 e7e6 b1c3 d7d5":"d2d4:2,d2d3:1","d2d4 g8f6 b1c3":"e7e6:4,d7d5:4,d7d6:1","d2d4 g8f6 b1c3 e7e6 c1f4":"f8b4:2,d7d5:1","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6":"b1c3:2","e2e4 b7b6 g1f3":"c8b7:4","e2e4 b7b6 g1f3 c8b7 b1c3":"e7e6:3,d7d6:1","e2e4 d7d6 d2d4 g8f6 b1c3":"e7e5:5","e2e4 d7d6 d2d4 g8f6 b1c3 e7e5 g1f3":"b8d7:2","d2d4 g8f6 g1f3 d7d5":"c2c4:3,g2g3:1,c1f4:1,e2e3:1,c1g5:1","g1f3 g8f6 c2c4":"e7e6:4,g7g6:1","d2d4 g8f6 g1f3 e7e6 c2c4":"b7b6:5,f8b4:2,d7d5:1","g1f3 g8f6 g2g3 b7b6 f1g2":"c8b7:5","g1f3 g8f6 g2g3 b7b6 f1g2 c8b7 e1g1":"g7g6:4","d2d4 d7d6 g1f3":"g8f6:2,g7g6:1,b8d7:1","e2e4 c7c6 d2d4 d7d5":"e4e5:3,b1d2:2,b1c3:1,f2f3:1,f1d3:1","d2d4 d7d5 c2c4 e7e6":"g1f3:11,b1c3:8","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:4,e2e3:2","g1f3 d7d5 c2c4 d5d4":"e2e3:2,b2b4:1","e2e4 d7d5 b1c3":"d5e4:3,d5d4:1","e2e4 d7d5 b1c3 d5e4 c3e4":"g8f6:2,c7c5:1","e2e4 c7c6 b1c3 d7d5 d2d3":"g7g6:3","d2d4 g8f6 g1f3 d7d5 c2c4 e7e6":"b1c3:2","d2d4 d7d5 g1f3 e7e6":"c2c4:2,c2c3:1","d2d4 g8f6 c1g5 c7c5 d4d5":"f6e4:2,b7b5:1","e2e4 c7c6 d2d4 d7d6":"b1c3:2,e4e5:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5":"b7b6:2","e2e4 e7e5 g1f3 g8f6 f3e5 f6e4":"d1e2:2","e2e4 c7c5 c2c3 g8f6 e4e5":"f6d5:7","a2a4 c7c6":"c2c3:3,b2b3:1","e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 g1f3":"e7e6:3,b8c6:2","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:3","d2d4 g8f6 c2c4 g7g6":"b1c3:6,g2g3:1","d2d4 g7g6 c2c3":"f8g7:3","d2d4 g8f6 c1g5 f6e4 g5f4 d7d5 e2e3":"e7e6:3","d2d4 e7e6 g1f3":"g8f6:3,d7d5:3","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:3","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d6:5,d5a5:4,d5d8:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4":"g8f6:3","d2d4 e7e6 c2c4":"d7d5:1,g8f6:1,b7b6:1,f7f5:1","d2d4 g7g6 c2c4":"c7c5:3,f8g7:2,d7d6:1,g8f6:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:7","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 c3d5":"f8e7:3,d7d6:2","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5 d4c5":"e7e6:3","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:4,g8f6:3,g8e7:3,f7f5:2,c6d4:1","e2e4 c7c5 g1f3 e7e6 c2c3":"d7d5:2,g8f6:1","e2e4 b7b6":"d2d4:3","e2e4 c7c5 g1f3 b8c6 f1b5":"g7g6:3,g8f6:1,d7d6:1","e2e4 e7e5 b1c3 g8f6":"g1f3:2,g2g3:2,f2f4:2,f1c4:1","e2e4 g8f6":"e4e5:2,b1c3:2,g1f3:1","e2e4 e7e6 b1c3 d7d5 d2d4":"g8f6:3,d5e4:2,f8b4:2","e2e4 e7e6 b1c3 d7d5 d2d4 g8f6 e4d5":"e6d5:2","e2e4 g7g6 d2d4 c7c6":"b1c3:2,c2c3:1,g1f3:1,c2c4:1","e2e4 e7e6 g1f3 d7d5 b1c3":"d5d4:2,c7c5:1,g8f6:1","d2d4 g8f6 g1f3 e7e6 c2c4 b7b6 e2e3":"c8b7:4","d2d4 d7d5 b1c3 g8f6":"c1f4:4,c1g5:2","g2g3 c7c6":"f1g2:8,c2c3:1,g1f3:1","d2d4 d7d5 c2c4 d5c4 g1f3":"g8f6:3","e2e4 c7c5 b1c3 b8c6 f2f4 g7g6 g1f3":"f8g7:3","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"h7h5:4","d2d4 e7e5 d4e5":"b8c6:3,d7d6:2","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:3","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:3","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:2,c7c5:1,c7c6:1","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:3","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5":"a7a6:3","e2e4 d7d5 e4d5 d8d5":"b1c3:4,g1f3:1","g1f3 g8f6 d2d4":"d7d5:2,g7g6:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"e2e3:3","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:3,d7d5:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3":"e8g8:3","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:3,g2g3:2","b1c3 d7d6":"d2d4:2,e2e4:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c1g5:2,c4d5:2","d2d4 d7d6":"c2c4:4,g1f3:2,g2g3:1,c2c3:1","b2b3 d7d5":"c1b2:9","e2e4 c7c5 g1f3 d7d6 b1c3":"g8f6:5,a7a6:1","e2e4 e7e6 d2d3 d7d5":"b1d2:2,c1d2:1","e2e4 c7c6 g1f3 d7d5 b1c3":"a7a6:2,g8f6:1,d5e4:1","g1f3 e7e6 g2g3 d7d5":"f1g2:3","g1f3 e7e6 g2g3 d7d5 f1g2 g8f6":"e1g1:3","d2d4 d7d5 c2c4 e7e6 b1c3 a7a6":"c4d5:3","g1f3 c7c6":"g2g3:4,d2d4:1,e2e4:1","c2c4 e7e5":"g2g3:4,b1c3:2","g2g3 c7c6 f1g2 d7d5":"g1f3:3,e2e4:1,e2e3:1,c2c3:1","d2d4 c7c5 d4d5 e7e5":"b1c3:1,c2c4:1,d5e6:1","e2e4 g7g6 g1f3 c7c6":"c2c3:2,f3g1:1","e2e4 c7c5 b1c3 e7e6 g2g3":"a7a6:1,b8c6:1,b7b5:1","b2b3 g8f6":"c1b2:3","d2d4 g8f6 b1c3 d7d5 c1f4":"a7a6:2,c7c5:1","g1f3 d7d5 c2c4 e7e6":"g2g3:3,d2d4:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:4","e2e4 c7c5 g1f3 d7d6 b1c3 g8f6 d2d4":"c5d4:4","g1f3 d7d6":"g2g3:2,e2e4:1","d2d4 e7e6 c2c3":"d7d5:4","d2d4 e7e6 c2c3 d7d5 g1f3":"f8e7:2,f7f5:1,g8f6:1","g1f3 g8f6 g2g3 e7e6":"f1g2:4","g1f3 g8f6 g2g3 e7e6 f1g2 d7d5":"e1g1:4","e2e4 d7d5 e4d5 d8d5 b1c3 d5d6 d2d4":"c7c6:3","b2b3 d7d5 c1b2":"g8f6:3,c8g4:1","b2b3 g8f6 c1b2":"e7e6:2,g7g6:2","e2e4 g7g6 g1f3 f8g7 d2d4 c7c5":"c2c3:3","d2d4 g8f6 c1g5 f6e4":"g5f4:4,h2h4:1","b1c3":"c7c6:2,d7d6:2,c7c5:1,g7g6:1,d7d5:1,e7e5:1","e2e4 c7c5 b1c3 d7d6":"g2g3:3,f2f3:1,d2d4:1","d2d4 e7e5 d4e5 b8c6 g1f3":"d8e7:2,g8e7:1","b2b3 a7a5 c1b2":"a5a4:3,a8a6:1","b2b3 d7d5 c1b2 g8f6":"e2e3:2,g1f3:1","e2e4 d7d6 d2d4 g8f6":"b1c3:4","e2e4 h7h5 d2d4":"a7a5:1,g7g6:1,g8f6:1","d2d4 c7c5 d4c5":"e7e6:2,b8c6:1,d7d6:1,d8a5:1","e2e4 e7e5 d2d4 e5d4":"d1d4:4,g1f3:3,c2c3:1","e2e4 e7e5 d2d4 e5d4 d1d4 b8c6":"d4e3:2,d4c4:2","d2d4 d7d5 g1f3 g8f6 c2c4 c7c6 b1c3":"e7e6:2","e2e4 e7e5 d2d4 e5d4 g1f3 b8c6":"c2c3:2","g1f3 d7d5 c2c4 e7e6 g2g3 g8f6":"f1g2:3","d2d4 c7c5 c2c3":"c5d4:4","d2d4 c7c5 c2c3 c5d4 g1f3":"g8f6:1,d4d3:1,d4c3:1,e7e5:1","g2g3 d7d5":"f1g2:4","g2g3 d7d5 f1g2 g8f6":"b2b3:2,e2e3:1","e2e4 g7g6 d2d4 f8g7 b1c3 c7c5":"d4c5:2,d4d5:2","g1f3 d7d6 g2g3":"b8d7:2,g7g6:2","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:2","d2d4 g8f6 c1f4 d7d5 e2e3":"e7e6:2,c7c5:1","d2d4 d7d6 c2c4 g8f6":"b1c3:3","g2g3 c7c6 f1g2 d7d5 g1f3 g8f6":"e1g1:3","g1f3 c7c5 c2c4":"b7b6:1,g8f6:1,g7g6:1","e2e4 c7c5 b1c3 b8c6 g2g3":"g7g6:3","e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2":"f8g7:3"},2800:{"d2d3":"g7g6:3,c7c6:2,c7c5:1,e7e6:1,d7d5:1","g1f3":"g8f6:31,d7d5:24,g7g6:20,d7d6:10,c7c5:7,c7c6:6,e7e6:6,b7b6:4,g7g5:3,e7e5:2,b8c6:2,h7h5:1","g1f3 c7c5 g2g3":"g7g6:2,g8f6:1,d7d6:1","":"e2e4:320,d2d4:184,g1f3:145,g2g3:36,b2b3:35,c2c4:19,e2e3:10,d2d3:6,b1c3:6,h2h4:4,f2f4:4,f2f3:3,c2c3:3,a2a3:2,b2b4:2","e2e4 c7c6":"d2d4:20,b1c3:9,g1f3:6,c2c4:3,e4e5:2,d2d3:1,f1c4:1","e2e4 c7c6 b1c3 d7d5":"d2d4:4,g1f3:1","e2e4":"c7c5:83,e7e5:76,e7e6:42,c7c6:33,g7g6:32,d7d6:17,d7d5:16,g8f6:12,b7b6:7,b8c6:5,a7a6:1,a7a5:1","e2e4 c7c6 g1f3":"d7d5:4","e2e4 c7c6 g1f3 d7d5 b1c3":"d5e4:2,c8g4:1","g1f3 e7e6":"g2g3:4,b2b3:2,d2d4:2,d2d3:1,e2e4:1,c2c4:1","d2d4":"g8f6:108,d7d5:64,g7g6:25,c7c5:20,e7e6:19,d7d6:12,c7c6:10,e7e5:10,f7f5:2,a7a6:2,b7b6:2,h7h5:1","d2d4 e7e6 c2c4":"d7d5:3","d2d4 e7e6 c2c4 d7d5 b1c3":"g8f6:2,h7h6:1","e2e4 e7e5":"g1f3:72,b1c3:17,d2d4:5,f1c4:4,f2f4:2,c2c4:1,c2c3:1","e2e4 e7e5 g1f3 b8c6":"f1c4:16,f1b5:15,d2d4:11,b1c3:10","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:4,c2c3:4,e1g1:2","e2e4 g8f6 e4e5":"f6d5:6,f6e4:1","e2e4 g7g6":"d2d4:21,g1f3:2,g2g3:1,b1c3:1","e2e4 g7g6 d2d4 f8g7":"b1c3:7,c2c3:4,g1f3:3,c1e3:1,c2c4:1,h2h4:1","e2e4 e7e6":"d2d4:15,g1f3:6,d2d3:3,b1c3:2,d1e2:2,c2c4:2,e4e5:1","e2e4 e7e6 d2d4 d7d5":"b1c3:4,e4e5:3,e4d5:3,b1d2:3,f1d3:1","g1f3 d7d5 d2d4":"g8f6:4,b8c6:1","e2e4 e7e6 d2d4":"d7d5:14,c7c5:2,g8f6:1,g8e7:1,b7b6:1","d2d4 g8f6 c1g5":"f6e4:9,d7d5:6,e7e6:3,c7c5:1,b8c6:1,g7g6:1","d2d4 g8f6 c1g5 f6e4 g5f4":"d7d5:5,e7e6:2,e4f6:1,c7c5:1","b2b3":"e7e5:5,d7d5:5,c7c6:4,d7d6:3,g8f6:3,a7a5:3,e7e6:2,c7c5:1,h7h5:1","b2b3 c7c6 c1b2":"d7d5:3,d7d6:1","b2b3 c7c6 c1b2 d7d5 g1f3":"g8f6:3","g1f3 g8f6 g2g3":"g7g6:8,d7d5:1,d7d6:1","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:7","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:7","b2b3 e7e5 c1b2":"b8c6:4,e5e4:1","d2d4 g8f6 c1f4":"d7d5:4,c7c5:2,e7e6:2,d7d6:1,g7g6:1,b7b6:1","d2d4 g8f6 c1f4 d7d5 e2e3":"c7c5:3,e7e6:1","e2e4 b8c6 g1f3":"e7e6:2,d7d6:1,d7d5:1","e2e4 c7c6 b1c3 d7d6":"d2d4:2,g1f3:1,g1e2:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f1c4:6,f3d4:5","c2c4":"e7e6:5,g8f6:4,e7e5:2,g7g6:1,c7c6:1,f7f5:1,d7d5:1,c7c5:1","e2e4 e7e5 d2d4 e5d4":"g1f3:2,d1d4:1","g1f3 c7c6":"g2g3:6,c2c3:2,f3e5:1,d2d4:1,d2d3:1,b2b3:1","d2d4 g8f6":"c2c4:27,g1f3:15,c1g5:10,b1c3:6,c1f4:6,c2c3:2,e2e4:1,e2e3:1","d2d4 g8f6 c1g5 g7g6":"g5f6:3","d2d4 g8f6 c1g5 g7g6 g5f6 e7f6":"c2c4:3","e2e4 g7g6 b1c3":"f8g7:7,d7d5:1","e2e4 e7e5 g1f3":"b8c6:47,g8f6:8,f7f5:3,d7d5:2,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:8,g8f6:6,g8e7:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:5","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1":"b7b5:4","d2d4 e7e6 c2c3":"d7d5:2,g8e7:1","e2e4 g8f6":"b1c3:5,e4e5:4,g1f3:1,d2d4:1","g1f3 g8f6":"g2g3:9,d2d4:7,c2c4:6,b2b3:5,d2d3:1,e2e3:1","g1f3 g8f6 g2g3 d7d5":"f1g2:7","g1f3 g8f6 g2g3 d7d5 f1g2 c7c5":"e1g1:4","b2b3 d7d5 c1b2":"c7c6:1,g8f6:1,d5d4:1,e7e6:1,c8f5:1","e2e4 c7c5":"g1f3:49,c2c3:7,b1c3:6,g2g3:2,d2d3:1,d2d4:1","e2e4 c7c5 g1f3 e7e6":"d2d4:8,c2c3:3,b2b3:2,f1e2:1,g2g3:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:7","g1f3 g7g6 c2c4":"f8g7:3","e2e4 e7e6 g1f3":"d7d5:10,c7c5:1,f8e7:1","e2e4 e7e6 g1f3 d7d5 b1c3":"g8f6:2,f7f5:1,d5d4:1","e2e4 c7c6 d2d4":"d7d5:15","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:4","e2e4 c7c5 g1f3":"d7d6:26,e7e6:19,b8c6:14,g7g6:5,a7a6:1,b7b6:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:9","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"g8f6:5,b8c6:2","b2b3 c7c6":"c1b2:5","b2b3 c7c6 c1b2 d7d5":"e2e3:2,d2d3:1,c2c3:1,b1c3:1","e2e4 b8c6":"g1f3:3,b1c3:1","e2e4 b8c6 g1f3 e7e5":"f1b5:2,f1c4:1","d2d4 c7c6 c2c4":"d7d5:4","d2d4 d7d5":"c2c4:24,g1f3:8,b1c3:4,c1f4:3,e2e3:3,c2c3:2,c1g5:1","d2d4 d7d5 c2c4 c7c6":"c4d5:3","d2d4 d7d5 c2c4 c7c6 c4d5 c6d5":"b1c3:3","d2d4 c7c6":"c2c3:4,c2c4:3,e2e3:1,g1f3:1","b2b3 g8f6":"c1b2:7,e2e3:1","e2e4 e7e5 f1c4 g8f6":"d2d3:3,b1c3:1","e2e4 c7c6 d2d4 d7d5":"b1c3:6,e4e5:5,e4d5:4,f2f3:2,b1d2:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:6","e2e4 e7e6 g1f3 d7d5":"b1c3:4,e4e5:1","g1f3 g8f6 b2b3":"g7g6:4,c7c5:1","e2e4 g8f6 b1c3 d7d5":"e4d5:2,e4e5:1","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:2,a7a6:1,g8f6:1,d7d6:1","e2e4 e7e5 d2d4":"e5d4:2,b8c6:2","e2e4 e7e5 b1c3":"g8f6:3,b8c6:2","d2d4 g8f6 c2c4 g7g6":"b1c3:8,g2g3:1,g1f3:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:6","d2d4 g8f6 c2c4":"g7g6:16,e7e6:11,c7c5:5,b7b6:1","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:4,d7d5:1,c7c5:1","e2e4 g7g6 d2d4":"f8g7:16,d7d5:2","e2e4 g7g6 d2d4 f8g7 b1c3":"d7d6:5,c7c6:5,c7c5:2,e7e6:1","d2d4 b7b6":"c2c4:3,e2e4:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"d2d4:5,f1b5:2","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4":"f3d4:4","e2e4 d7d6":"d2d4:8,b1c3:3,g1f3:2","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:8,d7d5:4","d2d4 g8f6 c2c4 e7e6":"b1c3:7,g1f3:6,c1g5:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"b1c3:3","d2d4 g8f6 g1f3":"g7g6:12,e7e6:6,d7d5:5,c7c5:3,d7d6:2,b7b6:1","e2e4 c7c5 g1f3 b8c6 c2c3":"d7d5:2,g8f6:1,g7g6:1","e2e4 c7c6 b1c3 d7d5 d2d4 d5e4":"c3e4:3","g1f3 b7b6":"g2g3:3,d2d4:1","d2d4 c7c5 c2c3":"c5d4:4,d8c7:1","e2e4 c7c5 g1f3 b8c6":"b1c3:4,d2d4:4,f1b5:3,b2b4:1,d2d3:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"e1g1:3,d2d3:3","e2e4 c7c5 b1c3 d7d6":"g2g3:2,f2f4:1","e2e4 e7e5 g1f3 g8f6":"f3e5:8,b1c3:3,f1c4:1,d2d4:1","e2e4 e7e5 g1f3 g8f6 b1c3 b8c6":"f1c4:2","d2d4 d7d6":"b1c3:4,e2e4:3,g1f3:2,c2c3:1,c1g5:1,c1f4:1","e2e4 e7e6 d2d4 d7d5 b1d2":"c7c5:1,h7h6:1,e6e5:1","e2e4 d7d5 e4d5":"d8d5:6,g8f6:3,c8g4:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:2,d5d8:1,d5g2:1","g2g3":"c7c6:11,e7e5:3,g8f6:3,d7d5:3,e7e6:2,g7g6:1,c7c5:1,h7h5:1","d2d4 g7g6":"e2e4:6,c2c3:3,c2c4:2,g1f3:2,b1c3:1,d4d5:1,h2h4:1","d2d4 g7g6 e2e4 f8g7":"c2c3:3,b1c3:1","g1f3 d7d5":"g2g3:22,e2e3:7,d2d4:5,b2b3:4,c2c4:2,d2d3:2,c2c3:1","g1f3 d7d5 g2g3 g8f6":"f1g2:7","e2e4 c7c6 g1f3 d7d5":"b1c3:4,e4d5:1","d2d4 d7d5 b1c3 g8f6":"c1g5:2,c1f4:1","d2d4 g8f6 b1c3 d7d5":"c1f4:4,c1g5:1","e2e4 d7d6 g1f3":"g8f6:2,e7e5:1,c7c5:1,c7c6:1","g1f3 d7d5 g2g3 c7c6":"f1g2:5,d2d3:1","g1f3 g7g6":"g2g3:11,d2d4:4,b2b3:2,e2e3:1,h2h4:1","g1f3 g7g6 g2g3 f8g7":"f1g2:7,d2d4:1","g1f3 g7g6 g2g3":"f8g7:6,c7c6:1","d2d4 g8f6 g1f3 g7g6":"c2c4:3,c1g5:1,b1c3:1","g1f3 d7d5 g2g3":"g8f6:7,e7e6:2,c7c6:2,g7g6:1,b8c6:1,b7b6:1","g1f3 d7d5 g2g3 g8f6 f1g2":"e7e6:3,g7g6:2,c7c5:1","g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1":"b8d7:2","e2e4 c7c5 g1f3 d7d6":"d2d4:7,f1b5:3,b1c3:2,c2c3:2,d2d3:1,b2b3:1,f1c4:1","g1f3 c7c5":"g2g3:3,b2b3:2,e2e4:1,e2e3:1","e2e4 e7e5 g1f3 g8f6 b1c3":"f8b4:2,d7d6:1","e2e4 e7e6 d2d4 d7d5 b1c3":"g8f6:4,d5e4:3","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5":"f6d7:3","b2b3 d7d6 c1b2":"b8d7:1,c7c6:1,g7g6:1","d2d4 d7d5 c2c4":"e7e6:21,d5c4:4,c7c6:4,g8f6:1","e2e3":"d7d5:3,e7e5:2,e7e6:2,g8f6:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"h2h4:3","e2e4 c7c5 b1c3":"e7e6:3,d7d6:2,b8c6:2,b7b6:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:5,e8g8:2","d2d4 d7d6 e2e4":"g8f6:2,g7g6:2,e7e5:1","d2d4 g7g6 c2c4":"f8g7:2,g8f6:1,c7c5:1","b2b3 g8f6 c1b2 g7g6":"e2e3:1,b1c3:1,e2e4:1,g2g4:1","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"f1d3:2","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:5,c6c5:1","d2d4 e7e6":"g1f3:8,c1g5:2,c1f4:2,c2c3:2,c2c4:2","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:3,g7g6:1","g1f3 d7d6 g2g3":"g8f6:3,g7g6:3","e2e4 d7d5":"e4d5:10,b1c3:5,g1f3:1,d2d4:1","e2e4 d7d5 e4d5 d8d5":"b1c3:5,g1f3:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"d2d4:2","e2e4 e7e5 b1c3 b8c6":"g2g3:6,g1f3:1","e2e4 e7e5 b1c3 b8c6 g2g3 g8f6":"f1g2:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:6","e2e4 d7d6 d2d4 g8f6":"b1c3:6","g1f3 g8f6 c2c4 e7e6":"g2g3:3,b1c3:2","g1f3 g8f6 c2c4 e7e6 g2g3 d7d5":"f1g2:3","d2d4 b7b6 c2c4 c8b7":"b1c3:2,g1f3:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:8,a7a6:3,c7c6:2,h7h6:1","e2e4 e7e5 b1c3 g8f6":"g2g3:5,f1c4:4,g1f3:1","e2e4 c7c6 b1c3":"d7d5:7","d2d4 c7c5 d4d5":"g8f6:4,d7d6:4,b7b5:1","d2d4 c7c5 d4d5 g8f6 b1c3":"d7d6:2,e7e6:1","c2c4 e7e6":"b1c3:4,g2g3:3,g1f3:2,b2b3:1","c2c4 e7e6 g2g3 d7d5":"g1f3:2,f1g2:1","e2e4 c7c6 c2c4 d7d5":"e4d5:2,c4d5:1","d2d4 d7d5 g1f3":"g8f6:12,c7c6:3,c7c5:2,e7e5:1,e7e6:1","g2g3 c7c6 f1g2":"d7d5:9,d7d6:1","g2g3 c7c6 f1g2 d7d5 e2e3":"g8f6:3,c8g4:1","g2g3 c7c6 f1g2 d7d5 e2e3 g8f6 g1e2":"b8d7:3","e2e4 g8f6 e4e5 f6d5":"d2d4:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6":"g1f3:3","d2d4 c7c5":"d4d5:5,c2c3:2,g1f3:1","e2e4 b7b6":"d2d4:3,g1f3:2","e2e4 b7b6 d2d4 c8b7":"f1d3:2,b1c3:1","e2e4 e7e6 d2d3":"d7d5:3,f8e7:1","e2e4 e7e5 g1f3 g8f6 f3e5 f6e4":"d1e2:5","e2e4 e7e5 g1f3 g8f6 f3e5 f6e4 d1e2 d8e7":"e2e4:5","e2e4 e7e5 g1f3 g8f6 f3e5 f6e4 d1e2 d8e7 e2e4 d7d6":"d2d4:5","g2g3 e7e5 f1g2":"b8c6:2,e5e4:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:7,g8f6:4,d7d6:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:9,f8c5:2,g7g6:1","d2d4 d7d5 c2c4 e7e6 g1f3":"a7a6:2,g8f6:2,c7c5:1","e2e4 d7d5 b1c3":"d5e4:2,c7c5:1","e2e4 d7d6 d2d4 g8f6 b1c3 e7e5":"g1f3:3","g2g3 d7d5":"f1g2:12","d2d4 d7d6 e2e4 g8f6":"b1c3:3","d2d4 g8f6 c1g5 e7e6":"e2e4:3","f2f4":"d7d5:1,d7d6:1,g8f6:1","g1f3 d7d5 d2d4 g8f6 c2c4":"e7e6:3","d2d4 e7e6 g1f3 d7d5":"c2c4:1,c1f4:1,b1d2:1,b1c3:1,c2c3:1","d2d4 d7d5 b1c3":"b8c6:2,g8f6:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:6","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:5","g1f3 g8f6 c2c4":"g7g6:4,e7e6:2,b7b6:1,d7d5:1","e2e4 d7d5 e4d5 g8f6":"b1c3:1,d2d4:1,f1b5:1","g2g3 d7d5 f1g2 c7c6":"g1f3:2,d2d3:2,c2c4:1","g1f3 g8f6 d2d4":"d7d5:2,g7g6:2,c7c5:1,b7b6:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1":"f6e4:2,d7d6:2","e2e4 g8f6 e4e5 f6d5 d2d4":"d7d6:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4":"d5b6:3","d2d4 e7e5":"d4e5:4","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:6","c2c4 e7e6 b1c3":"d7d5:4","g2g3 g7g6":"f1g2:5","g2g3 g7g6 f1g2 f8g7":"g1f3:4,e2e3:1","d2d4 g8f6 c1g5 c7c5":"d4d5:2,c2c3:1","g1f3 g8f6 b2b3 g7g6":"c1b2:3","g1f3 g8f6 b2b3 g7g6 c1b2 f8g7":"g2g3:2","b2b3 g8f6 c1b2":"g7g6:2,d7d5:1","d2d4 d7d5 c2c3":"e7e6:2,c7c6:2,c7c5:1,g8f6:1","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:3","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"f8d6:2","d2d4 d7d5 c2c4 c7c6 c4d5":"c6d5:3","d2d4 d7d5 c2c4 c7c6 c4d5 c6d5 b1c3":"g8f6:2","g1f3 g7g5":"g2g3:2,d2d4:1,b2b3:1,e2e4:1,f3g5:1","d2d4 g8f6 g1f3 g7g6 g2g3":"f8g7:4","g2g3 d7d5 f1g2 e7e5":"c2c4:3,e2e4:1","d2d4 c7c6 c2c3 d7d5":"g1f3:3","d2d4 c7c6 c2c3 d7d5 g1f3 g8f6":"e2e3:2","e2e4 c7c6 c2c4":"d7d5:2,d7d6:1","d2d4 d7d5 c1f4":"g8f6:3,c7c5:2","d2d4 d7d5 c2c4 e7e6 b1c3 a7a6 c4d5":"e6d5:3","g1f3 g7g5 f3g5":"e7e5:3","e2e4 e7e6 b1c3":"d7d5:4","e2e4 e7e6 b1c3 d7d5 d2d4":"g8f6:2,d5e4:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:8","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"f8c5:4,g8f6:2","d2d4 e7e5 b1c3":"e5d4:3","d2d4 e7e5 b1c3 e5d4 d1d4":"b8c6:2,g8f6:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"c1d2:2","d2d4 g8f6 c2c3":"e7e6:5,d7d5:1,c7c5:1,d7d6:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:5","g1f3 g7g6 d2d4":"f8g7:4,c7c5:1","d2d4 d7d5 c2c4 d5c4 g1f3":"g8f6:2,a7a6:1","e2e4 d7d6 d2d4":"g8f6:4,g7g6:3,c7c6:1,e7e6:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:18","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:15","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:9,b8c6:4,g7g6:2","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5":"f8e7:4","d2d4 g8f6 c1f4 g7g6":"e2e3:2,b1c3:1","e2e4 c7c5 g1f3 g7g6 c2c3":"d7d5:3","g1f3 c7c6 g2g3 d7d5":"f1g2:5","g1f3 c7c6 g2g3 d7d5 f1g2 g8f6":"e1g1:4","d2d4 d7d5 g1f3 g8f6 c2c4":"e7e6:2,g7g6:1,c7c6:1","e2e4 e7e5 g1f3 d7d6":"d2d4:4,b1c3:1,f1c4:1","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4":"f3d4:2","d2d4 c7c5 d4d5 d7d6 b1c3":"g8f6:2,g7g6:1","g1f3 d7d6 g2g3 g7g6 f1g2":"f8g7:3","g1f3 d7d6 g2g3 g7g6 f1g2 f8g7 e1g1":"b8c6:3","e2e4 c7c5 c2c3":"g8f6:5,e7e6:2,d7d6:1","e2e4 c7c5 c2c3 g8f6 e4e5":"f6d5:5","g2g3 g8f6 f1g2":"g7g6:2,d7d5:1","g1f3 g7g6 g2g3 f8g7 f1g2":"d7d6:2,g8f6:2,c7c5:1","d2d4 e7e5 d4e5 b8c6":"g1f3:3","d2d4 e7e5 c2c3":"e5d4:2,e5e4:1,f7f6:1","d2d4 d7d5 c2c4 d5c4":"g1f3:3,e2e4:2,e2e3:1","g2g3 g8f6":"f1g2:5","d2d4 g7g6 e2e4":"f8g7:6,c7c6:1,d7d6:1,g8f6:1","e2e4 c7c5 c2c3 d7d5":"e4d5:4","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:3","d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 b1c3":"e8g8:3","g2g3 d7d6":"f1g2:7","g2g3 d7d6 f1g2 b8d7":"g1f3:3","d2d3 g7g6":"b1d2:2,c1h6:1","d2d4 d7d5 g1f3 g8f6 c1f4":"g7g6:2,e7e6:2,c7c5:1","e2e4 d7d5 b1c3 d5e4":"c3e4:3","e2e4 g8f6 b1c3":"d7d5:3,e7e5:1","g1f3 d7d6":"d2d4:2,g2g3:2,b2b3:1","d2d4 g8f6 c2c3 e7e6 g1f3":"c7c5:3,d7d5:2","d2d4 d7d5 c2c4 e7e6":"b1c3:6,g1f3:6,c4d5:2","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c4d5:3","b1c3":"c7c5:3,g7g6:2,g8f6:1,d7d5:1,c7c6:1","g1f3 d7d5 e2e3 g8f6":"c2c4:4,b2b3:1","g1f3 d7d5 e2e3 g8f6 c2c4 e7e6":"b1c3:2","g1f3 g8f6 b2b3 g7g6 c1b2":"f8g7:4","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:4","d2d4 d7d6 g1f3":"c7c6:1,g8f6:1,g7g6:1,b8d7:1,c8g4:1","d2d4 g8f6 g1f3 g7g6 c1f4":"f8g7:3","g1f3 g7g6 g2g3 g8f6":"f1g2:3","g1f3 g7g6 g2g3 g8f6 f1g2 f8g7":"e1g1:3","d2d4 e7e6 g1f3":"d7d5:3,c7c5:1,g8f6:1,f7f5:1","g1f3 b7b6 g2g3 c8b7":"f1g2:3","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5":"g1f3:3","d2d4 g8f6 g1f3 d7d5 c1f4":"c7c5:3","b2b3 d7d5":"c1b2:5","d2d4 g8f6 c2c4 e7e6 g1f3":"b7b6:2,d7d5:1","d2d4 c7c6 c2c3":"d7d5:2,b7b6:1","d2d4 g7g6 g1f3":"f8g7:2,g8f6:1,d7d6:1","g1f3 g7g6 g2g3 f8g7 f1g2 g8f6":"e1g1:3","g1f3 g7g6 d2d4 f8g7 c2c4":"d7d6:1,c7c5:1,g8f6:1","e2e4 e7e5 b1c3 g8f6 g2g3 d7d5":"e4d5:3","d2d4 d7d5 g1f3 g8f6":"c1f4:2,g2g3:2,c2c4:2","d2d4 g8f6 g1f3 e7e6":"c1g5:1,c2c4:1,c1f4:1","g1f3 d7d5 g2g3 b8c6":"d2d4:2,f1g2:1","e2e4 c7c5 g1f3 e7e6 b1c3":"a7a6:2,b8c6:2","e2e4 d7d6 d2d4 g8f6 b1c3":"g7g6:1,e7e5:1,b8d7:1,c7c6:1","e2e4 e7e6 g1f3 d7d5 d2d3":"g8f6:2,d5e4:1","e2e4 g7g6 d2d4 c7c6":"b1c3:2,c1e3:1","d2d4 d7d5 c1f4 g8f6 e2e3":"g7g6:1,c7c5:1,c8g4:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6":"e1g1:3","e2e4 b7b6 d2d4":"c8b7:4,e7e6:1","e2e4 b7b6 d2d4 c8b7 b1c3":"e7e6:3,g7g6:1","b1c3 g7g6":"g1f3:1,h2h4:1,e2e4:1","d2d4 d7d5 c2c4 d5c4 g1f3 g8f6":"e2e3:3","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"b1c3:3","d2d4 e7e6 g1f3 g8f6":"e2e3:1,c2c4:1,b1c3:1","c2c4 e7e6 b1c3 d7d5":"d2d4:2,c4d5:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3":"g8f6:3","d2d4 c7c5 d4d5 g8f6":"c2c4:2,g1f3:1","e2e4 c7c5 g1f3 d7d6 b1c3":"g8f6:2,g7g6:1","e2e4 c7c5 c2c3 d7d5 e4d5 d8d5":"d2d4:2","c2c3":"c7c6:2,e7e5:1,d7d5:1","c2c4 g8f6":"g1f3:2,b1c3:1","g1f3 d7d5 d2d4 g8f6":"c2c4:3,e2e3:1","d2d4 g8f6 g1f3 d7d5":"c1f4:2,e2e3:1,c2c4:1,g2g3:1,c1g5:1","g2g3 d7d5 f1g2":"g8f6:3","d2d4 g8f6 g1f3 e7e6 c1f4":"b7b6:2,c7c5:1","d2d4 g7g6 e2e4 f8g7 c2c3":"d7d6:2,c7c5:1,c7c6:1","e2e4 g7g6 d2d4 f8g7 g1f3":"c7c5:1,c7c6:1,d7d6:1","d2d4 g8f6 g1f3 g7g6 c2c4 f8g7":"b1c3:2","b2b3 e7e5":"c1b2:6","e2e4 a7a5":"g1f3:2,d2d4:1","d2d4 g8f6 c1g5 d7d5 g5f6":"g7f6:2,e7f6:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"d8b6:2","d2d4 c7c5 c2c4":"c5d4:3","e2e3 e7e5":"d2d4:2,d2d3:1","e2e4 c7c5 g1f3 d7d6 f1b5":"c8d7:3,b8d7:1","b2b3 e7e6":"c1b2:3","g1f3 c7c5 c2c4":"b8c6:2,g7g6:1","b2b3 e7e5 c1b2 b8c6":"g1f3:3","g2g3 d7d6 f1g2 g8f6":"e2e3:2,g1f3:2","g1f3 g7g6 d2d4 f8g7":"g2g3:2,c2c4:1,c1f4:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"f8e7:2","d2d4 g8f6 c1g5 d7d5 e2e3":"c8f5:1,c7c5:1,g7g6:1"},2900:{"":"e2e4:308,d2d4:231,g1f3:144,g2g3:34,b2b3:29,c2c4:26,e2e3:8,b1c3:7,d2d3:5,c2c3:4,f2f4:3,g2g4:2,h2h4:1,a2a3:1","g2g3 d7d5":"f1g2:9","g2g3 d7d5 f1g2 g8f6":"g1f3:3,d2d3:1","e2e4 c7c5":"g1f3:81,b1c3:11,c2c3:6,d2d4:5,c2c4:1,e4e5:1","g1f3":"d7d5:40,g8f6:39,g7g6:11,c7c5:10,c7c6:9,e7e6:8,b8c6:6,d7d6:5,b7b6:5,e7e5:5,h7h5:2,b7b5:1,h7h6:1,g7g5:1,f7f5:1","g1f3 d7d5 g2g3":"g8f6:6,c7c5:4,b8c6:3,c7c6:2,e7e6:2,g7g6:1,b8d7:1,c8g4:1","e2e4 e7e5":"g1f3:48,b1c3:5,f1c4:3,f2f3:2,f2f4:2,d2d4:1,d2d3:1,f1e2:1,d1h5:1","e2e4 e7e5 g1f3 b8c6":"f1b5:11,f1c4:11,d2d4:4,b1c3:2,d2d3:1,g2g3:1","g1f3 d7d6":"g2g3:7,e2e3:4,d2d4:2,d2d3:1,e2e4:1,c2c4:1","e2e4":"c7c5:81,e7e5:71,c7c6:48,e7e6:30,d7d5:26,d7d6:19,g8f6:17,g7g6:17,b7b6:6,b8c6:5,a7a5:2,g7g5:1,f7f6:1","e2e4 c7c5 g1f3":"d7d6:27,b8c6:12,e7e6:9,g8f6:4,g7g6:4,a7a6:2","b2b3":"d7d5:8,g8f6:5,c7c6:4,c7c5:3,e7e6:2,g7g6:2,e7e5:1,b7b6:1,f7f5:1","b2b3 c7c6 c1b2":"d7d5:3","b2b3 c7c6 c1b2 d7d5 b1c3":"g8f6:2,b8d7:1","d2d4":"g8f6:100,d7d5:40,c7c6:15,d7d6:14,g7g6:12,e7e6:10,c7c5:10,e7e5:8,b7b6:2,b8c6:2,a7a5:2,f7f5:2,h7h6:1,a7a6:1,f7f6:1","d2d4 e7e6 b1c3":"d7d5:3,g8f6:2","d2d4 g8f6 c2c4":"e7e6:13,g7g6:12,c7c5:4,d7d6:2,c7c6:1,e7e5:1,a7a6:1","d2d4 d7d5":"c2c4:20,c1f4:9,g1f3:8,b1c3:8,e2e3:2","d2d4 d7d5 c2c4 e7e6":"b1c3:8,g1f3:4","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c1g5:2,c4d5:2","d2d4 g8f6":"c2c4:38,g1f3:21,c1f4:11,c1g5:9,b1c3:3,c2c3:1,e2e4:1,e2e3:1","d2d4 g8f6 c2c4 e7e6":"b1c3:15,g1f3:4,g2g3:1","d2d4 e7e6":"c2c4:6,g1f3:6,b1c3:4,e2e4:2,c2c3:2,c1f4:1","d2d4 e7e6 c2c4 f8b4":"c1d2:2,b1c3:1","d2d4 e7e5":"d4e5:4,g1f3:2,c2c3:1,c1f4:1","g1f3 c7c6":"g2g3:5,e2e3:3,d2d3:2,e2e4:2","g1f3 c7c6 g2g3 d7d5":"f1g2:4","g1f3 c7c6 g2g3 d7d5 f1g2 g8f6":"e1g1:3","b2b3 d7d5 c1b2":"g8f6:3,c7c6:2,c8f5:1,c8g4:1,c7c5:1","b2b3 d7d5 c1b2 g8f6 e2e3":"c8f5:3","g1f3 g8f6":"g2g3:25,c2c4:5,d2d4:5,d2d3:4,b2b3:2,e2e4:1","g1f3 g8f6 d2d3 g7g6":"g2g3:2,c1h6:1","g1f3 b7b6":"d2d3:1,g2g3:1,b2b3:1","d2d4 g7g6 c2c3":"f8g7:4,g8f6:1","g1f3 d7d5":"g2g3:15,c2c4:6,e2e3:4,b2b3:4,d2d4:3,d2d3:1","g1f3 d7d5 g2g3 c7c6":"f1g2:4,c2c4:1","g1f3 g8f6 g2g3 g7g6":"f1g2:8,b2b3:1","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:8","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8":"c2c4:6","e2e4 e7e5 g1f3":"b8c6:35,g8f6:10,d7d6:5,d7d5:4,f7f6:3,f7f5:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:6,g8f6:4,f8c5:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 d2d3":"f8c5:3","b2b3 g8f6":"c1b2:3","g1f3 c7c6 d2d3":"d7d5:2,d7d6:1","e2e4 e7e6 d2d4":"d7d5:17,g8e7:1,b8c6:1,c7c5:1","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:4","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3":"g8f6:2","d2d4 d7d5 g1f3":"g8f6:9,e7e6:1","g1f3 d7d5 b2b3":"e7e6:1,g8f6:1,c7c6:1","g1f3 g7g6":"g2g3:4,h2h4:2,d2d4:1,b2b3:1,c2c4:1","e2e4 c7c6":"d2d4:18,b1c3:10,g1f3:4,e4e5:3,c2c4:1","e2e4 c7c6 e4e5 d7d5":"g1f3:2,d2d4:1","g1f3 c7c6 g2g3":"d7d6:2,d7d5:1,g7g6:1","e2e4 d7d6 g1f3":"g8f6:2,b8c6:1","e2e4 c7c6 d2d4":"d7d5:20,b8a6:1","c2c4":"g8f6:8,e7e6:6,c7c6:4,c7c5:3,g7g6:3,e7e5:3,b7b6:2,g8h6:1,h7h5:1","e2e4 e7e5 g1f3 d7d6":"d2d4:6,f1c4:1","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4":"f3d4:6","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4 g8f6":"b1c3:6","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4 g8f6 b1c3 f8e7":"f1e2:3,c1f4:3","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:4,f8c5:1","e2e4 b8c6 g1f3":"g8f6:2,d7d5:1,d7d6:1","e2e4 g8f6 e4e5":"f6d5:8,g7g6:1","e2e4 e7e6":"d2d4:15,g1f3:5,b1c3:3,d2d3:2,e4e5:2,b2b3:1","e2e4 e7e6 d2d4 d7d5":"b1c3:6,b1d2:6,e4e5:2,e4d5:1","b1c3":"d7d5:5,c7c6:1","e2e4 g8f6":"e4e5:6,d2d3:1,b1c3:1","e2e4 g8f6 e4e5 f6d5":"d2d4:2,b1c3:2,c2c4:1,f2f4:1","d2d4 d7d5 c1f4 g8f6":"e2e3:4","d2d4 g8f6 c2c4 c7c5":"d4d5:2,b1c3:1","d2d4 g7g6 g1f3":"f8g7:3","e2e4 c7c5 c2c3":"g8f6:5,d7d5:4,e7e6:3,d7d6:1","e2e4 c7c5 c2c3 e7e6 d2d4":"d7d5:2,c5d4:1","d2d4 d7d5 c2c4 c7c6":"g1f3:2,b1c3:1,c4d5:1","d2d4 d7d6 c2c4":"g8f6:1,c8d7:1,e7e5:1","g1f3 d7d6 g2g3":"g8f6:1,g7g6:1,e7e5:1","d2d4 c7c6 e2e3":"d7d5:3","d2d4 c7c6 e2e3 d7d5 g1f3":"g8f6:2,b8d7:1","e2e4 c7c6 g1f3 d7d5":"e4d5:2,b1c3:1","e2e4 e7e5 g1f3 b8c6 f1c4":"f8c5:9,g8f6:4,a7a6:1","e2e4 e7e6 g1f3 d7d5":"b1c3:2,e4d5:1,e4e5:1","c2c4 e7e6 g2g3":"d7d5:2,g8f6:1","e2e4 d7d6 b1c3":"g8f6:4,c7c6:1,e7e5:1","g1f3 c7c5":"c2c4:4,g2g3:2","g1f3 c7c5 c2c4 b8c6":"b1c3:2,g2g3:1","e2e4 c7c5 g1f3 d7d6":"d2d4:21,f1b5:5,c2c3:3,b1c3:3,f1c4:1,b2b3:1","e2e4 c7c5 g1f3 d7d6 c2c3 g8f6":"h2h3:2","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:6","d2d4 g8f6 g1f3 d7d5":"c1f4:3,c2c4:2,g2g3:1,e2e3:1","e2e4 d7d6":"d2d4:11,g1f3:2,b1c3:1,e4e5:1,c2c4:1","g2g3":"d7d5:4,g8f6:3,c7c6:3,e7e5:3,d7d6:2,h7h5:1,c7c5:1,g7g6:1","d2d4 e7e6 g1f3 d7d5":"c1f4:2,c1g5:1,g2g3:1","d2d4 g8f6 g1f3 c7c5":"d4d5:2,c2c3:1,e2e3:1","e2e4 e7e6 d2d4 d7d5 b1d2":"c7c5:4,a7a6:1,g8f6:1,c7c6:1","e2e4 c7c5 c2c3 d7d5 e4d5":"d8d5:3,g8f6:1","e2e4 c7c5 c2c3 d7d5 e4d5 d8d5 d2d4":"b8c6:2","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:2,e7e6:1,g7g6:1","e2e4 c7c6 d2d4 d7d5":"e4e5:7,e4d5:4,f2f3:3,b1c3:2,b1d2:1","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"g1f3:2","d2d3":"d7d5:3,b8c6:2,d7d6:2,e7e6:2,g7g6:1,b7b6:1","d2d4 g8f6 c2c4 g7g6 g1f3":"f8g7:3","e2e4 g7g6 b1c3":"f8g7:3,d7d5:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:4","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"g8f6:2","c2c4 e7e6":"b1c3:3,g2g3:2,g1f3:1","e2e4 d7d5":"e4d5:14,d2d4:2,g1f3:2,b1c3:2","e2e4 d7d5 e4d5 d8d5":"b1c3:5,g1f3:2,d1f3:1","d2d4 g8f6 c1f4":"e7e6:4,g7g6:2,d7d6:1,d7d5:1,c7c5:1","d2d4 g8f6 c1f4 e7e6 e2e3":"b7b6:2,c7c5:2","e2e4 g7g6 d2d4":"f8g7:7","e2e4 d7d6 d2d4 g7g6":"c1e3:1,b1c3:1,f2f3:1","d2d4 g8f6 b1c3":"d7d5:6,d7d6:1,g7g6:1","d2d4 g8f6 b1c3 d7d5 c1f4":"a7a6:2,c7c5:1,e7e6:1,g7g6:1","d2d4 g8f6 g1f3":"e7e6:10,c7c5:8,d7d5:6,g7g6:6,d7d6:2,c7c6:1,b7b6:1","g2g3 c7c6":"f1g2:3","g2g3 c7c6 f1g2 d7d5":"g1f3:2,c2c4:1","d2d4 e7e5 d4e5":"b8c6:4,f7f6:1,d7d6:1","d2d4 e7e5 d4e5 b8c6 g1f3":"d8e7:4","d2d4 g7g6":"g1f3:5,c1f4:2,c2c3:2,c2c4:2,b1c3:1,e2e4:1","d2d4 g7g6 g1f3 f8g7":"g2g3:2,e2e4:1,c2c4:1,c1f4:1","e2e4 c7c6 g1f3":"d7d5:14,g7g6:1,d7d6:1,e7e5:1","e2e4 c7c6 g1f3 d7d5 d2d3":"b8d7:1,g7g6:1,d5e4:1","e2e4 c7c5 g1f3 e7e6":"d2d4:15,c2c3:5,b1c3:2,c2c4:1,d2d3:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:11","c2c4 g8f6":"g2g3:2,b1c3:1","e2e4 e7e6 d2d4 d7d5 b1c3":"g8f6:2,f8b4:1","e2e4 c7c5 g1f3 a7a6":"b2b3:1,g2g3:1,c2c3:1","b2b3 c7c5 c1b2":"b8c6:2,d7d5:1","g1f3 g8f6 g2g3 d7d5":"f1g2:6","g1f3 g8f6 g2g3 d7d5 f1g2 e7e6":"e1g1:3","g2g3 e7e5":"f1g2:3","g2g3 e7e5 f1g2 b8c6":"d2d3:1,g2e4:1,c2c4:1","d2d4 d7d5 g1f3 g8f6 c1f4":"c7c5:2,e7e6:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"e2e3:7","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8":"f1d3:3","d2d4 d7d5 b1c3":"g8f6:2,c7c6:1","e2e4 c7c6 b1c3":"d7d5:6","g1f3 g8f6 d2d3":"g7g6:2,e7e5:1,e7e6:1,b8c6:1","d2d4 g8f6 c1g5 e7e6":"b1d2:2,e2e4:2","e2e4 e7e5 b1c3 b8c6":"g1f3:2,f1c4:2","g1f3 c7c5 g2g3":"g8f6:2,b8c6:1,d7d5:1,g7g6:1","g1f3 d7d5 c2c4":"e7e6:3,d5d4:2,g7g6:1","d2d4 g8f6 g1f3 c7c5 d4d5":"g7g6:5","d2d4 g8f6 g1f3 c7c5 d4d5 g7g6 b1c3":"b7b5:2","d2d4 c7c5":"d4d5:10,c2c3:7,g1f3:4,b1c3:3,e2e3:2,d4c5:1","d2d4 c7c5 d4d5 e7e6":"e2e4:1,c2c4:1,b1c3:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:17,d1d4:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:13","g1f3 d7d5 g2g3 g8f6 f1g2":"g7g6:3,c7c5:1,b7b6:1,c8f5:1","g1f3 d7d5 g2g3 g8f6 f1g2 g7g6 e1g1":"f8g7:3","e2e4 d7d5 e4d5":"d8d5:11,c7c6:4,g8f6:4","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:4,d5d8:2","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4":"g8f6:4","g1f3 g8f6 g2g3 b7b6":"f1g2:6","g1f3 g8f6 g2g3 b7b6 f1g2 c8b7":"e1g1:6","e2e4 e7e5 d2d4":"b8c6:2,e5d4:2","g1f3 g8f6 c2c4":"e7e6:4,g7g6:2","g1f3 g8f6 c2c4 e7e6 b1c3":"d7d5:3","d2d4 d7d5 g1f3 g8f6":"g2g3:2,c2c4:1,c2c3:1,c1f4:1","e2e4 c7c6 b1c3 d7d5 d2d4":"d5e4:3","e2e4 c7c6 b1c3 d7d5 d2d4 d5e4 c3e4":"g8f6:2","d2d4 d7d5 c2c4 d5c4":"e2e3:2,e2e4:1","e2e4 g7g6":"d2d4:13,b1c3:3,g1f3:1,e4e5:1","e2e4 g7g6 d2d4 f8g7":"b1c3:6,g1f3:2,c1h6:1,c2c4:1,c1e3:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"f3g5:3,d2d3:2","g1f3 d7d5 c2c4 e7e6":"e2e3:3,g2g3:1,b2b3:1","g1f3 d7d5 c2c4 e7e6 e2e3 g8f6":"b1c3:2","g1f3 d7d5 e2e3":"g8f6:4,g7g6:1","g1f3 d7d5 e2e3 g8f6 c2c4":"g7g6:2,c7c5:1,d5c4:1","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:4","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:6,d7d5:2","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:4","d2d4 d7d5 c2c4 e7e6 b1c3 f8e7":"c4d5:2","g1f3 g8f6 c2c4 g7g6":"g2g3:1,d2d4:1,b2b4:1","e2e4 c7c6 g1f3 d7d5 e4d5":"c6d5:7","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5 d2d4":"b8c6:3,g8f6:2","e2e4 g7g6 g1f3":"f8g7:2,c7c5:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6":"f1e2:3","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:4,c6c5:3,g7g6:1","d2d4 g8f6 c2c4 g7g6":"b1c3:6,g1f3:1,h2h4:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:5","d2d4 c7c5 d4d5 d7d6":"b1c3:4","e2e4 c7c5 g1f3 d7d6 f1b5 b8d7":"e1g1:2","g1f3 d7d5 g2g3 g8f6":"f1g2:3","g1f3 d7d5 g2g3 g8f6 f1g2 g7g6":"e1g1:3","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:4,d7d5:3","e2e4 c7c5 c2c3 g8f6 e4e5":"f6d5:5","d2d4 c7c5 c2c3 c5d4":"c3d4:4,g1f3:3","e2e4 g8f6 e4e5 f6d5 d2d4":"d7d6:3","d2d4 d7d5 c2c4":"e7e6:8,c7c6:4,d5c4:3,c7c5:1,c8f5:1","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:4","d2d4 g8f6 g1f3 g7g6":"g2g3:4,c1g5:1,c1f4:1","e2e4 c7c5 g1f3 g7g6 c2c3":"f8g7:3","e2e4 c7c5 g1f3 g7g6 c2c3 f8g7 d2d4":"c5d4:3","d2d4 d7d5 c1f4 c7c5":"e2e3:3,b1c3:1","g2g3 e7e6":"f1g2:4","g2g3 e7e6 f1g2 d7d5":"g1f3:2,d2d3:1","d2d4 d7d6 g1f3":"g8f6:4,c7c6:1,b8d7:1","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5":"c4d5:4","c2c4 e7e5":"b1c3:4,g2g3:2,e2e3:1","d2d4 d7d6":"c2c4:3,e2e4:2,c1g5:1,d4d5:1,g1f3:1,c1f4:1,c2c3:1","e2e4 c7c5 g1f3 e7e6 c2c3 g8f6":"e4e5:3","d2d4 d7d5 b1c3 g8f6":"c1g5:2,g1f3:1,c1f4:1","g1f3 g7g6 g2g3 f8g7":"f1g2:4","e2e4 d7d5 e4d5 c7c6 g1f3":"c6d5:3","e2e4 d7d5 e4d5 c7c6 g1f3 c6d5 d2d4":"g8f6:2","e2e4 e7e5 g1f3 g8f6 f3e5":"f6e4:3,d7d6:1,d7d5:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"f1c4:2","d2d4 g8f6 c1g5":"d7d5:4,e7e6:3,g7g6:2,f6e4:2,f6d5:1","d2d4 g8f6 c1g5 d7d5 b1d2":"b8d7:1,e7e6:1,c7c5:1","e2e4 b7b6":"d2d4:7,b1c3:1,e4e5:1,g1f3:1","e2e4 b7b6 d2d4 c8b7":"f1d3:3,b1d2:2,b1c3:1","e2e4 b7b6 d2d4 c8b7 f1d3 e7e6":"g1f3:2","e2e4 g7g6 d2d4 f8g7 b1c3":"c7c6:1,d7d6:1,a7a6:1,d7d5:1","e2e4 c7c6 b1c3 d7d5":"g1f3:6,d2d4:3,d1f3:1","d2d4 d7d5 c1f4":"g8f6:4,b8c6:1,c7c5:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:4","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"g8f6:2,c8f5:2","e2e3":"c7c5:2,e7e5:2,c7c6:1,e7e6:1,d7d5:1,d7d6:1,b7b6:1","d2d4 g8f6 c1f4 g7g6":"e2e3:4,b1c3:1,b1d2:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:6","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:2,c2c3:2","d2d4 c7c6":"c2c3:5,c2c4:3,g1f3:1,e2e4:1,c1f4:1","d2d4 c7c6 c2c3 d7d5":"g1f3:3,b1d2:1,e2e3:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3":"e8g8:3","d2d4 c7c5 d4d5":"d7d6:1,e7e5:1,g8f6:1","e2e4 d7d5 e4d5 g8f6":"g1f3:2,d5d6:1,f1b5:1,d2d4:1","e2e4 c7c5 g1f3 e7e6 d2d4 d7d5":"e4d5:3","e2e4 e7e5 g1f3 g8f6 b1c3":"b8c6:2,f6e4:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:9,g8f6:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:8","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:5,g7g6:2","e2e4 c7c5 g1f3 b8c6":"f1b5:7,d2d4:5,f1c4:2,c2c3:2,b1c3:1","e2e4 d7d6 d2d4 g8f6":"b1c3:5,f1d3:1","e2e4 d7d6 d2d4 g8f6 b1c3 e7e5":"g1f3:2","d2d4 g8f6 g1f3 e7e6 c1f4":"d7d5:2,b7b6:2,c7c5:1","d2d4 g8f6 g1f3 e7e6":"c1f4:1,c1g5:1,c2c3:1","b2b3 c7c6":"c1b2:4,b1c3:1","b2b3 c7c6 c1b2 d7d5":"e2e3:2,b1c3:1,c2c4:1","e2e4 e7e5 g1f3 g8f6":"f3e5:5","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:4,f8b4:1,c7c5:1","g1f3 g8f6 d2d4 d7d5":"c2c4:2,g2g3:1","e2e4 d7d5 e4e5":"c7c6:2,d5d4:2","g1f3 g8f6 d2d4":"g7g6:4,c7c5:2,d7d5:2,e7e6:1","d2d4 g8f6 c2c4 b7b6":"b1c3:3","d2d4 g8f6 c2c4 b7b6 b1c3 c8b7":"f2f3:2","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5 d4c5":"b8c6:3","e2e4 c7c5 g1f3 d7d6 f1b5":"c8d7:4,b8d7:1","e2e4 c7c5 g1f3 d7d6 f1b5 c8d7 b5d7":"d8d7:2","e2e4 c7c5 g1f3 b8c6 f1b5":"g7g6:2,e7e6:1,g8f6:1","g1f3 e7e6":"d2d4:4,g2g3:3,e2e4:1,d2d3:1,c2c4:1,b2b3:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"d2d3:2,e1g1:2","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:4","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g8f6:2","c2c4 d7d6":"g2g3:2,d2d4:1","d2d4 g8f6 g1f3 d7d5 c1f4":"c7c5:3,c8f5:1","e2e4 e7e6 g1f3":"d7d5:3,g8e7:1","g1f3 g8f6 g2g3":"g7g6:8,d7d5:3,e7e6:1,d7d6:1,b7b5:1","g1f3 g8f6 g2g3 d7d5 f1g2":"c7c6:1,g7g6:1,c7c5:1","d2d4 g8f6 c1f4 g7g6 e2e3 f8g7":"h2h3:3","e2e4 b7b6 d2d4":"c8b7:5","g1f3 e7e6 g2g3":"f8e7:2,g8e7:1,f7f5:1","e2e4 e7e6 d2d4 d7d5 b1d2 c7c5 e4d5":"d8d5:3","g1f3 d7d5 g2g3 c7c5 f1g2":"b8c6:3","g1f3 d7d5 g2g3 c7c5 f1g2 b8c6 e1g1":"g8f6:2","e2e4 e7e5 g1f3 f7f5":"f3e5:2,e4f5:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:5","d2d4 c7c5 g1f3 c5d4":"f3d4:2,e2e4:1,e2e3:1","e2e4 c7c5 g1f3 g8f6 b1c3":"d7d6:2,e7e6:1","d2d4 c7c5 b1c3 c5d4":"d1d4:3","d2d4 c7c5 b1c3 c5d4 d1d4 g8f6":"d4d1:3","e2e4 d7d6 b1c3 g8f6 d2d4":"e7e5:2,g7g6:1","c2c4 c7c6":"d2d4:1,b1c3:1,e2e4:1","b2b3 e7e5":"c1b2:8","c2c4 g8f6 b1c3":"e7e5:2,e7e6:1,g7g6:1","g1f3 g7g6 d2d4":"f8g7:2,f7f6:1","e2e4 d7d6 d2d4":"g8f6:5,g7g6:2,b8d7:1,e7e6:1","e2e4 d7d6 d2d4 g8f6 b1c3":"g7g6:3,e7e5:1","e2e4 d7d5 e4d5 d8d5 d2d4":"d5d8:2,g8f6:1","g2g3 d7d6":"f1g2:3","b2b3 g8f6 c1b2":"g7g6:2,e7e5:1,d7d5:1","d2d4 c7c6 g1f3":"d7d6:3,d7d5:1","g1f3 d7d5 d2d3":"c7c6:2,g8f6:1,e7e5:1","b2b3 e7e5 c1b2 b8c6":"e2e3:5,c2c4:1","b2b3 e7e5 c1b2 b8c6 e2e3 d7d5":"g1f3:2,f1b5:2","e2e4 c7c6 b1c3 d7d5 g1f3 d5e4":"c3e4:5","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3":"b8c6:3","d2d4 c7c6 e2e4":"d7d5:3","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:6,f8h6:1","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:6","e2e4 c7c6 g1f3 d7d5 e4e5":"c6c5:2,c8f5:1","g1f3 g8f6 g2g3 e7e6":"f1g2:3","g1f3 g8f6 g2g3 e7e6 f1g2 d7d5":"e1g1:3","d2d4 d7d5 c2c4 e7e6 b1c3":"c7c5:2,g8f6:2","g1f3 g7g6 g2g3":"f8g7:2,f7f5:1","e2e4 c7c5 b1c3":"b8c6:3,d7d6:2","g1f3 d7d5 e2e3 g8f6":"c2c4:3","g1f3 b8c6 d2d3":"e7e5:3","g1f3 b8c6 d2d3 e7e5 g2g3":"d7d5:2,d7d6:1","d2d4 d7d6 g1f3 g8f6 c2c4":"g7g6:3","d2d4 d7d6 g1f3 g8f6 c2c4 g7g6 b1c3":"c8f5:3","d2d4 g8f6 c1g5 e7e6 e2e4":"h7h6:1,f8e7:1,d7d6:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"g1f3:2,f1d3:2","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:3","g1f3 e7e6 d2d4 d7d5":"e2e3:2,c1f4:1","g1f3 e7e6 d2d3":"g8f6:3","d2d4 d7d5 b1c3 c8f5":"c1f4:3","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:5","e2e4 b7b6 d2d4 c8b7 f1d3":"e7e6:3","e2e4 b7b6 d2d4 c8b7 f1d3 e7e6 g1f3":"d7d5:3","e2e4 e7e5 f1c4":"g8f6:2,b8c6:1","g1f3 d7d6 g2g3 g8f6":"f1g2:4","g1f3 d7d6 g2g3 g8f6 f1g2 g7g6":"e1g1:4","g1f3 g8f6 b2b3":"g7g6:3,e7e6:1","g1f3 g8f6 b2b3 g7g6 c1b2":"f8g7:3","d2d4 d7d5 c1f4 g8f6 e2e3":"e7e6:2,c8f5:1,c7c5:1","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7":"f1g2:4","b2b3 d7d5":"c1b2:4,g1f3:1","e2e4 c7c5 d2d4":"c5d4:3","e2e4 c7c5 d2d4 c5d4 c2c3":"g8f6:2,d4c3:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"c1g5:2","g2g3 d7d5 f1g2":"g8f6:2,e7e5:1,b8c6:1","e2e4 e7e6 d2d4 d7d5 e4e5":"b7b6:1,d8d7:1,c7c5:1","e2e4 c7c5 b1c3 b8c6":"f1b5:2,g2g3:2","e2e4 e7e6 d2d3":"g8e7:2,d7d5:1","g2g3 g8f6":"f1g2:3","g2g3 g8f6 f1g2 g7g6":"f2f4:1,g1f3:1,d2d3:1","d2d4 d7d6 e2e4":"g8f6:3","e2e4 c7c5 b1c3 e7e6":"g1f3:2,d2d4:1","e2e4 c7c5 g1f3 d7d6 f1c4":"g8f6:4,e7e6:2","e2e4 c7c5 g1f3 d7d6 f1c4 g8f6 d2d3":"e7e6:2","e2e4 e7e5 b1c3":"b8c6:2,g8f6:2","g1f3 d7d6 g2g3 g7g6":"f1g2:2,d2d4:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1":"g8f6:3","e2e4 c7c5 g1f3 d7d6 c2c3":"g8f6:3","g1f3 d7d5 g2g3 b8c6":"f1g2:3","g1f3 d7d5 g2g3 b8c6 f1g2 e7e5":"d2d3:2","e2e4 g8f6 b1c3":"g7g6:3,f6e4:1,d7d6:1,e7e5:1,d7d5:1,f6d5:1","g2g3 e7e5 f1g2":"b8c6:2,g8f6:1"},3000:{"e2e4":"c7c5:103,e7e5:78,d7d5:40,e7e6:37,c7c6:26,g7g6:21,d7d6:20,g8f6:11,a7a6:3,b7b6:2,g7g5:1,h7h5:1,b8c6:1","e2e4 c7c5 g1f3":"e7e6:33,d7d6:29,b8c6:10,g8f6:4,g7g6:3,a7a6:1,d7d5:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:17,g8f6:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:13","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:7,b8c6:4,g7g6:2","g1f3":"d7d5:41,g8f6:38,c7c6:12,c7c5:10,g7g6:9,e7e6:9,d7d6:3,e7e5:2,f7f5:2,g7g5:2,a7a6:1,h7h5:1,b7b6:1","g1f3 d7d5 g2g3":"g8f6:8,c7c6:4,c8g4:3,b8d7:2,b8c6:2,b7b6:1","g1f3 d7d5 g2g3 g8f6 f1g2":"g7g6:3,e7e6:2,c8f5:2,c7c5:1","b2b3":"d7d5:10,e7e5:8,e7e6:4,g8f6:4,c7c5:3,g7g6:2,d7d6:2,c7c6:1,f7f5:1,b7b6:1,b8c6:1","b2b3 e7e5 c1b2":"b8c6:8","g1f3 d7d5 c2c4":"c7c6:2,d5d4:1,e7e6:1","":"d2d4:273,e2e4:262,g1f3:121,b2b3:33,g2g3:26,c2c4:24,b1c3:11,d2d3:6,f2f4:5,c2c3:4,e2e3:4,a2a4:3,h2h4:2,a2a3:2,g2g4:2,h2h3:1,b1a3:1","e2e4 d7d6":"d2d4:5,e4e5:2,g1f3:2,b1c3:1,d2d3:1","d2d4 g8f6":"c2c4:54,g1f3:36,c1g5:7,b1c3:7,c2c3:7,c1f4:5,c1d2:1,g2g4:1,e2e3:1","d2d4 g8f6 c2c4 a7a6":"b1c3:6,g2g3:1,e2e3:1","d2d4":"g8f6:108,d7d5:50,e7e6:18,c7c5:14,d7d6:12,c7c6:8,g7g6:7,e7e5:5,b8c6:4,a7a6:3,f7f5:2,b7b6:1","e2e4 e7e6 d2d4":"d7d5:19,f8e7:1,b7b6:1,c7c5:1","e2e4 e7e6 d2d4 d7d5 b1c3":"f8b4:4,d5e4:2,g8f6:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5":"c7c5:3","d2d4 g8f6 c2c4 e7e6":"b1c3:17,g1f3:9","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"e2e3:9,d1c2:4","d2d4 g8f6 g1f3":"e7e6:9,g7g6:7,d7d5:5,c7c5:2,b7b6:1","d2d4 g8f6 g1f3 e7e6 g2g3":"d7d5:2,b7b5:1","g1f3 d7d5 e2e3":"g8f6:2,b8c6:2,e7e6:1,c7c6:1","d2d4 g8f6 c1g5 d7d5":"g1f3:3","b2b3 c7c6":"c1b2:5","b2b3 c7c6 c1b2 d7d5":"e2e3:1,b1c3:1,g1f3:1,d1c1:1,e2e4:1","d2d4 d7d5 g1f3":"g8f6:12,c7c6:2,e7e6:2,c8f5:1","c2c4 e7e5":"g2g3:2,b1c3:2,g1f3:1","e2e4 c7c5 c2c3":"g8f6:3,d7d5:2,d7d6:1","e2e4 c7c5 c2c3 g8f6 e4e5":"f6d5:3","g1f3 g8f6 g2g3":"g7g6:9,b7b5:2,e7e6:2,d7d5:1,b7b6:1","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:9","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:8","d2d4 g8f6 b1c3":"d7d5:6,e7e6:4,d7d6:1,g7g6:1,c7c5:1","d2d4 e7e6":"c2c4:9,g1f3:4,e2e4:2,c1f4:1,c2c3:1","d2d4 d7d6":"g1f3:4,c1f4:1,c1d2:1,e2e4:1,c2c4:1,b1c3:1,e2e3:1","e2e4 g8f6 b1c3":"d7d5:5,e7e5:2,d7d6:1","e2e4 g8f6 b1c3 d7d5 e4d5":"f6d5:5","e2e4 g8f6 b1c3 d7d5 e4d5 f6d5 g1f3":"d5c3:2,c7c6:2","e2e4 e7e5 g1f3":"b8c6:54,g8f6:6,d7d6:4,d7d5:3,f7f5:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:8,f8e7:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:4","e2e4 e7e5 b1c3":"b8c6:4,g8f6:3","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:22,f8c5:5,d7d6:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"f8c5:7,f8e7:3,h7h6:3","e2e4 e7e5":"g1f3:38,b1c3:3,d2d4:1,f1c4:1","e2e4 e7e5 g1f3 b8c6":"f1c4:12,f1b5:7,b1c3:5,d2d4:5","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:5","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:14,d7d5:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"g8f6:5,b8c6:5,a7a6:2","e2e4 g7g6":"d2d4:18,b1c3:2,e4e5:2,g1f3:1,h2h4:1","e2e4 g7g6 d2d4 f8g7":"b1c3:11,g1f3:4,h2h4:1,c2c3:1","d2d4 c7c5 c2c3":"c5d4:3,g8f6:2","d2d4 c7c5 c2c3 c5d4 c3d4":"g8f6:2,e7e5:1","g1f3 g8f6":"g2g3:21,c2c4:10,d2d4:3,b2b3:2,f3g5:1,d2d3:1,e2e3:1","g1f3 g8f6 g2g3 g7g6":"f1g2:9,b2b3:2","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:9","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8":"c2c4:6,d2d4:2","c2c4 c7c6":"b1c3:3","e2e4 c7c6":"d2d4:13,g1f3:7,b1c3:3,d2d3:2,e4e5:2","e2e4 c7c6 g1f3 d7d5":"e4e5:2,b1c3:2,e4d5:2,d2d3:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:9,g8f6:2","d2d4 g8f6 c2c4 g7g6":"b1c3:6,g1f3:1,g2g3:1","d2d4 g8f6 c2c3 e7e6":"g1f3:4","e2e4 d7d5":"e4d5:17,d2d3:3,d2d4:1,b1c3:1","e2e4 d7d5 e4d5 d8d5":"b1c3:4,d2d4:2","d2d4 g8f6 c1g5":"c7c5:5,d7d5:5,e7e6:4,g7g6:3","d2d4 g8f6 b1c3 d7d5 c1f4":"a7a6:2,e7e6:2,c7c6:1","e2e4 c7c6 d2d4 d7d5":"e4e5:6,e4d5:3,b1c3:3","d2d3":"d7d5:2,c7c6:2,g8f6:2,e7e6:2,g7g6:1,d7d6:1","b1c3 d7d5":"e2e3:2,d2d4:1,f2f4:1","g2g3 c7c6":"f1g2:4","g2g3 c7c6 f1g2 d7d5":"g1f3:3,c2c4:1","e2e4 c7c5":"g1f3:65,b1c3:7,c2c3:4,d2d4:3,g2g3:1","e2e4 c7c5 g1f3 b8c6":"f1b5:5,d2d4:4,c2c3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:3","d2d4 g8f6 c2c4":"e7e6:27,g7g6:8,c7c5:6,c7c6:1,a7a6:1","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:11,d7d5:5","d2d4 d7d5":"c2c4:17,g1f3:14,c1f4:9,b1c3:8,c2c3:5,c1g5:3","d2d4 d7d5 c1f4 g8f6":"e2e3:3","c2c4":"e7e5:9,e7e6:7,g8f6:5,g7g6:2,b7b6:2,c7c5:2,c7c6:2,b7b5:1,a7a6:1","d2d4 d7d5 c2c4 c7c6":"e2e3:1,b1c3:1,g1f3:1","g1f3 g8f6 d2d4":"g7g6:3,d7d5:1,d7d6:1","d2d4 d7d5 g1f3 g8f6 c1g5":"f6e4:2,e7e6:1","d2d4 d7d6 g1f3":"g8f6:4,g7g6:2","g2g3":"d7d5:6,c7c6:3,g7g6:2,d7d6:2,h7h5:2,e7e6:1,e7e5:1,g8f6:1,g7g5:1","g2g3 c7c6 f1g2":"d7d5:2,d7d6:1","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8 c2c4":"d7d6:4","e2e4 c7c6 d2d4":"d7d5:13,d7d6:1","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:5","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4":"g8f6:2","e2e4 e7e5 g1f3 b8c6 d2d4":"e5d4:6","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4":"g8f6:3","d2d4 e7e5":"d4e5:6,c2c3:2,b1c3:1,c2c4:1,e2e4:1","d2d4 e7e5 d4e5 b8c6":"g1f3:5","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3":"e8g8:4","e2e4 d7d5 e4d5":"g8f6:13,d8d5:8,c7c6:5,e7e6:1,c8g4:1","e2e4 d7d5 e4d5 g8f6 f1b5":"b8d7:3","e2e4 d7d5 e4d5 d8d5 b1c3":"d5a5:6","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4":"g8f6:2","e2e4 d7d5 e4d5 g8f6 d2d4":"c8g4:3,f6d5:2","c2c4 b7b6":"b1c3:3,g1f3:1","c2c4 b7b6 b1c3 c8b7":"e2e4:1,g1f3:1,d2d4:1","d2d4 g8f6 g1f3 d7d5":"c1f4:7,c2c4:2,e2e3:1","d2d4 g8f6 g1f3 d7d5 c1f4 c8f5":"e2e3:4","d2d4 g8f6 g1f3 g7g6":"g2g3:5,c2c4:2,b1d2:1,c1f4:1","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7":"f1g2:4","g1f3 g8f6 c2c4":"g7g6:6,e7e6:4","g1f3 g8f6 c2c4 e7e6 g2g3":"d7d5:3,b7b6:1","g1f3 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2":"f8e7:2","e2e4 e7e6":"d2d4:22,g1f3:2,b1c3:1,f2f3:1,e4e5:1","c2c4 e7e5 g2g3":"g8f6:2,b8c6:1","e2e4 c7c5 g1f3 e7e6 c2c3":"g8f6:4,d7d5:3","d2d4 d7d5 g1f3 e7e6":"g2g3:2,c1f4:1","e2e4 d7d6 d2d4":"g8f6:13,e7e5:1","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5 c4d5":"e6d5:2","b2b3 e7e6 c1b2":"d7d5:4","g1f3 c7c6":"d2d3:3,c2c4:2,d2d4:1","g1f3 c7c6 d2d3 d7d5":"g2g3:1,b1d2:1,h2h3:1","e2e4 c7c5 g1f3 e7e6 g2g3":"b8c6:2,d7d5:1,a7a6:1,g8f6:1","b2b3 e7e5":"c1b2:7","b2b3 e7e5 c1b2 b8c6":"e2e3:4,d1c1:1,g1f3:1","e2e4 c7c6 b1c3 d7d5":"g1f3:2,d2d4:1","e2e4 c7c5 g1f3 e7e6 c2c3 d7d5 e4d5":"e6d5:2","d2d4 b7b6":"e2e4:2,g1f3:2,c2c3:1,b1c3:1","b2b3 d7d5 c1b2":"c8f5:5,g8f6:2,c7c6:2,b8c6:1","e2e4 c7c5 g1f3 e7e6 b1c3":"a7a6:2,b8c6:1","e2e4 g8f6":"b1c3:6,e4e5:6,d2d3:1","e2e4 g8f6 b1c3 d7d5":"e4d5:2,e4e5:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:7,f8c5:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1":"b7b5:3","d2d4 g8f6 g1f3 b7b6":"c1f4:3,c2c4:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:5,b7b6:3","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 g2g3":"f8e7:2","g1f3 g7g6":"d2d4:6,g2g3:5,d2d3:3,e2e4:2,c2c4:1,e2e3:1","b2b3 c7c5":"c1b2:3","d2d4 c7c6":"c2c4:5,g1f3:2,b1c3:2,c2c3:1,e2e4:1","g2g3 g7g6":"f1g2:5","g2g3 g7g6 f1g2 f8g7":"g1f3:4,d2d3:1","g2g3 g7g6 f1g2 f8g7 g1f3 d7d6":"e1g1:3","e2e4 c7c5 g1f3 d7d6":"d2d4:17,c2c3:3,f1c4:3,b1c3:2,f1b5:1,h2h3:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:16","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:13","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6":"c1g5:3,f1c4:2","e2e4 g8f6 e4e5 f6d5":"d2d4:4,c2c4:1","e2e4 e7e6 d2d4 d7d5":"e4e5:6,b1c3:5,e4d5:4,b1d2:3,f1d3:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:3","d2d4 g8f6 c1f4":"d7d5:2,c7c5:1,e7e6:1,g7g6:1,d7d6:1","g2g3 d7d5 f1g2":"c7c6:3,c8f5:1,g8f6:1,e7e5:1","d2d4 c7c6 c2c4 d7d5":"g1f3:3,b1c3:2","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:6,d7d5:1","g1f3 g7g6 d2d4":"f8g7:3","e2e4 g8f6 e4e5":"f6d5:2,f6e4:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"g2g3:3,b1c3:2","g1f3 d7d5 d2d4":"g8f6:5,c7c5:1,c8f5:1","e2e4 c7c6 b1c3":"d7d5:3,d7d6:1","g1f3 g7g6 g2g3 f8g7":"f1g2:3","d2d4 g8f6 g1f3 e7e6 c1f4":"c7c5:3,d7d5:1,b7b6:1","e2e4 d7d6 d2d4 g8f6 b1c3":"e7e5:8,c7c6:2,b8d7:1,g7g6:1","e2e4 d7d6 d2d4 g8f6 b1c3 e7e5 g1f3":"b8d7:3,e5d4:2","d2d4 e7e6 c1f4":"f7f5:1,g8f6:1,d7d5:1","e2e4 b7b6":"d2d4:5,e4e5:1","e2e4 b7b6 d2d4 c8b7":"f1d3:4,b1c3:1","b2b3 d7d5":"c1b2:5","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1":"f6e4:4,f8e7:2","b2b3 c7c5 c1b2":"b8c6:2,g8f6:1","b2b3 g8f6":"c1b2:4","b2b3 g8f6 c1b2 g7g6":"g1f3:1,e2e3:1,d2d3:1","g1f3 d7d6":"g2g3:2,c2c4:1,e2e4:1,d2d4:1","e2e4 c7c5 g1f3 g8f6 e4e5":"f6d5:4","e2e4 c7c5 g1f3 g8f6 e4e5 f6d5 b1c3":"e7e6:2","b2b3 g8f6 c1b2":"g7g6:2,e7e6:1,b7b6:1","d2d4 g8f6 b1c3 d7d5":"c1f4:2,c1g5:2,c1e3:1","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:5","g1f3 c7c5":"c2c4:2,g2g3:2,e2e4:1","d2d4 d7d5 c1f4":"g8f6:5,c7c5:1","d2d4 d7d5 c1f4 g8f6 e2e3":"c8f5:3,g7g6:1,c7c5:1","d2d4 g8f6 g1f3 e7e6":"c1f4:6,g2g3:2,c2c4:2","d2d4 g7g6 e2e4":"f8g7:3","d2d4 d7d5 c2c4":"e7e6:12,c7c6:5,d5c4:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:2,a7a6:1,f8e7:1,f8b4:1","g1f3 d7d5":"g2g3:18,e2e3:4,d2d3:4,c2c4:3,b2b3:3,d2d4:1,h2h3:1","g1f3 d7d5 e2e3 g8f6":"d2d4:3,c2c4:1","d2d4 g8f6 c1g5 f6e4":"g5f4:2,h2h4:1","d2d4 e7e6 c2c4":"d7d5:2,f8b4:1,g8e7:1","b2b3 d7d6":"c1b2:3","e2e4 g7g6 d2d4 f8g7 b1c3 d7d6":"c1e3:2","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:4","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3":"f8d6:2","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2":"d7d5:2","e2e4 c7c5 g1f3 d7d6 f1b5":"b8d7:3,c8d7:3","g1f3 g8f6 c2c4 g7g6":"b2b3:2,d2d4:1,g2g3:1,b1c3:1","e2e4 b8c6":"g1f3:3","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 d1d4":"g8f6:2","b1c3":"e7e5:1,e7e6:1,g8f6:1,b7b6:1","d2d4 g8f6 c2c4 e7e6 g2g3":"d7d5:2,c7c5:1","d2d4 g8f6 c2c4 c7c5 d4d5":"b7b5:4,g7g6:1,e7e6:1","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5":"a7a6:4","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:4,c6c5:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3":"e7e6:3","d2d4 e7e6 c2c3":"d7d5:2,g8f6:1","d2d4 d7d6 e2e4":"g8f6:3,e7e5:1,b8d7:1","d2d4 d7d6 e2e4 g8f6 b1c3":"e7e5:3","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"c3d5:2","b1c3 d7d6":"d2d4:3","b1c3 d7d6 d2d4 b8d7":"g1f3:3","e2e4 c7c5 g1f3 e7e6":"d2d4:11,f1d3:2,c2c3:2,b2b3:1,b1c3:1,b2b4:1","d2d4 g8f6 c1g5 g7g6 g5f6":"e7f6:3","e2e4 g7g6 d2d4 f8g7 g1f3 d7d6":"f1d3:2","g1f3 e7e6 g2g3":"g8f6:2,d7d5:1,f8e7:1","d2d4 d7d5 c1f4 g8f6 e2e3 c8f5 c2c4":"e7e6:3","e2e4 c7c5 b1c3":"e7e6:5,a7a6:1,g7g6:1,d7d6:1","e2e4 c7c5 b1c3 e7e6 f2f4":"a7a6:1,b8c6:1,d7d5:1","d2d4 c7c5":"d4d5:17,e2e3:4,c2c3:3,g1f3:2,e2e4:1,c2c4:1","d2d4 c7c5 d4d5 d7d6":"b1c3:3,e2e4:2,c2c4:1","g1f3 e7e6":"g2g3:2,d2d3:1,c2c4:1,d2d4:1","g1f3 d7d5 g2g3 b8d7":"f1g2:3","e2e4 e7e5 b1c3 b8c6 g1f3":"g8f6:3","d2d4 d7d5 g1f3 g8f6":"c1f4:2,c2c3:2,c2c4:2,g2g3:2,c1g5:1","e2e4 c7c5 b1c3 e7e6":"g2g3:2,g1f3:1,g1e2:1","d2d4 e7e6 g1f3":"d7d5:3,g8f6:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8":"f1d3:5","g2g3 e7e5":"f1g2:3","d2d4 g8f6 c2c4 a7a6 b1c3 c7c5":"d4d5:4,d4c5:2","d2d4 c7c5 e2e3 c5d4":"f2f4:2,e3d4:1","e2e4 e7e5 g1f3 g8f6":"f3e5:2,b1c3:1,d2d4:1","g1f3 h7h5":"e2e4:1,g2g3:1,d2d4:1","c2c4 e7e5 b1c3":"g8f6:3,f8b4:1,d7d6:1,b8c6:1","b2b3 e7e6":"c1b2:3","b2b3 e7e6 c1b2 d7d5":"g1f3:2,d2d3:1","c2c4 e7e6":"g2g3:3,b1c3:1","g1f3 c7c6 d2d4":"d7d5:4","e2e4 d7d5 b1c3":"d5e4:4,d5d4:2,c7c6:2","d2d4 g8f6 c1g5 e7e6 b1d2":"h7h6:2,f8e7:1","b2b3 e7e5 c1b2 b8c6 e2e3":"d7d5:2,g8f6:1","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:6","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3":"f8e7:3,f8b4:2","e2e4 e7e6 d2d4 d7d5 b1d2":"d5e4:2,g8f6:1,c7c5:1,b8c6:1","g1f3 d7d5 g2g3 c8g4":"f1g2:3","g1f3 d7d5 g2g3 c8g4 f1g2 e7e6":"e1g1:2","c2c4 g7g6":"d2d4:2,b1c3:2","e2e4 g7g6 d2d4 f8g7 b1c3 c7c6":"c1e3:2","d2d3 g7g6":"b1d2:2,b1c3:1","g1f3 g7g6 g2g3":"f8g7:4,g8f6:1","g1f3 g7g6 g2g3 f8g7 f1g2":"c7c5:3,g8f6:1","g1f3 g7g6 g2g3 f8g7 f1g2 c7c5 e1g1":"b8c6:3","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4":"f8c5:2","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5":"g1f3:2","g1f3 d7d5 g2g3 g8f6":"f1g2:5","e2e4 d7d5 e4d5 g8f6":"g1f3:2,d5d6:1,f1b5:1,d2d4:1,c2c4:1","g2g3 e7e6":"f1g2:3","g2g3 e7e6 f1g2 d7d5":"g1f3:2,d2d3:1","d2d4 g8f6 g1f3 g7g6 g2g3":"f8g7:4","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7 f1g2":"e8g8:3","g1f3 d7d5 g2g3 c7c6 f1g2":"c8g4:2,b8d7:1,c8f5:1","g1f3 e7e6 d2d4":"d7d5:3","e2e4 d7d5 e4d5 c7c6 d2d4":"c6d5:3","e2e4 c7c5 d2d4":"c5d4:5,e7e6:1","e2e4 b7b6 d2d4 c8b7 f1d3 e7e6":"g1f3:2","d2d4 d7d5 c2c4 e7e6":"g1f3:6,b1c3:4,c4d5:1","d2d4 c7c5 d4d5 g8f6":"b1c3:2,c2c4:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"g1f3:2,h2h4:2","g1f3 c7c5 b2b3":"g8f6:1,d7d6:1,b8c6:1","d2d4 c7c5 d4d5":"e7e5:2,g8f6:1,a7a5:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:4","e2e4 g7g6 g1f3":"f8g7:7","e2e4 g7g6 g1f3 f8g7 d2d4":"d7d6:1,c7c5:1,e7e6:1,c7c6:1","d2d4 c7c5 d4d5 e7e5":"d5e6:1,b1c3:1,e2e4:1","e2e4 e7e5 b1c3 g8f6":"g1f3:2,a2a3:1","g1f3 d7d5 g2g3 g7g6":"f1g2:2,c2c4:1","g1f3 g8f6 g2g3 b7b5":"f1g2:2,b1a3:1","e2e3":"d7d5:2,g8f6:1,c7c5:1,b8c6:1","d2d4 g7g6":"c2c4:4,e2e4:3,h2h4:1,g1f3:1","d2d4 g7g6 e2e4 f8g7":"g1f3:1,c2c4:1,b1c3:1","d2d4 d7d5 g1f3 g8f6 c2c4":"d5c4:2,e7e6:1","e2e4 g7g6 d2d4":"f8g7:8","e2e4 g7g6 d2d4 f8g7 b1c3":"d7d6:3","e2e4 d7d6 g1f3":"g8f6:2,c7c5:1","d2d4 e7e6 c2c4 d7d5":"b1c3:2,g1f3:1","e2e4 c7c5 g1f3 b8c6 f1b5":"e7e6:2,g7g6:1,g7g5:1,g8f6:1","d2d4 g8f6 g1f3 e7e6 c1f4 d7d5":"e2e3:3","d2d4 g8f6 c2c4 c7c5":"d4d5:6","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"e8g8:3,d7d6:3","e2e4 e7e6 b1c3":"c7c5:1,d7d5:1,f8e7:1","d2d4 g7g6 c2c4 f8g7":"b1c3:2,g2g3:1,g1f3:1","e2e4 c7c5 g1f3 e7e6 d2d4 d7d5":"e4d5:2","g1f3 g8f6 d2d3":"e7e6:2,e7e5:2,g7g6:1,d7d6:1","d2d4 d7d5 b1c3 c7c5":"e2e4:3","g1f3 c7c5 g2g3":"g7g6:3","g1f3 c7c5 g2g3 g7g6 f1g2":"f8g7:3","g1f3 c7c5 g2g3 g7g6 f1g2 f8g7 e1g1":"g8f6:2","g1f3 g8f6 g2g3 b7b6":"f1g2:3","g1f3 g8f6 g2g3 b7b6 f1g2 c8b7":"e1g1:2","c2c4 e7e6 b1c3":"d7d5:3","c2c4 e7e6 b1c3 d7d5 d2d4":"g8f6:3","e2e4 c7c5 g1f3 g7g6":"d2d4:4,f1c4:2,c2c3:1","e2e4 c7c5 g1f3 g7g6 d2d4 c5d4":"f3d4:2,d1d4:2","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:6,d1d4:2","g2g3 d7d5":"f1g2:6","g2g3 d7d5 f1g2 c7c6":"g1f3:3","e2e4 c7c6 g1f3":"d7d5:7","e2e4 e7e5 g1f3 d7d6 d2d4":"e5d4:3","e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4":"g8f6:3","e2e4 g7g6 b1c3":"f8g7:3","d2d4 d7d5 c1g5":"c8f5:1,f7f6:1,g8f6:1","e2e4 g7g6 d2d4 f8g7 g1f3":"c7c5:2,c7c6:2","e2e4 c7c5 g1f3 d7d6 c2c3 g8f6":"f1e2:2","f2f4":"d7d5:2,d7d6:1,g7g6:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5 e1g1":"e8g8:3","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:3","d2d4 g8f6 c2c4 b7b6":"f2f3:1,g1f3:1,b1c3:1","g1f3 c7c6 g2g3":"d7d5:4","g1f3 c7c6 g2g3 d7d5 f1g2":"g8f6:4","g1f3 c7c6 g2g3 d7d5 f1g2 g8f6 e1g1":"b8d7:4","g1f3 g8f6 c2c4 g7g6 g2g3":"f8g7:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:4","f2f4 d7d5":"g1f3:3","e2e4 d7d5 e4d5 c7c6":"g1f3:2,d2d4:1,d5c6:1","e2e4 c7c6 g1f3 d7d5 b1c3":"c8g4:3","e2e4 d7d6 d2d4 g8f6":"f1d3:3,b1c3:2","e2e4 d7d6 d2d4 g8f6 f1d3 e7e5":"d4e5:2","g1f3 g7g6 d2d4 f8g7":"e2e4:3,c2c4:3","d2d4 g8f6 c1g5 d7d5 e2e3":"c7c5:2,c7c6:1,b8d7:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 g1f3":"g8f6:2","e2e4 d7d5 b1c3 d5e4 c3e4":"g8f6:2,c8f5:1","c2c4 e7e6 g2g3":"d7d5:2,f8e7:1","d2d4 c7c5 c2c3 c5d4":"c3d4:3","e2e4 e7e5 g1f3 d7d6":"d2d4:2,b1c3:1","d2d4 g8f6 g1f3 b7b6 c1f4 c8b7":"e2e3:3","d2d4 g8f6 g1f3 d7d5 c1f4 c7c5":"e2e3:2","d2d4 g8f6 g1f3 d7d5 c1f4":"e7e6:2,c7c6:1","d2d4 d7d5 c2c3":"g8f6:2,c7c6:1","g1f3 g8f6 c2c4 e7e6":"g2g3:2,b1c3:1","g2g3 g8f6":"f1g2:3","d2d4 e7e6 e2e4":"d7d5:3","e2e4 c7c5 g1f3 e7e6 c2c3 g8f6 e4e5":"f6d5:3","e2e4 e7e6 g1f3":"d7d5:4,c7c5:1","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:3","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"e4e5:2","e2e4 c7c5 g1f3 d7d6 f1c4 g8f6":"d2d3:3","c2c4 g8f6":"b1c3:2,g1f3:1","d2d4 g8f6 c2c3":"g7g6:3,f6g8:1","d2d4 g8f6 c2c3 g7g6 g1f3":"f8g7:3","c2c4 e7e6 g2g3 d7d5":"f1g2:3"},3100:{"":"e2e4:319,d2d4:218,g1f3:134,c2c4:33,b2b3:18,g2g3:17,d2d3:8,b1c3:8,e2e3:4,b2b4:2,c2c3:2,f2f4:1,a2a3:1","e2e4 e7e6":"d2d4:24,g1f3:3,b1c3:3,d2d3:3","e2e4 e7e6 d2d4 d7d5":"b1c3:11,e4d5:4,b1d2:3,e4e5:3","d2d4 g8f6":"c2c4:48,g1f3:27,c1g5:10,b1c3:8,c2c3:4,c1f4:3","d2d4":"g8f6:124,d7d5:54,g7g6:19,e7e6:15,c7c5:12,d7d6:11,c7c6:5,b7b6:5,e7e5:5,a7a6:2,b8c6:1,f7f6:1","d2d4 d7d6":"g1f3:5,b1c3:2,c2c4:2,e2e4:1,c1f4:1","e2e4":"c7c5:127,e7e5:78,e7e6:34,c7c6:34,d7d5:23,g7g6:14,g8f6:14,d7d6:9,b8c6:6,b7b6:4,a7a6:1,a7a5:1,b8a6:1","e2e4 e7e5 g1f3":"b8c6:58,g8f6:8","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:10,f8c5:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:4","d2d4 c7c5":"g1f3:5,d4d5:3,c2c3:2,e2e3:1,c2c4:1,d4c5:1","b1c3":"g8f6:3,c7c5:3,d7d5:2,e7e5:2,g7g6:1,b8c6:1,e7e6:1,d7d6:1,b7b6:1,b7b5:1","d2d4 d7d6 g1f3 g8f6":"c2c4:2,c1f4:1,g2g3:1,c1g5:1","g1f3":"d7d5:41,g8f6:19,g7g6:12,e7e6:10,c7c5:9,c7c6:5,b7b6:3,d7d6:3,e7e5:2,b8c6:2,h7h5:2,a7a5:1,g7g5:1,a7a6:1,b7b5:1","g1f3 d7d5 g2g3":"g8f6:4,c7c6:3,b8c6:3,c7c5:2,e7e6:1,b8d7:1","g1f3 d7d5 g2g3 g8f6 f1g2":"g7g6:2,e7e6:2","g2g3 d7d5":"f1g2:7","g2g3 d7d5 f1g2 c7c6":"g1f3:3","e2e4 c7c5 g1f3":"d7d6:42,e7e6:21,b8c6:16,g7g6:7,g8f6:2","e2e4 c7c5 g1f3 d7d6 c2c3":"g8f6:3","g1f3 c7c6":"e2e4:3","e2e4 c7c5 b1c3":"b8c6:10,d7d6:3,e7e6:2,g7g6:1","e2e4 c7c5 b1c3 b8c6 g1f3":"c6d4:2,e7e5:2","e2e4 d7d5":"e4d5:23,b1c3:2,e4e5:1,d2d3:1,d2d4:1,g1f3:1","e2e4 d7d5 e4d5 g8f6":"d2d4:3,f1b5:1,b1c3:1,g1f3:1","e2e4 d7d5 e4d5 g8f6 d2d4 c8g4":"g1f3:2","e2e4 e7e6 d2d4":"d7d5:20","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:6","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3":"b8c6:2,g8f6:2","g2g3":"d7d5:7,g7g6:4,g8f6:4,e7e6:2,h7h5:2,g7g5:1,c7c6:1","g1f3 d7d5":"g2g3:11,d2d4:9,d2d3:6,c2c4:5,e2e3:4,b2b3:2,e2e4:2","e2e4 d7d5 e4d5 d8d5":"b1c3:11,g1f3:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5d8":"f1c4:3","e2e4 c7c5 b1c3 b8c6 f1b5":"c6d4:2,g7g6:1,d7d6:1","e2e4 g7g6 d2d4":"f8g7:8,d7d6:1,d7d5:1","d2d4 d7d5":"c2c4:18,g1f3:16,c1f4:6,b1c3:4,c2c3:2,c1g5:2","d2d4 d7d5 c2c4 e7e6":"b1c3:8,g1f3:3","e2e4 g8f6":"b1c3:3,e4e5:3,d2d4:2,g1f3:1","e2e4 g8f6 b1c3 d7d5":"e4e5:2,e4d5:1","d2d4 d7d5 c2c4":"e7e6:16,c7c6:8,d5c4:3","g1f3 d7d5 d2d4":"g8f6:4,c7c5:1,e7e6:1","d2d4 g8f6 b1c3":"d7d5:7,g7g6:3,d7d6:1,e7e6:1","d2d4 g8f6 b1c3 d7d5 c1f4":"a7a6:3,e7e6:2","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:3","d2d4 g8f6 c1g5":"g7g6:3,b8c6:3,e7e6:2,b7b6:1,f6e4:1,d7d5:1","d2d4 b7b6":"g1h3:1,c1f4:1,c2c4:1","d2d4 g8f6 g1f3":"g7g6:14,e7e6:12,d7d5:11,b7b6:3,c7c5:3,d7d6:3","d2d4 g8f6 g1f3 d7d5 c1f4":"c7c5:6,c7c6:2,e7e6:1,c8f5:1","d2d4 g8f6 c2c4":"e7e6:37,g7g6:8,d7d6:5,c7c6:1,f6e4:1,a7a6:1","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:11,d7d5:4","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3":"b7b6:3,e8g8:2","e2e4 c7c5 g1f3 d7d6 f1b5":"b8d7:8,c8d7:5","e2e4 c7c5 g1f3 d7d6 f1b5 b8d7 e1g1":"a7a6:3","e2e4 d7d6":"d2d4:7,g1f3:4,e4e5:3,b1c3:2","e2e4 d7d6 d2d4 g7g6":"c2c3:1,b1c3:1,g1f3:1","d2d4 g8f6 c1g5 d7d5":"e2e3:1,g1f3:1,g5f6:1","g1f3 d7d5 d2d4 g8f6":"e2e3:2,c2c3:1,b1c3:1,c2c4:1","c2c4 e7e5":"b1c3:6,g2g3:3,g1f3:1","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:11,f8c5:4,d7d6:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"f8c5:5,f8e7:5","d2d4 e7e6 c2c4":"d7d5:4,f8b4:2,b7b6:1","e2e4 b8c6 g1f3":"e7e6:1,d7d5:1,e7e5:1","e2e4 d7d5 e4d5":"d8d5:11,c7c6:5,g8f6:3","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d6:4,d5a5:3","e2e4 e7e5":"g1f3:63,b1c3:6,f1c4:2,d2d4:2","e2e4 e7e5 g1f3 b8c6":"f1c4:21,f1b5:20,b1c3:11,d2d4:3,c2c3:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:11","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"e1g1:3,d2d3:3","e2e4 b8c6":"g1f3:3,d2d4:1","e2e4 b8c6 g1f3 e7e5":"f1c4:1,b1c3:1,f1b5:1","d2d4 g8f6 c2c4 c7c5":"d4d5:5","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5":"c4b5:5","d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6":"b5b6:2,b5a6:2","g1f3 c7c5":"e2e4:5,g2g3:2,c2c4:2,e2e3:1,d2d4:1","g1f3 g8f6":"g2g3:13,d2d4:10,b2b3:10,c2c4:6,d2d3:3,e2e3:1,b2b4:1","g1f3 g8f6 d2d4 d7d5":"b1c3:2,c1f4:1,c2c4:1","e2e4 g7g6":"d2d4:12,g1f3:2,b1c3:2,h2h4:1","e2e4 g7g6 d2d4 f8g7":"b1c3:7,g1f3:3","e2e4 g7g6 d2d4 f8g7 b1c3 d7d6":"c1e3:3","e2e4 c7c5":"g1f3:70,b1c3:8,c2c3:6,d2d4:3,a2a3:1,h2h3:1,e4e5:1,c2c4:1,b2b3:1","e2e4 c7c6 d2d4":"d7d5:16,d7d6:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c6c5:6,c8f5:4","g1f3 g7g6 d2d4":"f8g7:5","g1f3 g7g6 d2d4 f8g7 e2e4":"d7d6:2,c7c6:1","e2e4 c7c6 e4e5":"d7d5:2,d7d6:1","g1f3 d7d5 d2d4 c7c6":"c2c4:2,e2e4:1","d2d4 c7c6":"e2e3:3,e2e4:2,c1f4:2,c2c4:2,g1f3:1,b1c3:1","d2d4 c7c6 e2e3 d7d5":"f2f4:3","d2d4 c7c6 e2e3 d7d5 f2f4 g8f6":"g1f3:3","e2e4 c7c5 g1f3 d7d6":"d2d4:20,b1c3:5,f1b5:4,f1c4:2","g1f3 c7c5 g2g3":"b8c6:2,g7g6:1,d7d6:1","e2e4 c7c5 g1f3 b8c6 b1c3":"g7g6:2,d7d6:1","g1f3 g8f6 g2g3":"g7g6:4,d7d6:2,c7c5:2,b7b5:1,d7d5:1,e7e6:1","g1f3 g8f6 c2c4":"e7e6:2,g7g6:1","g1f3 e7e6 d2d4":"d7d5:2,c7c5:1","d2d4 d7d5 g1f3 g8f6":"c2c4:4,c1f4:2,g2g3:2,e2e3:1,c1g5:1,c2c3:1","g1f3 g8f6 g2g3 b7b6":"f1g2:3","g1f3 g8f6 g2g3 b7b6 f1g2 c8b7":"e1g1:3","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5":"g1f3:2","e2e4 d7d5 e4d5 c7c6":"d2d4:2,g1f3:2,d5c6:1","g1f3 d7d6":"d2d3:2,b2b3:1,g2g3:1,c2c4:1,d2d4:1,e2e3:1","d2d4 g8f6 c2c4 g7g6":"b1c3:7,f2f3:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:3","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:3","e2e4 c7c5 g1f3 e7e6":"d2d4:12,g2g3:3,c2c3:3,b1c3:2,c2c4:1,f1c4:1,d2d3:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:11","e2e4 e7e6 b1c3":"d7d5:5,d7d6:1","e2e4 e7e6 b1c3 d7d5 g1f3":"d5e4:2,a7a6:1,g8f6:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:10,e1g1:2","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6":"b1c3:3,g2g3:2","d2d4 g8f6 g1f3 e7e6":"c1f4:2,g2g3:2,c1g5:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:9,d7d5:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"b8c6:7","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3":"d8c7:5","e2e4 c7c5 c2c3 g8f6":"e4e5:4","e2e4 c7c5 c2c3 g8f6 e4e5 f6d5":"d2d4:3","d2d4 g8f6 g1f3 g7g6 c1g5":"f8g7:2,f6e4:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:22","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:16,e7e5:2,a7a6:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:11,b8c6:3","g1f3 d7d5 d2d3":"c8g4:2,g8f6:1","d2d4 e7e6":"c2c4:5,g1f3:4,b1c3:3,c2c3:2,e2e4:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:18","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:13,f2f3:2","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6":"d1d3:2,f1d3:2","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"d2d4:4,f1b5:2,h2h3:2","b2b3 e7e5":"c1b2:4","b2b3 e7e5 c1b2 b8c6":"e2e3:4","e2e4 c7c5 c2c3":"g8f6:7,e7e6:3,b8c6:1","e2e4 c7c5 c2c3 e7e6 d2d4":"c5d4:1,g8f6:1,d7d5:1","g1f3 d7d5 g2g3 c7c6 f1g2":"c8g4:2,c8f5:1","c2c3":"e7e5:2,d7d6:1","e2e4 c7c5 g1f3 b8c6 f1b5":"g8f6:3,e7e6:3,g7g6:3,d7d6:1","e2e4 c7c5 g1f3 b8c6 f1b5 g8f6 b1c3":"d8c7:3","d2d4 g8f6 g1f3 g7g6 c2c4":"f8g7:3","d2d4 g8f6 g1f3 g7g6 c2c4 f8g7 b1c3":"d7d5:2","d2d4 d7d5 b1c3":"g8f6:3,c8f5:3,c7c6:2,e7e6:1","d2d4 d7d5 b1c3 g8f6 c1f4":"a7a6:2,e7e6:1","c2c4 e7e6":"g2g3:6,b1c3:1","c2c4 e7e6 g2g3 d7d5":"f1g2:4","e2e4 g8f6 e4e5":"f6d5:6,g7g6:1","e2e4 g8f6 e4e5 f6d5 d2d4":"d7d6:5,d5b6:1","e2e4 c7c6":"d2d4:19,g1f3:12,b1c3:6,b2b3:1,c2c4:1","e2e4 c7c6 d2d4 d7d5":"e4e5:7,e4d5:6,b1c3:2,b1d2:1,f2f3:1","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"f1d3:3,g1f3:2","c2c4":"e7e6:8,g8f6:7,c7c6:5,e7e5:5,g7g6:3,b7b6:2","d2d4 g8f6 c1g5 g7g6 g5f6":"e7f6:3","g1f3 g7g5":"d2d3:2,g2g3:1","e2e4 c7c6 b1c3 d7d5":"d2d4:4,g1f3:2","c2c4 e7e5 b1c3 g8f6":"g1f3:3,g2g3:1","c2c4 e7e5 b1c3 g8f6 g1f3 b8c6":"e2e4:2","e2e4 c7c5 d2d4":"c5d4:5","e2e4 c7c5 d2d4 c5d4 d1d4":"b8c6:3","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:8,b7b6:6,a7a6:2,f8b4:1,f8e7:1,h7h6:1,c7c5:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 g2g3":"f8e7:2","d2d4 g7g6":"c2c4:8,c2c3:3,e2e4:2,g1f3:2","e2e4 b7b6":"d2d4:1,b1c3:1,g1f3:1","d2d4 d7d6 g1f3":"g8f6:2,b8d7:1,c8f5:1","d2d4 g7g6 c2c4 f8g7":"b1c3:3,g1f3:2,e2e4:2","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:21,g8f6:7","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1":"f6e4:3","g1f3 d7d5 c2c4":"c7c6:3,d5c4:2,d5d4:2,g8f6:1","d2d4 g8f6 c2c4 e7e6":"b1c3:12,g1f3:11,g2g3:2","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"e2e3:4,d1c2:3","a2a3":"e7e5:3","e2e4 e7e5 g1f3 d7d5":"e4d5:1,f3e5:1,d2d4:1","g1f3 g8f6 g2g3 g7g6":"f1g2:5","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:5","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8":"d2d4:4","g2g3 d7d5 f1g2":"e7e5:1,e7e6:1,d5d4:1,c7c6:1,c7c5:1,g8f6:1","e2e4 e7e6 g1f3 d7d5":"e4d5:3","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5":"d2d4:3","d2d3 g8f6":"g1f3:2,g2g3:1","d2d4 d7d5 g1f3":"g8f6:7,e7e6:3,c8f5:1,c7c5:1","b2b3 g8f6":"c1b2:3","e2e4 c7c5 g1f3 g7g6 c2c3":"d7d5:2,f8g7:2,g8f6:1","b1c3 e7e5":"d2d4:2,e2e3:1","d2d4 e7e6 g1f3":"c7c5:1,g8f6:1,d7d5:1","e2e4 c7c5 c2c3 g8f6 e4e5":"f6d5:7","e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 g1f3":"d7d6:2,b8c6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6":"d7c6:3","e2e4 e7e5 b1c3 g8f6":"g1f3:1,f1c4:1,d2d4:1","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:5,d7d5:2","e2e4 e7e6 g1f3":"d7d5:3,c7c5:1","e2e4 c7c5 g1f3 d7d6 f1b5 c8d7 b5d7":"d8d7:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"e1g1:4,c2c3:2","g1f3 e7e6":"g2g3:3,d2d4:3,c2c4:1,e2e3:1","e2e4 e7e6 d2d4 d7d5 b1c3 f8b4":"e4e5:3","b2b3":"e7e5:10,c7c6:3,d7d5:2,b7b6:2,g8f6:2,c7c5:2,d7d6:2,e7e6:1","b2b3 c7c6 c1b2":"d7d5:3","e2e4 c7c5 g1f3 b8c6":"f1b5:5,d2d4:5,b1c3:2","d2d4 g8f6 g1f3 d7d5":"c2c3:1,c1f4:1,c2c4:1,e2e3:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:13,f7f5:2,g8e7:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1":"f8e7:7","b2b3 e7e5 c1b2":"b8c6:7,d7d6:2","g1f3 g7g6 e2e4":"f8g7:2,c7c5:1","d2d4 g8f6 b1c3 d7d5":"c1f4:4,g1f3:2","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:6","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:4","e2e4 c7c6 g1f3 d7d5":"d2d3:5,e4d5:4,b1c3:3","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5":"f3e5:3","d2d4 g7g6 c2c3 f8g7":"g1f3:3","b2b3 d7d5":"c1b2:5","d2d4 g8f6 g1f3 g7g6 c1f4":"f8g7:3","e2e4 d7d6 e4e5 b8d7":"e5d6:2,e5e6:1","d2d4 d7d5 c2c4 c7c6":"b1c3:1,c4d5:1,g1f3:1","e2e4 c7c6 g1f3 d7d5 d2d3 d5e4":"d3e4:3","g1f3 d7d5 g2g3 b8d7":"f1g2:3,d2d4:1","g1f3 d7d5 g2g3 b8d7 f1g2 e7e5":"d2d3:2","d2d4 g8f6 g1f3 c7c5":"c2c3:2,d4d5:1","e2e4 c7c6 b1c3":"d7d5:6,d7d6:1","e2e4 c7c6 b1c3 d7d5 d2d4":"d5e4:4","e2e4 c7c6 b1c3 d7d5 d2d4 d5e4 c3e4":"g8f6:3","f2f4":"d7d5:2,e7e6:1,d7d6:1","d2d4 g8f6 g1f3 d7d5 c1f4 c7c5 e2e3":"b8c6:6","d2d4 g8f6 c2c4 d7d6 g1f3":"b8d7:3,c8f5:1","d2d4 g8f6 c2c4 d7d6 g1f3 b8d7 b1c3":"e7e5:3","e2e4 d7d5 e4d5 d8d5 g1f3":"g8f6:2,c8g4:1","d2d3":"e7e6:2,d7d5:2,g8f6:1,d7d6:1,g7g6:1,e7e5:1","e2e4 g8f6 d2d3":"e7e5:2,d7d5:2","e2e4 e7e6 b1c3 d7d5":"d2d4:3","e2e4 g7g6 d2d4 f8g7 b1c3":"d7d6:3,c7c5:1","g1f3 g8f6 g2g3 d7d5":"f1g2:4","e2e4 e7e6 d2d4 d7d5 b1c3":"g8f6:3,d5e4:3,f8b4:2","e2e4 e7e5 b1c3":"g8f6:5,b8c6:2,d7d5:1","e2e3":"g8f6:2,c7c5:2,e7e6:1,c7c6:1,d7d5:1,e7e5:1,b7b6:1,d7d6:1","d2d4 c7c5 g1f3 c5d4":"f3d4:3,d1d4:2","c2c4 c7c5":"g2g3:2,g1f3:1","d2d4 d7d5 g1f3 g8f6 c2c4 e7e6":"b1c3:2","d2d4 g7g6 g1f3":"f8g7:4,g8f6:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3":"e7e6:3","d2d4 g8f6 g1f3 g7g6":"g2g3:5,c1f4:3,e2e3:2,c1g5:2,c2c4:1,b1d2:1","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7":"f1g2:4","d2d4 g7g6 e2e4":"f8g7:3,g8f6:1","g1f3 e7e6 g2g3":"d7d5:2,b7b5:1","d2d4 e7e6 b1c3":"d7d5:2,g8e7:1","d2d4 g8f6 c2c4 g7g6 b1c3 d7d5":"c4d5:2","d2d4 c7c5 g1f3":"c5d4:3","d2d4 c7c5 g1f3 c5d4 c2c3":"b8c6:1,d4c3:1,g8f6:1","g1f3 g7g6":"d2d4:5,d2d3:3,g2g3:2,e2e4:2,e2e3:1,c2c4:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:2,a7a6:1","e2e4 e7e5 g1f3 b8c6 d2d4 e5d4":"f3d4:3","e2e4 d7d5 b1c3":"d5e4:3","e2e4 d7d5 b1c3 d5e4 c3e4":"g8f6:2,e7e5:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:6,d5c4:1,c7c6:1,h7h6:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5":"e6d5:3","b2b3 c7c5":"c1b2:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5":"c2c3:2,e1g1:2","e2e4 c7c6 b1c3 d7d5 d2d4 d5e4":"c3e4:4","g2g3 g7g6 f1g2":"f8g7:3,d7d5:1","g2g3 g7g6 f1g2 f8g7 g1f3":"d7d6:2,e7e6:1","e2e4 c7c6 g1f3 d7d5 b1c3 d5e4":"c3e4:3","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4":"d5b6:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6":"e1g1:5,d2d3:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7":"f1e1:5","g1f3 d7d5 e2e3":"g8f6:2,e7e6:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"b1c3:5,g2g3:2","g1f3 g8f6 b2b3 g7g6":"c1b2:3","g1f3 g8f6 b2b3 g7g6 c1b2 f8g7":"g2g3:2","b1c3 b7b5":"d2d4:2,e2e3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:5","b2b3 g7g6":"c1b2:3","b2b3 g7g6 c1b2 g8f6":"g1f3:2,b2f6:1","g1f3 d7d5 b2b3":"g8f6:2,c8f5:1,c8g4:1","c2c4 c7c6":"b1c3:4,g1f3:3","d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3":"c8a6:4","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:3","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1":"e8g8:3","g1f3 g8f6 d2d4 g7g6":"c1g5:2,b1d2:1,c2c4:1","e2e4 e7e6 d2d4 d7d5 b1d2":"f8e7:2,d5e4:1","d2d4 d7d5 g1f3 e7e6":"c1g5:1,c2c3:1,c1f4:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"g1f3:2,h2h4:2","e2e4 c7c5 g1f3 d7d6 f1b5 b8d7 d2d4":"c5d4:2","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"c1g5:4","c2c4 g8f6 b1c3":"g7g6:1,e7e5:1,e7e6:1","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3":"f8b4:2","d2d4 g8f6 g1f3 e7e6 c1f4":"b7b6:3,c7c5:1,d7d5:1","d2d4 g8f6 g1f3 e7e6 c1f4 b7b6 e2e3":"c8b7:2","e2e4 e7e6 d2d3 d7d5":"b1d2:2,b1c3:1","c2c4 e7e5 b1c3":"g8f6:2,b8c6:1","g1f3 g8f6 c2c4 e7e6":"b2b3:1,d2d4:1,g2g3:1","c2c4 c7c6 b1c3 d7d5":"e2e3:1,c4d5:1,d2d4:1","d2d4 b7b6 e2e4":"c8b7:4","d2d4 d7d5 c2c4 c7c6 g1f3":"g8f6:4","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5":"g1f3:2","d2d4 g8f6 g1f3 g7g6 c1f4 f8g7":"e2e3:3","d2d4 e7e5 d4e5":"b8c6:2,d7d6:1","d2d4 g7g6 c2c4":"f8g7:2,g8f6:1","e2e4 c7c5 b1c3 d7d6":"f1b5:1,f2f4:1,d2d4:1","g1f3 e7e6 b2b3":"d7d5:3","g1f3 e7e6 b2b3 d7d5 c1b2":"b7b6:2,g8f6:1","g1f3 d7d5 d2d3 g8f6":"b1d2:3","e2e4 d7d6 d2d4":"g8f6:5","e2e4 d7d6 d2d4 g8f6 b1c3":"g7g6:2,e7e5:2","c2c4 e7e6 b1c3":"d7d5:3","c2c4 e7e6 b1c3 d7d5 d2d4":"f8e7:1,a7a6:1,g8f6:1","e2e4 c7c5 g1f3 e7e6 c2c3":"d7d5:2,g8f6:2,b8c6:1","g1f3 g7g6 g2g3":"f8g7:3","g1f3 g7g6 g2g3 f8g7 f1g2":"d7d6:3","g1f3 g7g6 g2g3 f8g7 f1g2 d7d6 e1g1":"g8f6:2","d2d4 b7b6 e2e4 c8b7 f1d3":"e7e6:2,d7d6:1","d2d4 g8f6 c2c4 a7a6":"b1c3:2,g1f3:1","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:2,g8f6:1","e2e4 e7e5 g1f3 g8f6 f3e5":"d7d6:3","g2g3 g8f6 f1g2":"e7e5:2,g7g6:1,d7d5:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5a5":"d2d4:2","e2e4 c7c6 g1f3":"d7d5:6","e2e4 c7c6 g1f3 d7d5 d2d3":"d5e4:2,g7g6:2,g8f6:1","e2e4 c7c5 g1f3 d7d6 b1c3 g8f6":"f1b5:2","g1f3 g7g6 d2d4 f8g7":"e2e3:1,e2e4:1,b1d2:1,b2b3:1,c2c3:1","g1f3 d7d5 g2g3 g8f6":"f1g2:3,d2d4:1","d2d4 g8f6 c2c4 b7b6":"b1c3:3","d2d4 g8f6 c2c4 b7b6 b1c3 c8b7":"d1c2:2","d2d4 d7d5 c1f4 g8f6":"e2e3:3","e2e4 g8f6 b1c3":"d7d5:2,e7e5:1"},3200:{"d2d4":"g8f6:89,d7d5:37,c7c5:26,e7e6:19,g7g6:8,c7c6:8,d7d6:6,b7b6:2,a7a6:2,h7h5:2,b8c6:1,f7f5:1","d2d4 d7d5 c2c4":"e7e6:14,c7c6:5,d5c4:1","d2d4 d7d5 c2c4 e7e6 b1c3":"c7c6:4,g8f6:4,f8e7:2,c7c5:1,d5c4:1","e2e4":"c7c5:103,e7e5:85,c7c6:43,e7e6:32,d7d5:29,g7g6:14,b8c6:14,d7d6:12,g8f6:12,b7b6:2,a7a6:2,b7b5:1","e2e4 c7c5 b1c3":"e7e6:4,b8c6:4,d7d6:2,g7g6:1","":"e2e4:309,d2d4:250,g1f3:131,b2b3:35,c2c4:30,g2g3:14,d2d3:13,e2e3:7,c2c3:5,b1c3:2,f2f4:2,h2h3:1,a2a3:1,f2f3:1,b2b4:1","e2e4 c7c5":"g1f3:58,b1c3:12,c2c3:8,d2d4:3","e2e4 c7c5 d2d4 c5d4":"d1d4:3","g1f3 g8f6":"g2g3:11,d2d4:8,c2c4:6,b2b3:3,d2d3:3,e2e4:1","g1f3 g8f6 g2g3 b7b6":"f1g2:3","g1f3 g8f6 g2g3 b7b6 f1g2 c8b7":"e1g1:3","e2e4 e7e6":"d2d4:25,g1f3:5,d2d3:2,e4e5:1,b1c3:1","e2e4 e7e6 d2d4 d7d5":"b1c3:10,e4e5:7,b1d2:4,e4d5:2","c2c4":"e7e6:8,g7g6:6,e7e5:5,g8f6:4,c7c5:3,c7c6:2,d7d6:2,a7a6:1,b7b6:1,b7b5:1","c2c4 e7e6 g2g3":"d7d5:3,g8f6:1","d2d4 g8f6":"c2c4:56,g1f3:36,c1g5:14,b1c3:8,c2c3:2,e2e3:2,d4d5:2","d2d4 g8f6 g1f3 g7g6":"c2c4:2,g2g3:2,b1d2:1,c1g5:1,c1f4:1,e2e3:1","e2e4 c7c5 g1f3 b8c6":"f1b5:9,d2d4:5,b1c3:3,c2c3:3","e2e4 c7c5 g1f3 b8c6 f1b5 g7g6":"e1g1:2","e2e4 e7e5":"g1f3:52,b1c3:10,f2f4:1,f1c4:1","e2e4 e7e5 g1f3 b8c6":"f1c4:23,f1b5:11,b1c3:6,d2d4:2,g2g3:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"f1b5:3,d2d4:3","d2d4 g8f6 c2c4 e7e6":"g1f3:17,b1c3:13,g2g3:4","d2d4 g8f6 c2c4 e7e6 g1f3 b7b6":"g2g3:2","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"g2g3:4,b1c3:4","d2d4 g8f6 b1c3":"d7d5:3,d7d6:1,e7e6:1","e2e4 e7e5 b1c3 b8c6":"f1c4:3,g1f3:2,c3d5:1","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"e1g1:2,d2d3:2","e2e4 d7d5 e4d5":"d8d5:9,e7e6:1","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d8:6,d5d6:1","e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 d2d4":"g8f6:2","e2e4 c7c5 g1f3 d7d6":"d2d4:11,f1b5:5,c2c3:3,b1c3:2,f1c4:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:10","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:9","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6":"c1g5:2","e2e4 g8f6":"e4e5:6,b1c3:2","e2e4 e7e5 g1f3 f7f5":"e4f5:1,f3e5:1,d2d4:1","g1f3 g8f6 c2c4 g7g6":"b1c3:4,g2g3:1","b2b3":"g8f6:13,e7e5:8,g7g6:8,d7d5:8,d7d6:2,c7c5:2,c7c6:1,e7e6:1","d2d4 g8f6 g1f3":"g7g6:9,d7d5:6,e7e6:3,b7b6:3,c7c5:3,d7d6:1","d2d4 g8f6 g1f3 d7d5 c1f4":"c7c5:3","e2e4 e7e6 d2d4":"d7d5:17","d2d4 d7d5":"c2c4:31,g1f3:10,b1c3:4,c2c3:3,c1g5:3","d2d4 d7d5 b1c3 g8f6":"c1f4:3","e2e4 g7g6 d2d4":"f8g7:3,d7d6:2,d7d5:1","d2d4 g8f6 c2c4 g7g6":"b1c3:13,g2g3:2","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:10","e2e4 c7c5 g1f3":"b8c6:33,d7d6:30,e7e6:13,g8f6:5,a7a6:1","e2e4 c7c5 g1f3 e7e6 d2d4":"c5d4:7,d7d5:1","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4":"g8f6:3","d2d4 d7d5 g1f3":"g8f6:6,c7c6:3,e7e6:2","e2e4 e7e5 g1f3":"b8c6:55,g8f6:4,d7d6:2,d7d5:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:9","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:6","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 f3d4":"f8b4:6","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 f3d4 f8b4 d4c6":"b7c6:6","e2e4 c7c5 g1f3 g7g6":"d2d4:1,c2c3:1,f1c4:1","e2e4 c7c6":"d2d4:21,g1f3:12,b1c3:9,e4e5:1","e2e4 c7c6 g1f3 d7d5":"e4d5:6,d2d3:5,b1c3:1","e2e4 c7c6 g1f3 d7d5 e4d5 c6d5":"f3e5:3,d2d4:3","e2e4 c7c6 g1f3":"d7d5:9","d2d4 c7c5 d4d5":"e7e5:3,d7d6:2,e7e6:1","e2e4 e7e6 g1f3":"d7d5:5","e2e4 e7e6 g1f3 d7d5 e4d5":"e6d5:3","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5 d2d4":"g8f6:2","e2e4 d7d5 e4e5":"e7e6:5,d5d4:1,c7c5:1","e2e4 d7d5 e4e5 e7e6 g1f3":"c7c5:3,c7c6:1,c8d7:1","d2d4 d7d5 b1c3":"g8f6:1,e7e6:1,c8f5:1","d2d4 g8f6 b1c3 d7d5":"c1f4:5","g1f3 c7c6":"d2d3:3,g2g3:1,e2e4:1","e2e4 c7c5 g1f3 d7d6 f1b5":"b8d7:8,c8d7:1","e2e4 c7c5 g1f3 d7d6 f1b5 b8d7 a2a4":"g8f6:2","d2d4 d7d5 c2c4 e7e6":"b1c3:12,g1f3:7","b2b3 g7g6":"c1b2:4","b2b3 g7g6 c1b2 g8f6":"g2g3:1,b2f6:1,g1f3:1","c2c4 g8f6":"b1c3:3,g2g3:3,g1f3:2","d2d4 e7e6 c2c4":"d7d5:3,g8f6:1,f8b4:1","g1f3 d7d5":"d2d4:8,g2g3:7,c2c4:6,e2e3:3,b2b3:3,d2d3:3,e2e4:2,f3e5:1,c2c3:1","e2e4 c7c6 d2d4":"d7d5:23,d7d6:1","e2e4 c7c5 g1f3 e7e6":"c2c3:5,g2g3:2,d2d3:1,d2d4:1,b2b3:1","e2e4 e7e5 b1c3":"b8c6:10,g8f6:5,f8c5:1","e2e4 e7e5 b1c3 b8c6 f1c4":"g8f6:4,c6a5:1","e2e4 e7e5 b1c3 b8c6 f1c4 g8f6 d2d3":"f8b4:4","d2d4 g8f6 c2c4":"e7e6:39,g7g6:7,b7b6:2,e7e5:2,c7c5:1","e2e4 d7d6 e4e5":"b8d7:3,d6e5:2,c8g4:1","e2e4 e7e5 b1c3 g8f6":"d2d4:1,f2f4:1,g1f3:1","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:12,f8c5:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5":"d7d5:4","d2d4 c7c6":"b1c3:3,c2c4:2,d4d5:2,e2e4:2,c2c3:2,c1f4:2","d2d4 g8f6 g1f3 e7e6":"c1f4:5,c2c4:2,e2e3:2,b1d2:1","e2e4 e7e5 g1f3 b8c6 f1b5":"a7a6:17,g8f6:11,f8c5:1","d2d4 g8f6 g1f3 d7d5":"c1f4:4,c2c4:4,c2c3:2,g2g3:2,c1g5:1,e2e3:1","d2d4 g8f6 g1f3 d7d5 c1f4 c7c5":"e2e3:2","g2g3":"g7g6:8,g8f6:3,c7c6:3,d7d6:3,c7c5:2,d7d5:1,e7e6:1","g2g3 g8f6 f1g2":"g7g6:2,d7d6:1","g1f3":"d7d5:39,g8f6:27,g7g6:13,c7c5:10,d7d6:10,c7c6:7,e7e6:6,f7f5:3,b8c6:2,e7e5:2,g7g5:1,h7h5:1,b7b6:1","g1f3 d7d5 g2g3":"g8f6:6,c7c5:5,c7c6:3,b8c6:2,e7e6:1,c8g4:1,b8d7:1,c8h3:1,b7b6:1,g7g6:1","g1f3 d7d5 g2g3 g8f6 f1g2":"e7e6:3,c7c6:2,g7g6:1","e2e4 e7e6 d2d4 d7d5 b1d2":"d5e4:1,f8e7:1,g8f6:1","g1f3 b8c6":"d2d3:1,g2g3:1,d2d4:1","b2b3 e7e5":"c1b2:9,d2d3:2","b2b3 e7e5 c1b2 b8c6":"c2c4:4,e2e3:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:9,d7d6:4","d2d4 g8f6 c2c4 c7c5":"d4d5:3,g1f3:1","g1f3 g7g6":"d2d4:6,g2g3:4,d2d3:3,c2c4:1","e2e4 c7c6 d2d4 d7d5":"e4e5:8,e4d5:5,b1c3:5","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5":"g1f3:3","d2d4 g8f6 c1g5":"c7c5:2,e7e6:2,f6e4:1,d7d5:1","b2b3 g8f6":"c1b2:9","e2e4 d7d5":"e4d5:17,e4e5:5,b1c3:2,d2d3:1,g1f3:1","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4":"f3d4:5","g1f3 d7d5 c2c4 e7e6":"e2e3:2,d2d4:1","d2d4 g7g6":"g1f3:6,c2c4:5,e2e4:3,c1g5:2,h2h4:1,e2e3:1","e2e4 d7d5 b1c3":"d5e4:8,c7c6:1,c8g4:1","e2e4 d7d5 b1c3 d5e4 c3e4":"g8f6:5,e7e6:1,c7c6:1","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:7","e2e4 g7g6":"d2d4:10,b1c3:5,e4e5:3,g1f3:2","e2e4 g7g6 b1c3 f8g7":"d2d4:4,g1f3:1","e2e3 d7d5":"d2d4:2,f1e2:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:11,f8b4:4,b7b6:3,c7c5:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 b1c3":"f8b4:3","g1f3 g8f6 c2c4":"e7e6:4,b7b6:2,g7g6:1,c7c6:1","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6":"h2h3:2,f1d3:2,f1e2:2","d2d4 d7d6":"e2e4:2,c2c4:2,b1c3:1,d4d5:1,g1f3:1","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:3,b1c3:3","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:12,d7d5:3","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4":"e2e3:3,g1f3:3,a2a3:2,f2f3:2","e2e4 c7c6 b1c3 d7d5":"d2d4:7,g1f3:1","e2e4 c7c6 b1c3 d7d5 d2d4 d5e4":"c3e4:7","e2e4 c7c6 b1c3 d7d5 d2d4 d5e4 c3e4 g8f6":"e4g3:3","e2e4 g7g6 d2d4 f8g7":"b1c3:6,g1f3:2,c2c3:1","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:6,c6c5:3,e7e6:1","b2b3 g8f6 c1b2":"g7g6:10,e7e6:2,f6g8:1","b2b3 g8f6 c1b2 g7g6 e2e3":"f8g7:4","b2b3 g8f6 c1b2 g7g6 e2e3 f8g7 g1f3":"e8g8:3","b2b3 e7e5 c1b2":"b8c6:7,e5e4:1","b2b3 e7e5 c1b2 b8c6 e2e3":"f7f5:1,d7d5:1,f8c5:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"e4e5:3,c1g5:2","d2d4 g8f6 c1g5 d7d5":"b1d2:2,e2e3:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:17,g8f6:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:14","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:10,g7g6:3","d2d4 d7d5 c2c4 c7c6 g1f3":"g8f6:3","g1f3 d7d5 e2e3":"g8f6:5,c7c5:1","g1f3 d7d5 e2e3 g8f6 c2c4":"e7e6:2,c7c6:1","g1f3 f7f5":"g2g3:1,c2c3:1,d2d4:1","e2e4 d7d6":"d2d4:10,e4e5:5,b1c3:3,g1f3:1,c2c3:1","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4":"c3e4:3","d2d4 c7c5":"d4d5:7,b1c3:3,d4c5:2,g1f3:2,c2c3:2,e2e4:1,c2c4:1","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:7","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g8f6:3,g7g6:2,e7e5:2","d2d4 d7d5 c2c4 d5c4":"g1f3:3,e2e3:1","g1f3 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:4","d2d3 d7d5":"b1d2:4","d2d4 c7c5 b1c3 c5d4":"d1d4:2,e2e4:1","g2g3 d7d5":"f1g2:3","e2e4 c7c5 c2c3":"d7d5:3,e7e6:1","e2e4 c7c5 c2c3 d7d5 e4d5":"d8d5:2,g8f6:1","e2e4 c7c5 g1f3 b8c6 f1b5":"e7e6:12,g7g6:4,g8f6:3,d7d5:2,d7d6:1","d2d4 d7d5 g1f3 g8f6":"c2c4:3,c1f4:2,g2g3:1,c1g5:1","d2d4 g7g6 g1f3 f8g7":"g2g3:2,d1d2:1,c2c3:1,c2c4:1,e2e4:1","e2e4 e7e6 g1f3 d7d5":"e4d5:3,b1c3:1","c2c3":"b7b6:1,c7c6:1,c7c5:1,g7g6:1","e2e4 c7c5 g1f3 e7e6 c2c3 d7d5":"e4d5:3","e2e4 g8f6 e4e5 f6d5":"d2d4:3,b1c3:1,c2c4:1","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6":"g1f3:3","e2e4 b8c6":"d2d4:3,e4e5:2","d2d4 c7c5 d4d5 d7d6":"b1c3:2,e2e4:1","d2d4 g8f6 c2c4 e7e6 g2g3 d7d5":"g1f3:2,f1g2:2","e2e4 e7e6 d2d4 d7d5 b1c3":"f8b4:3,g8f6:3","e2e4 d7d5 e4d5 d8d5":"b1c3:7,g1f3:1,d2d4:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1":"f8e7:3,f8c5:3","e2e4 g8f6 e4e5":"f6d5:7,f6e4:1","g1f3 g8f6 d2d4":"d7d5:2,g7g6:2,b7b6:1","g1f3 g8f6 b2b3 g7g6":"c1b2:3","g1f3 g8f6 b2b3 g7g6 c1b2 f8g7":"g2g3:3","e2e3 g7g6":"h2h4:1,f1e2:1,g1f3:1","d2d4 e7e6 g1f3":"g8f6:6,d7d5:2,b7b6:1","g2g3 g7g6":"f1g2:3","d2d4 g7g6 e2e4":"f8g7:3","d2d4 g7g6 e2e4 f8g7 b1c3":"d7d6:3","d2d4 g7g6 e2e4 f8g7 b1c3 d7d6 c1e3":"a7a6:2","b2b3 g7g6 c1b2":"g8f6:7,d7d5:1","b2b3 g7g6 c1b2 g8f6 g1f3":"f8g7:5","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:12,f3g5:4","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 g2g3":"f8e7:2,f8b4:2","d2d4 e7e6":"e2e4:3,c2c4:2,c2c3:2,g1f3:2,b1c3:2,e2e3:1,c1f4:1","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"c2c3:2","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"g1f3:2,h2h4:2","g1f3 d7d6":"g2g3:3,d2d3:3,d2d4:2,c2c3:2","e2e3":"d7d5:1,c7c6:1,d7d6:1,c7c5:1","g1f3 g7g5":"d2d4:2,f3g5:2,d2d3:1","d2d4 c7c5 b1c3":"c5d4:3","d2d4 c7c5 b1c3 c5d4 d1d4":"g8f6:3","e2e4 g7g6 d2d4 f8g7 b1c3 d7d6":"g1f3:2","g1f3 c7c6 d2d3 d7d5":"b1d2:3","e2e4 d7d5 e4d5 d8d5 b1c3 d5d6":"g1f3:3","e2e4 c7c6 d2d4 d7d5 e4e5 c6c5":"d4c5:3","g2g3 c7c6 f1g2":"d7d5:2,d7d6:1","c2c4 e7e6 g2g3 d7d5 f1g2":"g8f6:2,d5d4:1","c2c4 g7g6":"b1c3:3,d2d4:1","e2e4 e7e5 d2d4":"e5d4:2,d7d5:1","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:5","e2e4 c7c5 g1f3 g8f6 e4e5":"f6d5:5","e2e4 c7c5 g1f3 g8f6 e4e5 f6d5 b1c3":"e7e6:5","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:6","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:5","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 d2d3":"f8c5:3,c6e7:2","d2d4 c7c5 d4d5 g8f6":"b1c3:2,g1f3:1","e2e4 b8c6 b1c3":"e7e5:2,d7d6:1","g1f3 d7d5 c2c4":"e7e6:1,c7c6:1,d5d4:1","g1f3 g7g6 d2d3 f8g7":"f3d2:1,b1d2:1,e2e4:1","d2d4 d7d5 c2c4 c7c6":"g1f3:4,b1c3:1","d2d4 d7d5 c2c4 c7c6 g1f3 g8f6":"e2e3:2","g1f3 g7g6 d2d4 f8g7":"b1c3:1,c2c3:1,c2c4:1,b1d2:1,e2e4:1","g1f3 c7c6 g2g3":"d7d5:2,d7d6:1","b2b3 g8f6 c1b2 g7g6":"g1f3:3,e2e3:2,b2f6:1,d1c1:1","b2b3 g8f6 c1b2 g7g6 g1f3 f8g7":"g2g3:3","b2b3 d7d5 c1b2":"e7e6:2,c7c6:2,c8g4:1,b8c6:1,g8f6:1,c7c5:1","c2c4 e7e6":"g2g3:2,b1c3:2,g1f3:2,b2b3:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5":"e6d5:3","g1f3 d7d5 g2g3 c7c6 f1g2":"c8f5:2,g8f6:1","d2d4 c7c5 c2c3":"c5d4:6,g8f6:1,d8a5:1","d2d4 c7c5 c2c3 c5d4 c3d4":"d7d5:3,d7d6:1","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6 e1g1":"g8e7:8","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6 e1g1 g8e7 f1e1":"a7a6:6","g1f3 g7g6 d2d4":"f8g7:3","d2d4 e7e6 e2e4 d7d5":"e4d5:2,e4e5:1","e2e4 e7e5 g1f3 g8f6":"f3e5:3,d2d4:1,d2d3:1,b1c3:1","d2d4 c7c5 e2e3":"c5d4:5","d2d4 c7c5 e2e3 c5d4 e3d4":"d7d5:2,g8f6:1,e7e6:1","e2e4 d7d6 d2d4 g8f6":"b1c3:6","d2d4 d7d6 c2c3":"g8f6:2,g7g6:1,b8d7:1","d2d4 g8f6 c1g5 f6e4":"h2h4:3,g5f4:1","b1c3":"e7e5:6,d7d5:2,g8f6:1,c7c5:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3":"e7e6:3","e2e4 e7e5 b1c3 g8f6 g2g3":"f8c5:2,g7g6:1","e2e4 d7d6 b1c3":"g8f6:2,e7e5:1","e2e4 d7d6 d2d4 g8f6 b1c3 e7e5":"g1f3:2","e2e4 c7c6 e4e5":"d7d5:4,d7d6:1","d2d4 g8f6 c2c4 e7e6 g2g3":"d7d5:3,c7c5:2","g1f3 e7e6":"c2c4:4,d2d4:3,g2g3:3,b2b3:1,e2e4:1,d2d3:1","g1f3 e7e6 c2c4 d7d5":"e2e3:2,c4d5:1","c2c4 g7g6 d2d4":"f8g7:3","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5":"c2c3:6","b2b3 d7d5":"c1b2:3","e2e4 g7g6 g1f3":"f8g7:3,d7d5:1","d2d4 d7d5 c2c4 e7e6 b1c3 g8f6":"c4d5:4","g1f3 g8f6 g2g3":"g7g6:3,b7b6:2,d7d6:1,d7d5:1","e2e4 d7d6 e4e5 b8d7 e5d6":"c7d6:3","e2e4 d7d6 e4e5 b8d7 e5d6 c7d6 g1f3":"g8f6:2","d2d3":"g7g6:3,d7d5:2,g8f6:2,c7c5:2","d2d4 g8f6 c2c4 e7e6 g1f3 f8b4 c1d2":"a7a5:2","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6 e1g1 g8e7 f1e1 a7a6 b5f1":"d7d5:3","g1f3 d7d5 d2d4 g8f6":"c2c4:5,b1c3:1","g1f3 d7d5 g2g3 c7c5 f1g2":"b8c6:5","d2d3 c7c6":"b1d2:3","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1":"f6e4:3","e2e4 c7c6 g1f3 d7d5 b1c3":"c8g4:2,d5d4:1,d5e4:1","e2e4 b8c6 g1f3":"e7e5:6","e2e4 b8c6 g1f3 e7e5 f1b5":"g8f6:3,a7a6:1,g7g6:1","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6":"e1g1:2","e2e4 c7c5 g1f3 b8c6 f1b5 g7g6 e1g1":"f8g7:3","g1f3 c7c5 c2c4":"g7g6:2,b8c6:1","e2e4 b8c6 d2d4":"e7e5:2,d7d5:1","d2d4 g7g6 e2e4 f8g7":"b1c3:2,g1f3:1","e2e4 d7d5 e4d5 c7c6":"g1f3:2,d5c6:1,d2d4:1","g1f3 g7g6 g2g3":"f8g7:3,b7b6:1","e2e4 c7c5 b1c3 e7e6":"g1f3:1,f2f4:1,c3e2:1,g2g3:1","e2e4 d7d6 e4e5 d6e5":"g1f3:3","e2e4 c7c6 e4e5 d7d5 g1f3":"c6c5:1,e7e6:1,g8f6:1","e2e4 e7e6 g1f3 d7d5 e4d5 e6d5":"d2d4:3","g1f3 g8f6 g2g3 g7g6 f1g2":"f8g7:3","g1f3 c7c5":"g2g3:2,c2c4:2","d2d4 e7e6 c2c3":"g8f6:1,b7b6:1,d7d5:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"f8c5:4,f8e7:4","b2b3 d7d6":"c1b2:3","g1f3 c7c6 d2d4":"d7d5:3","g1f3 c7c6 d2d4 d7d5 c2c4":"g8f6:2,c8f5:1","g1f3 d7d5 g2g3 c7c5 f1g2 b8c6 e1g1":"e7e5:2","g1f3 g7g6 g2g3 f8g7":"f1g2:4","g1f3 c7c5 g2g3":"g7g6:3","g1f3 c7c5 g2g3 g7g6 f1g2":"f8g7:3","g1f3 f7f5 d2d4":"g8f6:3","b2b3 g7g6 c1b2 g8f6 g1f3 f8g7 e2e3":"e8g8:4","d2d4 g8f6 g1f3 g7g6 c2c4":"f8g7:3","g2g3 g7g6 f1g2":"f8g7:5,d7d6:2,g8f6:1","g2g3 g7g6 f1g2 f8g7 g1f3":"g8f6:2,e7e6:1,c7c6:1","g1f3 e7e6 d2d4 d7d5":"c2c4:1,b1c3:1,b1d2:1","e2e4 c7c5 d2d4":"c5d4:4","e2e4 c7c5 d2d4 c5d4 d1d4":"b8c6:4","e2e4 c7c5 d2d4 c5d4 d1d4 b8c6 d4d3":"g8f6:3","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:4,b5c6:2","e2e4 c7c6 b1c3":"d7d5:4","g1f3 g8f6 b2b3":"g7g6:2,d7d5:1,b7b6:1","e2e4 e7e6 b1c3":"d7d5:6,c7c5:2","e2e4 c7c5 g1f3 d7d6 c2c3 g8f6":"h2h3:2","g1f3 d7d5 e2e3 g8f6":"c2c4:3","c2c4 c7c5":"g1f3:3","d2d4 g8f6 g1f3 g7g6 g2g3":"f8g7:3","d2d4 g8f6 g1f3 g7g6 g2g3 f8g7 f1g2":"e8g8:2","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4":"g8f6:2","e2e4 c7c5 g1f3 d7d6 f1b5 b8d7 e1g1":"a7a6:3","b2b3 e7e5 c1b2 b8c6 c2c4 g8f6":"e2e3:3","g1f3 d7d5 d2d4 g8f6 c2c4 e7e6":"b1c3:3","d2d4 c7c6 c2c4":"d7d5:3,g7g6:1","g1f3 e7e6 g2g3 d7d5":"f1g2:3","g1f3 d7d6 g2g3":"g7g6:2,e7e5:1","c2c4 e7e5":"b1c3:2,g2g3:1","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:3","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"g8f6:2","g1f3 d7d5 d2d4":"e7e6:1,c7c6:1,g8f6:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3":"e8g8:4,b7b6:3","d2d4 g8f6 g1f3 d7d5 c2c4 e7e6":"g2g3:3","e2e4 b7b6":"g1f3:2,d2d4:1","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2":"c7c5:2","g1f3 b7b6":"d2d4:2,g2g3:1,e2e3:1,c2c4:1","b1c3 e7e5 d2d4":"e5d4:3","b1c3 e7e5 d2d4 e5d4 g1f3":"d4c3:3","e2e4 g8f6 b1c3":"d7d5:3","e2e4 g8f6 b1c3 d7d5 e4d5":"f6d5:3","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6 b5c6":"b7c6:3","e2e4 e7e5 b1c3 b8c6 f1c4 g8f6":"d2d3:3","g1f3 g8f6 d2d4 g7g6":"g2g3:1,c2c4:1,c1g5:1,b1c3:1","e2e4 e7e5 b1c3 b8c6 g1f3":"g8f6:2,f8c5:1","g1f3 g8f6 g2g3 g7g6":"f1g2:3","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:3","e2e4 e7e6 b1c3 d7d5 g1f3":"d5e4:2,g8f6:1","e2e4 c7c5 g1f3 d7d6 f1b5 c8d7":"b5d7:2","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 h2h4":"h7h6:3","d2d4 g7g6 c2c4 f8g7":"b1c3:2,e2e4:1,g2g3:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5":"f6d7:2","e2e4 c7c5 b1c3 b8c6":"f2f4:2,g1f3:2"},3300:{"e2e4":"c7c5:65,e7e5:61,c7c6:43,d7d5:28,e7e6:23,g7g6:16,d7d6:10,g8f6:9,b8c6:7,h7h5:3,b7b6:1","e2e4 g8f6 b1c3":"d7d5:5","e2e4 g8f6 b1c3 d7d5 e4d5":"f6d5:5","e2e4 g8f6 b1c3 d7d5 e4d5 f6d5 g1f3":"d5c3:3","d2d4":"g8f6:83,c7c5:32,d7d5:28,e7e6:15,c7c6:15,d7d6:8,g7g6:8,a7a6:3,e7e5:3,b8c6:2,b7b6:1,h7h5:1,f7f5:1,f7f6:1","b2b3":"d7d5:29,g8f6:7,c7c6:3,g7g6:3,a7a5:1,c7c5:1,d7d6:1","b2b3 g8f6 c1b2":"g7g6:4,d7d6:3","b2b3 g8f6 c1b2 d7d6 g1f3":"b8d7:2,e7e5:1","d2d4 g8f6 c2c4":"e7e6:31,g7g6:6,b7b6:3,d7d6:1,b8c6:1,d7d5:1,c7c6:1","e2e4 c7c5 b1c3":"d7d6:5,b8c6:4,a7a6:1,g8f6:1","":"e2e4:233,d2d4:207,g1f3:104,b2b3:43,c2c4:28,g2g3:15,b1c3:7,d2d3:7,h2h4:5,e2e3:3,f2f4:2,c2c3:1,a2a4:1,b2b4:1,b1a3:1","g1f3 d7d5":"g2g3:8,d2d4:7,c2c4:5,b2b3:4,c2c3:2,e2e3:2,d2d3:1","g1f3 d7d5 d2d4 g8f6":"c2c4:2,c1f4:2","g1f3":"g8f6:28,d7d5:25,d7d6:7,g7g6:6,c7c5:4,c7c6:4,g7g5:2,b8c6:2,a7a6:1,b7b5:1,e7e6:1,e7e5:1","c2c4":"c7c6:9,e7e6:7,e7e5:5,g8f6:4,g7g6:4,b7b6:2,d7d5:2,b7b5:1,d7d6:1","e2e4 c7c6":"e4e5:11,g1f3:10,b1c3:7,d2d4:7","e2e4 c7c6 g1f3 d7d5":"d2d3:6,e4d5:2,e4e5:1","e2e3":"e7e5:3,d7d6:1,c7c5:1,g7g6:1","d2d4 g8f6":"c2c4:42,g1f3:35,b1c3:9,c1g5:9,c2c3:7,d4d5:3,e2e3:2","d2d4 g8f6 g1f3 d7d5":"c1g5:3,c2c4:3,e2e3:2,c1f4:2,g2g3:1","d2d4 g8f6 g1f3 g7g6":"c2c4:4,b1d2:2,e2e3:2,c1f4:2,g2g3:1,c1g5:1,b1c3:1","d2d4 g8f6 c2c4 e7e6 g1f3":"d7d5:6,b7b6:6,f8b4:2,c7c5:1","e2e4 g7g6 d2d4":"f8g7:10,d7d6:1","e2e4 c7c5":"g1f3:52,c2c3:4,b1c3:2,d2d4:1,b2b3:1","e2e4 c7c5 g1f3 e7e6":"b2b3:4,d2d4:4,d2d3:4,g2g3:2,c2c3:1","b2b3 d7d6":"c1b2:4","e2e4 c7c5 g1f3":"d7d6:29,b8c6:10,e7e6:3,g8f6:2,e7e5:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:16,g8f6:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:13","b1c3":"d7d5:3,c7c6:2,d7d6:1,h7h5:1,b8c6:1","g1f3 g8f6 g2g3":"d7d5:2,g7g6:2,b7b6:1,c7c5:1","e2e4 c7c6 e4e5 d7d5":"g1f3:7,e5d6:2,d2d4:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"a7a6:8,b8c6:4","h2h4 c7c6":"h4h5:4","h2h4 c7c6 h4h5 d7d6":"g1f3:2,e2e4:1","e2e4 c7c5 g1f3 d7d6":"d2d4:10,f1b5:2,b1c3:2,c2c3:1,f1c4:1","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4":"f3d4:10","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6":"b1c3:10","d2d4 e7e5":"d4e5:2,c2c4:1,b1c3:1","e2e4 e7e6 d2d4":"d7d5:19,b7b6:1","e2e4 e7e6 d2d4 d7d5 e4e5":"c7c5:4","e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3":"b8c6:3","e2e4 c7c5 c2c3 d7d5":"e4d5:4","e2e4 c7c5 c2c3 d7d5 e4d5 d8d5":"d2d4:3","d2d4 e7e6 c2c4":"c7c5:3,b7b6:2,g8f6:2,g7g6:1,d7d5:1","e2e4 e7e5 b1c3":"b8c6:7,g8f6:3,d7d5:1,c7c6:1","b2b3 g8f6":"c1b2:7,c1a3:1","b2b3 g8f6 c1b2 d7d6":"g1f3:2,b2f6:1","g2g3 c7c6":"f1g2:6","g2g3 c7c6 f1g2 d7d5":"g1f3:4","g2g3 c7c6 f1g2 d7d5 g1f3 g8f6":"e1g1:4","e2e4 c7c6 d2d4":"d7d5:16,d7d6:3,a7a6:1","g2g3":"c7c6:12,g7g6:9,h7h5:5,g7g5:3,g8f6:3,d7d5:3,d7d6:1,b8c6:1,a7a5:1,f7f5:1","g2g3 g7g5 f1g2":"g5g4:3","b2b3 c7c6":"c1b2:7","b2b3 c7c6 c1b2 d7d5":"g1f3:3,g2g3:1,e2e3:1","b2b3 d7d5 c1b2":"c7c5:21,c7c6:3,c8f5:2,c8g4:1,g8f6:1,b8c6:1","e2e4 g7g6 d2d4 f8g7 b1c3":"d7d6:3,c7c6:2,d7d5:1,a7a6:1,e7e6:1","e2e4 d7d6":"e4e5:5,b1c3:3,g1f3:3,d2d4:2","e2e4 d7d6 e4e5 g8f6":"e5d6:2,e5f6:1","d2d4 d7d5":"c2c4:16,g1f3:8,b1c3:3,e2e4:1,e2e3:1","d2d4 d7d5 c2c4 d5c4":"g1f3:3","e2e4 d7d5":"e4d5:11,b1c3:4,d2d3:1","e2e4 d7d5 b1c3 d5e4":"c3e4:3","e2e4 d7d5 b1c3 d5e4 c3e4 g8f6":"e4c3:2","g1f3 d7d5 g2g3 g8f6":"f1g2:5","g1f3 d7d5 g2g3 g8f6 f1g2 e7e6":"e1g1:5","d2d4 g7g6 c2c3":"f8g7:2,d7d6:1","e2e4 e7e6 d2d4 d7d5 b1c3":"f8b4:3,g8f6:2,d5e4:1","d2d4 e7e6":"g1f3:9,c2c4:3,e2e4:1,e2e3:1","d2d4 g8f6 c2c4 b7b6":"b1c3:2,g1f3:1","e2e4 d7d6 d2d4":"g8f6:6,e7e5:1","d2d4 c7c5":"c2c3:10,d4d5:4,g1f3:3,d4c5:2","d2d4 c7c5 c2c3 c5d4":"g1f3:7,c3d4:2","e2e4 c7c5 g1f3 e7e6 b2b3 b8c6":"c1b2:2","d2d4 g8f6 g1f3":"d7d5:9,g7g6:8,e7e6:3,c7c5:1,b7b6:1","b2b3 e7e5":"c1b2:9,e2e4:1","b2b3 e7e5 c1b2 b8c6":"e2e3:3,g2g3:2,c2c4:2,d2d3:1","g1f3 g7g6":"g2g3:8,d2d4:4,c2c4:3,d2d3:1,h2h4:1,e2e4:1","e2e4 c7c5 g1f3 b8c6":"f1b5:12,d2d4:1","e2e4 c7c5 g1f3 b8c6 f1b5 d7d6":"e1g1:3","d2d4 g8f6 g1f3 d7d5 c2c4":"e7e6:3,d5c4:1","e2e4 e7e5":"g1f3:44,b1c3:8,d2d4:2,f1c4:2,f1b5:1","e2e4 e7e5 g1f3 b8c6":"f1c4:24,f1b5:15,b1c3:3","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5":"d2d3:5,c2c3:4","g1f3 g8f6":"c2c4:9,g2g3:7,b2b3:3,d2d4:2,d2d3:1","e2e4 e7e5 b1c3 b8c6":"f1c4:2,g1f3:2,f2f4:1","g1f3 d7d5 d2d4":"g8f6:5,c8g4:1,e7e5:1","e2e4 g7g6":"d2d4:5,d2d3:4,g1f3:2,b1c3:2","e2e4 g7g6 d2d3 f8g7":"b1d2:2,c1d2:1","d2d4 g8f6 g1f3 e7e6":"c2c4:3,c1f4:2,e2e3:1","d2d4 g8f6 c2c4 e7e6 b1c3":"f8b4:7,d7d5:5","d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3":"e8g8:2","d2d4 c7c5 g1f3 c5d4":"f3d4:2,c2c3:1","e2e4 e7e5 g1f3":"b8c6:38,f8c5:1,d7d6:1,g8f6:1","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:10,f8c5:7","e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3":"g8f6:3","d2d4 g7g6":"c2c3:4,g1f3:3,e2e4:1,c1f4:1,b1c3:1,c2c4:1","d2d4 g8f6 g1f3 b7b6":"g2g3:2,c1f4:1","d2d4 e7e6 g1f3 d7d5":"g2g3:4,e2e3:1","b2b3 d7d5":"c1b2:7","d2d4 d7d6":"g1f3:4,c2c3:2,c2c4:2,c1g5:1,c1f4:1,b1c3:1,e2e4:1","d2d4 d7d6 g1f3 g8f6":"b1c3:1,c1f4:1,c1g5:1","e2e4 e7e6 d2d4 d7d5 b1d2":"f8e7:2,b8c6:1,g8f6:1,c7c5:1,d5e4:1","e2e4 c7c6 b1c3":"d7d5:9,d7d6:1","e2e4 c7c6 b1c3 d7d5 g1f3":"d5e4:7","e2e4 c7c6 b1c3 d7d5 g1f3 d5e4 c3e4":"g8f6:3,c8f5:2","b2b3 g8f6 c1b2 g7g6":"g2g3:1,g1f3:1,e2e3:1","d2d4 g8f6 g1f3 g7g6 c2c4 f8g7":"b1c3:3","b2b3 c7c6 c1b2":"d7d5:3","e2e4 e7e5 g1f3 b8c6 f1b5":"g8f6:7,a7a6:6,f8c5:1","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4":"g8f6:3","c2c4 g8f6":"b1c3:3,g2g3:2,g1f3:1,e2e4:1","d2d4 g8f6 c1g5":"e7e6:2,c7c5:2,f6e4:2","d2d4 d7d5 c2c4 e7e6":"g1f3:7,b1c3:3","d2d4 d7d5 c2c4 e7e6 g1f3 g8f6":"g2g3:3,b1c3:2","e2e4 g7g6 d2d4 f8g7":"g1f3:3,c2c3:1,b1c3:1","g1f3 d7d6":"d2d3:2,g2g3:1","h2h4":"d7d5:3,c7c6:2,h7h5:1,h7h6:1,c7c5:1","d2d4 d7d5 c2c4":"e7e6:8,c7c6:7,g8f6:1,c7c5:1,d5c4:1","d2d4 g8f6 c2c4 d7d6":"b1c3:2,g1f3:1","d2d4 c7c6":"e2e3:3,c2c3:3,d4d5:2","d2d4 g8f6 c1g5 e7e6":"e2e3:3,e2e4:1","d2d4 g8f6 c1g5 e7e6 e2e3 h7h6":"g5h4:3","e2e4 d7d5 e4d5":"g8f6:7,d8d5:7,c7c6:1","g2g3 h7h5 f1g2":"h5h4:5","g2g3 h7h5 f1g2 h5h4 g1f3":"d7d5:3,h4h3:1","b1c3 c7c6":"d2d4:1,e2e4:1,e2e3:1","c2c4 c7c6":"b1c3:3,g2g3:1","d2d4 g8f6 b1c3":"g7g6:2,d7d5:2,d7d6:1,e7e6:1","e2e4 c7c5 d2d4":"c5d4:2,b8c6:1","d2d4 d7d5 c2c4 c7c6 c4d5":"c6d5:4,d8d5:1","e2e4 h7h5":"b1c3:3,d2d4:1","d2d4 c7c5 c2c3":"c5d4:13,c5c4:1","e2e4 c7c5 g1f3 d7d6 f1b5":"b8d7:5,b8c6:1","b1c3 g8f6":"e2e4:2,d2d4:1","e2e4 e7e5 d2d4":"d7d5:3,b8c6:1,e5d4:1","e2e4 c7c6 b1c3 d7d5":"d2d4:4,g1f3:3","d2d4 g8f6 b1c3 d7d5":"c1f4:3,c1g5:2","e2e4 g8f6":"b1c3:4,e4e5:4,d2d3:1","d2d3":"d7d5:2,c7c5:1","d2d4 c7c6 c2c3":"d7d5:4,d7d6:3","c2c4 e7e6":"g1f3:4,g2g3:1","e2e4 d7d5 b1c3":"d5e4:8,c7c6:1,c8g4:1","b2b3 d7d5 c1b2 c7c5 g1f3":"b8c6:18,f7f6:1,g8f6:1","b2b3 d7d5 c1b2 c7c5 g1f3 b8c6 g2g3":"g8f6:14","b2b3 d7d5 c1b2 c7c5 g1f3 b8c6 g2g3 g8f6 f1g2":"g7g6:13","b2b3 d7d5 c1b2 c7c5 g1f3 b8c6 g2g3 g8f6 f1g2 g7g6 e1g1":"f8g7:13","d2d4 d7d5 c1f4":"e7e6:2,g8f6:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6":"d2d3:8,f3g5:3","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5":"e1g1:2,c1g5:2","e2e4 d7d5 e4d5 c7c6":"b1c3:2,d2d4:1,d5c6:1","e2e4 d7d6 d2d4 g8f6 b1c3":"e7e5:2,g7g6:1,c8g4:1","d2d4 g8f6 c2c4 g7g6":"b1c3:11,f2f3:5","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7":"e2e4:7","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6":"g1f3:3,f1e2:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"f8c5:3,f8e7:3,h7h6:2","h2h4 d7d5 h4h5":"c8g4:1,h7h6:1,c7c6:1","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 b1c3":"f8b4:2,b8d7:2","g1f3 c7c6":"g2g3:1,b1c3:1,d2d4:1","d2d4 g7g6 e2e4":"f8g7:2,c7c5:1","d2d4 g8f6 c2c4 g7g6 b1c3":"f8g7:3,d7d5:2","d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4":"d7d6:3","e2e4 c7c5 g1f3 a7a6":"c2c4:2,c2c3:1,g2g3:1,d2d4:1","g1f3 g8f6 c2c4":"e7e6:2,b7b6:2,c7c6:1","e2e4 d7d5 b1c3 d5e4 c3e4":"g8f6:6,c8f5:1,d8d5:1","e2e4 g8f6 b1c3 d7d5":"e4d5:2,e4e5:1","d2d4 e7e6 g1f3":"d7d5:2,g8f6:1,c7c5:1","e2e4 e7e6":"d2d4:13,g1f3:6,b1c3:1","d2d4 c7c5 d4d5":"d7d6:4,g8f6:1","g1f3 g8f6 b2b3":"d7d5:3,g7g6:2,d7d6:1,b7b5:1,b7b6:1","g1f3 g8f6 b2b3 d7d5 c1b2":"c8f5:3","c2c4 e7e6 g1f3 d7d5":"g2g3:2,e2e3:1","e2e4 c7c5 g1f3 d7d6 c2c3":"g8f6:3","e2e4 c7c6 d2d4 d7d5":"e4e5:4,b1c3:1,e4d5:1,b1d2:1","e2e4 c7c6 d2d4 d7d5 e4e5 c8f5":"g1f3:2","e2e4 c7c5 g1f3 b8c6 f1b5 e7e6":"b5c6:2","c2c4 c7c6 b1c3":"d7d5:3","c2c4 c7c6 b1c3 d7d5 d2d4":"g8f6:3","g1f3 g8f6 d2d4":"g7g6:5,b7b6:1","g1f3 g8f6 d2d4 g7g6 c2c4":"f8g7:3","g1f3 g8f6 d2d4 g7g6 c2c4 f8g7 b1c3":"e8g8:3","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6":"e1g1:2","d2d4 g8f6 c2c4 e7e6":"b1c3:7,g1f3:7,g2g3:3","e2e4 c7c6 d2d4 d7d5 e4e5":"c8f5:4,c6c5:1","g1f3 g7g5":"d2d4:2,f3g5:2,e2e3:1,d2d3:1","g1f3 d7d6 c2c4":"g7g6:2,e7e5:1","e2e4 e7e6 d2d4 d7d5 e4d5":"e6d5:3","e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3":"g8f6:2","d2d4 g8f6 c2c3":"g7g6:3","g1f3 g8f6 c2c4 b7b6":"b1c3:2,g2g3:1","e2e4 g8f6 e4e5":"f6d5:4","e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1":"f6e4:2","b2b3 d7d5 c1b2 g8f6":"g1f3:3","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5 c4d5":"e6d5:2","g1f3 c7c5":"g2g3:4,c2c4:2","e2e4 c7c5 c2c3":"d7d5:3,g8f6:2,d7d6:1","e2e4 c7c5 c2c3 d7d5 e4d5":"d8d5:2,g8f6:1","c2c4 g7g6":"e2e3:3,d2d4:1","g1f3 g8f6 g2g3 g7g6":"f1g2:4","g1f3 g8f6 g2g3 g7g6 f1g2 f8g7":"e1g1:3","d2d4 g8f6 c2c4 e7e6 g1f3 d7d5":"b1c3:3,g2g3:2","e2e4 e7e6 d2d4 d7d5":"b1c3:5,b1d2:4,e4d5:2,e4e5:1","e2e4 e7e6 d2d4 d7d5 b1c3 g8f6":"e4e5:3","e2e4 c7c5 g1f3 b8c6 d2d4":"c5d4:4","e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4":"g8f6:3","d2d4 g8f6 c2c4 g7g6 b1c3 d7d5":"c4d5:3","g2g3 g8f6 f1g2":"d7d5:1,g7g6:1,e7e6:1","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6":"f1b5:3","g1f3 d7d5 g2g3":"g8f6:3,b8c6:2,g7g6:2,b8d7:1,c7c6:1","g2g3 g7g6 f1g2":"f8g7:9","g2g3 g7g6 f1g2 f8g7 g1f3":"g8f6:6,d7d6:1,h7h5:1","g2g3 g7g6 f1g2 f8g7 g1f3 g8f6 e1g1":"e8g8:6","g2g3 g7g6 f1g2 f8g7 g1f3 g8f6 e1g1 e8g8 d2d4":"d7d6:5","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5":"c4d5:5","d2d4 g8f6 c2c4 e7e6 b1c3 d7d5 c4d5 e6d5":"c1g5:4","g1f3 d7d5 e2e3":"c7c5:2,c7c6:1","d2d4 g7g6 c2c3 f8g7":"g1f3:4","d2d4 g7g6 c2c3 f8g7 g1f3 g8f6":"g2g3:2,b1d2:2","c2c4 d7d5":"g2g3:2,c4d5:1","d2d4 g8f6 c2c4 e7e6 g2g3":"d7d5:4","g1f3 g7g6 g2g3 f8g7":"f1g2:8","e2e4 c7c5 g1f3 e7e6 d2d4 c5d4":"f3d4:4","e2e4 e7e5 g1f3 b8c6 f1c4 d7d6":"e1g1:3","g2g3 c7c6 f1g2":"d7d5:10,d7d6:2","g2g3 c7c6 f1g2 d7d5 g1f3":"g8f6:10","g2g3 c7c6 f1g2 d7d5 g1f3 g8f6 e1g1":"b8d7:6,g7g6:2","e2e4 c7c5 g1f3 b8c6 f1b5 g8f6":"b5c6:3","d2d4 d7d5 c2c4 e7e6 g1f3":"g8f6:3","g1f3 d7d5 b2b3":"f7f6:2,c7c5:2","e2e4 d7d5 e4d5 g8f6 b1c3":"f6d5:3,c7c6:1","d2d4 d7d6 g1f3":"g8f6:2,b8d7:1","g1f3 e7e5":"g2g3:5,f3e5:3,d2d4:1","g1f3 d7d5 d2d4 g8f6 c2c4":"e7e6:3","g1f3 d7d5 d2d4 g8f6 c2c4 e7e6 c4d5":"e6d5:3","b2b3 d7d5 c1b2 c7c5 g1f3 b8c6 e2e3":"g8f6:4","e2e4 d7d5 e4d5 d8d5 b1c3":"d5d8:4,d5e5:1,d5d6:1","d2d4 c7c6 c2c4":"d7d5:3","e2e4 e7e5 b1c3 b8c6 f1c4":"g8f6:3","e2e4 e7e5 b1c3 b8c6 f1c4 g8f6 d2d3":"f8b4:2","e2e4 d7d6 b1c3":"c8g4:1,c7c5:1,d6d5:1","d2d4 c7c5 b1c3":"c5d4:5,d7d5:1","d2d4 c7c5 b1c3 c5d4 d1d4":"e7e6:4,b8c6:1","c2c4 c7c6 g1f3":"d7d5:2,d7d6:1","g1f3 g7g6 d2d4 f8g7":"e2e4:2,b1c3:1","g1f3 e7e5 g2g3 e5e4":"f3g1:3,f3h4:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6":"b5a4:7,b5c6:2","e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6":"e1g1:5","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:5","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5":"c6d4:2","g2g3 g7g6":"f1g2:3","d2d4 c7c5 c2c3 c5d4 g1f3":"g8f6:5,d8a5:2,d7d5:1","d2d4 c7c5 c2c3 c5d4 g1f3 g8f6 c3d4":"g7g6:2","d2d4 c7c5 e2e3":"c5d4:3","d2d4 c7c5 e2e3 c5d4 e3d4":"d7d5:2,b8c6:1","e2e4 d7d5 b1c3 d5e4 c3e4 g8f6 e4g3":"h7h5:2","e2e4 c7c5 b1c3 d7d6 g1f3":"a7a6:2,g8f6:1","d2d4 c7c6 e2e3 d7d5":"c2c4:3","e2e4 c7c5 g1f3 b8c6 f1b5":"d7d5:2,e7e6:2","e2e4 c7c6 g1f3":"d7d5:5,a7a6:1,d7d6:1","g1f3 g7g6 c2c4 f8g7":"d2d4:3","e2e4 e7e5 b1c3 b8c6 g1f3":"g8f6:3","e2e4 c7c6 d2d4 d7d5 b1c3":"d5e4:4","e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4":"g8f6:4","c2c4 g7g6 g2g3":"f8g7:3","c2c4 g7g6 g2g3 f8g7 f1g2":"c7c6:1,d7d6:1,g8f6:1","d2d4 g8f6 g1f3 d7d5 c2c4 e7e6":"b1c3:2","c2c4 e7e6 b1c3":"d7d5:3","b2b3 g7g6 c1b2":"g8f6:2,f8g7:1","d2d4 c7c5 c2c3 c5d4 g1f3 g8f6":"e2e4:2,c3d4:2","e2e4 d7d5 e4d5 d8d5":"b1c3:3","g2g3 d7d5 f1g2":"e7e5:2,c7c6:1","f2f4":"g8f6:1,d7d5:1,c7c5:1,d7d6:1","g1f3 g7g6 g2g3 f8g7 f1g2 d7d6":"e1g1:3","d2d4 g8f6 d4d5 f6e4":"c2c4:2,g1f3:1","d2d4 d7d5 g1f3":"e7e6:2,g8f6:2,c8f5:1","g2g3 h7h5":"f1g2:3","g2g3 h7h5 f1g2 h5h4":"g1f3:2,g3g4:1","e2e4 c7c6 g1f3 d7d5 d2d3":"b8d7:2,c8g4:1,g7g6:1","b2b3 g7g6":"c1b2:4","b2b3 g7g6 c1b2 g8f6":"e2e3:2,d1c1:2","d2d4 g8f6 c1g5 d7d5":"b1d2:2,g1f3:1","d2d4 d7d5 c2c4 e7e6 b1c3":"g8f6:3,a7a6:1,f8b4:1","g1f3 e7e6":"d2d4:2,e2e3:1,g2g3:1","e2e4 c7c6 d2d4 d7d5 e4d5":"c6d5:4","e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4":"g8f6:2","d2d4 c7c6 c2c3 d7d6 g1f3":"g8f6:3","d2d4 c7c6 c2c3 d7d6 g1f3 g8f6 b1d2":"g7g6:3","e2e4 c7c6 e4e5 d7d5 g1f3 g8f6":"f1e2:2","d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 g1f3":"f8e7:3","g1f3 g8f6 c2c4 e7e6":"g2g3:2,e2e3:1","d2d4 g8f6 c2c4 b7b6 b1c3":"c8b7:3","d2d4 g8f6 c2c4 b7b6 b1c3 c8b7 d4d5":"g7g6:2","c2c4 e7e5 g2g3":"g8f6:2,c7c6:1","d2d4 c7c5 c2c3 c5d4 c3d4":"g8f6:3,d7d5:1","e2e4 c7c6 e4e5":"d7d5:2,d7d6:1","e2e4 d7d5 e4d5 g8f6":"f1b5:3","e2e4 d7d5 d2d4":"g8f6:1,d5e4:1,c8g4:1","e2e4 g8f6 e4e5 f6d5":"d2d4:4","e2e4 g8f6 e4e5 f6d5 d2d4 d7d6":"c2c4:2","d2d4 c7c5 g1f3":"c5d4:2,d7d6:1","e2e4 e7e5 d2d4 d7d5 b1c3":"d5e4:3","d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3":"c8b7:2,c8a6:2","e2e4 e7e6 g1f3 d7d5":"b1c3:4,e4e5:1","e2e4 e7e6 g1f3 d7d5 b1c3 g8f6":"e4e5:4","g1f3 a7a5":"e2e4:1,b1c3:1,f3g5:1"},3400:{"g2g3":"d7d5:4,g7g6:2,h7h5:2,g8f6:1,g7g5:1","g2g3 d7d5 f1g2":"c8h3:1,c7c6:1,e7e5:1","e2e4":"d7d5:13,c7c5:12,e7e5:7,d7d6:6,c7c6:6,g8f6:5,g7g6:3,e7e6:3,b8c6:3,h7h5:1,b7b6:1","e2e4 d7d6 d2d4":"g8f6:4","e2e4 d7d6 d2d4 g8f6 b1c3":"b8d7:4","e2e4 c7c5 g1f3":"d7d6:3,e7e6:3,a7a6:2,b8c6:1","":"e2e4:53,d2d4:42,b2b3:34,c2c4:13,g1f3:6,g2g3:4,a2a4:1","d2d4 g8f6":"c2c4:9,c2c3:4,g1f3:3,c1f4:1","b2b3 g8f6":"c1b2:9","b2b3 g8f6 c1b2 g7g6":"g1f3:5,d2d4:1,e2e3:1","b2b3 g8f6 c1b2 g7g6 g1f3 f8g7":"e2e3:5","b2b3 e7e5":"c1b2:3","d2d4":"g8f6:12,d7d6:7,g7g6:6,d7d5:5,c7c5:5,e7e6:2,e7e5:1,c7c6:1","d2d4 g8f6 g1f3":"e7e6:3,d7d5:1,g7g6:1","e2e4 e7e6":"d2d4:2,d2d3:1,e4e5:1","g1f3":"d7d5:8,g7g6:7,g8f6:6,g7g5:5,e7e5:2,c7c5:1,c7c6:1","g1f3 d7d5 d2d4":"g8f6:2,c8f5:1","g1f3 g7g6 g2g3":"f8g7:4","g1f3 g7g6 g2g3 f8g7 f1g2":"d7d6:3,e7e6:1","c2c4 c7c6":"g2g3:2,e2e3:1","b2b3":"e7e5:2,g8f6:2,c7c5:1","b2b3 d7d6":"c1b2:3","e2e4 d7d5 e4d5":"g8f6:4,c7c6:2,d8d5:1","d2d4 d7d5 c2c4":"e7e6:2,c7c6:1","b2b3 d7d5":"c1b2:12","e2e4 c7c5":"g1f3:7,d2d4:2,b1c3:1","c2c4":"e7e5:2,e7e6:1,d7d6:1,c7c5:1","e2e4 c7c5 g1f3 e7e6":"c2c3:1,d2d4:1,g2g3:1","e2e4 d7d6":"d2d4:3,e4e5:2,b1c3:1","e2e4 d7d5":"b1c3:4,e4d5:3,d2d4:1","e2e4 d7d5 b1c3 d5e4":"c3e4:3","e2e4 c7c6":"e4e5:3,g1f3:2,c2c3:1,b1c3:1","b2b3 d7d5 c1b2 e7e6":"g1f3:3,e2e3:1","b2b3 d7d5 c1b2 e7e6 g1f3 g8f6":"e2e3:2","c2c4 g7g6":"e2e3:3","c2c4 g7g6 e2e3 f8g7":"f1e2:3","d2d4 g8f6 c2c4 g7g6":"g1f3:2,b1c3:2","e2e4 e7e5":"g1f3:3,d2d4:1","d2d4 e7e5":"d4e5:3","d2d4 c7c5 c2c3":"c5d4:4","d2d4 c7c5 c2c3 c5d4 g1f3":"d4d3:1,d4c3:1,e7e6:1,g8f6:1","d2d4 c7c5":"d4d5:3,c2c3:2,e2e3:2,c2c4:1","d2d4 d7d5":"c2c4:5,e2e3:2,c2c3:1","g1f3 g8f6":"d2d4:2,g2g3:1","e2e4 d7d5 b1c3":"d5e4:5","e2e4 d7d5 b1c3 d5e4 c3e4":"g8f6:5","e2e4 d7d5 b1c3 d5e4 c3e4 g8f6 e4c3":"e7e5:4","e2e4 g8f6":"e4e5:4,b1c3:2,d2d4:1","d2d4 d7d6 b1c3":"g8f6:2,c7c6:1","d2d4 d7d5 c2c4 e7e6":"g1f3:2,b1c3:1","d2d4 g8f6 c2c4 e7e6":"g1f3:2,b1c3:2","e2e4 e7e5 g1f3":"b8c6:4,d7d6:1","e2e4 e7e5 g1f3 b8c6 b1c3":"g8f6:4","e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4":"e5d4:4","e2e4 g8f6 e4e5":"f6d5:3,g7g6:1","d2d4 g8f6 c2c4":"e7e6:2,g7g6:1,c7c5:1","e2e4 c7c6 e4e5 d7d5":"g1f3:3"},3500:{"e2e4":"c7c5:5,e7e5:4,g7g6:2,c7c6:2,d7d5:2,e7e6:1,b8c6:1","e2e4 g7g6 d2d4":"f8g7:2","e2e4 g7g6 d2d4 f8g7 b1c3":"a7a6:2","e2e4 g7g6 d2d4 f8g7 b1c3 a7a6 a2a4":"d7d6:2","e2e4 g7g6 d2d4 f8g7 b1c3 a7a6 a2a4 d7d6 g1f3":"b8d7:2","e2e4 g7g6 d2d4 f8g7 b1c3 a7a6 a2a4 d7d6 g1f3 b8d7 f1c4":"e7e6:2","g2g3":"e7e5:2,h7h5:1,d7d5:1","":"d2d4:18,e2e4:8,b2b3:8,g1f3:3,g2g4:1,b1c3:1,c2c4:1","d2d4 g8f6":"g1f3:3,b1c3:1,c2c3:1","g1f3 g8f6":"c2c4:2,g2g3:1","g1f3 g8f6 c2c4 d7d6":"b1c3:2","g1f3 g8f6 c2c4 d7d6 b1c3 g7g6":"g2g3:2","e2e4 c7c6 g1f3":"d7d5:2","e2e4 e7e5 g1f3":"b8c6:4","e2e4 e7e5 g1f3 b8c6 f1c4":"g8f6:2,f8c5:1","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3":"h7h6:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 h7h6 e1g1":"g7g6:2","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 h7h6 e1g1 g7g6 b1c3":"f8g7:2","d2d4":"c7c5:4,d7d5:3,g8f6:2,g7g6:2,d7d6:1","d2d4 c7c5 d4d5":"e7e5:3","d2d4 c7c5 d4d5 e7e5 c2c4":"d7d6:3","b1c3":"b8c6:2,d7d5:1","b2b3 d7d5":"c1b2:2","b2b3 d7d5 c1b2 c8f5":"d2d3:2","b2b3 d7d5 c1b2 c8f5 d2d3 g8f6":"b1d2:2","b2b3 d7d5 c1b2 c8f5 d2d3 g8f6 b1d2 e7e6":"g2g3:2","b2b3 d7d5 c1b2 c8f5 d2d3 g8f6 b1d2 e7e6 g2g3 b8d7":"f1g2:2","g1f3":"d7d5:3,g8f6:2,g7g6:2","b2b3 c7c5":"c1b2:2","b2b3 c7c5 c1b2 b8c6":"g1f3:2","b2b3 c7c5 c1b2 b8c6 g1f3 d7d5":"e2e3:2","b2b3 c7c5 c1b2 b8c6 g1f3 d7d5 e2e3 c8f5":"f1b5:2","b2b3 c7c5 c1b2 b8c6 g1f3 d7d5 e2e3 c8f5 f1b5 e7e6":"b5c6:2","d2d4 c7c5":"g1f3:2,c2c3:1","d2d4 c7c5 g1f3 c5d4":"c2c3:2","b2b3 e7e5":"c1b2:3","b2b3 e7e5 c1b2 b8c6":"c2c4:2,g1f3:1","b2b3 e7e5 c1b2 b8c6 c2c4 g8f6":"e2e3:2","b2b3 e7e5 c1b2 b8c6 c2c4 g8f6 e2e3 d7d5":"c4d5:2","b2b3 e7e5 c1b2 b8c6 c2c4 g8f6 e2e3 d7d5 c4d5 f6d5":"a2a3:2","g1f3 g7g6 g2g3":"f8g7:2","g1f3 g7g6 g2g3 f8g7 f1g2":"e7e5:2","g1f3 g7g6 g2g3 f8g7 f1g2 e7e5 e1g1":"d7d5:2","g1f3 g7g6 g2g3 f8g7 f1g2 e7e5 e1g1 d7d5 d2d3":"g8e7:2","g1f3 g7g6 g2g3 f8g7 f1g2 e7e5 e1g1 d7d5 d2d3 g8e7 b1d2":"e8g8:2","d2d4 d7d6":"c2c3:2,c1g5:1","e2e4 e7e6":"d1e2:3,d2d4:1","g2g3 e7e5 f1g2":"d7d6:2","g2g3 e7e5 f1g2 d7d6 g1f3":"c8h3:1,b8c6:1","e2e4 e7e6 d1e2 c7c5":"g1f3:2","e2e4 e7e6 d1e2 c7c5 g1f3 b8c6":"g2g3:2","e2e4 e7e6 d1e2 c7c5 g1f3 b8c6 g2g3 g8e7":"f1g2:2","e2e4 e7e6 d1e2 c7c5 g1f3 b8c6 g2g3 g8e7 f1g2 g7g6":"e1g1:2","e2e4 c7c5":"c2c3:1,b1c3:1,e4e5:1","e2e4 c7c5 g1f3":"d7d6:4,b8c6:1","e2e4 c7c5 g1f3 d7d6 d2d4":"c5d4:4","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4":"g8f6:4","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3":"g7g6:4","e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 f2f3":"a7a6:4","d2d4 c7c5 d4d5 e7e5 c2c4 d7d6 e2e4":"g7g6:2","d2d4 c7c5 d4d5 e7e5 c2c4 d7d6 e2e4 g7g6 b1c3":"a7a6:2","d2d4 c7c5 d4d5 e7e5 c2c4 d7d6 e2e4 g7g6 b1c3 a7a6 g1f3":"h7h5:2","d2d4 d7d5":"c2c4:2","d2d4 d7d5 c2c4 d5c4":"g1f3:2","d2d4 d7d5 c2c4 d5c4 g1f3 g8f6":"e2e3:2","d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6":"f1c4:2","d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 a7a6":"e1g1:2","c2c4":"g7g6:2,e7e5:1","c2c4 g7g6 g1f3":"f8g7:2","c2c4 g7g6 g1f3 f8g7 b1c3":"c7c5:2","c2c4 g7g6 g1f3 f8g7 b1c3 c7c5 e2e3":"e7e6:2","c2c4 g7g6 g1f3 f8g7 b1c3 c7c5 e2e3 e7e6 d2d4":"c5d4:2","c2c4 g7g6 g1f3 f8g7 b1c3 c7c5 e2e3 e7e6 d2d4 c5d4 e3d4":"d7d5:2","g1f3 d7d5 g2g3":"g7g6:1,b8c6:1","d2d4 d7d5 e2e3":"c8g4:1,c7c5:1"},3600:{"":"e2e4:6,d2d4:3,h2h4:1","e2e4 h7h5":"d2d4:2,e4e5:1","e2e4 h7h5 d2d4 h5h4":"b1c3:2","d2d4 c7c6":"c2c3:2","d2d4 c7c6 c2c3 d7d5":"e2e3:2","d2d4 c7c6 c2c3 d7d5 e2e3 g8f6":"g1f3:2","d2d4 c7c6 c2c3 d7d5 e2e3 g8f6 g1f3 f6e4":"f1e2:2","d2d4 c7c6 c2c3 d7d5 e2e3 g8f6 g1f3 f6e4 f1e2 e4f2":"f3e5:2","d2d4":"d7d5:8,g8f6:1","d2d4 d7d5 c2c3":"c7c5:4,e7e5:1,g8f6:1","d2d4 d7d5 c2c3 c7c5 e2e3":"c5d4:2,b8c6:1,c8d7:1","d2d4 d7d5 c2c3 c7c5 e2e3 c5d4 g1f3":"b8c6:1,g8f6:1","e2e4 e7e6":"d2d4:1,b1c3:1","d2d4 d7d5 e2e3":"c7c5:2","g1f3":"h7h5:2","g1f3 h7h5 e2e3":"h5h4:2","g1f3 h7h5 e2e3 h5h4 d2d4":"h4h3:2","g1f3 h7h5 e2e3 h5h4 d2d4 h4h3 c2c3":"h3g2:2","g1f3 h7h5 e2e3 h5h4 d2d4 h4h3 c2c3 h3g2 f1g2":"e7e6:2","g1f3 h7h5 e2e3 h5h4 d2d4 h4h3 c2c3 h3g2 f1g2 e7e6 e1g1":"g8f6:2","b2b3":"g8f6:2","b2b3 g8f6 c1b2":"g7g6:2","b2b3 g8f6 c1b2 g7g6 c2c3":"f8g7:2","b2b3 g8f6 c1b2 g7g6 c2c3 f8g7 b1a3":"e8g8:2","b2b3 g8f6 c1b2 g7g6 c2c3 f8g7 b1a3 e8g8 a3c2":"d7d6:2","b2b3 g8f6 c1b2 g7g6 c2c3 f8g7 b1a3 e8g8 a3c2 d7d6 e2e3":"d6d5:2"}};
// ==== HUMAN-BAND-OPENINGS-END ====

function humanBandParams(elo) {
  // Behavioral Clone: per-100-Elo parameters measured from real Chess.com
  // games (38,435 sample moves + 57,861 band-filtered doc720 moves graded
  // with Stockfish 19 MultiPV-10, 106,978-game pool timing + opening tries).
  // One row per band 100..3600 (3700+ behaves as the 3600 band; the slider's
  // top tick 3700 is engine-only). Values between rows interpolate linearly.
  // Column order is documented above HUMAN_BAND_TABLE.
  const N = HUMAN_BAND_TABLE.length;
  const e = Math.max(100, Math.min(3600, Math.round(elo) || 1200));
  const pos = Math.max(0, Math.min(N - 1, (e - 100) / 100));
  const i0 = Math.floor(pos), i1 = Math.min(N - 1, i0 + 1);
  const t = pos - i0;
  const row = k => {
    const a = HUMAN_BAND_TABLE[i0][k], b = HUMAN_BAND_TABLE[i1][k];
    return a + (b - a) * t;
  };
  const rankShares = [row(1), row(2), row(3), row(4)];
  const rankSum = rankShares.reduce((a, c) => a + c, 0) || 1;
  for (let i = 0; i < 4; i++) rankShares[i] /= rankSum;
  const offCleanProb = Math.max(0, row(5));
  const offMistakeProb = Math.max(0, row(6));
  const offBlunderProb = Math.max(0, row(7));
  const slipProb = offCleanProb + offMistakeProb + offBlunderProb;
  const slipShares = slipProb > 0
    ? [offCleanProb / slipProb, offMistakeProb / slipProb, offBlunderProb / slipProb]
    : [0.5, 0.3, 0.2];
  const topMistakeProb = Math.max(0, row(8));
  const topBlunderProb = Math.max(0, row(9));
  const topCleanProb = Math.max(0, 1 - topMistakeProb - topBlunderProb - slipProb);
  return {
    elo: e,
    // --- clean-bucket empirical rank distribution (top-10 engine moves) ---
    rankShares,                        // [rank1, rank2-3, rank4-5, rank6-10]
    // --- off-candidate natural slips (by EP-loss class) ---
    offCleanProb, offMistakeProb, offBlunderProb,
    slipProb, slipShares,
    // --- top-10 error pools ---
    topMistakeProb, topBlunderProb, topCleanProb,
    topProb: topCleanProb,             // historical alias
    mistakeProb: topMistakeProb,
    blunderProb: topBlunderProb,
    errorProb: topMistakeProb + topBlunderProb,
    collapseProb: slipProb,            // historical alias (slip total)
    temperatureCp: row(10),
    mistakeTempCp: row(10),
    blunderTempCp: row(11),
    errorTempCp: row(11),              // historical alias (= blunder severity)
    captureBonus: row(12),
    checkBonus: row(13),
    sacAffinity: row(14),
    // --- context multipliers ---
    openingErrMul: row(15),
    endgameErrMul: row(16),
    // --- opening behaviour ---
    bookDepth: Math.round(row(17)),
    bookTrust: row(18),
    // --- timing ---
    quickRate: row(19),
    thinkSigma: row(20),
    thinkBaseMs: row(21),
    rapidMul: row(22),
    blitzMul: row(23),
    bulletMul: row(24),
    lagRho: row(25),
    // --- tilt / form ---
    tiltBlunder: row(26),
    tiltMistake: row(27),
    tiltDecay: row(28),
    // --- auto resign / draw offers ---
    resignEval: row(29),
    resignHazard: row(30),
    drawEval: row(31),
    drawMoveMin: Math.round(row(32)),
    drawHazard: row(33),
  };
}
function humanBookDepthPlies(elo) {
  return humanBandParams(elo).bookDepth;
}
// Structured profile (one source of truth per Elo) used by panel logs and
// tests to describe the human bot: opening mix, error rates, book depth,
// thinking variability, phase weaknesses, tilt, resign/draw thresholds.
function humanProfileSummary(elo) {
  const p = humanBandParams(elo);
  const fm = humanFirstMoveShares(p.elo);
  const pct = (v) => Math.round(v * 100);
  const e4 = pct(fm.e2e4 || 0), d4 = pct(fm.d2d4 || 0), c4 = pct(fm.c2c4 || 0), nf3 = pct(fm.g1f3 || 0);
  return {
    elo: p.elo,
    firstMove: {
      e4, d4, c4, nf3,
      other: Math.max(0, 100 - e4 - d4 - c4 - nf3),
    },
    topMoveRate: +p.topCleanProb.toFixed(2),
    mistakeRate: +p.topMistakeProb.toFixed(3),
    blunderRate: +p.topBlunderProb.toFixed(3),
    slipRate: +p.slipProb.toFixed(4),
    bookDepthPlies: p.bookDepth,
    bookTrust: +p.bookTrust.toFixed(2),
    thinkSigma: +p.thinkSigma.toFixed(2),
    thinkBaseMs: Math.round(p.thinkBaseMs),
    quickRate: +p.quickRate.toFixed(2),
    lagRho: +p.lagRho.toFixed(2),
    phase: { openingErr: +p.openingErrMul.toFixed(2), endgameErr: +p.endgameErrMul.toFixed(2) },
    tilt: {
      blunder: +p.tiltBlunder.toFixed(2), mistake: +p.tiltMistake.toFixed(2),
      decay: +p.tiltDecay.toFixed(2),
    },
    resign: { eval: +p.resignEval.toFixed(2), hazard: p.resignHazard },
    draw: { eval: +p.drawEval.toFixed(2), moveMin: p.drawMoveMin, hazard: p.drawHazard },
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
    repertoireSeed: r(),           // 0..1, picks this game's named opening line
    repertoireWill: r(),           // 0..1, whether this game enters a named line (corpus rate gate)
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
// --- Empirical opening repertoire by Elo ------------------------------------
// Two sources, strongest first:
//  1. HUMAN_BAND_OPENINGS: observed opening tries built from the ~107k-game
//     timing pool (per-player capped) plus the 720 doc720 games. For a given
//     band the history string of every move played so far maps to the next
//     moves that band's players actually chose ("uci:count,..."). This is
//     the Behavioral Clone's opening memory: same first moves, replies and
//     rare sidelines at the exact rating band.
//  2. The legacy Lichess-based frequency tables above, kept as a fallback
//     for bands/prefixes up to 2600 that the observed tries never reached.
function humanTrieNode(elo) {
  const band = Math.max(100, Math.min(3600, Math.round((elo || 1400) / 100) * 100));
  const table = HUMAN_BAND_OPENINGS[band] || HUMAN_BAND_OPENINGS[String(band)] || null;
  return { band, table };
}
function humanParseTrieNode(str) {
  const out = {};
  if (!str) return out;
  for (const part of String(str).split(',')) {
    const i = part.lastIndexOf(':');
    if (i <= 0) continue;
    const u = part.slice(0, i).trim();
    const c = parseFloat(part.slice(i + 1));
    if (u && c > 0) out[u] = (out[u] || 0) + c;
  }
  return out;
}
function humanLegacyFirstMoveShares(elo) {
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
function humanFirstMoveShares(elo) {
  const e = Math.max(100, Math.min(3600, Math.round(elo) || 1200));
  const bt = humanTrieNode(e);
  const node = bt.table ? humanParseTrieNode(bt.table['']) : null;
  let raw = node && Object.keys(node).length ? node : null;
  if (!raw && e <= 2600) raw = humanLegacyFirstMoveShares(e);
  if (!raw) raw = { e2e4: 1 };
  let total = 0;
  for (const u of Object.keys(raw)) total += Math.max(0, raw[u]);
  if (total <= 0) return { e2e4: 1 };
  const out = {};
  for (const u of Object.keys(raw)) out[u] = Math.max(0, raw[u]) / total;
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
// history is not a prefix of a known observed line (and, up to 2600, not of
// the legacy tables either: mid-game attach, or an opponent who left the
// book). `elo` and `style` are optional for backwards compatibility
// (default ~1400, neutral personality).
function humanBookWeights(history, elo, style) {
  const h = (history || []).filter(Boolean);
  const e = Math.max(100, Math.min(3600, Math.round(elo) || 1400));
  if (h.length > 16) return null;
  let out = null;
  if (!h.length) {
    out = humanFirstMoveShares(e);
  } else {
    const bt = humanTrieNode(e);
    const prefix = h.join(' ');
    if (bt.table && bt.table[prefix] != null) out = humanParseTrieNode(bt.table[prefix]);
    if (!out || !Object.keys(out).length) {
      out = null;
      if (e <= 2600) {
        // Legacy fallback (only up to 2600): empirical reply table first,
        // then the named-line opening book for rarer prefixes.
        const le = Math.max(300, Math.min(2600, e));
        const table = HUMAN_REPLY_TABLE[prefix];
        if (table) {
          out = {};
          for (const u of Object.keys(table)) {
            const v = humanInterpRow(HUMAN_OPENING_ELO_NODES, table[u], le);
            if (v >= 0.0003) out[u] = v;
          }
          if (!Object.keys(out).length) out = null;
        } else {
          out = {};
          const gambitMul = humanGambitInterest(le, style);
          for (const line of OPENING_BOOK_LINES) {
            if (!line.startsWith(prefix + ' ')) continue;
            const next = line.slice(prefix.length + 1).split(/\s+/)[0];
            if (!next) continue;
            const add = humanIsGambitLine(line) ? gambitMul : 1;
            out[next] = (out[next] || 0) + add;
          }
          const keys = Object.keys(out);
          if (!keys.length) out = null;
          else {
            // Line-count fallback off the empirical table: keep the spread mild.
            for (const k of keys) out[k] = 0.7 + Math.min(1.2, out[k] * 0.25);
          }
        }
      }
    }
  }
  // Per-game repertoire enforcement: with a per-game style (repertoireSeed),
  // follow one named signature line from HUMAN_REPERTOIRE_LINES for as long as
  // the game stays in it (and add its move when the observed band trie is
  // sparse, e.g. 2800+). Without `repertoireSeed` (legacy calls/tests) the
  // weights below stay exactly the empirical trie/legacy mix.
  if (style && style.repertoireSeed != null && h.length <= 16) {
    const plan = humanRepertoirePlan(h, e, style);
    if (plan && plan.next) {
      if (!out) out = {};
      const cur = out[plan.next] > 0 ? out[plan.next] : 0;
      if (cur > 0) out[plan.next] = cur * 3.2;
      else {
        let mx = 0;
        for (const k of Object.keys(out)) if (out[k] > mx) mx = out[k];
        out[plan.next] = mx > 0 ? mx * 2.4 : 1;
      }
    }
  }
  const keys = Object.keys(out || {});
  if (!keys.length) return null;
  // Per-game repertoire consistency: this game's primary first move gets a
  // boost. Across games the openingSeed is uniform so the overall
  // distribution still matches the empirical shares above, but one game
  // looks like one player's repertoire rather than a fresh random draw.
  if (!h.length && style && style.openingSeed != null) {
    const primary = humanPrimaryFirstFromSeed(e, style.openingSeed);
    if (out[primary] != null) out[primary] *= 2.6;
  }
  return out;
}
// How much a player of `elo` actually follows theory (empirical per-band
// value from the 36-band table). Beginners know 1.e4 and 1.d4 but not eight
// moves of a mainline; strong players stay in theory much longer.
function humanBookTrust(elo) {
  return humanBandParams(elo).bookTrust;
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

// Fixed per-game priority for a named repertoire line, in [0, 1): the
// repertoireSeed hashes every line into a stable order, so the same game
// keeps following the same highest-priority matching line until the opponent
// leaves it (a divergent line's prefix drops out of the candidate set and the
// next priority takes over — fallback to the band trie).
function humanRepertoirePriority(index, seed) {
  const x = Math.sin((index + 1) * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Full-corpus (all 106,978 games in pool.jsonl) share of games in which the
// player entered any signature/viral repertoire family, per 100-Elo band
// 100..3600. 3600 repeats the 3500 value (only 3 games in the top band).
const HUMAN_REP_RATE = {
  white: [0.1341, 0.0877, 0.0577, 0.1179, 0.1091, 0.1385, 0.1517, 0.17, 0.1058, 0.134,
    0.1222, 0.0253, 0.1495, 0.0832, 0.1088, 0.1465, 0.075, 0.0328, 0.1003, 0.1353,
    0.0762, 0.1488, 0.1037, 0.0691, 0.0555, 0.0623, 0.0631, 0.0569, 0.0444, 0.0524,
    0.058, 0.0567, 0.0533, 0.0396, 0.02, 0.02],
  black: [0.2927, 0.2982, 0.234, 0.3607, 0.3576, 0.3019, 0.3265, 0.34, 0.2067, 0.3272,
    0.3455, 0.3838, 0.4393, 0.4059, 0.3368, 0.341, 0.2632, 0.2522, 0.3158, 0.3465,
    0.2904, 0.2901, 0.2323, 0.1865, 0.1499, 0.1968, 0.2053, 0.1896, 0.1789, 0.1858,
    0.1967, 0.1916, 0.1657, 0.1343, 0.14, 0.14],
};
function humanRepertoireChance(elo, side) {
  const key = side === 'b' ? 'black' : 'white';
  const arr = HUMAN_REP_RATE[key];
  const e = Math.max(100, Math.min(3600, Math.round(elo) || 1400));
  const pos = (e - 100) / 100, i0 = Math.floor(pos), i1 = Math.min(arr.length - 1, i0 + 1), t = pos - i0;
  const rate = arr[i0] + (arr[i1] - arr[i0]) * t;
  // Gate = family rate scaled up for natural follow-through (a planned line
  // only materialises when the opponent also stays in it): ~0.25..0.85.
  const raw = key === 'black' ? rate / 0.34 : rate / 0.12;
  return Math.max(0.25, Math.min(0.85, raw));
}

// Full-corpus premove (think <= 450ms) rates per band, overall and in the
// opening (first 13 plies), used by Human Mode's premove scheduler.
const HUMAN_PREMOVE_RATE = {
  all: [0.0313, 0.031, 0.037, 0.0467, 0.0479, 0.0259, 0.0232, 0.0321, 0.0494, 0.1314,
    0.0851, 0.0357, 0.0469, 0.0434, 0.0482, 0.0372, 0.0349, 0.0184, 0.0454, 0.0658,
    0.0547, 0.0804, 0.1181, 0.1492, 0.1996, 0.215, 0.2605, 0.3097, 0.3334, 0.3264,
    0.3488, 0.3939, 0.4384, 0.413, 0.4363, 0.45],
  opening: [0.0568, 0.0542, 0.0565, 0.0867, 0.0968, 0.07, 0.0507, 0.0569, 0.1116, 0.2561,
    0.1816, 0.0785, 0.1028, 0.1059, 0.0983, 0.0895, 0.0876, 0.0394, 0.1005, 0.131,
    0.1086, 0.146, 0.1835, 0.2258, 0.3366, 0.3316, 0.3998, 0.4582, 0.4718, 0.4635,
    0.4867, 0.5412, 0.6272, 0.6329, 0.6367, 0.64],
};
// Probability that an opponent-to-move turn with a safe premove candidate is
// actually premoved. The table is the corpus "instant move" rate, lifted
// gently (x1.35 + 0.06) because a premove is only attempted when a safe
// candidate exists, and kept monotone in Elo: beginners almost never premove,
// 2400+ does it on most obvious moves.
function humanPremoveChance(elo, opening) {
  const arr = opening ? HUMAN_PREMOVE_RATE.opening : HUMAN_PREMOVE_RATE.all;
  const e = Math.max(100, Math.min(3600, Math.round(elo) || 1400));
  const pos = (e - 100) / 100, i0 = Math.floor(pos), i1 = Math.min(arr.length - 1, i0 + 1), t = pos - i0;
  const r = arr[i0] + (arr[i1] - arr[i0]) * t;
  return Math.max(0.06, Math.min(0.92, 0.06 + 1.35 * r));
}

// Per-game named-line plan derived from `style.repertoireSeed` (+ the
// `style.openingSeed` primary first move when White). Returns
// {line, next, moves, side, pliesLeft} for the highest-priority repertoire
// line matching the observed history, or null when no line matches / no
// seeded style was supplied (legacy behaviour). Pure and deterministic.
function humanRepertoirePlan(history, elo, style) {
  if (!style || style.repertoireSeed == null) return null;
  const h = (history || []).filter(Boolean);
  if (h.length > 16) return null;
  const seed = Math.max(0, Math.min(0.999999, Number(style.repertoireSeed) || 0));
  const e = Math.max(100, Math.min(3600, Math.round(elo) || 1400));
  const sideNext = h.length % 2 === 0 ? 'w' : 'b';
  // Corpus-calibrated trigger gate: a game only deliberately follows a named
  // signature line when its `repertoireWill` draw falls under the chance for
  // this Elo (full-corpus family rates, scaled for natural follow-through).
  // Legacy callers that pass only {repertoireSeed} are always active.
  if (style.repertoireWill != null &&
      Number(style.repertoireWill) >= humanRepertoireChance(e, sideNext)) return null;
  const prefix = h.join(' ');
  // White's first move (empty history) sticks to this game's primary first
  // move derived from openingSeed, so the named line agrees with the
  // first-move repertoire choice instead of fighting it.
  let firstFilter = null;
  if (!h.length) firstFilter = humanPrimaryFirstFromSeed(e, style.openingSeed);
  let best = null, bestPrio = -1;
  for (let i = 0; i < HUMAN_REPERTOIRE_LINES.length; i++) {
    const line = HUMAN_REPERTOIRE_LINES[i];
    let next;
    if (!h.length) {
      const first = line.split(' ')[0];
      if (firstFilter && first !== firstFilter) continue;
      next = first;
    } else {
      if (!line.startsWith(prefix + ' ')) continue;
      next = line.slice(prefix.length + 1).split(' ')[0];
    }
    if (!next) continue;
    const prio = humanRepertoirePriority(i, seed);
    if (prio > bestPrio) {
      bestPrio = prio;
      best = { line, next, moves: line.split(' '), side: h.length % 2 === 0 ? 'w' : 'b', pliesLeft: line.split(' ').length - h.length };
    }
  }
  return best;
}

// --- Human premoves -----------------------------------------------------------
// Pick a FORCED, obvious premove while the OPPONENT is to move (so it becomes
// our move next). Only clearly forced/obvious replies are returned (v6.3.2):
//   1. recapture - our piece on X is worth at least a minor piece (v6.3.3:
//      pawn-level recapture insurance queued premoves almost every turn and
//      was removed) and one defender Y can safely capture on X after EVERY
//      legal opponent capture onto X. If the opponent does not capture, Y->X
//      is illegal on our own piece, so the site cancels the premove by itself;
//   2. forced reply — after a legal opponent move that leaves us exactly ONE
//      legal move (a check with a single answer), and that move is never legal
//      after any opponent move where it is not the unique reply. So the
//      premove can only ever fire when it is literally forced — any other
//      opponent move either cancels it (illegal) or is also forcing;
//   3. guaranteed mate-in-1 — the same move is legal AND checkmates after
//      EVERY legal opponent reply.
// Speculative book/PV/castling "likely best move" premoves are intentionally
// NOT returned any more: premoving a guess can fire a move the position no
// longer calls for. `pv` / `bookWeights` / Elo / history are accepted for
// backwards compatibility and ignored.
// opts: { board, side (OUR colour), castleLost, epSquare }
// Returns { uci, reason: 'recapture'|'forced'|'mate', reply } or null.
// Pure and deterministic (unit-tested).
function humanPickPremove(opts) {
  const o = opts || {};
  const board = o.board, side = o.side;
  if (!board || (side !== 'w' && side !== 'b')) return null;
  // (promotion premoves are rejected in consider(): a 5-char premove needs the
  // promotion picker while the opponent is still to move, which does not work
  // reliably and can hold the autoplay lock; ordinary promotions still play
  // normally on our own turn.)
  const opp = oppColor(side);
  const castleLost = o.castleLost || '';
  const epSquare = o.epSquare || '-';
  const val = (p) => p ? (PIECE_VALUE[p.toLowerCase()] || 0) : 0;
  const oppLegal = legalMoves(board, opp, { castleLost, epSquare });
  if (!oppLegal.length) return null;

  // Per-reply states are built lazily (only for replies we actually inspect)
  // and cached: board after the reply, rights/ep after it and our legal moves.
  const replyStates = new Map();
  const stateAfter = (m) => {
    let st = replyStates.get(m);
    if (st) return st;
    const b1 = applyUci(board, m);
    const c1 = mergeCastleLost(castleLost, castleRightsLostByMove(board, m));
    const e1 = epSquareAfter(board, m);
    st = { board: b1, castleLost: c1, epSquare: e1,
      legal: legalMoves(b1, side, { castleLost: c1, epSquare: e1 }) };
    replyStates.set(m, st);
    return st;
  };

  let best = null;
  const consider = (cand) => {
    if (!cand || !cand.uci) return;
    // Only 4-char premoves: castling (e1g1) and en passant (e5f6) are 4 chars;
    // 5-char promotions are skipped — premoving a promotion would open the
    // promotion picker during the opponent's turn and can stall autoplay.
    if (cand.uci.length !== 4) return;
    if (!best || cand.score > best.score || (cand.score === best.score && cand.uci < best.uci)) best = cand;
  };

  // Captures on our pieces (target square -> [opponent capture uci]).
  const capturesOn = new Map();
  for (const m of oppLegal) {
    const to = m.slice(2, 4), T = sqToRC(to), tgt = board[T.r][T.f];
    if (tgt && pieceColor(tgt) === side) {
      if (!capturesOn.has(to)) capturesOn.set(to, []);
      capturesOn.get(to).push(m);
    }
  }

  // --- 1) Recapture premoves -------------------------------------------------
  for (const [to, caps] of capturesOn) {
    const T = sqToRC(to);
    const victim = board[T.r][T.f];
    const vType = victim.toLowerCase();
    if (vType === 'k') continue;
    const vVal = val(victim);
    // v6.3.3: only insure pieces worth a minor piece or more. Any defended
    // pawn/attacked piece used to trigger a premove every few opponent moves,
    // which showed up as near-constant "premove queued ..." churn on the board
    // and in the panel even when no capture ever came.
    if (vVal < 3) continue;
    // One of our defenders on X must be able to recapture safely after EVERY
    // legal opponent capture on X.
    const recInfo = new Map(); // recapture uci -> worst-case info
    let feasible = true;
    for (const cap of caps) {
      const st = stateAfter(cap);
      const recs = st.legal.filter(m => m.slice(2, 4) === to && m.length === 4);
      if (!recs.length) { feasible = false; break; }
      const F = sqToRC(cap.slice(0, 2));
      const aVal = val(board[F.r][F.f]);
      let anyOk = false;
      for (const rec of recs) {
        const R = sqToRC(rec.slice(0, 2));
        const rPiece = st.board[R.r][R.f];
        if (!rPiece) continue;
        const rVal = val(rPiece);
        const b2 = applyUci(st.board, rec);
        const stillAttacked = isAttacked(b2, T.r, T.f, opp);
        // Skip recaptures that would just hang a more valuable piece on a
        // defended square (e.g. queen takes a defended pawn that took ours).
        if (stillAttacked && aVal < rVal) continue;
        anyOk = true;
        const score = vVal * 2 + aVal - rVal * 0.55 - (stillAttacked ? 1.5 : 0);
        const prev = recInfo.get(rec);
        if (!prev) recInfo.set(rec, { score, cap, worst: score });
        else prev.worst = Math.min(prev.worst, score);
      }
      if (!anyOk) { feasible = false; break; }
    }
    if (!feasible) continue;
    for (const [rec, info] of recInfo) {
      // The recapture must be legal after EVERY opponent capture onto X.
      let allCaps = true;
      for (const cap of caps) {
        if (!stateAfter(cap).legal.includes(rec)) { allCaps = false; break; }
      }
      if (!allCaps) continue;
      consider({ uci: rec, reason: 'recapture', reply: info.cap,
        score: 30 + info.worst + (vVal >= 5 ? 6 : vVal >= 3 ? 3 : 0) });
    }
  }

  // --- 2) Forced replies -----------------------------------------------------
  // Candidate replies are our unique legal move after an opponent check.
  const forcedCandidates = new Map(); // our uci -> opponent move that forces it
  for (const m of oppLegal) {
    const bm = applyUci(board, m);
    if (!isInCheck(bm, side)) continue; // unique legal move only happens in check
    const st = stateAfter(m);
    if (st.legal.length !== 1) continue;
    const u = st.legal[0];
    if (u.length !== 4) continue; // promotion premove: never premoved
    if (!forcedCandidates.has(u)) forcedCandidates.set(u, m);
  }
  if (forcedCandidates.size) {
    // Forced-only safety check: the premove must never be legal after an
    // opponent move where it is NOT the unique legal reply (otherwise it
    // would fire unforced when the opponent plays something else). If it is
    // illegal for some reply the site simply cancels the premove — safe.
    for (const [u, reply] of forcedCandidates) {
      let onlyWhenForced = true;
      for (const m of oppLegal) {
        const st = stateAfter(m);
        if (!st.legal.includes(u)) continue; // cancelled on this reply
        if (st.legal.length !== 1) { onlyWhenForced = false; break; }
      }
      if (onlyWhenForced) consider({ uci: u, reason: 'forced', reply, score: 24 });
    }
  }

  // --- 3) Guaranteed mate-in-1 ----------------------------------------------
  // The same move is legal AND checkmates after EVERY legal opponent reply.
  const isMateAfter = (st, u) => {
    const b2 = applyUci(st.board, u);
    const c2 = mergeCastleLost(st.castleLost, castleRightsLostByMove(st.board, u));
    const e2 = epSquareAfter(st.board, u);
    if (!isInCheck(b2, opp)) return false;
    return legalMoves(b2, opp, { castleLost: c2, epSquare: e2 }).length === 0;
  };
  // Intersect our legal moves across every opponent reply, stopping as soon
  // as the intersection is empty (almost always after the first two replies).
  let common = null, allStates = null;
  for (const m of oppLegal) {
    const st = stateAfter(m);
    if (!allStates) allStates = [];
    allStates.push(st);
    if (!common) common = new Set(st.legal);
    else {
      const set = new Set(st.legal);
      for (const u of [...common]) if (!set.has(u)) common.delete(u);
    }
    if (!common.size) break;
  }
  if (common && common.size && allStates.length === oppLegal.length) {
    for (const u of common) {
      if (u.length !== 4) continue;
      if (allStates.every(st => isMateAfter(st, u))) {
        consider({ uci: u, reason: 'mate', reply: null, score: 42 });
      }
    }
  }
  return best ? { uci: best.uci, reason: best.reason, reply: best.reply || null } : null;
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

// Tilt / momentum (Behavioral Clone state machine fitted per band). Humans do
// not blunder at a constant rate: one bad move makes the next one likelier
// (frustration, clock drain, a plan that just failed), and a run of good
// moves calms them down. Exact fitted semantics per own turn:
//   clean   : tilt = max(0, tilt * tiltDecay - 0.015)
//   mistake : tilt = min(1, tilt * tiltDecay + tiltMistake)
//   blunder : tilt = min(1, tilt * tiltDecay + tiltBlunder)
// and between our turns (the opponent's move) tilt *= 0.9. The picker then
// boosts error rates by (1 + 2.2 * tilt).
// `ev` accepts either the picker result ({kind, slipClass, lossCp, ...}) or
// the legacy shape {played, collapsed, lossCp}. `params` defaults to the
// band for ev.elo (or 1400).
function humanFormUpdate(form, ev, params) {
  const prev = (typeof form === 'number') ? form : (form && form.tilt) || 0;
  const e = ev || {};
  const tp = params || humanBandParams(e.elo != null ? e.elo : 1400);
  const decay = tp.tiltDecay != null ? tp.tiltDecay : 0.72;
  const loss = e.lossCp != null ? e.lossCp : 0;
  let tilt = Math.max(0, Math.min(1, prev || 0));
  let streak = (form && form.streak) || 0;
  const played = e.played != null ? !!e.played : (e.kind != null || e.uci != null);
  let cls = 'opp';
  if (played) {
    if (e.kind === 'mistake') cls = 'mistake';
    else if (e.kind === 'blunder') cls = 'blunder';
    else if (e.kind === 'clean' || e.kind === 'book') cls = 'clean';
    else if (e.kind === 'slip') cls = e.slipClass === 'mistake' ? 'mistake'
      : e.slipClass === 'blunder' ? 'blunder' : 'clean';
    else if (e.collapsed || loss >= 200) cls = 'blunder';
    else if (loss >= 60) cls = 'mistake';
    else cls = 'clean';
  }
  if (cls === 'opp') {
    tilt = Math.max(0, tilt * 0.9); // opponent's move: a little time passes
  } else if (cls === 'blunder') {
    tilt = Math.min(1, tilt * decay + (tp.tiltBlunder != null ? tp.tiltBlunder : 0.5));
    streak += 1;
  } else if (cls === 'mistake') {
    tilt = Math.min(1, tilt * decay + (tp.tiltMistake != null ? tp.tiltMistake : 0.16));
    streak += 1;
  } else {
    tilt = Math.max(0, tilt * decay - 0.015);
    streak = 0;
  }
  return { tilt, streak };
}

// Auto resign / draw-offer decision (pure). Calibrated from how real players
// of each band end games:
//  - resign when the evaluation from our POV drops to/below the band's
//    resign threshold (-14 .. -3 pawns), only after move ~8, with a per-turn
//    hazard (~10%);
//  - offer a draw when the position is inside the band's draw window
//    (|eval| <= drawEval) or our clock is low, once the game is old enough
//    (moveNumber >= drawMoveMin), with a per-turn hazard (~5%);
//  - after our offer was declined: play on if the game is still playable,
//    resign (higher hazard) only if the position is lost or the clock is
//    nearly gone.
// opts: {elo, evalPov (pawns, mover POV | null), moveNumber, myTimeMs,
// declinedDraw, rng, lowTimeMs, minResignMove, minDrawMove, resignHazard,
// drawHazard}. Returns null or {action: 'resign'|'draw', reason}.
function humanResignDrawDecision(opts) {
  const o = opts || {};
  const p = humanBandParams(o.elo);
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  const mn = o.moveNumber != null ? Number(o.moveNumber) : null;
  const ev = o.evalPov != null && isFinite(o.evalPov) ? Number(o.evalPov) : null;
  const myMs = o.myTimeMs != null && isFinite(o.myTimeMs) ? Number(o.myTimeMs) : null;
  const lowTimeMs = o.lowTimeMs != null ? o.lowTimeMs : 30000;
  const timeLow = myMs != null && myMs > 0 && myMs < lowTimeMs;
  const resignH = o.resignHazard != null ? o.resignHazard : p.resignHazard;
  const drawH = o.drawHazard != null ? o.drawHazard : p.drawHazard;
  const minResign = o.minResignMove != null ? o.minResignMove : 8;
  const lost = ev != null && ev <= p.resignEval;
  const lateResign = mn == null ? false : mn >= minResign;
  if (o.declinedDraw) {
    // Our offer was declined: only a lost position (or a dead clock while
    // already worse) makes this player resign now.
    if ((lost && (mn == null || lateResign)) || (timeLow && ev != null && ev <= p.resignEval * 0.6)) {
      if (rng() < Math.min(0.9, resignH * 2.5)) {
        return { action: 'resign', reason: timeLow ? 'declined-draw-low-time' : 'declined-draw-lost' };
      }
    }
    return null;
  }
  if (lost && (mn == null || lateResign) && rng() < resignH) {
    return { action: 'resign', reason: 'lost-position' };
  }
  const quiet = ev != null && Math.abs(ev) <= p.drawEval;
  const minDraw = o.minDrawMove != null ? o.minDrawMove : p.drawMoveMin;
  const lateDraw = mn != null && mn >= minDraw;
  if ((quiet || timeLow) && lateDraw && rng() < drawH) {
    return { action: 'draw', reason: quiet ? 'equal-position' : 'low-time' };
  }
  return null;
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
        else if (!tgt && o.epSquare && rcToSq(tr, tf) === o.epSquare) {
          // En passant: the victim pawn sits beside our pawn on its own rank.
          const victim = board[r][tf];
          if (victim && victim.toLowerCase() === 'p' && pieceColor(victim) !== color) {
            push(from, rcToSq(tr, tf), '');
          }
        }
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

// Natural off-candidate human slips. Research §7.5 bans injecting random
// legal moves: a human's out-of-the-blue error is a natural capture, check,
// recapture, castle or developing move that turns out to lose to a tactic —
// NEVER an aimless king stroll or an early quiet rook shuffle. Feature
// weights follow the empirical played-off ratios measured on the graded
// corpus (fit-slip-explore.log): safe moves dominate (~1.3x), risky moves are
// damped (risk_mid ~0.45x, risk_hi ~0.22x), captures/checks/castles and
// development are favoured. Returns [{uci, weight}] of eligible legal moves
// not already engine candidates (`considered`). Empty when no natural slip
// exists (the caller then plays from the real candidate pools instead).
function humanSlipMoves(board, side, opts) {
  const o = opts || {};
  if (!board || !side) return [];
  const band = humanBandParams(o.elo);
  const style = o.style || null;
  const aggression = style ? style.aggression : 1;
  const considered = o.considered || new Set();
  const moveNumber = o.moveNumber != null ? o.moveNumber : null;
  const out = [];
  const enemy = oppColor(side);
  for (const uci of legalMoves(board, side, { castleLost: o.castleLost, epSquare: o.epSquare })) {
    if (considered.has(uci)) continue;
    // Never offer underpromotions as "natural slips" (same reason as in
    // humanPickMove: humans promote to a queen unless there is no choice).
    if (uci.length === 5 && uci[4] !== 'q') continue;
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
    const givesCheck = isInCheck(after, enemy);
    // Early quiet rook moves are not how humans blunder (mirrors the fitted
    // slip-availability rule: quiet non-check rook moves excluded until ply 24).
    if (type === 'r' && !isCapture && !givesCheck && (moveNumber == null || moveNumber <= 24)) continue;
    // Material risk at the destination square (pawns): safe <1, mid 1..3, hi >=3.
    let risk = 0;
    if (!isCastle) {
      const attackers = attackedBy(after, T.r, T.f, enemy);
      if (attackers.length) {
        const defenders = attackedBy(after, T.r, T.f, side);
        const moverVal = PIECE_VALUE[type] || 0;
        const capVal = isCapture ? (PIECE_VALUE[target.toLowerCase()] || 0) : (isEp ? 1 : 0);
        const aVal = Math.min(...attackers.map(p => PIECE_VALUE[p.toLowerCase()] || 0));
        if (!defenders.length) risk = Math.max(0, moverVal - capVal);
        else if (aVal < moverVal) risk = Math.max(0, moverVal - aVal - capVal);
      }
    }
    // Risk damping from the empirical played-off shares: safe moves lead,
    // piece-blunders are rare but no longer banned outright (a real slip can
    // hang a knight when nothing more natural is available).
    // Risk damping scales with band skill: beginners hang pieces as slips
    // fairly often; stronger players' off-list moves are mostly quiet
    // positional inaccuracies, so risky slips are damped much harder.
    const eT = Math.max(0, Math.min(1, (band.elo - 100) / 3500));
    let w = risk >= 3 ? 0.22 * (1.9 - 1.6 * eT)
      : risk >= 1 ? 0.45 * (1.35 - 0.75 * eT) : 1.3;
    if (isCastle) w *= 4.2;
    if (isCapture || isEp) {
      const val = isCapture ? (PIECE_VALUE[target.toLowerCase()] || 1) : 1;
      w *= 1 + 0.9 * band.captureBonus * (0.55 + 0.65 * val / 9) * aggression;
      if (o.lastOppTo && uci.slice(2, 4) === o.lastOppTo) w *= 1.4;
    }
    if (givesCheck) w *= 1 + 0.9 * band.checkBonus * (0.8 + 0.4 * aggression);
    if (uci[4]) w *= 1.6;
    // Piece-specific naturalness averaged across the empirical bands: pawns,
    // knights and bishops are the common slip pieces; quiet queens and rooks
    // are rare, development and central squares are slightly favoured.
    if (type === 'p' && !isCapture && !isEp) w *= (T.f >= 2 && T.f <= 5) ? 1.2 : 0.95;
    if (type === 'n' || type === 'b') {
      if (F.r === (side === 'w' ? 7 : 0)) w *= (type === 'n' ? 1.35 : 1.15); // development
      if (T.r >= 2 && T.r <= 5 && T.f >= 2 && T.f <= 5) w *= 1.15;
    }
    if (type === 'r' && !isCapture && !givesCheck) w *= 0.75;
    if (type === 'q' && !isCapture && !givesCheck) w *= 0.68;
    if (o.lastOwnTo && uci.slice(2, 4) === o.lastOwnTo && !isCapture && !givesCheck) w *= 0.6;
    if (o.lastOwnFrom && uci.slice(0, 2) === o.lastOwnFrom && !isCapture && !givesCheck) w *= 0.8;
    // v6.3.3: quiet retreats and back-rank shuffles (Nc3-b1, Nf3-g1, Qd1-e2)
    // were technically legal off-list moves but read as "random" to a human
    // eye. Damp them hard; captures, checks, castling, recaptures and home-rank
    // development keep their natural weights.
    const homeRank = side === 'w' ? 7 : 0;
    if (!isCapture && !isEp && !isCastle && !givesCheck) {
      if (T.r === homeRank && (type === 'n' || type === 'b' || type === 'r' || type === 'q')) w *= 0.08;
      else if (F.r !== homeRank && (type === 'n' || type === 'b' || type === 'q')) w *= 0.45;
    }
    out.push({ uci, weight: Math.max(0.01, Math.min(20, w)) });
  }
  return out;
}

// Pick a move like a human of `elo` from the engine's MultiPV candidates,
// using the calibrated 36-band Behavioral Clone:
//  - every candidate is scored by expected points (win probability) from
//    the mover's POV (`scoreWhite` is White POV); epLoss = bestEp - ep;
//  - the top-10 candidates fall into EP buckets: clean (epLoss <= 0.06;
//    four engine-rank buckets 1 / 2-3 / 4-5 / 6-10), mistake (0.06 < epLoss
//    <= 0.20) and blunder (epLoss > 0.20), after excluding implausible
//    engine "errors" (aimless king strolls, early quiet rook lifts);
//  - a clean pick draws an engine-rank bucket from the calibrated band
//    weights (availability-folded exactly like the fit simulator), then a
//    move inside that bucket weighted by the natural-move prior;
//  - mistake/blunder picks weight the prior by exp(-max(0, cpLoss - floor) /
//    temp) with floors 60/200cp and the band's severity temperatures;
//  - off-list natural slips come from humanSlipMoves and get a clean /
//    mistake / blunder class from the band's conditional slip shares;
//  - context multipliers (v6.3.3): phase error multipliers, complexity scale
//    (0.85 + 0.30*complexity), (1 + 0.9*tilt), time pressure (mistake
//    *(1+0.50p), blunder *(1+0.50p)*(1+0.15p), slip *(1+0.30p)),
//    style.errorBias, and a 0.50 total-error cap so clean play always
//    dominates. Unavailable pools are folded into the clean probability.
// opts: {boardBefore, side, candidates ([{uci, scoreWhite, pv?}]), elo, rng,
// complexity (0..1), timePressure (0..1), tilt (0..1) or form {tilt}, style
// (humanNewStyle), bookWeights (humanBookWeights), history, moveNumber,
// materialDiff, phase, lastOppTo, lastOwnFrom, lastOwnTo, castleLost,
// epSquare, plan, noBook, noSlip, slipProb/collapseProb (slip-rate override,
// tests)}. Returns {uci, collapsed, kind, lossCp, epLoss, slipClass, plan}
// (or {book: true, ...} for an opening-memory move) or null when there are no
// candidates. `kind` is 'clean' | 'mistake' | 'blunder' | 'slip' | 'book';
// `collapsed` is true only for an off-candidate slip (no engine loss for it).
function humanPickMove(opts) {
  const o = opts || {};
  const boardBefore = o.boardBefore, side = o.side;
  const candsIn = (o.candidates || []).filter(c => c && c.uci && c.uci.length >= 4);
  if (!candsIn.length) return null;
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  const params = humanBandParams(o.elo);
  const style = Object.assign({ aggression: 1, errorBias: 1, speed: 1, patience: 1,
    planStickiness: 1, gambitTendency: 1 }, o.style || {});
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const tilt = clamp(o.tilt != null ? o.tilt : (o.form && o.form.tilt) || 0, 0, 1);
  const scoreCp = (c) => { const v = scoreForColor(c.scoreWhite, side); return v == null ? 0 : v * 100; };

  const moveNumber = o.moveNumber != null ? o.moveNumber : null;
  const phase = (o.phase && o.phase !== 'neutral') ? o.phase
    : (boardBefore && side ? humanPhaseOf(boardBefore, moveNumber, null) : 'neutral');
  const threatBefore = boardBefore && side ? humanThreatInfo(boardBefore, side) : null;
  // Human plan: keep the previous idea alive when it still makes sense, and
  // fall back to a sensible opening/middlegame/endgame plan otherwise.
  const plan = (boardBefore && side)
    ? humanPlanUpdate(o.plan || null, boardBefore, side, {
        elo: params.elo, style, moveNumber,
        phase: o.phase && o.phase !== 'neutral' ? o.phase : undefined,
        materialDiff: o.materialDiff, threatBefore,
        ply: o.history ? o.history.length : null,
      })
    : null;

  // Opening repertoire: observed band tries (humanBookWeights), weighted by
  // what players of this Elo actually choose. This is the only path that may
  // deliberately pick a legal book move outside the engine candidates. It is
  // still allowed when the history leaves the engine's MultiPV window, and
  // it uses the Elo-dependent book depth: beginners leave theory after a few
  // plies, stronger players follow it much longer.
  if (o.bookWeights && boardBefore && side && !o.noBook) {
    const legal = legalMoves(boardBefore, side, { castleLost: o.castleLost, epSquare: o.epSquare });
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
          return { uci: chosenBook, collapsed: false, kind: 'book', lossCp: null, epLoss: null,
            slipClass: null, book: true, plan };
        }
      }
    }
  }

  // De-duplicate by UCI keeping the best expected points, sort best-first
  // (same candidate preparation as the fitted simulator).
  const bestByUci = new Map();
  for (const c of candsIn) {
    const ep = expectedPoints(c.scoreWhite, side);
    if (ep == null) continue;
    const prev = bestByUci.get(c.uci);
    if (!prev || ep > prev.ep) {
      bestByUci.set(c.uci, { uci: c.uci, ep, cp: scoreCp(c), pv: c.pv || null });
    }
  }
  const sorted = [...bestByUci.values()].sort((a, b) => b.ep - a.ep);
  if (!sorted.length) return null;
  // v6.3.3: humans essentially never underpromote unless forced. Stockfish's
  // MultiPV-10 often lists ...=N/...=R lines in completely winning positions;
  // sampling one reads as a random move, so drop non-queen promotions from
  // the pools whenever any other candidate exists.
  const nonUnder = sorted.filter(s => !(s.uci.length === 5 && s.uci[4] !== 'q'));
  if (nonUnder.length) sorted.splice(0, sorted.length, ...nonUnder);
  const bestEp = sorted[0].ep;
  let maxCp = -Infinity;
  for (const s of sorted) {
    s.epLoss = Math.max(0, bestEp - s.ep);
    if (s.cp > maxCp) maxCp = s.cp;
  }
  for (const s of sorted) s.lossCp = Math.max(0, maxCp - s.cp);

  const complexity = clamp(o.complexity != null ? o.complexity
    : ((sorted.filter(s => Math.abs(maxCp - s.cp) <= 50).length - 1) / 5), 0, 1);
  const pressure = clamp(o.timePressure || 0, 0, 1);

  // Engine "errors" that no human actually makes stay out of the error
  // pools: aimless king strolls (not in check, not the endgame) and early
  // quiet non-check rook moves (same rule as the fitted prep).
  const inCheckNow = boardBefore && side ? isInCheck(boardBefore, side) : false;
  const endgamePhase = moveNumber != null
    ? (moveNumber > 30 || (boardBefore ? boardNonPawnMaterial(boardBefore) <= 20 : false))
    : (boardBefore ? boardNonPawnMaterial(boardBefore) <= 20 : false);
  const openingPhase = moveNumber != null ? moveNumber <= 16
    : (boardBefore ? boardNonPawnMaterial(boardBefore) >= 34 : false);
  const implausibleError = (uci) => {
    if (!boardBefore || !side) return false;
    const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
    const mv = boardBefore[F.r] && boardBefore[F.r][F.f];
    if (!mv || pieceColor(mv) !== side) return true;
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

  // Bucket the top-10 candidates. Clean rank buckets: positions 0 / 1-2 /
  // 3-4 / 5-9 in EP order; mistake 0.06 < epLoss <= 0.20; blunder > 0.20.
  const cleanBuckets = [[], [], [], []];
  const mistakePool = [], blunderPool = [];
  let cleanIdx = 0;
  for (const s of sorted) {
    if (s.epLoss <= 0.06) {
      const k = cleanIdx === 0 ? 0 : cleanIdx < 3 ? 1 : cleanIdx < 5 ? 2 : 3;
      if (k < 3 || cleanIdx < 10) cleanBuckets[k].push(s);
      cleanIdx++;
    } else if (s.epLoss <= 0.20) {
      if (!implausibleError(s.uci)) mistakePool.push(s);
    } else if (!implausibleError(s.uci)) {
      blunderPool.push(s);
    }
  }

  const pvByUci = new Map();
  for (const c of candsIn) if (c.pv && c.pv.length > 1 && !pvByUci.has(c.uci)) pvByUci.set(c.uci, c.pv);
  const priorCache = new Map();
  const priorOf = (uci) => {
    if (priorCache.has(uci)) return priorCache.get(uci);
    let w = humanMovePrior({
      boardBefore, uci, side, elo: params.elo, style, plan,
      bookMoves: o.bookMoves, bookWeights: o.bookWeights, moveNumber: o.moveNumber,
      phase: phase === 'neutral' ? undefined : phase,
      materialDiff: o.materialDiff, lastOppTo: o.lastOppTo,
      lastOwnFrom: o.lastOwnFrom, lastOwnTo: o.lastOwnTo,
      threatBefore,
    });
    // Sacrifice affinity (brilliant/great share of the band): sound piece
    // sacrifices in the engine PV are slightly more human-like at bands
    // that produce more of them.
    if (boardBefore && w > 0) {
      const pvFull = pvByUci.get(uci);
      if (pvFull) {
        const sac = moveSacrificesMaterial(boardBefore, uci, pvFull.slice(1));
        if (sac >= 2) w *= clamp(1 + 0.10 * (params.sacAffinity - 1) * Math.min(2, sac / 3), 0.7, 1.6);
      }
    }
    const out = Math.max(0.04, Math.min(6, w));
    priorCache.set(uci, out);
    return out;
  };

  // Natural off-candidate slips available in this position (also decides
  // whether the slip allocation is available or folds into clean).
  const slips = (boardBefore && side && !o.noSlip) ? humanSlipMoves(boardBefore, side, {
    elo: params.elo, style, considered: new Set(sorted.map(s => s.uci)),
    moveNumber, lastOppTo: o.lastOppTo, lastOwnFrom: o.lastOwnFrom,
    lastOwnTo: o.lastOwnTo, castleLost: o.castleLost, epSquare: o.epSquare,
  }) : [];

  // Context multipliers. v6.3.3 moderation: the old multipliers (tilt x2.2,
  // pressure x1.25/x2.0 with a 0.92 cap) could push a 1200 band to 60-85% non-
  // clean moves in a 1-minute game — random-mover territory. Tilt and time
  // pressure still make a human sloppier, but gently, and a 0.50 cap guarantees
  // clean play stays the norm even in the worst low-Elo opening scramble.
  const phaseErr = phase === 'opening' ? params.openingErrMul
    : phase === 'endgame' ? params.endgameErrMul : 1;
  const compScale = 0.85 + 0.30 * complexity;
  const baseMul = (1 + 0.9 * tilt) * phaseErr * compScale;
  const eb = style.errorBias != null ? style.errorBias : 1;
  let eM = params.topMistakeProb * baseMul * (1 + 0.50 * pressure) * eb;
  let eB = params.topBlunderProb * baseMul * (1 + 0.50 * pressure) * (1 + 0.15 * pressure) * eb;
  const slipBase = o.slipProb != null ? o.slipProb
    : o.collapseProb != null ? o.collapseProb : params.slipProb;
  let eS = Math.max(0, slipBase) * baseMul * (1 + 0.30 * pressure) * eb;
  // v6.3.3: never "slip" while in check or when the piece the opponent just
  // moved can be captured (e.g. ignoring a free recapture after ...cxd4 and
  // pushing h2h3 instead). Those moves read as random; in such forced/obvious
  // spots the slip mass folds into clean.
  let slipBlocked = !!inCheckNow;
  if (!slipBlocked && boardBefore && side && o.lastOppTo) {
    const LT = sqToRC(o.lastOppTo);
    const lastTgt = boardBefore[LT.r] && boardBefore[LT.r][LT.f];
    if (lastTgt && pieceColor(lastTgt) === oppColor(side)) {
      const allLegalNow = legalMoves(boardBefore, side, { castleLost: o.castleLost, epSquare: o.epSquare });
      slipBlocked = allLegalNow.some(u => u.slice(2, 4) === o.lastOppTo);
    }
  }
  if (o.noSlip || slipBlocked) eS = 0;
  const tot = eM + eB + eS;
  if (tot > 0.50) { const k = 0.50 / tot; eM *= k; eB *= k; eS *= k; }
  let pClean = 1 - (eM + eB + eS);
  if (!mistakePool.length) { pClean += eM; eM = 0; }
  if (!blunderPool.length) { pClean += eB; eB = 0; }
  if (!slips.length) { pClean += eS; eS = 0; }

  const pickWeighted = (arr, weightFn) => {
    if (!arr.length) return null;
    if (arr.length === 1) return arr[0];
    let sum = 0;
    const ws = arr.map(it => { const w = Math.max(0, weightFn(it)); sum += w; return w; });
    if (!(sum > 0)) return arr[0];
    let roll = rng() * sum;
    for (let i = 0; i < arr.length; i++) {
      roll -= ws[i];
      if (roll <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  };
  const pickClean = () => {
    const avail = [];
    for (let k = 0; k < 4; k++) if (cleanBuckets[k].length) avail.push(k);
    const ws = avail.map(k => Math.max(0, params.rankShares[k] || 0));
    let sum = 0; for (const w of ws) sum += w;
    let bucket = avail[0];
    if (sum > 0) {
      let roll = rng() * sum;
      for (let i = 0; i < avail.length; i++) {
        roll -= ws[i];
        if (roll <= 0) { bucket = avail[i]; break; }
      }
    }
    const item = pickWeighted(cleanBuckets[bucket], it => priorOf(it.uci));
    return { item, bucket };
  };
  const pickPool = (pool, floor, temp) =>
    pickWeighted(pool, it => priorOf(it.uci) * Math.exp(-Math.max(0, it.lossCp - floor) / Math.max(1, temp)));

  const u = rng();
  if (u < pClean) {
    const { item, bucket } = pickClean();
    return { uci: item.uci, collapsed: false, kind: 'clean', lossCp: item.lossCp,
      epLoss: item.epLoss, slipClass: null, bucket, plan };
  }
  if (u < pClean + eM) {
    const it = pickPool(mistakePool, 60, params.mistakeTempCp);
    return { uci: it.uci, collapsed: false, kind: 'mistake', lossCp: it.lossCp,
      epLoss: it.epLoss, slipClass: null, plan };
  }
  if (u < pClean + eM + eB) {
    const it = pickPool(blunderPool, 200, params.blunderTempCp);
    return { uci: it.uci, collapsed: false, kind: 'blunder', lossCp: it.lossCp,
      epLoss: it.epLoss, slipClass: null, plan };
  }
  if (slips.length) {
    const it = pickWeighted(slips, s => s.weight);
    // Class of this off-list slip from the band's conditional slip shares:
    // clean (natural but slightly worse) / mistake / blunder.
    const v = rng();
    const shares = params.slipShares || [0.5, 0.3, 0.2];
    const slipClass = v < shares[0] ? 'clean'
      : v < shares[0] + shares[1] ? 'mistake' : 'blunder';
    return { uci: it.uci, collapsed: true, kind: 'slip', lossCp: null, epLoss: null,
      slipClass, plan };
  }
  // Safety fallback (unreachable: an unavailable slip pool is folded into clean).
  const { item } = pickClean();
  return { uci: item.uci, collapsed: false, kind: 'clean', lossCp: item.lossCp,
    epLoss: item.epLoss, slipClass: null, plan };
}

// How long a human of this Elo "thinks" before playing a move. Research
// (Chess.com 3+0 study, Oxi 30k-position study, 12M-game clock analysis):
//  - humans are right-skewed (log-normal): mostly a routine beat, occasional
//    genuine long thinks
//  - phase shape: openings are pattern recognition (quick), the middlegame is
//    where calculation happens (slowest), endgames are quicker
//  - first moves are fast like real players: often a reflex snap and never a
//    scripted settling pause (no floor, no ×1.5 penalty)
//  - familiar/forced moves are fast: book theory, recaptures, captures/checks;
//    critical positions (one good move, sharp) get real calculation; blunders
//    are banged out faster
//  - time management: longer clocks buy somewhat longer thinks; low clocks
//    speed every move up (panic tiers), and no single move may burn a big
//    share of the remaining clock in fast controls
//  - tempo streaks (AR(1)) and a real but bounded blend toward the opponent's
//    pace — ~42% of the way to their recent think time in the middlegame and
//    ~20% in the opening, capped so a slow/AFK opponent can never pin our
//    moves to a ceiling (slow: at most +40% + 300ms; bullet +20% + 100ms)
//  - opening/book moves are capped tighter than calculation (book <= 0.8s,
//    first <= 1.1s, opening <= 1.2s, any move <= 4s or 4.5s with >3 minutes
//    left) and never take a critical-think or deep-tank boost
// v6.3.2: the calibrated 1.0x base is kept (v6.3.1's 0.5x compression made
// Human mode feel as fast as Fast mode). The extreme 6-7.5s tanks are trimmed
// by the caps above, and main.js waits the full think beat after analysis in
// normal games so Human mode visibly thinks longer than Fast/Beast.
// opts: {elo, mode, complexity, isCapture, isCheck, isRecapture, isBook,
// isFirstMove, isCritical, moveNumber, phase, materialDiff, isBlunder, tilt,
// style, myTimeMs, oppTimeMs, oppPaceMs, prevThinkMs, rng}. Returns ms.
// The floor is 180ms (80ms only in a genuine scramble, <15s left); quick
// "spot and play" moves land at 220-560ms (110-280ms in a scramble).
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
  const floorMs = timeShort ? 80 : 180;
  const eNorm = clamp((params.elo - 100) / 3500, 0, 1);
  const earlyMove = o.moveNumber != null && o.moveNumber <= 2;
  const openingBook = !!(o.isBook || earlyMove);
  const inOpening = o.phase === 'opening';
  const isFirst = !!o.isFirstMove;
  const base = params.thinkBaseMs; // per-band median base from the timing pool

  // 1) Baseline: the band's fitted routine think time, nudged slightly by
  // choice breadth (more plausible moves = a bit more deliberation; a forced
  // position = a bit less). Kept gentle: 0.75x .. 1.30x.
  let median = base * (0.75 + 0.55 * complexity) * modeScale;

  // 2) Phase: opening = recognition speed (faster still at high Elo),
  // middlegame = calculation, endgame = fewer pieces / quicker decisions.
  // No phase (fixed-position tests/harness) stays 1.0.
  if (inOpening) median *= 0.62 - 0.26 * eNorm;
  else if (o.phase === 'endgame') median *= 0.62 - 0.04 * eNorm;

  // 3) Familiar / tactile / emotional modifiers.
  if (openingBook) median *= 0.42;          // recalled theory / early moves
  // (No first-move penalty: the opening/book phase factors already make the
  // first move fast, and a first move may take the reflex branch below.)
  if (o.isRecapture) median *= 0.32;        // near-reflex
  else if (o.isCapture || o.isCheck) median *= 0.72;
  // Critical positions get a real think; never in openings/book (recognising
  // the line is the point there) and never in already-decided material.
  if (o.isCritical && !openingBook && !inOpening) median *= 1.45;
  if (o.materialDiff != null && Math.abs(o.materialDiff) >= 3) median *= 0.85;
  if (o.isBlunder) median *= 0.80;          // humans bang out their blunders
  if (o.tilt) median *= (1 - 0.15 * clamp(o.tilt, 0, 1)); // frustrated = quicker
  median *= style.speed;

  // 4) Clock size: longer games see somewhat longer thinks, but gently
  // (max 1.75x; ~1.34x on a 5-minute clock, ~1.75x on 10+ minutes).
  let tcFactor = 1;
  if (myMs != null && !fastClock) {
    tcFactor = clamp(1 + (myMs - 75000) / 300000 * 0.45, 1, 1.75);
  } else if (myMs == null) {
    tcFactor = o.mode === 'game' ? 1.05 : 1;
  }
  median *= tcFactor;

  // 5) Clock pressure: absolute remaining time first, then relative to the
  // opponent. <30s is the documented panic zone; <=75s is the 1-minute bullet
  // range.
  let clockFactor = 1;
  if (myMs != null) {
    if (myMs < 15000) clockFactor = 0.30;
    else if (myMs < 30000) clockFactor = 0.45;
    else if (fastClock) clockFactor = 0.45;
    else if (myMs < 180000) clockFactor = 0.85;
    if (oppMs != null && oppMs > 0) {
      const ratio = myMs / oppMs;
      if (ratio < 0.5) clockFactor *= 0.65;
      else if (ratio < 0.8) clockFactor *= 0.85;
      else if (ratio > 2) clockFactor *= 1.12;
      else if (ratio > 1.3) clockFactor *= 1.05;
    }
  }
  median *= clockFactor;

  // 5b) Clock-budget time management: turn the remaining clock into an
  // affordable per-move budget (time left / estimated own moves left). Hard
  // positions (critical, or many near-equal choices) may use up to +30% of
  // that budget, routine moves up to +8%, and a genuinely scarce clock
  // compresses thinking (down to 0.5x). Openings, book moves and fast
  // controls (<= 75s) never receive a budget increase — they are already
  // shaped by the phase/clock factors above.
  if (myMs != null && o.mode === 'game') {
    const movesLeft = inOpening ? 25 : (o.phase === 'endgame' ? 12 : 18);
    const budget = myMs / movesLeft;
    const isHard = (o.isCritical && !inOpening) || complexity >= 0.7;
    const share = openingBook ? 0.10 : o.isRecapture ? 0.07
      : isHard ? 0.70 : 0.28 + 0.15 * complexity;
    const desired = Math.max(250, budget * share);
    let budgetFactor = Math.sqrt(desired / Math.max(350, median));
    const budgetMax = (inOpening || openingBook || fastClock) ? 1.0 : (isHard ? 1.30 : 1.08);
    budgetFactor = clamp(budgetFactor, 0.5, budgetMax);
    median *= budgetFactor;
  }

  // 6) Reflex / quick moves: a human spots the move and just plays it — a
  // snappy 220-560ms beat (110-280ms in a scramble), never a 0ms robot snap.
  // Book/early moves, recaptures and first moves are most likely to be
  // reflex; a fast opponent (small oppPaceMs) pulls us into reflex mode too.
  let quickChance = params.quickRate;
  if (openingBook) quickChance += 0.26;
  if (o.isRecapture) quickChance += 0.34;
  else if (o.isCapture || o.isCheck) quickChance += 0.12;
  if (o.isCritical) quickChance *= 0.25;
  if (o.isBlunder) quickChance += 0.08;
  if (timeShort || fastClock) quickChance += 0.14;
  if (inOpening) quickChance += 0.05;
  if (o.phase === 'endgame') quickChance += 0.05;
  if (isFirst) quickChance += 0.10;
  if (o.oppPaceMs != null && o.oppPaceMs > 0 && o.oppPaceMs <= 800) quickChance += 0.08;
  quickChance = clamp(quickChance, 0, 0.62);
  if (rng() < quickChance) {
    const lo = timeShort ? 110 : 220, hi = timeShort ? 280 : 560;
    let d = lo + rng() * (hi - lo);
    if (fastClock) d = Math.min(d, Math.max(300, myMs * 0.035));
    return Math.round(Math.max(floorMs, d));
  }

  // 7) Log-normal think time: humans are right-skewed — mostly a routine
  // beat, with a long tail of slower calculations. Sigma is per band.
  const u1 = Math.max(1e-6, rng()), u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const sigma = params.thinkSigma;
  let delay = median * Math.exp(sigma * z - 0.5 * sigma * sigma);

  // 8) An occasional deeper think, only where calculation actually happens
  // (not openings/book, forced recaptures, or time trouble). Bullet tanks stay
  // short — long thinks there lose on time.
  const tankChance = (0.025 + complexity * 0.045) * style.patience * (0.8 + 0.4 * eNorm);
  if ((fastClock || clockFactor >= 0.55) && !timeShort && !o.isRecapture && !openingBook && !inOpening &&
      rng() < tankChance)
    delay *= fastClock ? 1.25 + rng() * 0.8 : 1.6 + rng() * 1.1;

  // 9) Tempo streaks (AR(1)): quick streaks and slow streaks happen, but the
  // pull is damped (80% of the fitted rho) and the previous think is clamped
  // to 8s so one long think cannot snowball into a chain of stalls.
  if (o.prevThinkMs != null && o.prevThinkMs > 0) {
    const rho = (params.lagRho != null ? params.lagRho : 0.35) * 0.8;
    const prev = clamp(o.prevThinkMs, 100, 8000);
    delay = Math.exp((1 - rho) * Math.log(Math.max(40, delay)) + rho * Math.log(prev));
  }

  // 10) Opponent-pace replication, bounded. A human mirrors the pace of the
  // game they are in: the delay moves ~42% of the way toward the opponent's
  // recent think time (clamped to 8s) in the middlegame/endgame, and ~20% in
  // the opening where the opponent's clock use is less informative (their
  // pace is clamped to 6s there). The pull is capped so a slow or AFK
  // opponent can never pin our moves to a ceiling: slow adds at most
  // +40% + 300ms (bullet +20% + 100ms), opening +25% + 220ms (+10% + 60ms).
  // Clock-surplus correction is small (<= 500ms) and being behind on the
  // clock hurries us slightly.
  if (o.oppPaceMs != null && o.oppPaceMs > 0) {
    const openingPace = inOpening || openingBook || earlyMove;
    const blend = openingPace ? 0.20 : 0.42;
    const paceCap = openingPace ? 6000 : 8000;
    let paceDelay = delay * (1 - blend) + Math.min(o.oppPaceMs, paceCap) * blend;
    const slowBound = openingPace ? delay * 1.25 + 220 : delay * 1.40 + 300;
    paceDelay = Math.min(paceDelay, slowBound);
    if (fastClock) paceDelay = Math.min(paceDelay, delay * (openingPace ? 1.10 : 1.20) + (openingPace ? 60 : 100));
    if (myMs != null && oppMs != null) {
      const gap = myMs - oppMs;
      if (gap > 30000) paceDelay += Math.min(fastClock ? 100 : 500, gap * 0.004);
      else if (gap < -30000) paceDelay *= 0.88;
    }
    delay = paceDelay;
  }
  // 11) Final human jitter (after pace blending, so times never march in
  // lockstep).
  delay *= 0.88 + rng() * 0.26;

  // 12) Caps. Routine moves peak at 4s (4.5s with >3 minutes left), so Human
  // mode thinks visibly longer than Fast/Beast without v6.3.1's 6-7.5s tanks.
  // Opening moves are quick: opening phase <= 1.2s, book/early <= 0.8s, first
  // move <= 1.1s, recaptures <= 1.2s. Fast controls (<= 75s on the clock)
  // never let one move eat more than ~3.5% of the remaining clock (300ms
  // floor), and no game move may ever burn more than 5% of the clock (180ms
  // floor).
  let cap = o.mode === 'puzzle-rush' ? 1800 : o.mode === 'puzzle' ? 4500
    : (myMs != null && myMs > 180000 ? 4500 : 4000);
  if (inOpening || earlyMove) cap = Math.min(cap, 1200);
  if (openingBook) cap = Math.min(cap, 800);
  if (isFirst) cap = Math.min(cap, 1100);
  if (o.isRecapture) cap = Math.min(cap, 1200); // a recapture is never a long think
  if (fastClock) delay = Math.min(delay, Math.max(300, myMs * 0.035));
  if (o.mode === 'game' && myMs != null) delay = Math.min(delay, Math.max(180, myMs * 0.05));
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
  tricky:     { symbol: '!?', label: 'Tricky' },
  best:       { symbol: '★',  label: 'Best' },
  excellent:  { symbol: '✓',  label: 'Excellent' },
  good:       { symbol: '✓',  label: 'Good' },
  book:       { symbol: '📖', label: 'Book' },
  inaccuracy: { symbol: '?!', label: 'Inaccuracy' },
  mistake:    { symbol: '?',  label: 'Mistake' },
  miss:       { symbol: '✕',  label: 'Miss' },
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
  // --- Classic e4 systems (White) ------------------------------------------
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3 g8f6 c2c3 d7d6',        // Italian Giuoco Piano
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8', // Ruy Lopez Closed
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 b1c3 f8b4',        // Scotch Four Knights
  'e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4 g1f3',             // Vienna Gambit main
  'e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4 f3g5 h7h6 g5f7 e8f7', // King's Gambit Kieseritzky
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4 e5d4', // Evans Gambit main
  'e2e4 e7e5 d2d4 e5d4 c2c3 d4c3 f1c4 c3b2 c1b2 d7d6 g1f3 b8c6', // Danish Gambit main
  'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 g8f6 g1f3 d7d6 f1c4 e7e6', // Smith-Morra main
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f1e2 e7e5', // Open Sicilian Najdorf 6.Be2
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2 c6c5 c2c3 b8c6', // Caro-Kann Advance (Short)
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 g1f3 g8f6', // Caro-Kann Classical
  'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5',        // Petrov main
  'e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7 f1c4 f8e7',        // Philidor
  'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8',        // Four Knights Spanish
  'e2e4 e7e5 g1f3 b8c6 f3e5 c6e5 d2d4 e5g6 d4d5',             // Halloween Gambit main
  // --- Classic d4 systems (White) ------------------------------------------
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 b8d7', // QGD Orthodox
  'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5 e1g1 a7a6', // QGA main
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5',        // Slav main
  'd2d4 d7d5 c1f4 g8f6 e2e3 c7c5 c2c3 b8c6 g1f3 d8b6',        // London System
  'd2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3 e8g8',        // Catalan
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 d4d5', // King's Indian main
  // --- Black defences (the bot's own repertoire when playing Black) --------
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7 f1e2 e8g8', // Sicilian Dragon
  'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5',        // Sicilian Classical/Sveshnikov
  'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7 e4e5 f6d7',        // French Classical
  'e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3',   // French Winawer
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7',        // e5 Ruy Lopez
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5 g1f3 c7c5', // Nimzo-Indian
  'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8f5',        // Scandinavian
  'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f1c4 f8g7 g1f3 e8g8',        // Pirc
  'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 f1c4 g8f6 g1f3 e8g8',        // Modern
  'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4 f1e2 e7e6',        // Alekhine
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
  const isSacrifice = sacrifice >= 2 || !!opts.enPrise || !!opts.pawnSac;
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
  } else if (opts.miss && epLoss >= 0.05) {
    kind = 'miss'; // Classification V2: failed to punish / convert
  } else if (opts.tricky && epLoss >= 0.02 && epLoss <= 0.10) {
    kind = 'tricky'; // Classification V2: Good/Inaccuracy that sets a trap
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
      // Threatening a valuable piece without taking it yet is also forcing
      // (e.g. 4...d5 5.exd5 Na5 hitting the c4 bishop).
      const atk = attackSquares(after, T.r, T.f);
      if (atk.some(s => after[s.r] && after[s.r][s.f] &&
          pieceColor(after[s.r][s.f]) === oppColor(side) &&
          (PIECE_VALUE[after[s.r][s.f].toLowerCase()] || 0) >= 3)) score += 0.40;
      const king = findKing(b, oppColor(side));
      if (king) {
        if (atk.some(s => Math.abs(s.r - king.r) <= 1 && Math.abs(s.f - king.f) <= 1)) score += 0.40;
      }
    } else if (givesCheck && p.toLowerCase() === 'k') {
      score += 0.20; // opponent forced to respond with the king
    } else if (isCapture && i <= 1 && (target ? (PIECE_VALUE[target.toLowerCase()] || 0) : 1) === 1) {
      score += 0.15; // opponent forced to take the offered pawn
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
    const preEpLoss = Math.max(0, bestEp - expectedPoints(it.scoreWhite, side));
    const pawnSac = chessComPawnSac({ boardBefore: board, uci: it.uci, side,
      pvAfter, rating, epLoss: preEpLoss, attack });
    const badge = classifyMove({
      mover: side, bestScoreWhite: best.scoreWhite, playedScoreWhite: it.scoreWhite,
      secondScoreWhite: scored[1] ? scored[1].scoreWhite : null,
      playedIsBest: i === 0, sacrifice, enPrise, pawnSac, rating, epTolerance,
    });
    if (!badge) continue;
    const playedEp = expectedPoints(it.scoreWhite, side);
    // The sacrifice must keep at least equal chances, not give back more than
    // a small engine-noise margin vs the pre-move eval, and have a forcing
    // attacking continuation (not a dry / random piece or pawn offer).
    const holdsAdvance = beforeEp == null ? true : playedEp >= Math.min(bestEp, beforeEp) - 0.05;
    const notWorsePov = beforePov == null ? true : it.pov >= beforePov - 0.35;
    const unnecessary = bestEp >= 0.90 && i !== 0 && attack < 1.2;
    const brilliant = !completelyWinning && !unnecessary && badge.kind === 'brilliant' &&
      playedEp >= 0.45 && holdsAdvance && notWorsePov && attack >= 0.30 &&
      (sacrifice >= 2 || enPrise || pawnSac);
    const rankScore = it.pov * 10 - badge.epLoss * 35 + attack * 0.12;
    const cand = { uci: it.uci, scoreWhite: it.scoreWhite, pv: it.pv,
      sacrifice, enPrise, pawnSac, attack, badge, epLoss: badge.epLoss,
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
// Chess.com awards Brilliant for sound pawn sacrifices too (e.g. the Fried
// Liver 4...d5!), not only piece offers — but NOT for pointless pawn pushes.
// A pawn sac qualifies only when the pawn is genuinely offered to an enemy
// piece (or captured in the engine's PV), the eval stays within the nearly-
// best window, and the PV shows a real forcing attacking continuation.
// Higher-rated players are held to a stricter bar, like Chess.com's rating
// generosity for special classes.
function chessComPawnSac(opts) {
  const o = opts || {};
  const board = o.boardBefore, uci = o.uci, side = o.side, pv = o.pvAfter || [];
  if (!board || !uci || uci.length < 4 || !side) return false;
  const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
  const p = board[F.r] && board[F.r][F.f];
  if (!p || p.toLowerCase() !== 'p' || pieceColor(p) !== side) return false;
  const after = applyUci(board, uci), enemy = oppColor(side);
  const attackers = attackedBy(after, T.r, T.f, enemy);
  if (!attackers.length) return false;
  const defenders = attackedBy(after, T.r, T.f, side);
  // Genuine pawn offer: either the engine's own PV actually gives the pawn
  // up for material (not an equal recapture), or the pawn lands undefended
  // and attacked. Ordinary moves like ...a6, ...h6, g6, axb5 that trade
  // pawns evenly are never "sacrifices".
  const pvSac = moveSacrificesMaterial(board, uci, pv);
  const hanging = defenders.length === 0;
  const offered = pvSac >= 1 || hanging;
  if (!offered) return false;
  const attack = o.attackScore != null ? o.attackScore : brilliantAttackScore(board, side, uci, pv);
  const epLoss = o.epLoss != null ? o.epLoss : 0;
  const rating = o.rating || 1200;
  const generousEp = rating < 1200 ? 0.04 : rating < 1600 ? 0.03 : 0.02;
  const minAttack = rating < 1400 ? 0.40 : 0.60;
  return attack >= minAttack && epLoss <= generousEp;
}
// --- Chess.com Game Review compatibility helpers (pure) --------------------
// Shared sacrifice/en-prise detector (used by both the live panel and the
// full-game review page so grades cannot drift apart).
function moveSacrificeInfoPure(boardBefore, uci, continuation, mover) {
  const sacrifice = moveSacrificesMaterial(boardBefore, uci, continuation || []);
  const boardAfter = applyUci(boardBefore, uci);
  const destRC = sqToRC(uci.slice(2, 4));
  const movedPiece = boardAfter[destRC.r] && boardAfter[destRC.r][destRC.f];
  const capturedPiece = boardBefore[destRC.r] && boardBefore[destRC.r][destRC.f];
  const capturedValue = capturedPiece ? (PIECE_VALUE[capturedPiece.toLowerCase()] || 0) : 0;
  const movedValue = movedPiece ? (PIECE_VALUE[movedPiece.toLowerCase()] || 0) : 0;
  const attackerValues = attackedBy(boardAfter, destRC.r, destRC.f, oppColor(mover))
    .map(p => PIECE_VALUE[p.toLowerCase()] || 0);
  const defenders = attackedBy(boardAfter, destRC.r, destRC.f, mover)
    .map(p => PIECE_VALUE[p.toLowerCase()] || 0);
  const minDefender = defenders.length ? Math.min.apply(null, defenders) : 99;
  const maxAttackerValue = attackerValues.length ? Math.max.apply(null, attackerValues) : 0;
  const enPrise = movedValue >= 3 && (movedValue - capturedValue) >= 2 &&
    maxAttackerValue > 0 && maxAttackerValue <= movedValue - 2 &&
    (defenders.length === 0 || minDefender <= maxAttackerValue);
  return { sacrifice, enPrise };
}

// Convert a UCI move into standard algebraic notation, including
// disambiguation, castling, promotion and check/mate suffixes.
function uciToSan(boardBefore, uci, opts) {
  const o = opts || {};
  if (!boardBefore || !uci || uci.length < 4) return null;
  const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
  const p = boardBefore[F.r] && boardBefore[F.r][F.f];
  if (!p) return null;
  const type = p.toLowerCase(), color = pieceColor(p);
  const target = boardBefore[T.r] && boardBefore[T.r][T.f];
  const isEp = type === 'p' && F.f !== T.f && !target;
  const isCastle = type === 'k' && Math.abs(T.f - F.f) === 2;
  const lost = o.castleLost || '';
  let san = '';
  if (isCastle) {
    san = T.f === 6 ? 'O-O' : 'O-O-O';
  } else {
    if (type !== 'p') san += type.toUpperCase();
    const legal = legalMoves(boardBefore, color, { castleLost: lost, epSquare: o.epSquare });
    const rivals = legal.filter(m => m !== uci && m.length >= 4 &&
      m.slice(2, 4) === uci.slice(2, 4) &&
      ((boardBefore[sqToRC(m.slice(0, 2)).r][sqToRC(m.slice(0, 2)).f] || '').toLowerCase() === type));
    // Pawn captures already carry their origin file (added below); never add
    // piece-style disambiguation to them (two pawns capturing the same square
    // used to produce "ddxc6" / "eexd5").
    if (rivals.length && type !== 'p') {
      const sameFile = rivals.some(m => m[0] === uci[0]);
      const sameRank = rivals.some(m => m[1] === uci[1]);
      if (!sameFile) san += uci[0];
      else if (!sameRank) san += uci[1];
      else san += uci.slice(0, 2);
    }
    if (target || isEp) {
      if (type === 'p') san += uci[0];
      san += 'x';
    }
    san += uci.slice(2, 4);
    if (uci[4]) san += '=' + uci[4].toUpperCase();
  }
  const after = applyUci(boardBefore, uci);
  const nextLost = mergeCastleLost(lost, castleRightsLostByMove(boardBefore, uci));
  if (isInCheck(after, oppColor(color))) {
    const nextEp = epSquareAfter(boardBefore, uci);
    san += legalMoves(after, oppColor(color), { castleLost: nextLost, epSquare: nextEp }).length === 0 ? '#' : '+';
  }
  return san;
}
// Reconstruct a full game from its SAN move list (Chess.com move list DOM),
// producing the exact UCI sequence + final board. Returns null if any SAN is
// ambiguous or illegal so the caller can safely fall back to observed UCI.
function sansToUcis(startFenPart, sans, opts) {
  const o = opts || {};
  const fen = startFenPart || START_FEN_PART;
  const parts = fen.split(/\s+/);
  let board = parseBoard(parts[0]);
  let side = parts[1] === 'b' ? 'b' : 'w';
  let ep = o.epSquare || parts[3] || '-';
  let lost = o.castleLost || castleRightsMissing(board);
  if (o.castling && o.castling !== '-') {
    lost = '';
    if (o.castling.indexOf('K') < 0) lost += 'K';
    if (o.castling.indexOf('Q') < 0) lost += 'Q';
    if (o.castling.indexOf('k') < 0) lost += 'k';
    if (o.castling.indexOf('q') < 0) lost += 'q';
  }
  const ucis = [];
  const normalized = [];
  for (const raw of (sans || [])) {
    let s = String(raw || '').replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O')
      .replace(/[!?+#‽‡]/g, '').replace(/e\.p\./gi, '').trim();
    if (!s) continue;
    const legal = legalMoves(board, side, { castleLost: lost, epSquare: ep });
    let hit = null;
    for (const uci of legal) {
      const cand = String(uciToSan(board, uci, { castleLost: lost, epSquare: ep }) || '').replace(/[+#]/g, '');
      if (cand === s) { hit = uci; break; }
    }
    if (!hit) return null;
    ucis.push(hit); normalized.push(s);
    lost = mergeCastleLost(lost, castleRightsLostByMove(board, hit));
    ep = epSquareAfter(board, hit);
    board = applyUci(board, hit);
    side = oppColor(side);
  }
  return { ucis, sans: normalized, board, sideToMove: side, castleLost: lost };
}
// Chess.com Classification V2 special labels (Tricky / Miss), derived from
// the same-search data plus whether the opponent just blundered.
function chessComSpecialFlags(opts) {
  const o = opts || {};
  const board = o.boardBefore, uci = o.uci, side = o.side, rating = o.rating || 1200;
  const epLoss = o.epLoss || 0, bestEp = o.bestEp, playedEp = o.playedEp;
  const sac = o.sacrifice || 0, enPrise = !!o.enPrise;
  let miss = false, tricky = false;
  if (o.oppBlunder && bestEp != null && playedEp != null) {
    const winBar = rating < 1200 ? 0.72 : rating < 1800 ? 0.78 : rating < 2200 ? 0.82 : 0.86;
    miss = bestEp >= winBar && playedEp < Math.min(0.62, bestEp - 0.08) && epLoss >= 0.05;
  }
  if (!miss && board && uci && side && epLoss >= 0.02 && epLoss <= 0.10) {
    const F = sqToRC(uci.slice(0, 2)), T = sqToRC(uci.slice(2, 4));
    const after = applyUci(board, uci), enemy = oppColor(side);
    const givesCheck = isInCheck(after, enemy);
    const target = board[T.r] && board[T.r][T.f];
    const isCapture = !!target && pieceColor(target) !== side;
    const p = board[F.r] && board[F.r][F.f];
    const type = p ? p.toLowerCase() : '';
    const attacksValuable = attackSquares(after, T.r, T.f).some(s => {
      const q = after[s.r] && after[s.r][s.f];
      return q && pieceColor(q) === enemy && (PIECE_VALUE[q.toLowerCase()] || 0) >= 3;
    });
    // Retreats and simple recaptures are never Tricky.
    const isQuietRetreat = !givesCheck && !isCapture && !enPrise && sac < 2;
    let bestSameThreat = false;
    if (o.bestUci && o.bestUci !== uci && o.bestUci.length >= 4) {
      const bAfter = applyUci(board, o.bestUci);
      const bestCheck = isInCheck(bAfter, enemy);
      const bestSac = moveSacrificesMaterial(board, o.bestUci, (o.bestPv || []).slice(1));
      bestSameThreat = (bestCheck === givesCheck) && ((bestSac >= 2) === (sac >= 2));
    }
    tricky = !isQuietRetreat && !bestSameThreat &&
      (sac >= 2 || enPrise || givesCheck || attacksValuable) &&
      (rating < 1400 || epLoss <= 0.08 || givesCheck || sac >= 2);
  }
  return { miss, tricky };
}
// Published win%-to-accuracy curve (Lichess formula; Chess.com's CAPS2 is
// proprietary, so this is the closest public approximation).
function chessComMoveAccuracy(winDrop) {
  const d = Math.max(0, Number(winDrop) || 0);
  if (d <= 0) return 100;
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * d) - 3.1669));
}
// Chess.com-style eval bar: the white share is the expected-points /
// win-percentage curve, NOT a linear cp ramp. +1.0 = ~59%, +3.0 = ~75%,
// +5.0 = ~86%, mate = 100%/0%.
function chessComEvalBarPct(scoreWhite) {
  if (!scoreWhite) return 50;
  if (scoreWhite.mate != null) return scoreWhite.mate > 0 ? 100 : 0;
  const ep = expectedPoints(scoreWhite, 'w');
  if (ep == null) return 50;
  return Math.max(2, Math.min(98, ep * 100));
}
// Aggregate a reviewed game to a Chess.com-style accuracy percentage:
// category-shaped move scores blended with a volatility-weighted mean and a
// harmonic mean, with a small multiple-blunder softening (CAPS2 behaviour).
function chessComAccuracy(records) {
  const list = (records || []).filter(r => r && r.kind !== 'book' && r.accuracy != null);
  if (!list.length) return null;
  const base = {
    brilliant: 100, great: 100, best: 100, excellent: 96, good: 89,
    tricky: 88, inaccuracy: 72, mistake: 48, miss: 44, blunder: 18,
  };
  const scores = list.map(r => {
    let s = base[r.kind] != null ? base[r.kind]
      : chessComMoveAccuracy(r.winDrop != null ? r.winDrop : (r.epLoss || 0) * 100);
    // Smooth within each EP band by how much of the band was lost.
    if (r.epLoss && ['excellent', 'good', 'inaccuracy', 'mistake', 'blunder'].includes(r.kind)) {
      s -= Math.min(8, r.epLoss * (r.kind === 'blunder' ? 15 : 40));
    }
    return Math.max(5, Math.min(100, s));
  });
  const blunders = list.filter(r => r.kind === 'blunder').length;
  const soft = blunders > 2 ? Math.min(4, (blunders - 2) * 1.5) : 0;
  let weighted = 0, wsum = 0, harmonic = 0;
  const n = scores.length;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - 2), hi = Math.min(n, i + 3);
    let mean = 0;
    for (let j = lo; j < hi; j++) mean += scores[j];
    mean /= (hi - lo);
    let varSum = 0;
    for (let j = lo; j < hi; j++) varSum += (scores[j] - mean) ** 2;
    const w = Math.sqrt(varSum / (hi - lo)) + 2;
    weighted += scores[i] * w; wsum += w;
    harmonic += 1 / Math.max(1, scores[i]);
  }
  const meanPart = weighted / Math.max(1e-9, wsum);
  const harmPart = n / harmonic;
  return Math.round(Math.max(0, Math.min(100, 0.65 * meanPart + 0.35 * harmPart + soft)) * 10) / 10;
}
// ==== PURE-CHESS-END ====
