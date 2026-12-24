// Human Mode acceptance harness (the testing phase for Human Mode).
//
// Simulates the pure move-choice model (humanPickMove) over a fixed engine
// candidate set and checks that, per Elo band, the resulting move quality
// matches the research targets in research/human-mode-research.md §7.3:
//   - mean centipawn loss falls as Elo rises
//   - top-engine-move rate rises as Elo rises
//   - blunder tail (>=300cp loss or a "collapse" pick) shrinks toward ~0
//     but stays realistically present at low Elo (humans at 600 average
//     ~1.66 decisive blunders/game; at 1500+ still ~0.9/game)
//
// Run: npm run test:human
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'chess-pure.js'), 'utf8');
const m = src.match(/\/\/ ==== PURE-CHESS-START ====([\s\S]*?)\/\/ ==== PURE-CHESS-END ====/);
if (!m) { console.error('FAIL: pure-chess block markers not found'); process.exit(1); }
const api = new Function(m[1] + '\nreturn {parseBoard, applyUci, humanPickMove, humanSlipMoves, legalMoves, humanBandParams, humanThinkDelayMs, humanExpectedScore, humanMovePrior, humanBookWeights, humanBookTrust, humanRepertoireMoves, humanPhaseOf, humanThreatInfo, humanPlanUpdate, humanPlanPrior, humanFirstMoveShares, humanBookDepthPlies, humanProfileSummary, humanFormUpdate, humanNewStyle};')();
const { parseBoard, applyUci, humanPickMove, humanSlipMoves, legalMoves, humanBandParams, humanThinkDelayMs, humanExpectedScore, humanMovePrior, humanBookWeights, humanBookTrust, humanRepertoireMoves, humanPhaseOf, humanThreatInfo, humanPlanUpdate, humanPlanPrior, humanFirstMoveShares, humanBookDepthPlies, humanProfileSummary, humanFormUpdate, humanNewStyle } = api;

// Deterministic PRNG (mulberry32) so the acceptance numbers are reproducible.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const start = parseBoard('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
// Fixed candidate set with known losses (cp) relative to the engine best:
// 0 / 15 / 40 / 90 / 200 / 450 — a typical spread for a middlegame MultiPV list.
const LOSSES = [0, 15, 40, 90, 200, 450];
const UCIS = ['e2e4', 'd2d4', 'c2c4', 'g1f3', 'b1c3', 'a2a3'];
const BEST_CP = 0.2;
const candidates = UCIS.map((uci, i) => ({ uci, scoreWhite: { cp: BEST_CP - LOSSES[i] / 100 } }));

const BANDS = [600, 1000, 1400, 1800, 2200];
const N = 20000;

// Acceptance ranges (generous around the §7.3 targets for this fixed
// candidate set; the strict checks are monotonicity + tail behaviour).
const EXPECT = {
  600: { meanLoss: [40, 140], topRate: [0.12, 0.45], tailMin: 0.03 },
  1000: { meanLoss: [25, 100] },
  1400: { meanLoss: [15, 75] },
  1800: { meanLoss: [8, 50] },
  2200: { meanLoss: [3, 32], topRate: [0.40, 0.80], tailMax: 0.01 },
};

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (cond ? '' : '  -> ' + (extra || '')));
  if (!cond) failures++;
}

// Off-candidate slips carry no engine loss (they are not in the MultiPV
// candidate set), so the harness charges them a typical mistake-sized cost for
// the mean-CPL summary and audits their plausibility separately below.
const SLIP_CPL = 120;

console.log('Human Mode acceptance harness — ' + N + ' simulated decisions per band');
console.log('elo    meanCPL   topRate  tail>=300cp  slipRate   errors>=60cp');
const results = {};
for (const elo of BANDS) {
  const rng = mulberry32(elo * 7919);
  let lossSum = 0, top = 0, tail = 0, slips = 0, errors = 0;
  for (let i = 0; i < N; i++) {
    const pick = humanPickMove({
      boardBefore: start, side: 'w', candidates, elo, rng, complexity: 0.5,
    });
    if (!pick) continue;
    const isSlip = pick.kind === 'slip';
    const loss = isSlip ? SLIP_CPL : (pick.lossCp || 0);
    lossSum += loss;
    if (pick.kind === 'top' && loss === 0) top++;
    if (isSlip) slips++;
    if (loss >= 300) tail++;
    if (loss > 60) errors++;
  }
  const r = {
    meanLoss: lossSum / N,
    topRate: top / N,
    tailRate: tail / N,
    slipRate: slips / N,
    errorRate: errors / N,
    params: humanBandParams(elo),
  };
  results[elo] = r;
  console.log(
    String(elo).padEnd(4) + '  ' +
    r.meanLoss.toFixed(1).padStart(8) + '  ' +
    r.topRate.toFixed(3).padStart(8) + '  ' +
    r.tailRate.toFixed(4).padStart(10) + '  ' +
    r.slipRate.toFixed(4).padStart(9) + '  ' +
    r.errorRate.toFixed(3).padStart(10));
}

