// Full-game Game Review page: uniform deep Stockfish 19 analysis of every
// move, graded with the exact same pure classifier/explanation functions as
// the live panel (scripts/chess-pure.js), in a Chess.com Game Review layout.
(function () {
  const $ = (id) => document.getElementById(id);
  const PIECE_GLYPH = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
                        k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  const BADGE_ORDER = ['brilliant', 'great', 'tricky', 'best', 'excellent', 'good',
                       'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const BADGE_SYM = { brilliant: '!!', great: '!', tricky: '!?', best: '★',
                      excellent: '✓', good: '✓', book: '📖', inaccuracy: '?!',
                      mistake: '?', miss: '✕', blunder: '??' };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  let data = {};
  try { data = JSON.parse(decodeURIComponent(location.hash.slice(1)) || '{}'); }
  catch (e) { data = {}; }
  const ucis = Array.isArray(data.ucis) ? data.ucis.filter(u => u && u.length >= 4) : [];
  const sansIn = Array.isArray(data.sans) ? data.sans : [];
  const whiteElo = Number(data.whiteElo) || 1200;
  const blackElo = Number(data.blackElo) || 1200;
  const yourColor = data.yourColor === 'b' ? 'b' : 'w';
  const startFenPart = data.startFenPart || START_FEN_PART;
  let orientation = yourColor;
  let filter = 'all';
  let currentPly = 0;
  let deepMode = false;
  let positions = [];
  let results = [];
  let positionEval = []; // White-POV eval after each ply (0 = start)

  function buildPositions() {
    const parts = (startFenPart + ' w KQkq - 0 1').split(/\s+/);
    const startSide = parts[1] === 'b' ? 'b' : 'w';
    const castling0 = parts[2] || '-';
    let lost0 = '';
    if (castling0 !== '-') {
      for (const ch of 'KQkq') if (castling0.indexOf(ch) < 0) lost0 += ch;
    }
    const list = [{ board: parseBoard(parts[0]), side: startSide, lost: lost0,
      ep: parts[3] || '-',
      fen: engineFen(parts[0], startSide, { castling: castling0, ep: parts[3] || '-' }) }];
    for (let i = 0; i < ucis.length; i++) {
      const p = list[i], uci = ucis[i];
      if (p.board[8 - parseInt(uci[1], 10)] &&
          !p.board[8 - parseInt(uci[1], 10)][FILES.indexOf(uci[0])]) break;
      const after = applyUci(p.board, uci);
      const lost = mergeCastleLost(p.lost, castleRightsLostByMove(p.board, uci));
      const ep = epSquareAfter(p.board, uci);
      const side = oppColor(p.side);
      list.push({ board: after, side, lost, ep,
        fen: engineFen(boardToFenPart(after), side, { castling: castlingField(after, lost), ep }) });
    }
    return list;
  }

  // --- Engine worker (extension origin => direct Worker is legal) ----------
  let worker = null, ready = false, waiting = null, lines = {}, lastDepth = 0;
  function parseScore(data, sideToMove) {
    const cp = data.match(/score cp (-?\d+)/);
    const mate = data.match(/score mate (-?\d+)/);
    if (cp) { const v = parseInt(cp[1], 10) / 100; return { cp: sideToMove === 'w' ? v : -v }; }
    if (mate) { const v = parseInt(mate[1], 10); return { mate: sideToMove === 'w' ? v : -v }; }
    return null;
  }
  function initEngine() {
    return new Promise((resolve, reject) => {
      try { if (worker) worker.terminate(); worker = new Worker('engine/sf19-lite.js'); }
      catch (e) { reject(e); return; }
      const timer = setTimeout(() => reject(new Error('engine timeout')), 10000);
      worker.onmessage = (ev) => {
        const s = String(ev.data || '');
        if (s === 'uciok') {
          worker.postMessage('setoption name UCI_LimitStrength value false');
          worker.postMessage('setoption name UCI_Elo value 3500');
          worker.postMessage('setoption name Skill Level value 20');
          worker.postMessage('setoption name Hash value 128');
          worker.postMessage('setoption name Threads value 1');
          worker.postMessage('setoption name MultiPV value 6');
          worker.postMessage('isready');
        } else if (s === 'readyok') {
          ready = true; clearTimeout(timer); resolve();
        } else if (s.indexOf('info') === 0 && s.indexOf('score') >= 0 && waiting) {
          const sc = parseScore(s, waiting.side);
          const pv = s.match(/\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)/);
          const idx = parseInt((s.match(/\bmultipv (\d+)/) || [])[1] || '1', 10);
          const d = parseInt((s.match(/\bdepth (\d+)/) || [])[1] || '0', 10);
          if (sc && pv && (!lines[idx] || d >= lines[idx].depth)) {
            lines[idx] = { uci: pv[1].trim().split(/\s+/)[0], scoreWhite: sc,
              pv: pv[1].trim().split(/\s+/), depth: d };
            if (d > lastDepth) lastDepth = d;
          }
        } else if (s.indexOf('bestmove') === 0 && waiting) {
          const done = waiting; waiting = null;
          const arr = Object.values(lines).sort((a, b) =>
            (scoreForColor(b.scoreWhite, done.side) || -99) - (scoreForColor(a.scoreWhite, done.side) || -99));
          done.resolve({ lines: arr, best: lines[1] || arr[0] || null, depth: lastDepth });
        }
      };
      worker.onerror = (ev) => {
        clearTimeout(timer);
        if (waiting) { const d = waiting; waiting = null; d.resolve({ lines: [], best: null, depth: 0 }); }
        reject(new Error((ev && ev.message) || 'worker error'));
      };
      worker.postMessage('uci');
    });
  }
  function search(fen, side, goOverride) {
    return new Promise((resolve) => {
      lines = {}; lastDepth = 0;
      waiting = { side, resolve };
      worker.postMessage('setoption name MultiPV value ' + (deepMode ? 8 : 6));
      worker.postMessage('position fen ' + fen);
      worker.postMessage(goOverride || (deepMode
        ? 'go depth 20 movetime 1400' : 'go depth 18 movetime 600'));
      setTimeout(() => {
        if (waiting && waiting.resolve === resolve) {
          waiting = null;
          const arr = Object.values(lines).sort((a, b) =>
            (scoreForColor(b.scoreWhite, side) || -99) - (scoreForColor(a.scoreWhite, side) || -99));
          resolve({ lines: arr, best: lines[1] || arr[0] || null, depth: lastDepth });
        }
      }, (goOverride ? 2500 : (deepMode ? 6000 : 3500)));
    });
  }
  function formatEval(sc) {
    if (!sc) return '0.0';
    const v = scoreForColor(sc, 'w');
    if (v == null) return '0.0';
    if (sc.mate != null) return (v > 0 ? '+M' : '-M') + Math.abs(sc.mate);
    return (v > 0 ? '+' : '') + v.toFixed(1);
  }
  function formatPovEval(sc, side) {
    if (!sc) return '0.0';
    const v = scoreForColor(sc, side);
    if (v == null) return '0.0';
    if (sc.mate != null) return (v > 0 ? '+M' : '-M') + Math.abs(sc.mate);
    return (v > 0 ? '+' : '') + v.toFixed(1);
  }

  // --- Rendering -----------------------------------------------------------
  function renderBoard(ply) {
    const pos = positions[ply] || positions[0];
    if (!pos) return;
    const board = pos.board;
    const last = ply > 0 ? ucis[ply - 1] : null;
    const flip = orientation === 'b';
    let html = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = flip ? 7 - row : row, f = flip ? 7 - col : col;
        const p = board[r][f];
        const sq = FILES[f] + (8 - r);
        const light = (r + f) % 2 === 0;
        const res = results[ply - 1];
        const showBadge = res && res.badge &&
          /brilliant|great|blunder|mistake/.test(res.badge.kind) &&
          sq === last.slice(2, 4) ? res.badge.symbol : '';
        const cls = ['sq', light ? 'light' : 'dark',
          last && (sq === last.slice(0, 2) || sq === last.slice(2, 4)) ? 'last' : '',
          showBadge ? 'badge' : ''].join(' ');
        const coordF = col === 7 ? '<span class="coord f">' + sq[0] + '</span>' : '';
        const coordR = row === 7 ? '<span class="coord r">' + sq[1] + '</span>' : '';
        html += '<div class="' + cls + '"' + (showBadge ? ' data-badge="' + showBadge + '"' : '') + '>' +
          (p ? PIECE_GLYPH[p] : '') + coordF + coordR + '</div>';
      }
    }
    $('board').innerHTML = html;
    const ev = positionEval[ply] || { cp: 0 };
    $('eval-white').style.height = chessComEvalBarPct(ev) + '%';
    $('eval-text').textContent = formatEval(ev);
  }
  function renderSummary() {
    const per = { w: [], b: [] };
    results.forEach(r => { if (r && r.badge) per[r.mover].push(r); });
    const total = {};
    let html = '';
    for (const side of ['w', 'b']) {
      const list = per[side], acc = chessComAccuracy(list);
      const counts = {};
      list.forEach(r => { counts[r.badge.kind] = (counts[r.badge.kind] || 0) + 1;
        total[r.badge.kind] = (total[r.badge.kind] || 0) + 1; });
      html += '<div class="side-card"><h3><span>' + (side === 'w' ? 'White' : 'Black') +
        (side === yourColor ? ' (you)' : '') + '</span><span>' + (side === 'w' ? whiteElo : blackElo) + '</span></h3>' +
        '<div class="acc">' + (acc == null ? '—' : acc.toFixed(1) + '%') + '</div><div class="counts">';
      BADGE_ORDER.forEach(k => {
        if (counts[k]) html += '<span class="cnt"><span class="badge b-' + k + '">' +
          BADGE_SYM[k] + '</span> ' + counts[k] + ' ' + MOVE_BADGES[k].label + '</span>';
      });
      html += '</div></div>';
      const accEl = $('acc-' + side);
      if (accEl) accEl.textContent = acc == null ? '—' : acc.toFixed(1) + '%';
      const ratingEl = $('rating-' + side);
      if (ratingEl) ratingEl.textContent = (side === 'w' ? whiteElo : blackElo) + ' Elo';
      const nameEl = $('name-' + side);
      if (nameEl) nameEl.textContent = (side === 'w' ? 'White' : 'Black') + (side === yourColor ? ' (you)' : '');
    }
    $('summary').innerHTML = html;
    $('chips').innerHTML = BADGE_ORDER.map(k =>
      '<span class="chip"><span class="badge b-' + k + '">' + BADGE_SYM[k] + '</span>' +
      (total[k] || 0) + '</span>').join('');
  }
  function renderMoveList() {
    let html = '';
    for (let i = 0; i < ucis.length; i += 2) {
      const num = Math.floor(i / 2) + 1;
      html += '<div class="row"><div class="num">' + num + '.</div>';
      for (let j = 0; j < 2; j++) {
        const ply = i + j + 1; // 1-based ply
        const r = results[ply - 1];
        const mover = j === 0 ? 'w' : 'b';
        const hidden = (filter === 'w' && mover !== 'w') || (filter === 'b' && mover !== 'b') ||
          (filter === 'mine' && mover !== yourColor);
        const san = (sansIn[ply - 1] || (r && r.san) || ucis[ply - 1]);
        const badge = r && r.badge;
        const ev = positionEval[ply];
        html += '<div class="mv' + (currentPly === ply ? ' active' : '') + '" data-ply="' + ply + '"' +
          (hidden ? ' style="visibility:hidden"' : '') + '>' +
          (badge ? '<span class="badge b-' + badge.kind + '">' + badge.symbol + '</span>' : '') +
          '<span class="san">' + san + '</span>' +
          '<span class="ev">' + (ev ? formatPovEval(ev, mover) : '') + '</span></div>';
      }
      html += '</div>';
    }
    $('movelist').innerHTML = html || '<div style="padding:12px;color:var(--muted)">No moves in this game.</div>';
    $('movelist').querySelectorAll('.mv').forEach(el => {
      el.addEventListener('click', () => { currentPly = parseInt(el.dataset.ply, 10); renderAll(); });
    });
  }
  function renderDetail() {
    const ply = currentPly;
    if (!ply) {
      $('detail').innerHTML = '<h2>Start position</h2><div class="meta">Use ▶ / ◀ or click any move to inspect its grade and explanation. Every move is analyzed with Stockfish 19 NNUE at uniform depth.</div>';
      return;
    }
    const r = results[ply - 1];
    if (!r) {
      $('detail').innerHTML = '<h2>Move ' + Math.ceil(ply / 2) + (ply % 2 ? '.' : '...') + '</h2><div class="meta">Analyzing this move…</div>';
      return;
    }
    const b = r.badge;
    const pct = r.epLoss != null ? (r.epLoss * 100).toFixed(1) + '%' : '—';
    const before = positionEval[ply - 1], after = positionEval[ply];
    let html = '<h2>' + (b ? '<span class="badge b-' + b.kind + '">' + b.symbol + '</span> ' : '') +
      r.san + ' <span style="color:var(--muted);font-weight:400">' +
      (r.mover === 'w' ? 'White' : 'Black') + ' · move ' + Math.ceil(ply / 2) + (ply % 2 ? '.' : '...') +
      '</span></h2>';
    html += '<div class="meta"><span>' + (b ? b.label : 'No grade') + '</span>' +
      '<span>Eval ' + (before ? formatPovEval(before, r.mover) : '0.0') + ' → ' +
      (after ? formatPovEval(after, r.mover) : '0.0') + '</span>' +
      '<span>EP lost ' + pct + '</span>' +
      '<span>Move accuracy ' + (r.accuracy != null ? r.accuracy.toFixed(1) + '%' : '—') + '</span>' +
      '<span>depth ' + r.depth + '</span></div>';
    if (r.bestUci && r.bestUci !== r.uci) {
      html += '<div class="meta">Engine preferred: <b>' + r.bestSan + '</b> · line: <span class="pv">' + r.bestLine + '</span></div>';
    }
    if (r.explanation && r.explanation.points && r.explanation.points.length) {
      html += '<ul>' + r.explanation.points.map(p => '<li>' + escapeHtml(p) + '</li>').join('') + '</ul>';
    }
    if (r.pv && r.pv.length > 1) {
      html += '<div class="meta">Engine line: <span class="pv">' + escapeHtml(r.pv.join(' ')) + '</span></div>';
    }
    $('detail').innerHTML = html;
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
  function renderGraph() {
    const cv = $('eval-graph'), ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height, n = ucis.length;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#211f1d'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    if (!n) return;
    const yOf = (sc) => {
      const v = scoreForColor(sc || { cp: 0 }, 'w');
      const ep = expectedPoints(sc || { cp: 0 }, 'w');
      if (ep == null) return h / 2;
      return h - clamp(ep, 0, 1) * h;
    };
    ctx.fillStyle = 'rgba(255,255,255,.18)';
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let i = 0; i <= n; i++) ctx.lineTo(i / n * w, yOf(positionEval[i]));
    ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#a3d97e'; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = i / n * w, y = yOf(positionEval[i]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // Cursor for currently selected ply
    const cx = currentPly / n * w;
    ctx.strokeStyle = '#ffd97a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, h); ctx.stroke();
  }
  function renderAll() { renderBoard(currentPly); renderSummary(); renderMoveList(); renderDetail(); renderGraph(); }

  // --- Full-game uniform analysis ------------------------------------------
  async function analyzeAll() {
    if (!ucis.length) { $('progress').textContent = 'No moves to analyze'; renderAll(); return; }
    analyzing = true; results = [];
    try { await initEngine(); }
    catch (e) { analyzing = false; $('progress').textContent = 'Engine failed: ' + e.message; return; }
    positionEval = [{ cp: 0 }];
    for (let i = 0; i < positions.length - 1; i++) {
      const pos = positions[i], uci = ucis[i], mover = pos.side;
      const rating = mover === 'w' ? whiteElo : blackElo;
      const searched = await search(pos.fen, mover);
      let cands = searched.lines;
      let hit = cands.find(c => c.uci === uci);
      // Blunders are often outside MultiPV 8: verify the played move directly.
      if (!hit) {
        const verify = await search(pos.fen, mover, 'go searchmoves ' + uci + (deepMode ? ' depth 20 movetime 700' : ' depth 18 movetime 350'));
        const v = verify.lines[0];
        if (v) { cands = cands.concat([v]); hit = v; }
      }
      if (!cands.length || !hit || !hit.scoreWhite) {
        results.push(null); positionEval.push(null);
        $('progress').textContent = 'Analyzed ' + (i + 1) + ' / ' + ucis.length + ' moves';
        continue;
      }
      cands.sort((a, b) => (scoreForColor(b.scoreWhite, mover) || -99) - (scoreForColor(a.scoreWhite, mover) || -99));
      const best = cands[0];
      const bestEp = expectedPoints(best.scoreWhite, mover);
      const playedEp = expectedPoints(hit.scoreWhite, mover);
      const epLoss = (bestEp != null && playedEp != null) ? Math.max(0, bestEp - playedEp) : 0;
      const winDrop = epLoss * 100;
      const info = moveSacrificeInfoPure(pos.board, uci, (hit.pv || []).slice(1), mover);
      const prev = i > 0 ? results[i - 1] : null;
      const oppBlunder = !!(prev && prev.badge && /blunder|mistake|inaccuracy|miss/.test(prev.badge.kind));
      const special = chessComSpecialFlags({
        boardBefore: pos.board, uci, side: mover, rating, epLoss, bestEp, playedEp, oppBlunder,
        sacrifice: info.sacrifice, enPrise: info.enPrise,
        bestUci: best.uci, bestPv: best.pv,
      });
      const pvAfter = (hit.pv || []).slice(1);
      const pawnSac = chessComPawnSac({ boardBefore: pos.board, uci, side: mover,
        pvAfter, rating, epLoss,
        attack: brilliantAttackScore(pos.board, mover, uci, pvAfter) });
      const book = startFenPart === START_FEN_PART && isBookMove(ucis.slice(0, i + 1));
      const badge = classifyMove({
        book, mover, bestScoreWhite: best.scoreWhite, playedScoreWhite: hit.scoreWhite,
        secondScoreWhite: cands[1] ? cands[1].scoreWhite : null,
        playedIsBest: best.uci === uci, sacrifice: info.sacrifice, enPrise: info.enPrise, pawnSac,
        rating, miss: special.miss, tricky: special.tricky,
      });
      const expl = explainMove({
        boardBefore: pos.board, uci, pv: hit.pv && hit.pv.length ? hit.pv : [uci],
        scoreWhiteBefore: best.scoreWhite, scoreWhiteAfter: hit.scoreWhite,
        mover, depth: searched.depth || 18,
      });
      const bestSan = uciToSan(pos.board, best.uci, { castleLost: pos.lost }) || best.uci;
      results.push({
        ply: i + 1, uci, san: sansIn[i] || uciToSan(pos.board, uci, { castleLost: pos.lost }) || uci,
        mover, badge, epLoss, winDrop, accuracy: chessComMoveAccuracy(winDrop),
        bestUci: best.uci, bestSan, bestLine: (best.pv || []).join(' '),
        pv: hit.pv || [uci], explanation: expl, depth: searched.depth || 18,
      });
      positionEval.push(hit.scoreWhite);
      $('progress').textContent = 'Analyzed ' + (i + 1) + ' / ' + ucis.length + ' moves';
      if ((i % 2 === 1) || i === ucis.length - 1) renderAll();
    }
    $('progress').textContent = 'Review complete · ' + ucis.length + ' moves';
    analyzing = false;
    renderAll();
    try { worker && worker.terminate(); } catch (e) {}
  }

  // --- Controls ------------------------------------------------------------
  $('nav-first').addEventListener('click', () => { currentPly = 0; renderAll(); });
  $('nav-prev').addEventListener('click', () => { currentPly = Math.max(0, currentPly - 1); renderAll(); });
  $('nav-next').addEventListener('click', () => { currentPly = Math.min(ucis.length, currentPly + 1); renderAll(); });
  $('nav-last').addEventListener('click', () => { currentPly = ucis.length; renderAll(); });
  let analyzing = false;
  $('btn-speed').addEventListener('click', () => {
    if (analyzing) return;
    deepMode = !deepMode;
    $('btn-speed').textContent = deepMode ? 'Speed: Deep' : 'Speed: Fast';
    analyzeAll();
  });
  $('tab-analysis').addEventListener('click', () => {
    $('tab-analysis').classList.add('active'); $('tab-review').classList.remove('active');
    if (!deepMode && !analyzing) $('btn-speed').click();
  });
  $('tab-review').addEventListener('click', () => {
    $('tab-review').classList.add('active'); $('tab-analysis').classList.remove('active');
    if (deepMode && !analyzing) $('btn-speed').click();
  });
  $('btn-orient').addEventListener('click', () => { orientation = orientation === 'w' ? 'b' : 'w'; renderBoard(currentPly); });
  $('btn-close').addEventListener('click', () => { try { window.close(); } catch (e) {} });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { currentPly = Math.max(0, currentPly - 1); renderAll(); }
    else if (e.key === 'ArrowRight') { currentPly = Math.min(ucis.length, currentPly + 1); renderAll(); }
  });
  $('filters').querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter;
      $('filters').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      renderMoveList();
    });
  });
  $('eval-graph').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    currentPly = Math.round(clamp((e.clientX - r.left) / r.width, 0, 1) * ucis.length);
    renderAll();
  });

  positions = buildPositions();
  ucis.length = Math.min(ucis.length, positions.length - 1);
  currentPly = ucis.length; // start on the final position so the eval bar is populated
  renderAll();
  analyzeAll();
})();
