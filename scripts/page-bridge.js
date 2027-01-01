// ChessCheat Pro — MAIN-world game state bridge (v6.3.2).
//
// Content scripts run in an isolated world, so they cannot see Chess.com's
// live game controller (`wc-chess-board.game.getFEN()`, `getLastMove()`,
// `getHistorySANs()`, `getPlayingAs()`). This tiny MAIN-world script polls
// that controller and publishes the authoritative game state as JSON on
// `<html data-cc-game="...">`. scripts/main.js reads that attribute and
// prefers the clean game FEN/turn/ply-count over DOM board scraping, which can
// miss a move during an animation, during a premove's visual relocation, or
// when the turn indicator lags. If the controller is missing/stale the
// attribute is removed (or ages out via its timestamp) and main.js falls back
// to its DOM-based detection.
(() => {
  'use strict';
  const ATTR = 'data-cc-game';
  const POLL_MS = 100;
  const VERSION = 1;
  // Chess.com colour codes: 1 = white, 2 = black (also accept strings/names).
  const colorName = (c) => {
    if (c === 1 || c === '1' || c === 'w' || c === 'W' || c === 'white') return 'w';
    if (c === 2 || c === '2' || c === 'b' || c === 'B' || c === 'black') return 'b';
    return null;
  };

  function controllerOf(el) {
    if (!el) return null;
    // Live Chess.com exposes the controller directly on el.game; older builds
    // nested it under el.game.game. Try each known shape, then any property.
    const holders = [el.game, el.gameController, el._game];
    for (const h of holders) {
      if (!h) continue;
      for (const g of [h, h.game, h.controller]) {
        if (g && typeof g.getFEN === 'function') return g;
      }
    }
    try {
      for (const k of Object.keys(el)) {
        const v = el[k];
        if (v && typeof v.getFEN === 'function') return v;
      }
    } catch (e) {}
    return null;
  }

  // v6.3.4: scan ALL wc-chess-board elements and pick the visible, largest
  // one with a live controller. Live-game/review pages can contain hidden or
  // preview boards; blindly using the first match could publish a board that
  // never changes and stall autoplay.
  function findGame() {
    let boards = [];
    try { boards = Array.from(document.querySelectorAll('wc-chess-board')); } catch (e) {}
    if (!boards.length) return null;
    const found = [];
    for (let i = 0; i < boards.length; i++) {
      const el = boards[i];
      const g = controllerOf(el);
      if (!g) continue;
      let area = 0;
      try { const r = el.getBoundingClientRect(); area = Math.max(0, r.width) * Math.max(0, r.height); } catch (e) {}
      found.push({ g, area, i });
    }
    if (!found.length) return null;
    // Visible boards have positive area; among visible boards take the largest
    // (the main game board), preserving DOM order on ties.
    found.sort((a, b) => (b.area - a.area) || (a.i - b.i));
    return found[0].g;
  }

  function validFen(f) {
    if (typeof f !== 'string' || !f) return false;
    const parts = f.trim().split(/\s+/);
    if (parts.length < 4) return false;
    return parts[1] === 'w' || parts[1] === 'b';
  }

  // Read one controller state. getFEN(), getHistorySANs(), getLastMove() and
  // getPlayingAs() are separate calls on Chess.com's controller, so a move
  // committing between them could otherwise pair a NEW board with an OLD ply
  // count (main.js uses the ply delta to tell 1-ply/2-ply/resync apart). Read
  // the FEN before and after the metadata and only accept a coherent snapshot.
  function readSnapshot(g) {
    let fen = null, sans = null, historyFens = null, lastMoveRaw = null, playingAsRaw = null, stateRaw = null, gameOverRaw = null;
    try { fen = g.getFEN ? g.getFEN() : null; } catch (e) { fen = null; }
    if (!validFen(fen)) return null;
    try { sans = g.getHistorySANs ? g.getHistorySANs() : null; } catch (e) { sans = null; }
    try { historyFens = g.getHistoryFENs ? g.getHistoryFENs() : null; } catch (e) { historyFens = null; }
    try { lastMoveRaw = g.getLastMove ? g.getLastMove() : null; } catch (e) { lastMoveRaw = null; }
    try { playingAsRaw = g.getPlayingAs ? g.getPlayingAs() : null; } catch (e) { playingAsRaw = null; }
    try { stateRaw = g.getState ? String(g.getState()) : null; } catch (e) { stateRaw = null; }
    try { gameOverRaw = g.isGameOver ? !!g.isGameOver() : null; } catch (e) { gameOverRaw = null; }
    let fen2 = null;
    try { fen2 = g.getFEN ? g.getFEN() : null; } catch (e) { fen2 = null; }
    if (!validFen(fen2) || fen2.trim() !== fen.trim()) return null;
    return { fen: fen.trim(), sans, histFensLen: Array.isArray(historyFens) ? historyFens.length : 0,
      lastMoveRaw, playingAsRaw, stateRaw, gameOverRaw };
  }

  function readState() {
    const g = findGame();
    if (!g) return null;
    let snap = null;
    // Usually the first try; retry a few times if a move lands mid-read.
    for (let attempt = 0; attempt < 4 && !snap; attempt++) {
      snap = readSnapshot(g);
    }
    if (!snap) return null;
    const parts = snap.fen.split(/\s+/);
    // The FEN's active-colour field is the authoritative turn for this exact
    // board snapshot (single getFEN() read; getTurn() is a separate call that
    // can briefly disagree during a move commit, so it is not used).
    const turn = parts[1] === 'b' ? 'b' : 'w';
    let playingAs = null;
    try { playingAs = colorName(snap.playingAsRaw); } catch (e) {}
    let lastMove = null;
    try {
      const lm = snap.lastMoveRaw;
      if (lm && typeof lm === 'object' && typeof lm.from === 'string' && typeof lm.to === 'string') {
        lastMove = {
          from: lm.from, to: lm.to,
          san: typeof lm.san === 'string' ? lm.san : null,
          color: colorName(lm.color),
        };
      }
    } catch (e) {}
    let historyLen = 0, sansTail = [];
    try {
      if (Array.isArray(snap.sans)) {
        historyLen = snap.sans.length;
        sansTail = snap.sans.slice(-12).map(s => String(s));
      }
    } catch (e) {}
    // Some Chess.com surfaces (restored / daily / review boards) leave
    // getHistorySANs() empty; fall back to the FEN history length or the last
    // move's ply number so the ply delta stays meaningful.
    if (!historyLen && snap.histFensLen) historyLen = snap.histFensLen;
    if (!historyLen && snap.lastMoveRaw && Number.isFinite(Number(snap.lastMoveRaw.ply)) && Number(snap.lastMoveRaw.ply) > 0) {
      historyLen = Math.floor(Number(snap.lastMoveRaw.ply));
    }
    return {
      v: VERSION, at: Date.now(), fen: snap.fen, turn, playingAs, lastMove,
      historyLen, sansTail, state: snap.stateRaw, gameOver: snap.gameOverRaw,
    };
  }

  function publish() {
    let root = null;
    try { root = document.documentElement; } catch (e) {}
    if (!root) return;
    let payload = null;
    try { payload = readState(); } catch (e) { payload = null; }
    try {
      if (payload) root.setAttribute(ATTR, JSON.stringify(payload));
      // Only remove the attribute when there is genuinely no game on the page;
      // a transient mid-move read keeps the last good snapshot (main.js also
      // rejects stale timestamps, so a hung controller ages out cleanly).
      else if (!findGame() && root.hasAttribute && root.hasAttribute(ATTR)) root.removeAttribute(ATTR);
    } catch (e) {}
  }

  publish();
  setInterval(publish, POLL_MS);
})();