for (let i = 1; i < BANDS.length; i++) {
  const a = results[BANDS[i - 1]], b = results[BANDS[i]];
  check('mean CPL decreases ' + BANDS[i - 1] + ' -> ' + BANDS[i], b.meanLoss < a.meanLoss,
    a.meanLoss.toFixed(1) + ' vs ' + b.meanLoss.toFixed(1));
  check('top-move rate rises ' + BANDS[i - 1] + ' -> ' + BANDS[i], b.topRate > a.topRate,
    a.topRate.toFixed(3) + ' vs ' + b.topRate.toFixed(3));
}
for (const elo of BANDS) {
  const r = results[elo], ex = EXPECT[elo];
  check('elo ' + elo + ' mean CPL in [' + ex.meanLoss[0] + ',' + ex.meanLoss[1] + ']',
    r.meanLoss >= ex.meanLoss[0] && r.meanLoss <= ex.meanLoss[1], r.meanLoss.toFixed(1));
  if (ex.topRate) check('elo ' + elo + ' top-rate in [' + ex.topRate[0] + ',' + ex.topRate[1] + ']',
    r.topRate >= ex.topRate[0] && r.topRate <= ex.topRate[1], r.topRate.toFixed(3));
}
check('elo 600 tail rate >= ' + EXPECT[600].tailMin + ' (beginners collapse ~1.6x/game)',
  results[600].tailRate >= EXPECT[600].tailMin, results[600].tailRate.toFixed(4));
check('elo 2200 tail rate <= ' + EXPECT[2200].tailMax + ' (strong players rarely collapse)',
  results[2200].tailRate <= EXPECT[2200].tailMax, results[2200].tailRate.toFixed(4));
check('elo 2200 top-rate clearly above elo 600',
  results[2200].topRate > results[600].topRate + 0.15,
  results[600].topRate.toFixed(3) + ' vs ' + results[2200].topRate.toFixed(3));
check('slip rate is small at every band and falls with Elo',
  results[600].slipRate > 0 && results[600].slipRate <= 0.02 &&
  results[2200].slipRate < results[600].slipRate,
  BANDS.map(e => e + ':' + (results[e].slipRate * 100).toFixed(2) + '%').join(' '));
check('error share (>60cp loss or slip) falls with Elo',
  results[600].errorRate > results[1000].errorRate &&
  results[1000].errorRate > results[1400].errorRate &&
  results[1400].errorRate > results[1800].errorRate &&
  results[1800].errorRate > results[2200].errorRate,
  BANDS.map(e => e + ':' + (results[e].errorRate * 100).toFixed(1) + '%').join(' '));

// --- Off-candidate slips must still look like human moves, not bot noise ---
// Forced high slip odds on the start and castle-ready positions: every slip
// must be legal, off the candidate list, never a king stroll or early rook
// shuffle, and castling must be reachable.
console.log('\nSlip plausibility audit (forced slip attempts):');
const slipUsers = start;
const slipCandidates = [
  { uci: 'e2e4', scoreWhite: { cp: 0.20 } },
  { uci: 'd2d4', scoreWhite: { cp: 0.19 } },
  { uci: 'c2c4', scoreWhite: { cp: 0.16 } },
  { uci: 'g1f3', scoreWhite: { cp: 0.15 } },
  { uci: 'a2a3', scoreWhite: { cp: 0.10 } },
  { uci: 'b2b3', scoreWhite: { cp: 0.08 } },
];
{
  const rng = mulberry32(24680);
  let attempts = 0, slipsSeen = 0, illegal = 0, kingStroll = 0, earlyRook = 0, collided = 0;
  for (let i = 0; i < 6000; i++) {
    attempts++;
    // u in the final 30% region selects the slip branch (collapseProb = 0.3).
    const r1 = 0.69 + rng() * 0.30;
    let r2 = rng();
    const rngSeq = (() => { let k = 0; return () => (k++ === 0 ? r1 : r2); })();
    const p = humanPickMove({
      boardBefore: slipUsers, side: 'w', candidates: slipCandidates, elo: 600,
      rng: rngSeq, complexity: 0.5, moveNumber: 10, collapseProb: 0.3,
    });
    if (!p) continue;
    if (p.kind === 'slip') {
      slipsSeen++;
      if (!p.collapsed || p.lossCp !== null) illegal++;
      if (!legalMoves(slipUsers, 'w').includes(p.uci)) illegal++;
      if (slipCandidates.some(c => c.uci === p.uci)) collided++;
      if (p.uci[0] === 'e' && p.uci[1] === '1') kingStroll++;
      if (p.uci[0] === 'a' && p.uci[1] === '1' || p.uci[0] === 'h' && p.uci[1] === '1') earlyRook++;
    }
  }
  console.log('start position slips: ' + slipsSeen + '/' + attempts +
    '  illegal ' + illegal + '  kingStrolls ' + kingStroll + '  earlyRooks ' + earlyRook);
  check('slip audit: slips occur, are legal, off-candidate, never king/rook shuffles',
    slipsSeen > 200 && illegal === 0 && collided === 0 && kingStroll === 0 && earlyRook === 0,
    [slipsSeen, illegal, collided, kingStroll, earlyRook].join('/'));
}
{
  const castleBoard = parseBoard('4k3/8/8/8/8/8/8/R3K2R');
  const castleCands = [
    { uci: 'e1g1', scoreWhite: { cp: 0.4 } },
    { uci: 'e1c1', scoreWhite: { cp: 0.35 } },
  ];
  const slips = humanSlipMoves(castleBoard, 'w', { elo: 1400, moveNumber: 12 });
  const hasO_O = slips.some(s => s.uci === 'e1g1' || s.uci === 'e1c1');
  check('slip audit: castling is offered as a plausible natural slip', hasO_O, JSON.stringify(slips));
}

// Real-slip severity/plausibility summary using humanSlipMoves on a spread of
// positions where natural off-candidate moves exist.
console.log('\nSlip pool shape:');
const slipAuditPositions = [
  parseBoard('4k3/8/8/8/8/8/8/R3K2R'),
  parseBoard('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R'),
  parseBoard('4k3/8/8/3p4/8/2N5/8/4K3'),
  parseBoard('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R'),
];
{
  let total = 0, kingNonCastle = 0, earlyRookQuiet = 0, castling = 0;
  for (let i = 0; i < slipAuditPositions.length; i++) {
    const b = slipAuditPositions[i];
    const side = i % 2 === 0 ? 'w' : 'b';
    const list = humanSlipMoves(b, side, { elo: 1000, moveNumber: 10 });
    const legal = new Set(legalMoves(b, side));
    for (const s of list) {
      total++;
      if (!legal.has(s.uci)) kingNonCastle++; // illegal entries would be bugs
      const F = s.uci.slice(0, 2), T = s.uci.slice(2, 4);
      // crude type lookup on the board
      let t = '';
      for (let r = 0; r < 8 && !t; r++) for (let f = 0; f < 8; f++) {
        const sq = 'abcdefgh'[f] + (8 - r);
        if (sq === F) { t = (b[r][f] || '').toLowerCase(); break; }
      }
      if (t === 'k' && Math.abs('abcdefgh'.indexOf(T[0]) - 'abcdefgh'.indexOf(F[0])) !== 2)
        kingNonCastle++;
      if (t === 'k' && Math.abs('abcdefgh'.indexOf(T[0]) - 'abcdefgh'.indexOf(F[0])) === 2)
        castling++;
      if (t === 'r' && F[1] === '1' && T[1] === '2') earlyRookQuiet++;
    }
  }
  console.log('positions: ' + slipAuditPositions.length + '  slip moves: ' + total +
    '  castling slips: ' + castling + '  illegal/king-strolls: ' + kingNonCastle +
    '  early rook lifts: ' + earlyRookQuiet);
  check('slip audit: no illegal moves or king strolls in the slip pools',
    total > 0 && kingNonCastle === 0);
  check('slip audit: castling appears in the slip pools when legal',
    castling >= 2, 'castling=' + castling);
}

// --- Opening variety: the same Elo must not play the same first move ---
console.log('\nOpening variety @1400 (4000 first moves):');
const openingCands = [
  { uci: 'e2e4', scoreWhite: { cp: 0.20 } },
  { uci: 'd2d4', scoreWhite: { cp: 0.19 } },
  { uci: 'c2c4', scoreWhite: { cp: 0.16 } },
  { uci: 'g1f3', scoreWhite: { cp: 0.15 } },
  { uci: 'a2a3', scoreWhite: { cp: -0.05 } },
  { uci: 'b2b3', scoreWhite: { cp: -0.10 } },
];
const bookW = humanBookWeights([]);
const openCounts = {};
{
  const rng = mulberry32(31337);
  for (let i = 0; i < 4000; i++) {
    const p = humanPickMove({
      boardBefore: start, side: 'w', candidates: openingCands, elo: 1400,
      rng, complexity: 0.5, moveNumber: 1, bookWeights: bookW,
      bookMoves: Object.keys(bookW),
    });
    if (p) openCounts[p.uci] = (openCounts[p.uci] || 0) + 1;
  }
}
console.log(Object.keys(openCounts).sort((a, b) => openCounts[b] - openCounts[a])
  .map(u => u + ' ' + (openCounts[u] / 40).toFixed(1) + '%').join('  '));
const mainOpens = ['e2e4', 'd2d4', 'c2c4', 'g1f3'].filter(u => (openCounts[u] || 0) > 40);
check('opening: at least 3 different mainline first moves appear', mainOpens.length >= 3, JSON.stringify(openCounts));
check('opening: 1.e4 is the most common first move',
  openCounts.e2e4 === Math.max(...Object.values(openCounts)), JSON.stringify(openCounts));
check('opening: off-book first moves stay rare (<15%)',
  ((openCounts.a2a3 || 0) + (openCounts.b2b3 || 0)) / 4000 < 0.15, JSON.stringify(openCounts));

function firstMoveDist(elo, seed) {
  const rng = mulberry32(seed);
  const counts = {};
  for (let i = 0; i < 4000; i++) {
    const p = humanPickMove({
      boardBefore: start, side: 'w', candidates: openingCands, elo,
      rng, complexity: 0.5, moveNumber: 1, bookWeights: bookW,
      bookMoves: Object.keys(bookW),
    });
    if (p) counts[p.uci] = (counts[p.uci] || 0) + 1;
  }
  return counts;
}
const open600 = firstMoveDist(600, 4242);
const open2200 = firstMoveDist(2200, 4243);
const offBook = (c) => ((c.a2a3 || 0) + (c.b2b3 || 0)) / 4000;
const share = (c, u) => (c[u] || 0) / 4000;
console.log('first-move share @600 e4 ' + (share(open600, 'e2e4') * 100).toFixed(1) +
  '%, off-book ' + (offBook(open600) * 100).toFixed(1) +
  '% | @2200 e4 ' + (share(open2200, 'e2e4') * 100).toFixed(1) +
  '%, off-book ' + (offBook(open2200) * 100).toFixed(1) + '%');
check('opening: stronger players follow their repertoire more (off-book rarer)',
  offBook(open600) > offBook(open2200) + 0.03,
  (offBook(open600) * 100).toFixed(1) + '% vs ' + (offBook(open2200) * 100).toFixed(1) + '%');

// --- Named opening repertoire: King's Gambit, Alien Gambit, Queen's Gambit,
// English (1.c4) actually appear in Human Mode games. Opponent moves follow
// the line and our engine candidate list deliberately OMITS the repertoire
// move, so this only passes through the book-selection path.
function simulateRepertoire(ourMoves, oppMoves, games, seed) {
  const rng = mulberry32(seed);
  let reached = 0;
  for (let g = 0; g < games; g++) {
    let board = start, history = [], ok = true;
    for (let i = 0; i < ourMoves.length; i++) {
      const expected = ourMoves[i];
      const legal = legalMoves(board, 'w');
      const nonBook = legal.filter(u => u !== expected).slice(0, 3);
      const candidates = nonBook.map((u, j) => ({ uci: u, scoreWhite: { cp: 0.2 - j * 0.05 } }));
      const bookW = humanBookWeights(history);
      const pick = humanPickMove({
        boardBefore: board, side: 'w', candidates, elo: 1400, rng, complexity: 0.5,
        moveNumber: Math.floor(history.length / 2) + 1,
        bookWeights: bookW, bookMoves: bookW ? Object.keys(bookW) : null,
        history, collapseProb: 0,
      });
      if (!pick || pick.uci !== expected) { ok = false; break; }
      board = applyUci(board, expected);
      history.push(expected);
      if (i < oppMoves.length) {
        board = applyUci(board, oppMoves[i]);
        history.push(oppMoves[i]);
      }
    }
    if (ok) reached++;
  }
  return reached;
}
const repGames = 3000;
const repEnglish = simulateRepertoire(['c2c4'], [], repGames, 9001);
const repQueens = simulateRepertoire(['d2d4', 'c2c4'], ['d7d5'], repGames, 9002);
const repKings = simulateRepertoire(['e2e4', 'f2f4'], ['e7e5'], repGames, 9003);
const repAlien = simulateRepertoire(
  ['e2e4', 'd2d4', 'b1c3', 'c3e4', 'e4g5', 'g5f7'],
  ['c7c6', 'd7d5', 'd5e4', 'g8f6', 'h7h6'], repGames, 9004);
console.log('Repertoire entries @1400 (out of ' + repGames + ' cooperative games): ' +
  'English 1.c4 ' + repEnglish + ' | Queen\'s Gambit ' + repQueens +
  ' | King\'s Gambit ' + repKings + ' | Alien Gambit ' + repAlien);
check('repertoire: English 1.c4 appears in Human Mode games', repEnglish >= 20, repEnglish + '/' + repGames);
check('repertoire: Queen\'s Gambit (d4 + c4) appears', repQueens >= 15, repQueens + '/' + repGames);
check('repertoire: King\'s Gambit (e4 + f4) appears', repKings >= 10, repKings + '/' + repGames);
check('repertoire: Alien Gambit (Caro-Kann 6.Nxf7 line) appears', repAlien >= 3, repAlien + '/' + repGames);

// --- v5 opening mix: empirical human repertoire by Elo ---
// Realistic top-engine opening candidates (scores near equal) + per-game
// personality + Elo-aware book weights, exactly as the runtime calls it.
const realisticOpenCands = [
  ['e2e4', 0.20], ['d2d4', 0.18], ['g1f3', 0.15], ['c2c4', 0.13], ['g2g3', 0.05],
  ['e2e3', 0.04], ['b2b3', 0.00], ['d2d3', -0.05], ['f2f4', -0.08], ['b1c3', -0.10],
].map(([uci, cp]) => ({ uci, scoreWhite: { cp } }));
function simulateFirstMoves(elo, seed, games) {
  const rng = mulberry32(seed);
  const counts = {};
  for (let i = 0; i < games; i++) {
    const style = humanNewStyle(rng);
    const bw = humanBookWeights([], elo, style);
    const p = humanPickMove({
      boardBefore: start, side: 'w', candidates: realisticOpenCands, elo, rng,
      complexity: 0.5, moveNumber: 1, bookWeights: bw, bookMoves: Object.keys(bw), style,
    });
    if (p) counts[p.uci] = (counts[p.uci] || 0) + 1;
  }
  const share = (u) => (counts[u] || 0) / games;
  return { counts, share };
}
const fm600 = simulateFirstMoves(600, 5001, 4000);
const fm1400 = simulateFirstMoves(1400, 5002, 4000);
const fm2200 = simulateFirstMoves(2200, 5003, 4000);
const fmPct = (r) => ['e2e4', 'd2d4', 'g1f3', 'c2c4', 'e2e3', 'g2g3']
  .map(u => u.slice(0, 2) + u.slice(2, 4) + ' ' + (r.share(u) * 100).toFixed(1) + '%').join(' | ');
console.log('\nHuman opening mix with engine candidates:');
console.log('  600 : ' + fmPct(fm600));
console.log('  1400: ' + fmPct(fm1400));
console.log('  2200: ' + fmPct(fm2200));
check('openings: 1.e4 is a clear majority at every Elo (52-70%)',
  [fm600, fm1400, fm2200].every(r => r.share('e2e4') > 0.50 && r.share('e2e4') < 0.72),
  [fm600, fm1400, fm2200].map(r => (r.share('e2e4') * 100).toFixed(1)).join('/'));
check('openings: 1.d4 is the clear #2 (15-35%) at every Elo',
  [fm600, fm1400, fm2200].every(r => r.share('d2d4') > 0.15 && r.share('d2d4') < 0.35),
  [fm600, fm1400, fm2200].map(r => (r.share('d2d4') * 100).toFixed(1)).join('/'));
check('openings: 1.c4 + 1.Nf3 stay minority moves and grow with Elo',
  fm600.share('c2c4') + fm600.share('g1f3') < 0.08 &&
  fm2200.share('c2c4') + fm2200.share('g1f3') > (fm600.share('c2c4') + fm600.share('g1f3')) * 1.5 &&
  fm2200.share('c2c4') > 0.025 && fm2200.share('g1f3') > 0.035,
  (fm600.share('c2c4') + fm600.share('g1f3')).toFixed(3) + ' -> ' +
  (fm2200.share('c2c4') + fm2200.share('g1f3')).toFixed(3));
check('openings: 1.e4 share falls from low Elo to 2200',
  fm2200.share('e2e4') < fm600.share('e2e4') - 0.02,
  (fm600.share('e2e4') * 100).toFixed(1) + '% -> ' + (fm2200.share('e2e4') * 100).toFixed(1) + '%');
check('openings: low-Elo side moves (1.e3/1.g3) are more common than at 2200',
  fm600.share('e2e3') > fm2200.share('e2e3') && fm600.share('g2g3') > fm2200.share('g2g3'),
  [fm600.share('e2e3'), fm2200.share('e2e3')].map(v => (v * 100).toFixed(1)).join(' vs '));

// --- v5 plan / flow: a human sticks to a plan and reacts to threats ---
console.log('\nPlan / flow decisions (same evaluation, 2000 picks):');
const queenHangBoard = parseBoard('4k3/8/8/4p3/3Q4/8/8/4K3');
const defendPlan = humanPlanUpdate(null, queenHangBoard, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0 });
{
  const rng = mulberry32(6101);
  let saved = 0, ignored = 0;
  for (let i = 0; i < 4000; i++) {
    const p = humanPickMove({
      boardBefore: queenHangBoard, side: 'w',
      candidates: [
        { uci: 'd4d2', scoreWhite: { cp: 0.20 } },
        { uci: 'e1f1', scoreWhite: { cp: 0.20 } },
      ],
      elo: 1400, rng, complexity: 0.4, moveNumber: 20, phase: 'middlegame',
      materialDiff: 0, plan: defendPlan, collapseProb: 0,
    });
    if (!p) continue;
    if (p.uci === 'd4d2') saved++; else if (p.uci === 'e1f1') ignored++;
  }
  console.log('  hanging queen: saved ' + saved + ' vs ignored ' + ignored);
  check('plan: when the queen is hanging, the human saves it far more often than not',
    saved > ignored * 2 && saved + ignored === 4000, saved + ' vs ' + ignored);
  check('plan: picked move carries the active human plan object',
    humanPickMove({
      boardBefore: queenHangBoard, side: 'w',
      candidates: [{ uci: 'd4d2', scoreWhite: { cp: 0.2 } }],
      elo: 1400, rng: mulberry32(1), complexity: 0.4, moveNumber: 20,
      phase: 'middlegame', materialDiff: 0, plan: defendPlan, collapseProb: 0,
    }).plan.kind === 'defend');
}

// --- v5 context errors (statistical) ---
console.log('\nContext error rates @1400 (4000 decisions each):');
function ctxErr(opts, seed) {
  const rng = mulberry32(seed);
  let err = 0;
  for (let i = 0; i < 4000; i++) {
    const p = humanPickMove(Object.assign({
      boardBefore: start, side: 'w', candidates, elo: 1400, rng, complexity: 0.5,
    }, opts));
    if (!p) continue;
    const loss = p.kind === 'slip' ? SLIP_CPL : (p.lossCp || 0);
    if (loss > 60) err++;
  }
  return err / 4000;
}
const ctxCalm = ctxErr({ timePressure: 0 }, 7101);
const ctxPressure = ctxErr({ timePressure: 1 }, 7102);
const ctxOpen = ctxErr({ phase: 'opening', moveNumber: 5 }, 7103);
const ctxEnd = ctxErr({ phase: 'endgame', moveNumber: 35 }, 7104);
console.log('  calm ' + (ctxCalm * 100).toFixed(1) + '% | time trouble ' + (ctxPressure * 100).toFixed(1) +
  '% | opening ' + (ctxOpen * 100).toFixed(1) + '% | endgame ' + (ctxEnd * 100).toFixed(1) + '%');
check('context: time trouble raises the error rate substantially',
  ctxPressure > ctxCalm * 1.35, (ctxCalm * 100).toFixed(1) + '% -> ' + (ctxPressure * 100).toFixed(1) + '%');
check('context: opening play is cleaner than endgame play at the same Elo',
  ctxOpen < ctxEnd * 0.75,
  (ctxOpen * 100).toFixed(1) + '% vs ' + (ctxEnd * 100).toFixed(1) + '%');

// --- Tilt: errors cluster after a blunder instead of being uniform ---
console.log('\nTilt clustering @1400 (same candidates, calm vs tilted):');
function errorRate(tilt, seed) {
  const rng = mulberry32(seed);
  let err = 0;
  for (let i = 0; i < 5000; i++) {
    const p = humanPickMove({
      boardBefore: start, side: 'w', candidates, elo: 1400,
      rng, complexity: 0.6, tilt,
    });
    if (p && (p.collapsed || (p.lossCp || 0) > 60)) err++;
  }
  return err / 5000;
}
const errCalm = errorRate(0, 2024);
const errTilted = errorRate(0.9, 2025);
console.log('calm ' + (errCalm * 100).toFixed(1) + '%  tilted ' + (errTilted * 100).toFixed(1) + '%');
check('tilt: a tilted human makes meaningfully more errors',
  errTilted > errCalm * 1.5,
  (errCalm * 100).toFixed(1) + '% vs ' + (errTilted * 100).toFixed(1) + '%');

// --- Think-time behaviour: variable, never instant, longer when complex ---
console.log('\nThink-time distribution (game mode, sampled complexity/move types):');
const thinkStats = {};
for (const elo of BANDS) {
  const rng = mulberry32(elo * 104729);
  const delays = [];
  for (let i = 0; i < 4000; i++) {
    const r = rng();
    delays.push(humanThinkDelayMs({
      elo, mode: 'game', complexity: rng(),
      isCapture: r < 0.25, isCheck: r >= 0.25 && r < 0.35, isRecapture: r >= 0.35 && r < 0.45,
      rng,
    }));
  }
  delays.sort((a, b) => a - b);
  const mean = delays.reduce((s, d) => s + d, 0) / delays.length;
  const sd = Math.sqrt(delays.reduce((s, d) => s + (d - mean) * (d - mean), 0) / delays.length);
  thinkStats[elo] = { mean, sd, min: delays[0], median: delays[delays.length >> 1], p95: delays[Math.floor(delays.length * 0.95)] };
  const t = thinkStats[elo];
  console.log(elo + ': mean ' + Math.round(t.mean) + 'ms  sd ' + Math.round(t.sd) +
    '  min ' + t.min + 'ms  median ' + t.median + 'ms  p95 ' + t.p95 + 'ms');
}
for (const elo of BANDS) {
  const t = thinkStats[elo];
  check('think elo ' + elo + ': never instant (min >= 160ms)', t.min >= 160, t.min + 'ms');
  check('think elo ' + elo + ': real variance (sd > 150ms)', t.sd > 150, Math.round(t.sd) + 'ms');
  check('think elo ' + elo + ': occasional long thinks (p95 > 1.5x median)', t.p95 > t.median * 1.5,
    t.p95 + ' vs ' + t.median);
}
check('think: mean rises with Elo (600 < 2200)', thinkStats[2200].mean > thinkStats[600].mean,
  Math.round(thinkStats[600].mean) + ' vs ' + Math.round(thinkStats[2200].mean));

// Think-time shape: humans move fast on book/reflex moves, tank on critical
// positions, blitz their blunders, and a faster personality moves faster.
const half = () => 0.5;
const thinkBase = (extra) => humanThinkDelayMs(Object.assign({
  elo: 1400, mode: 'game', complexity: 0.5, rng: half,
}, extra));
const tBook = thinkBase({ isBook: true });
const tQuiet = thinkBase({});
const tCapture = thinkBase({ isCapture: true });
const tCritical = thinkBase({ isCritical: true });
const tBlunder = thinkBase({ isBlunder: true });
const tFirst = thinkBase({ isFirstMove: true });
const tFastGuy = thinkBase({ style: { speed: 0.78, patience: 1 } });
const tSlowGuy = thinkBase({ style: { speed: 1.4, patience: 1 } });
console.log('Think shape @1400 (ms): book ' + tBook + ' | quiet ' + tQuiet +
  ' | capture ' + tCapture + ' | critical ' + tCritical +
  ' | blunder ' + tBlunder + ' | first ' + tFirst +
  ' | fast guy ' + tFastGuy + ' | slow guy ' + tSlowGuy);
check('think shape: book move is much faster than a quiet move', tBook < tQuiet * 0.7, tBook + ' vs ' + tQuiet);
check('think shape: capture/check is faster than quiet', tCapture < tQuiet, tCapture + ' vs ' + tQuiet);
check('think shape: critical position gets a longer think', tCritical > tQuiet * 1.3, tCritical + ' vs ' + tQuiet);
check('think shape: blunders are banged out faster', tBlunder < tQuiet, tBlunder + ' vs ' + tQuiet);
check('think shape: first move of the game is not instant', tFirst > tQuiet * 1.05, tFirst + ' vs ' + tQuiet);
check('think shape: personality speed changes pace (fast < slow)',
  tFastGuy < tSlowGuy * 0.7, tFastGuy + ' vs ' + tSlowGuy);

// --- v5 timing by phase and rating: inverted U, more variability up the ladder ---
console.log('\nThink timing by phase and rating (5-minute clock, 4000 samples each):');
function thinkProfile(elo, phase, moveNumber, seed) {
  const rng = mulberry32(seed);
  const ds = [];
  for (let i = 0; i < 4000; i++) {
    const r = rng();
    ds.push(humanThinkDelayMs({
      elo, mode: 'game', complexity: rng(), phase, moveNumber,
      isCapture: r < 0.25, isCheck: r >= 0.25 && r < 0.35, isRecapture: r >= 0.35 && r < 0.45,
      myTimeMs: 300000, oppTimeMs: 300000, rng,
    }));
  }
  ds.sort((a, b) => a - b);
  const mean = ds.reduce((s, d) => s + d, 0) / ds.length;
  const sd = Math.sqrt(ds.reduce((s, d) => s + (d - mean) * (d - mean), 0) / ds.length);
  return { mean, sd, median: ds[ds.length >> 1], p95: ds[Math.floor(ds.length * 0.95)], cv: sd / mean };
}
const phaseTiming = {};
for (const elo of BANDS) {
  const op = thinkProfile(elo, 'opening', 4, elo * 17 + 1);
  const mid = thinkProfile(elo, 'middlegame', 16, elo * 17 + 2);
  const end = thinkProfile(elo, 'endgame', 36, elo * 17 + 3);
  phaseTiming[elo] = { op, mid, end };
  console.log('  ' + elo + ': opening ' + Math.round(op.mean) + 'ms | middlegame ' + Math.round(mid.mean) +
    'ms | endgame ' + Math.round(end.mean) + 'ms | mid CV ' + mid.cv.toFixed(2) +
    ' | p95/median ' + (mid.p95 / mid.median).toFixed(2));
}
for (const elo of BANDS) {
  const t = phaseTiming[elo];
  check('timing elo ' + elo + ': inverted-U phase (opening & endgame faster than middlegame)',
    t.op.mean < t.mid.mean && t.end.mean < t.mid.mean,
    Math.round(t.op.mean) + ' / ' + Math.round(t.mid.mean) + ' / ' + Math.round(t.end.mean));
}
check('timing: timing variability (CV) rises with Elo',
  phaseTiming[2200].mid.cv > phaseTiming[600].mid.cv * 1.2,
  phaseTiming[600].mid.cv.toFixed(2) + ' -> ' + phaseTiming[2200].mid.cv.toFixed(2));
check('timing: long-think tail (p95/median) is heavier at 2200 than 600',
  phaseTiming[2200].mid.p95 / phaseTiming[2200].mid.median >
  phaseTiming[600].mid.p95 / phaseTiming[600].mid.median,
  (phaseTiming[600].mid.p95 / phaseTiming[600].mid.median).toFixed(2) + ' vs ' +
  (phaseTiming[2200].mid.p95 / phaseTiming[2200].mid.median).toFixed(2));
check('timing: high Elo spends proportionally less time in the opening vs middlegame',
  phaseTiming[2200].op.mean / phaseTiming[2200].mid.mean <
  phaseTiming[600].op.mean / phaseTiming[600].mid.mean * 0.9,
  (phaseTiming[600].op.mean / phaseTiming[600].mid.mean).toFixed(2) + ' vs ' +
  (phaseTiming[2200].op.mean / phaseTiming[2200].mid.mean).toFixed(2));

// AR(1): consecutive own think times correlate (quick/slow streaks).
function thinkAutocorr(elo) {
  const rng = mulberry32(elo + 880);
  let prev = 0; const xs = [], ys = [];
  for (let i = 0; i < 4000; i++) {
    const d = humanThinkDelayMs({
      elo, mode: 'game', complexity: rng(), phase: 'middlegame',
      myTimeMs: 300000, oppTimeMs: 300000, prevThinkMs: prev, rng,
    });
    if (prev > 0) { xs.push(Math.log(prev)); ys.push(Math.log(d)); }
    prev = d;
  }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2;
  }
  return num / Math.sqrt(dx * dy);
}
const ac600 = thinkAutocorr(600), ac1400 = thinkAutocorr(1400), ac2200 = thinkAutocorr(2200);
console.log('AR(1) log-think lag correlation: 600 ' + ac600.toFixed(2) + ' | 1400 ' + ac1400.toFixed(2) +
  ' | 2200 ' + ac2200.toFixed(2));
check('timing: think times are autocorrelated (AR(1) lag corr 0.15..0.75)',
  [ac600, ac1400, ac2200].every(v => v > 0.15 && v < 0.75),
  [ac600, ac1400, ac2200].map(v => v.toFixed(2)).join(' / '));

// Clock-aware think times: paired samples (same seed per scenario) at 1400 Elo.
function sampleDelayMean(myMs, oppMs, oppPaceMs) {
  const rng = mulberry32(555);
  let sum = 0, min = Infinity, max = 0;
  const n = 4000;
  for (let i = 0; i < n; i++) {
    const d = humanThinkDelayMs({
      elo: 1400, mode: 'game', complexity: rng(), isCapture: rng() < 0.25,
      myTimeMs: myMs, oppTimeMs: oppMs, oppPaceMs, rng,
    });
    sum += d; if (d < min) min = d; if (d > max) max = d;
  }
  return { mean: sum / n, min, max };
}
const delayAhead = sampleDelayMean(600000, 60000);
const delayEqual = sampleDelayMean(300000, 300000);
const delayBehind = sampleDelayMean(60000, 300000);
const delayScramble = sampleDelayMean(12000, 300000);
console.log('Clock scenarios @1400 (mean think): ahead ' + Math.round(delayAhead.mean) +
  'ms | equal ' + Math.round(delayEqual.mean) + 'ms | behind ' + Math.round(delayBehind.mean) +
  'ms | scramble ' + Math.round(delayScramble.mean) + 'ms (min ' + delayScramble.min + 'ms)');
check('clock: behind on time thinks much faster than equal clocks', delayBehind.mean < delayEqual.mean * 0.75,
  Math.round(delayBehind.mean) + ' vs ' + Math.round(delayEqual.mean));
check('clock: scramble (<15s) is fastest of all', delayScramble.mean < delayBehind.mean,
  Math.round(delayScramble.mean) + ' vs ' + Math.round(delayBehind.mean));
check('clock: ahead on time thinks longer than equal clocks', delayAhead.mean > delayEqual.mean,
  Math.round(delayAhead.mean) + ' vs ' + Math.round(delayEqual.mean));
check('clock: scramble minimum still >= 80ms (hurried, not instant)', delayScramble.min >= 80, delayScramble.min + 'ms');

// 1-minute (bullet) matches: a 1:00 / 0:59 clock must already be quick, not
// wait for a "low time" tier, and a slow opponent or time surplus must not
// drag our think time back up to multi-second tanks.
const delayOneMin = sampleDelayMean(60000, 60000);
const delayOneMinPaced = sampleDelayMean(60000, 60000, 900);
const delayOneMinSlowOpp = sampleDelayMean(55000, 55000, 4000);
const delayFiveMinSlowOpp = sampleDelayMean(300000, 300000, 4000);
console.log('Bullet @1400 (mean think): 1:00/1:00 ' + Math.round(delayOneMin.mean) +
  'ms (max ' + delayOneMin.max + 'ms) | 1m vs 0.9s pace ' + Math.round(delayOneMinPaced.mean) +
  'ms | 1m vs 4s pace ' + Math.round(delayOneMinSlowOpp.mean) +
  'ms | 5m vs 4s pace ' + Math.round(delayFiveMinSlowOpp.mean) + 'ms');
check('bullet: 1-minute equal clock thinks clearly faster than 5-minute equal clock',
  delayOneMin.mean < delayEqual.mean * 0.6,
  Math.round(delayOneMin.mean) + ' vs ' + Math.round(delayEqual.mean));
check('bullet: 1-minute clock never burns >8% of remaining time on one think',
  delayOneMin.max <= 4800, delayOneMin.max + 'ms');
check('bullet: still never instant on a 1-minute clock', delayOneMin.min >= 160, delayOneMin.min + 'ms');
check('bullet: slow opponent cannot drag our 1-minute think time up',
  delayOneMinSlowOpp.mean < delayOneMinPaced.mean * 1.6,
  Math.round(delayOneMinSlowOpp.mean) + ' vs ' + Math.round(delayOneMinPaced.mean));
check('bullet: pace matching still stretches us at a normal 5-minute clock',
  delayFiveMinSlowOpp.mean > delayOneMinSlowOpp.mean * 1.8,
  Math.round(delayFiveMinSlowOpp.mean) + ' vs ' + Math.round(delayOneMinSlowOpp.mean));

// Pace matching: our think time should track the opponent's average pace.
const paceFast = sampleDelayMean(300000, 300000, 700);
const paceSlow = sampleDelayMean(300000, 300000, 4000);
const paceAhead = sampleDelayMean(600000, 300000, 2000);
const paceEven = sampleDelayMean(300000, 300000, 2000);
console.log('Pace scenarios @1400 (mean think): opp~0.7s ' + Math.round(paceFast.mean) +
  'ms | opp~4s ' + Math.round(paceSlow.mean) + 'ms | banked time (600s vs 300s, pace 2s) ' +
  Math.round(paceAhead.mean) + 'ms vs even ' + Math.round(paceEven.mean) + 'ms');
check('pace: slow opponent => we think much longer', paceSlow.mean > paceFast.mean * 1.4,
  Math.round(paceFast.mean) + ' vs ' + Math.round(paceSlow.mean));
check('pace: banked clock time gets spent (ahead thinks longer)', paceAhead.mean > paceEven.mean,
  Math.round(paceAhead.mean) + ' vs ' + Math.round(paceEven.mean));

// --- Match outcomes: results must vary and follow Elo expectancy ---
// Simplified simulation (labelled as such): each ply, the side to move loses
// centipawns sampled from its band's pick distribution; the eval walks from 0
// and the final sign (with a ±60cp draw band) decides the game. This checks
// the *shape* of Human Mode results: not the same every game, ~50% vs equals,
// and tracking the Elo expected-score curve against stronger/weaker foes.
function simulateMatch(eloUs, eloOpp, games, seed) {
  const rng = mulberry32(seed);
  let wins = 0, draws = 0, losses = 0;
  for (let g = 0; g < games; g++) {
    let evalCp = 0; // from OUR perspective
    for (let ply = 0; ply < 64; ply++) {
      const ours = ply % 2 === 0;
      const pick = humanPickMove({
        boardBefore: start, side: 'w', candidates,
        elo: ours ? eloUs : eloOpp, rng, complexity: rng(),
      });
      const loss = pick && pick.kind === 'slip' ? SLIP_CPL : ((pick && pick.lossCp) || 0);
      evalCp += ours ? -loss : loss;
      evalCp += (rng() + rng() - 1) * 24;
      evalCp = Math.max(-1200, Math.min(1200, evalCp));
    }
    if (evalCp > 60) wins++; else if (evalCp < -60) losses++; else draws++;
  }
  return { wins, draws, losses, score: (wins + draws * 0.5) / games };
}
console.log('\nSimulated matches (stylised eval-walk model, 1000 games each):');
const equalMatch = simulateMatch(1200, 1200, 1000, 424242);
const weakerMatch = simulateMatch(1200, 1600, 1000, 777);
const strongerMatch = simulateMatch(1600, 1200, 1000, 888);
for (const [label, eUs, eOpp, mm] of [['1200 vs 1200', 1200, 1200, equalMatch], ['1200 vs 1600', 1200, 1600, weakerMatch], ['1600 vs 1200', 1600, 1200, strongerMatch]]) {
  console.log(label + ': W ' + mm.wins + ' D ' + mm.draws + ' L ' + mm.losses +
    '  score ' + mm.score.toFixed(3) + '  (Elo expectancy ' +
    humanExpectedScore(eUs, eOpp).toFixed(3) + ')');
}
check('equal match: results vary (wins and losses both occur)',
  equalMatch.wins > 40 && equalMatch.losses > 40, JSON.stringify(equalMatch));
check('equal match: score near 0.5', equalMatch.score > 0.42 && equalMatch.score < 0.58, equalMatch.score.toFixed(3));
// The stylised eval-walk overstates the underdog's score against the sharp
// Elo curve (real games convert small edges and punish blunders far better
// than a 64-ply random walk with independent losses, so the toy model lands
// around 0.28 / 0.73 instead of 0.09 / 0.91). Bounds cover that documented
// distortion; the directional checks are the strict ones.
check('vs +400 Elo: underdog scores far below even (toy model ~0.28, true 0.09)',
  weakerMatch.score > 0.15 && weakerMatch.score < 0.40, weakerMatch.score.toFixed(3));
check('vs +400 Elo: clearly worse than equal match', weakerMatch.score < equalMatch.score - 0.1,
  weakerMatch.score.toFixed(3) + ' vs ' + equalMatch.score.toFixed(3));
check('vs -400 Elo: favourite scores far above even (toy model ~0.73, true 0.91)',
  strongerMatch.score > 0.60 && strongerMatch.score < 0.85, strongerMatch.score.toFixed(3));
check('vs -400 Elo: clearly better than equal match', strongerMatch.score > equalMatch.score + 0.1,
  strongerMatch.score.toFixed(3) + ' vs ' + equalMatch.score.toFixed(3));

console.log(failures ? `\n${failures} FAILURE(S)` : '\nHUMAN MODE ACCEPTANCE PASSED');
process.exit(failures ? 1 : 0);
