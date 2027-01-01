// Human Mode Behavioral Clone acceptance harness.
//
// The 36-band Behavioral Clone is trained from real Chess.com games
// (38,435 sample moves + 57,861 band-filtered doc720 moves graded with
// Stockfish 19 MultiPV-10, 106,978-game timing pool and observed opening
// tries). This harness checks:
//   - the 36 x 34 calibrated band table, interpolation, aliases and clamping;
//   - observed opening tries, first-move shares, trie-first book weights,
//     legacy fallback bounds (<=2600) and the book path inside humanPickMove;
//   - expected-points (EP) bucket picker semantics: clean rank buckets 1 /
//     2-3 / 4-5 / 6-10, mistake (0.06..0.20 EP loss), blunder (>0.20),
//     off-list natural slips, implausible-error filter, unavailable-pool
//     folding and context multipliers (phase, complexity, pressure, tilt,
//     style.errorBias, 0.92 cap);
//   - simulated class/bucket/slip-share rates matching each band's table;
//   - natural slip generator plausibility (legal, off-candidate, no king
//     strolls, no early quiet rook shuffles, castling reachable);
//   - timing from the calibrated pool (base/sigma, quickRate, phase inverted
//     U, AR(1) lagRho, clock/pace/bullet behaviour);
//   - plans, tilt form updates, auto resign/draw decisions and stylised
//     match outcomes.
//
// Run: npm run test:human
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'chess-pure.js'), 'utf8');
const m = src.match(/\/\/ ==== PURE-CHESS-START ====([\s\S]*?)\/\/ ==== PURE-CHESS-END ====/);
if (!m) { console.error('FAIL: pure-chess block markers not found'); process.exit(1); }
const api = new Function(m[1] + '\nreturn {' + [
  'parseBoard', 'applyUci', 'legalMoves', 'expectedPoints', 'scoreForColor',
  'boardNonPawnMaterial', 'isInCheck', 'humanBandParams', 'humanProfileSummary',
  'humanBookDepthPlies', 'humanBookTrust', 'humanFirstMoveShares',
  'humanPrimaryFirstFromSeed', 'humanBookWeights', 'humanNewStyle',
  'humanMovePrior', 'humanPlanUpdate', 'humanPhaseOf', 'humanThreatInfo',
  'humanFormUpdate', 'humanSlipMoves', 'humanPickMove', 'humanThinkDelayMs',
  'humanExpectedScore', 'humanResignDrawDecision', 'HUMAN_BAND_TABLE',
  'HUMAN_BAND_OPENINGS', 'humanRepertoirePlan', 'humanRepertoirePriority',
  'humanRepertoireMoves', 'humanRepertoireChance', 'humanPremoveChance',
  'humanPickPremove', 'findDoublePly', 'detectDoublePly', 'HUMAN_REPERTOIRE_LINES',
  'boardToFenPart', 'diffBoards', 'countChanged', 'OPENING_BOOK_LINES',
  'isPremoveVisualBoard', 'classifyBoardTransition',
].join(',') + '};')();
const {
  parseBoard, applyUci, legalMoves, expectedPoints, scoreForColor,
  boardNonPawnMaterial, isInCheck, humanBandParams, humanProfileSummary,
  humanBookDepthPlies, humanBookTrust, humanFirstMoveShares,
  humanPrimaryFirstFromSeed, humanBookWeights, humanNewStyle, humanMovePrior,
  humanPlanUpdate, humanPhaseOf, humanThreatInfo, humanFormUpdate,
  humanSlipMoves, humanPickMove, humanThinkDelayMs, humanExpectedScore,
  humanResignDrawDecision, HUMAN_BAND_TABLE, HUMAN_BAND_OPENINGS,
  humanRepertoirePlan, humanRepertoirePriority, humanRepertoireMoves,
  humanRepertoireChance, humanPremoveChance, humanPickPremove, findDoublePly,
  detectDoublePly, HUMAN_REPERTOIRE_LINES, boardToFenPart, diffBoards,
  countChanged, OPENING_BOOK_LINES, isPremoveVisualBoard, classifyBoardTransition,
} = api;

let passes = 0, failures = 0;
function check(name, cond, extra) {
  if (cond) { passes++; console.log('PASS  ' + name + (extra != null && extra !== '' ? '  -> ' + extra : '')); }
  else { failures++; console.log('FAIL  ' + name + (extra != null && extra !== '' ? '  -> ' + extra : '')); }
}
const near = (a, b, tol) => Math.abs(a - b) <= (tol == null ? 1e-9 : tol);
const BANDS36 = Array.from({ length: 36 }, (_, i) => 100 + 100 * i);
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seqRng(vals) {
  let i = 0;
  return () => vals[Math.min(i++, vals.length - 1)];
}
function fixedRng(v) { return () => v; }
const start = parseBoard('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');

// --- 36-band calibrated table (34 columns per band) ------------------------
console.log('\nBand table and parameters:');
check('band table: 36 rows x 34 columns for 100..3600',
  HUMAN_BAND_TABLE.length === 36 && HUMAN_BAND_TABLE.length === BANDS36.length &&
  HUMAN_BAND_TABLE.every((r, i) => Array.isArray(r) && r.length === 34 && r[0] === BANDS36[i]));
const finiteAll = HUMAN_BAND_TABLE.every(r => r.every(v => typeof v === 'number' && isFinite(v)));
check('band table: all 36 x 34 cells are finite numbers', finiteAll);
const rowOk = HUMAN_BAND_TABLE.every(r => {
  const rankSum = r[1] + r[2] + r[3] + r[4];
  const in01 = [5, 6, 7, 8, 9].every(k => r[k] >= 0 && r[k] <= 1);
  const offSum = r[5] + r6(r) + r7(r);
  const topClean = 1 - r[8] - r[9] - offSum;
  return near(rankSum, 1, 5e-4) && in01 && topClean >= 0 && topClean <= 1 &&
    r[10] > 50 && r[11] > 150 && r[12] > 0.7 && r[12] < 1.7 &&
    r[13] > 0.7 && r[13] < 1.7 && r[14] > 0.9 && r[14] < 2.8 &&
    r[15] > 0.2 && r[15] < 2.2 && r[16] > 0.25 && r[16] < 2.0 &&
    r[17] >= 8 && r[17] <= 26 && Math.round(r[17]) === r[17] &&
    r[18] >= 0.4 && r[18] <= 0.9 && r[19] >= 0.02 && r[19] <= 0.6 &&
    r[20] >= 0.4 && r[20] <= 0.8 && r[21] >= 200 && r[21] <= 2000 &&
    r[22] >= 0.2 && r[22] <= 1.5 && r[23] >= 0.2 && r[23] <= 1.3 &&
    r[24] >= 0.1 && r[24] <= 1.0 && r[25] >= 0.1 && r[25] <= 0.7 &&
    r[26] >= 0.2 && r[26] <= 1 && r[27] >= 0.05 && r[27] <= 0.4 &&
    r[28] >= 0.6 && r[28] <= 0.8 && r[29] >= -16 && r[29] <= -7 &&
    r[30] >= 0.05 && r[30] <= 0.2 && r[31] >= 0.25 && r[31] <= 1.0 &&
    r[32] >= 35 && r[32] <= 70 && r[33] >= 0.02 && r[33] <= 0.1;
});
function r6(r) { return r[6]; }
function r7(r) { return r[7]; }
check('band table: every row has valid ranks, probabilities and parameter ranges', rowOk);
check('params: aliases and probability sums agree on every band', BANDS36.every(e => {
  const p = humanBandParams(e);
  return p.topProb === p.topCleanProb && p.mistakeProb === p.topMistakeProb &&
    p.blunderProb === p.topBlunderProb && p.errorProb === p.topMistakeProb + p.topBlunderProb &&
    p.collapseProb === p.slipProb &&
    p.temperatureCp === p.mistakeTempCp && p.errorTempCp === p.blunderTempCp &&
    near(p.slipProb, p.offCleanProb + p.offMistakeProb + p.offBlunderProb, 1e-12) &&
    near(p.topCleanProb + p.topMistakeProb + p.topBlunderProb + p.slipProb, 1, 1e-12) &&
    near(p.rankShares.reduce((a, b) => a + b, 0), 1, 1e-9) &&
    near(p.slipShares.reduce((a, b) => a + b, 0), 1, 1e-9) &&
    p.bookDepth === Math.round(p.bookDepth) && p.drawMoveMin === Math.round(p.drawMoveMin) &&
    p.elo === e;
}));
check('params: interpolation is linear between 100-Elo rows',
  (() => {
    const t = (1234 - 1200) / 100;
    const r11 = HUMAN_BAND_TABLE[11], r12 = HUMAN_BAND_TABLE[12];
    const p = humanBandParams(1234);
    const pt = (col) => r11[col] + (r12[col] - r11[col]) * t;
    const rawRanks = [1, 2, 3, 4].map(pt);
    const rs = rawRanks.reduce((a, b) => a + b, 0);
    const mid = humanBandParams(1250);
    return near(p.thinkBaseMs, pt(21), 1e-9) && near(p.captureBonus, pt(12), 1e-9) &&
      near(p.openingErrMul, pt(15), 1e-9) && near(p.sacAffinity, pt(14), 1e-9) &&
      near(p.slipProb, pt(5) + pt(6) + pt(7), 1e-9) &&
      p.rankShares.every((v, i) => near(v, rawRanks[i] / rs, 1e-9)) &&
      humanBookDepthPlies(1250) === Math.round((r11[17] + r12[17]) / 2) &&
      near(mid.openingErrMul, (r11[15] + r12[15]) / 2, 1e-9) &&
      near(mid.endgameErrMul, (r11[16] + r12[16]) / 2, 1e-9);
  })());
check('params: Elo clamps to 100..3600 (3700+ behaves as the 3600 band)',
  humanBandParams(50).elo === 100 && humanBandParams(100).elo === 100 &&
  humanBandParams(3700).elo === 3600 && humanBandParams(99999).elo === 3600 &&
  humanBandParams(-200).elo === 100 && humanBandParams(NaN).elo === 1200 &&
  humanBandParams(3630).elo === 3600 && humanBandParams(3649).elo === 3600);
const avgCol = (from, to, get) => {
  let s = 0, n = 0;
  for (let e = from; e <= to; e += 100) { s += get(humanBandParams(e)); n++; }
  return s / n;
};
const loC = avgCol(100, 600, p => p.topCleanProb), midC = avgCol(1400, 2200, p => p.topCleanProb), hiC = avgCol(3000, 3600, p => p.topCleanProb);
const loE = avgCol(100, 600, p => p.errorProb), midE = avgCol(1400, 2200, p => p.errorProb), hiE = avgCol(3000, 3600, p => p.errorProb);
const loS = avgCol(100, 600, p => p.slipProb), midS = avgCol(1400, 2200, p => p.slipProb), hiS = avgCol(3000, 3600, p => p.slipProb);
check('params: clean-play share rises low -> mid -> high Elo',
  loC < midC - 0.05 && midC < hiC - 0.05, [loC, midC, hiC].map(v => v.toFixed(3)).join(' -> '));
check('params: error share and natural-slip share fall low -> mid -> high Elo',
  loE > midE + 0.02 && midE > hiE + 0.05 && loS > midS + 0.02 && midS > hiS + 0.008,
  'err ' + [loE, midE, hiE].map(v => v.toFixed(3)).join(' -> ') + ' | slip ' + [loS, midS, hiS].map(v => v.toFixed(3)).join(' -> '));
check('params: v6.3.3 sane-human trim — clean play dominates at every band, Elo ladder stays monotone',
  (() => {
    const p = (e) => humanBandParams(e);
    let prevErr = Infinity, prevBl = Infinity;
    for (const e of BANDS36) {
      const q = p(e);
      const err = q.topMistakeProb + q.topBlunderProb + q.slipProb * (q.slipShares[1] + q.slipShares[2]);
      const bl = q.topBlunderProb + q.slipProb * q.slipShares[2];
      if (err > prevErr + 1e-9 || bl > prevBl + 1e-9) return false;
      prevErr = err; prevBl = bl;
      if (q.topCleanProb < 0.78) return false; // even 100-400 stay sensible
    }
    return p(1200).topCleanProb >= 0.88 && p(1400).topCleanProb >= 0.89 &&
      p(2200).topCleanProb >= 0.93 && p(3600).topCleanProb >= 0.98 &&
      p(100).slipProb <= 0.06 && p(1200).slipProb <= 0.03 &&
      p(2200).slipProb <= 0.012;
  })(), [100, 600, 1200, 1400, 2200, 3600].map(e => e + ':' +
    (humanBandParams(e).topCleanProb * 100).toFixed(1) + '%').join(' '));
const loT = avgCol(100, 600, p => p.bookTrust), midT = avgCol(1400, 2200, p => p.bookTrust), hiT = avgCol(3000, 3600, p => p.bookTrust);
const loD = avgCol(100, 600, p => p.bookDepth), midD = avgCol(1400, 2200, p => p.bookDepth), hiD = avgCol(3000, 3600, p => p.bookDepth);
check('params: book trust and book depth rise with Elo',
  loT < midT && midT < hiT && loD < midD && midD < hiD,
  'trust ' + [loT, midT, hiT].map(v => v.toFixed(2)).join(' -> ') + ' | depth ' + [loD, midD, hiD].map(v => v.toFixed(1)).join(' -> '));
const p600 = humanBandParams(600), p1400 = humanBandParams(1400), p2200 = humanBandParams(2200), p3000 = humanBandParams(3000), p3600 = humanBandParams(3600);
check('params: calibrated phase multipliers (low-band clean endgames, high-band cleaner openings, smooth curve)',
  p600.endgameErrMul < p600.openingErrMul * 0.5 &&
  p1400.openingErrMul > 0.65 && p1400.openingErrMul < 0.85 &&
  p1400.endgameErrMul > 0.60 && p1400.endgameErrMul < 0.75 &&
  p2200.openingErrMul < p2200.endgameErrMul &&
  p3000.openingErrMul < 0.55 && p3000.endgameErrMul < 0.85 &&
  near(p3600.openingErrMul, 0.43, 1e-9) && near(p3600.endgameErrMul, 0.8, 1e-9),
  [600, 1400, 2200, 3000, 3600].map(e => { const p = humanBandParams(e); return e + ':' + p.openingErrMul.toFixed(2) + '/' + p.endgameErrMul.toFixed(2); }).join(' '));
check('params: 3600 band is the documented skill-corrected estimate row',
  p3600.elo === 3600 && p3600.bookDepth === 26 && near(p3600.bookTrust, 0.85, 1e-9) &&
  p3600.thinkBaseMs === 260 && near(p3600.quickRate, 0.55, 1e-9) &&
  near(p3600.thinkSigma, 0.53, 0.02) && p3600.topCleanProb > 0.85 &&
  p3600.topBlunderProb < 0.03 && p3600.slipProb < 0.04,
  [p3600.topCleanProb, p3600.topBlunderProb, p3600.slipProb].map(v => v.toFixed(3)).join('/'));
const prof600 = humanProfileSummary(600), prof1400 = humanProfileSummary(1400), prof2200 = humanProfileSummary(2200), prof3600 = humanProfileSummary(3600);
check('profile: structured human bot summary matches the band table (600)', (() => {
  const p = p600, fm = humanFirstMoveShares(600);
  return prof600.firstMove.e4 === Math.round((fm.e2e4 || 0) * 100) &&
    prof600.firstMove.d4 === Math.round((fm.d2d4 || 0) * 100) &&
    prof600.firstMove.c4 === Math.round((fm.c2c4 || 0) * 100) &&
    prof600.firstMove.nf3 === Math.round((fm.g1f3 || 0) * 100) &&
    near(prof600.topMoveRate, +p.topCleanProb.toFixed(2), 1e-9) &&
    near(prof600.slipRate, +p.slipProb.toFixed(4), 1e-9) &&
    prof600.bookDepthPlies === p.bookDepth && prof600.thinkBaseMs === Math.round(p.thinkBaseMs) &&
    near(prof600.thinkSigma, +p.thinkSigma.toFixed(2), 1e-9) &&
    prof600.phase.openingErr === +p.openingErrMul.toFixed(2) &&
    prof600.phase.endgameErr === +p.endgameErrMul.toFixed(2) &&
    prof600.tilt.blunder === +p.tiltBlunder.toFixed(2) &&
    prof600.draw.moveMin === p.drawMoveMin;
})());
check('profile: opening mix summaries track observed first-move tries across bands',
  prof600.firstMove.e4 === 60 && prof600.firstMove.d4 === 30 &&
  prof1400.firstMove.e4 === 75 && prof1400.firstMove.d4 === 16 &&
  prof2200.firstMove.e4 === 49 && prof2200.firstMove.d4 === 39 &&
  prof3600.firstMove.e4 === 60 && prof3600.firstMove.d4 === 30 && prof3600.firstMove.other === 10 &&
  [prof600, prof1400, prof2200, prof3600].every(s =>
    s.firstMove.e4 + s.firstMove.d4 + s.firstMove.c4 + s.firstMove.nf3 + s.firstMove.other === 100),
  [600, 1400, 2200, 3600].map(e => JSON.stringify(humanProfileSummary(e).firstMove)).join(' '));
check('profile: calibrated timing/trust/tilt/draw fields at 1400, 2200 and 3600',
  prof1400.thinkBaseMs === 1060 && prof1400.bookDepthPlies === 16 && near(prof1400.bookTrust, 0.62, 0.011) &&
  prof1400.quickRate === 0.08 && prof1400.lagRho === 0.38 &&
  prof2200.thinkBaseMs === 1302 && prof2200.bookDepthPlies === 21 && near(prof2200.bookTrust, 0.72, 0.011) &&
  prof2200.quickRate === 0.14 && prof2200.lagRho === 0.51 && near(prof2200.thinkSigma, 0.67, 0.01) &&
  prof3600.bookDepthPlies === 26 && near(prof3600.bookTrust, 0.85, 0.011) &&
  prof3600.thinkBaseMs === 260 && prof3600.quickRate === 0.55 &&
  near(prof3600.lagRho, 0.15, 0.011) && prof3600.draw.moveMin === 64);
check('profile: book depth helper matches per-band table values',
  humanBookDepthPlies(300) === 9 && humanBookDepthPlies(600) === 11 && humanBookDepthPlies(1400) === 16 &&
  humanBookDepthPlies(2200) === 21 && humanBookDepthPlies(3000) === 26 && humanBookDepthPlies(3700) === 26 &&
  BANDS36.every(e => humanBookDepthPlies(e) === humanBandParams(e).bookDepth) &&
  BANDS36.every(e => near(humanBookTrust(e), humanBandParams(e).bookTrust, 1e-12)));
// --- Observed opening tries (Behavioral Clone opening memory) --------------
console.log('\nObserved opening tries and repertoire book:');
const trieBands = Object.keys(HUMAN_BAND_OPENINGS).map(Number).sort((a, b) => a - b);
check('opening tries: all 36 bands present',
  trieBands.length === 36 && trieBands.every((e, i) => e === BANDS36[i]));
let trieNodes = 0, maxKeyPlies = 0, trieBad = 0, rootOk = 0;
for (const e of BANDS36) {
  const t = HUMAN_BAND_OPENINGS[e];
  if (!t || typeof t !== 'object') { trieBad++; continue; }
  const keys = Object.keys(t);
  trieNodes += keys.length;
  let rootSum = 0, rootValid = true;
  for (const k of keys) {
    if (k !== '') maxKeyPlies = Math.max(maxKeyPlies, k.split(' ').length);
    if (k !== '' && !/^[a-h][1-8][a-h][1-8][qrbn]?( [a-h][1-8][a-h][1-8][qrbn]?)*$/.test(k)) trieBad++;
    const raw = t[k];
    if (typeof raw !== 'string' || !raw.length) { trieBad++; continue; }
    for (const part of raw.split(',')) {
      const i = part.lastIndexOf(':');
      if (i <= 0) { trieBad++; continue; }
      const u = part.slice(0, i), c = parseFloat(part.slice(i + 1));
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) trieBad++;
      if (!(c > 0) || !isFinite(c)) trieBad++;
      if (k === '') { rootSum += c; if (u === 'e2e4') rootValid = rootValid && c > 0; }
    }
  }
  if (rootSum > 0 && rootValid) rootOk++;
}
check('opening tries: every band has a valid observed trie and 1.e4 root branch',
  trieBad === 0 && rootOk === 36 && trieNodes >= 5000,
  'nodes=' + trieNodes + ' maxKeyPlies=' + maxKeyPlies + ' bad=' + trieBad + ' rootOk=' + rootOk);
check('opening tries: depth is capped at 12 plies (11-ply keys + next move)',
  maxKeyPlies === 11 && maxKeyPlies + 1 <= 12, String(maxKeyPlies));
check('opening tries: fitted node counts for representative bands',
  Object.keys(HUMAN_BAND_OPENINGS[100]).length === 16 &&
  Object.keys(HUMAN_BAND_OPENINGS[600]).length === 46 &&
  Object.keys(HUMAN_BAND_OPENINGS[1400]).length === 70 &&
  Object.keys(HUMAN_BAND_OPENINGS[2200]).length === 141 &&
  Object.keys(HUMAN_BAND_OPENINGS[3000]).length === 345 &&
  Object.keys(HUMAN_BAND_OPENINGS[3600]).length === 26,
  [100, 600, 1400, 2200, 3000, 3600].map(e => e + ':' + Object.keys(HUMAN_BAND_OPENINGS[e]).length).join(' '));
check('opening tries: 3600 sparse fit has only three observed first moves',
  HUMAN_BAND_OPENINGS[3600][''] === 'e2e4:6,d2d4:3,h2h4:1' &&
  Object.keys(HUMAN_BAND_OPENINGS[3600]).length === 26,
  HUMAN_BAND_OPENINGS[3600]['']);

// First-move shares come straight from the root of each band's trie.
const fm600 = humanFirstMoveShares(600), fm1400 = humanFirstMoveShares(1400);
const fm2200 = humanFirstMoveShares(2200), fm3000 = humanFirstMoveShares(3000);
const fm3600 = humanFirstMoveShares(3600);
check('first-move shares: normalized empirical distributions (sum 1, positive)',
  [100, 600, 1400, 2200, 2600, 3000, 3600].every(e => {
    const s = humanFirstMoveShares(e), ks = Object.keys(s);
    const sum = ks.reduce((a, u) => a + s[u], 0);
    return ks.length >= 3 && near(sum, 1, 1e-9) && ks.every(u => s[u] > 0 && /^[a-h][1-8][a-h][1-8]$/.test(u));
  }));
check('first-move shares: fitted 600 mix (1.e4 60.3%, 1.d4 30.5%)',
  near(fm600.e2e4, 0.60284, 1e-4) && near(fm600.d2d4, 0.30496, 1e-4) &&
  near(fm600.e2e3, 0.03546, 1e-4) && fm600.g2g3 == null,
  JSON.stringify(fm600));
check('first-move shares: fitted 1400 mix (1.e4 75%, 1.d4 16.2%)',
  near(fm1400.e2e4, 0.75, 1e-9) && near(fm1400.d2d4, 0.16216, 1e-4) &&
  near(fm1400.c2c4, 0.04054, 1e-4), JSON.stringify(fm1400));
check('first-move shares: fitted 2200 mix (1.e4 49.2%, 1.d4 39.2%)',
  near(fm2200.e2e4, 0.49169, 1e-4) && near(fm2200.d2d4, 0.39203, 1e-4) &&
  near(fm2200.c2c4, 0.03987, 1e-4) && near(fm2200.g1f3, 0.03987, 1e-4),
  JSON.stringify(fm2200));
check('first-move shares: 3000 fit prefers 1.d4 and 3600 keeps the sparse mix',
  near(fm3000.d2d4, 0.35, 1e-9) && near(fm3000.e2e4, 0.3359, 1e-4) && fm3000.d2d4 > fm3000.e2e4 &&
  near(fm3600.e2e4, 0.6, 1e-9) && near(fm3600.d2d4, 0.3, 1e-9) && near(fm3600.h2h4, 0.1, 1e-9) &&
  Object.keys(fm3600).length === 3, JSON.stringify(fm3600));
check('first-move shares: 1.e4 is a >=19% share at every band (3500 dips to 20% for 1.d4); minors grow with Elo',
  BANDS36.every(e => (humanFirstMoveShares(e).e2e4 || 0) >= 0.19 && (humanFirstMoveShares(e).d2d4 || 0) > 0) &&
  (fm2200.c2c4 || 0) + (fm2200.g1f3 || 0) > ((fm600.c2c4 || 0) + (fm600.g1f3 || 0)) * 2,
  '600 minors ' + ((fm600.c2c4 || 0) + (fm600.g1f3 || 0)).toFixed(3) +
  ' vs 2200 ' + ((fm2200.c2c4 || 0) + (fm2200.g1f3 || 0)).toFixed(3));
check('first-move seed: primary first move partitions 0..1 by the shares',
  humanPrimaryFirstFromSeed(1400, 0) === 'e2e4' &&
  humanPrimaryFirstFromSeed(1400, 0.749) === 'e2e4' &&
  humanPrimaryFirstFromSeed(1400, 0.751) === 'd2d4' &&
  humanPrimaryFirstFromSeed(1400, 0.999999) === 'b2b4' &&
  humanPrimaryFirstFromSeed(1400, null) === 'e2e4' &&
  BANDS36.every(e => {
    const s = humanFirstMoveShares(e);
    return [0, 0.13, 0.5, 0.87, 0.9999].every(seed => s[humanPrimaryFirstFromSeed(e, seed)] > 0);
  }));
check('first-move seed: per-game repertoire seed boosts the primary sharing move (x2.6)',
  (() => {
    const base = humanBookWeights([], 1400);
    const seed99 = humanBookWeights([], 1400, { openingSeed: 0.99 });
    const seed0 = humanBookWeights([], 1400, { openingSeed: 0 });
    return humanPrimaryFirstFromSeed(1400, 0.99) === 'f2f4' &&
      near(seed99.f2f4, base.f2f4 * 2.6, 1e-9) && near(seed99.b2b4, base.b2b4, 1e-9) &&
      humanPrimaryFirstFromSeed(1400, 0) === 'e2e4' && near(seed0.e2e4, 0.75 * 2.6, 1e-9);
  })());

// Trie-first book weights (observed continuations; legacy fallback only <=2600).
const bwEmpty1400 = humanBookWeights([], 1400);
check('book weights: empty history equals first-move shares',
  JSON.stringify(bwEmpty1400) === JSON.stringify(fm1400));
check('book weights: observed 1400 replies to 1.e4 (e7e5 74, c7c5 18, e7e6 15...)',
  (() => {
    const w = humanBookWeights(['e2e4'], 1400);
    return w && w.e7e5 === 74 && w.c7c5 === 18 && w.e7e6 === 15 && w.c7c6 === 11 &&
      w.d7d5 === 11 && w.b7b6 === 5 && w.d7d6 === 5 && w.g7g6 === 4 && w.b8c6 === 1;
  })(), JSON.stringify(humanBookWeights(['e2e4'], 1400)));
check('book weights: observed 1400 Open Game continuations (1.e4 e7e5)',
  (() => {
    const w = humanBookWeights(['e2e4', 'e7e5'], 1400);
    return w && w.g1f3 === 49 && w.d2d3 === 12 && w.f1c4 === 12 && w.f2f4 === 7 &&
      w.d2d4 === 6 && w.b1c3 === 6 && w.c2c4 === 1 && w.d1h5 === 1 && w.d1f3 === 1 && w.f1e2 === 1;
  })(), JSON.stringify(humanBookWeights(['e2e4', 'e7e5'], 1400)));
check('book weights: 600 / 2200 band tries skew replies differently',
  (() => {
    const w6 = humanBookWeights(['e2e4', 'e7e5'], 600);
    const w22 = humanBookWeights(['e2e4', 'e7e5'], 2200);
    return w6 && w22 && w6.g1f3 === 22 && w6.f2f4 === 1 && w6.d1h5 === 3 &&
      w22.g1f3 === 59 && w22.f2f4 === 6 && w22.d2d4 === 4 && w22.f1c4 === 1 &&
      w22.g1f3 > w6.g1f3 && w6.f2f4 < w22.f2f4;
  })());
check('book weights: signature repertoire lines are in the observed tries',
  (() => {
    const kings = humanBookWeights(['e2e4', 'e7e5'], 1400);
    const kingsAfter = humanBookWeights(['e2e4', 'e7e5', 'f2f4', 'e5f4'], 1400);
    const queens = humanBookWeights(['d2d4', 'd7d5', 'c2c4'], 1400);
    const english = humanBookWeights(['c2c4'], 1400);
    const alienHist = ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'b1c3', 'd5e4', 'c3e4', 'g8f6', 'e4g5', 'h7h6'];
    const alien = humanBookWeights(alienHist, 1400);
    return kings && kings.f2f4 > 0 && kingsAfter && kingsAfter.g1f3 === 5 &&
      queens && queens.e7e6 > 0 && queens.d5c4 > 0 && queens.e7e5 > 0 &&
      english && english.e7e5 > english.g8f6 && english.g8f6 > 0 &&
      alien && near(alien.g5f7, 0.95625, 1e-9);
  })());
check('book weights: legacy reply/book-line fallback only applies up to 2600',
  (() => {
    const h = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3'];
    const w26 = humanBookWeights(h, 2600);
    const w27 = humanBookWeights(h, 2700);
    const w60 = humanBookWeights(h, 600);
    return w26 && near(w26.g8f6, 0.95, 1e-9) && w27 === null &&
      w60 && w60.g8f6 > 0;
  })(), JSON.stringify(humanBookWeights(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3'], 2600)));
check('book weights: off-trie midgame histories return null; >16 plies null',
  humanBookWeights(['e2e4', 'e7e5', 'g1f3', 'c7c5'], 1400) === null &&
  humanBookWeights(new Array(17).fill('e2e4'), 1400) === null &&
  humanBookWeights(['e2e4', 'e7e5'], 3600) === null &&
  (() => {
    const w = humanBookWeights(['d2d4', 'c7c6', 'c2c3', 'd7d5'], 3600);
    return w && w.e2e3 === 2;
  })());

// Opening memory inside humanPickMove (only path allowed to pick a book move
// outside the engine candidate list).
const fixtureCands = [
  ['e2e4', 0.20], ['d2d4', 0.18], ['c2c4', 0.16], ['g1f3', 0.14], ['b1c3', 0.12],
  ['e2e3', 0.10], ['d2d3', 0.08], ['g2g3', 0.06], ['b2b3', 0.04], ['a2a3', 0.02],
  ['a2a4', -1.8], ['f2f4', -4.3],
].map(([uci, cp]) => ({ uci, scoreWhite: { cp } }));
const bookProb1400In = 0.56 + 0.40 * p1400.bookTrust;
check('book path: first-move book roll uses (0.56 + 0.40*trust) inside depth',
  (() => {
    const bw = humanBookWeights([], 1400);
    const hit = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: 1400,
      complexity: 0.5, rng: seqRng([bookProb1400In - 0.0002, 0]), bookWeights: bw, history: [], moveNumber: 1 });
    const miss = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: 1400,
      complexity: 0.5, rng: seqRng([bookProb1400In + 0.0002, 0, 0]), bookWeights: bw, history: [], moveNumber: 1 });
    return hit && hit.kind === 'book' && hit.book === true && hit.uci === 'e2e4' &&
      hit.collapsed === false && hit.lossCp === null && hit.epLoss === null &&
      hit.slipClass === null && hit.plan && hit.plan.kind &&
      miss && miss.kind === 'clean' && miss.uci === 'e2e4' && miss.book == null;
  })());
check('book path: follows observed tries even when the engine list omits the move',
  (() => {
    const bw = humanBookWeights(['e2e4', 'e7e5'], 1400);
    const board = applyUci(applyUci(start, 'e2e4'), 'e7e5');
    const cands = ['d2d4', 'g1f3', 'a2a3'].map((uci, i) => ({ uci, scoreWhite: { cp: 0.2 - i * 0.05 } }));
    // Choice roll .78 of total 96 lands on f2f4 (cumulative 73..80).
    const p = humanPickMove({ boardBefore: board, side: 'w', candidates: cands, elo: 1400,
      complexity: 0.5, rng: seqRng([0.5, 0.78]), bookWeights: bw,
      history: ['e2e4', 'e7e5'], moveNumber: 2 });
    return p && p.kind === 'book' && p.book === true && p.uci === 'f2f4' &&
      p.plan && p.plan.side === 'w';
  })());
check('book path: filters illegal book moves and falls through when none are legal',
  (() => {
    const bwIllegal = { e2e5: 10, g1f3: 1 };
    const p1 = humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }],
      elo: 1400, complexity: 0.5, rng: seqRng([0.5, 0]), bookWeights: bwIllegal });
    let calls = 0;
    const countRng = () => { calls++; return 0.001; };
    const p2 = humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }],
      elo: 1400, complexity: 0.5, rng: countRng, bookWeights: { e2e5: 1 } });
    return p1 && p1.kind === 'book' && p1.uci === 'g1f3' && p2 && p2.kind === 'clean' &&
      p2.uci === 'a2a3' && calls === 2;
  })(), 'calls=' + (() => { let c = 0; humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }], elo: 1400, complexity: 0.5, rng: () => { c++; return 0.001; }, bookWeights: { e2e5: 1 } }); return c; })());
check('book path: beyond bookDepth the book roll is reduced to x0.55',
  (() => {
    const bw = humanBookWeights([], 3600); // trust .85 -> .90, bookDepth 26
    const outDepth = 0.90 * 0.55;
    const hist = new Array(26).fill('e2e4');
    const hit = humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }],
      elo: 3600, complexity: 0.5, rng: seqRng([outDepth - 0.002, 0]), bookWeights: bw, history: hist });
    const miss = humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }],
      elo: 3600, complexity: 0.5, rng: seqRng([outDepth + 0.002, 0.001]), bookWeights: bw, history: hist });
    const inHit = humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }],
      elo: 3600, complexity: 0.5, rng: seqRng([0.89, 0]), bookWeights: bw, history: [] });
    return hit && hit.kind === 'book' && hit.uci === 'e2e4' &&
      miss && miss.kind === 'clean' && miss.uci === 'a2a3' &&
      inHit && inHit.kind === 'book' && inHit.uci === 'e2e4';
  })());
check('book path: noBook disables the book branch without consuming its RNG draw',
  (() => {
    const base = { boardBefore: start, side: 'w', candidates: [{ uci: 'a2a3', scoreWhite: { cp: 0.2 } }],
      elo: 1400, complexity: 0.5, bookWeights: { g1f3: 1 }, history: [] };
    // .79 is under the 0.807 in-depth book probability; skipping that roll
    // makes it the picker's clean class roll instead of a book hit.
    const p = humanPickMove(Object.assign({}, base, { noBook: true, rng: seqRng([0.79, 0.5]) }));
    const b = humanPickMove(Object.assign({}, base, { rng: seqRng([0.79, 0.5]) }));
    return b && b.kind === 'book' && b.uci === 'g1f3' &&
      p && p.kind === 'clean' && p.uci === 'a2a3' && p.book == null;
  })());
// --- EP-bucket picker: deterministic semantics on the start-position fixture
console.log('\nPicker EP-bucket semantics (validated fixture):');
const p1800 = humanBandParams(1800);
const pc18 = p1800.topCleanProb, eM18 = p1800.topMistakeProb, eB18 = p1800.topBlunderProb, eS18 = p1800.slipProb;
const neutralPick = (elo, extra) => humanPickMove(Object.assign({
  boardBefore: start, side: 'w', candidates: fixtureCands, elo, complexity: 0.5,
}, extra || {}));
let pk = neutralPick(1800, { rng: seqRng([0, 0.1]) });
check('picker: clean roll below pClean returns clean bucket 0 (best EP move)',
  pk && pk.uci === 'e2e4' && pk.kind === 'clean' && pk.bucket === 0 &&
  pk.lossCp === 0 && near(pk.epLoss, 0, 1e-12) && pk.collapsed === false &&
  pk.slipClass === null && pk.plan && pk.plan.side === 'w', JSON.stringify(pk));
const rk = p1800.rankShares;
check('picker: clean rank buckets follow the calibrated rankShares draw',
  (() => {
    const b1a = neutralPick(1800, { rng: seqRng([0, rk[0] + 0.02, 0]) });
    const b1b = neutralPick(1800, { rng: seqRng([0, rk[0] + 0.02, 0.99]) });
    const b2a = neutralPick(1800, { rng: seqRng([0, rk[0] + rk[1] + 0.02, 0]) });
    const b2b = neutralPick(1800, { rng: seqRng([0, rk[0] + rk[1] + 0.02, 0.99]) });
    const b3a = neutralPick(1800, { rng: seqRng([0, rk[0] + rk[1] + rk[2] + 0.02, 0]) });
    const b3b = neutralPick(1800, { rng: seqRng([0, rk[0] + rk[1] + rk[2] + 0.02, 0.99]) });
    return b1a.uci === 'd2d4' && b1a.bucket === 1 && b1a.lossCp === 2 && near(b1a.epLoss, 0.0018388, 1e-5) &&
      b1b.uci === 'c2c4' && b1b.bucket === 1 && b1b.lossCp === 4 &&
      b2a.uci === 'g1f3' && b2a.bucket === 2 && b2b.uci === 'b1c3' && b2b.bucket === 2 &&
      b3a.uci === 'e2e3' && b3a.bucket === 3 && b3b.uci === 'a2a3' && b3b.bucket === 3;
  })());
pk = neutralPick(1800, { rng: seqRng([pc18 + 0.0001]) });
check('picker: mistake pool is 0.06 < epLoss <= 0.20, weights picks from pool',
  pk && pk.uci === 'a2a4' && pk.kind === 'mistake' && pk.lossCp === 200 &&
  near(pk.epLoss, 0.1782854, 1e-6) && pk.collapsed === false &&
  pk.slipClass === null && pk.bucket == null && pk.plan && pk.plan.kind === 'develop',
  JSON.stringify(pk));
pk = neutralPick(1800, { rng: seqRng([pc18 + eM18 + 0.0001]) });
check('picker: blunder pool is epLoss > 0.20 (decisive EP error)',
  pk && pk.uci === 'f2f4' && pk.kind === 'blunder' && pk.lossCp === 450 &&
  near(pk.epLoss, 0.3480727, 1e-6) && pk.collapsed === false && pk.slipClass === null,
  JSON.stringify(pk));
check('picker: slip class uses conditional slip shares; slips are off-list legal moves',
  (() => {
    const u0 = pc18 + eM18 + eB18 + 0.0001;
    const sC = neutralPick(1800, { rng: seqRng([u0, 0, 0]) });
    const sM = neutralPick(1800, { rng: seqRng([u0, 0, p1800.slipShares[0] + 0.01]) });
    const sB = neutralPick(1800, { rng: seqRng([u0, 0, p1800.slipShares[0] + p1800.slipShares[1] + 0.01]) });
    const sW = neutralPick(1800, { rng: seqRng([u0, 0.99, 0]) });
    const candSet = new Set(fixtureCands.map(c => c.uci));
    return sC.uci === 'b2b4' && sC.kind === 'slip' && sC.slipClass === 'clean' &&
      sC.collapsed === true && sC.lossCp === null && sC.epLoss === null &&
      sM.uci === 'b2b4' && sM.slipClass === 'mistake' &&
      sB.uci === 'b2b4' && sB.slipClass === 'blunder' &&
      sW.uci === 'g1h3' && sW.slipClass === 'clean' &&
      [sC, sM, sB, sW].every(s => !candSet.has(s.uci) && legalMoves(start, 'w').includes(s.uci));
  })(), JSON.stringify(neutralPick(1800, { rng: seqRng([pc18 + eM18 + eB18 + 0.0001, 0, 0]) })));
check('picker: clean/mistake/blunder roll boundaries straddle pClean/eM/eB exactly',
  (() => {
    const u1 = pc18 - 0.0001, u2 = pc18 + 0.0001;
    const u3 = pc18 + eM18 - 0.0001, u4 = pc18 + eM18 + 0.0001;
    const u5 = pc18 + eM18 + eB18 - 0.0001, u6 = pc18 + eM18 + eB18 + 0.0001;
    const a = neutralPick(1800, { rng: seqRng([u1, 0]) });
    const b = neutralPick(1800, { rng: seqRng([u2]) });
    const c = neutralPick(1800, { rng: seqRng([u3]) });
    const d = neutralPick(1800, { rng: seqRng([u4]) });
    const e = neutralPick(1800, { rng: seqRng([u5]) });
    const f = neutralPick(1800, { rng: seqRng([u6, 0]) });
    return a.kind === 'clean' && b.kind === 'mistake' && c.kind === 'mistake' &&
      d.kind === 'blunder' && e.kind === 'blunder' && f.kind === 'slip';
  })());
check('picker: v6.3.3 underpromotions are dropped when any other candidate exists',
  (() => {
    const promoB = parseBoard('4k3/P7/8/8/8/8/8/4K3');
    const cands = [
      { uci: 'a7a8n', scoreWhite: { cp: 0.25 } }, // engine lists the knight promo first
      { uci: 'a7a8q', scoreWhite: { cp: 0.20 } },
      { uci: 'e1d2', scoreWhite: { cp: 0.10 } },
    ];
    const rng = mulberry32(5151);
    let sawN = false, sawQ = false, nulls = 0;
    for (let i = 0; i < 500; i++) {
      const x = humanPickMove({ boardBefore: promoB, side: 'w', candidates: cands, elo: 1400,
        complexity: 0.5, rng });
      if (!x) { nulls++; continue; }
      if (x.uci === 'a7a8n' || x.uci === 'a7a8r' || x.uci === 'a7a8b') sawN = true;
      if (x.uci === 'a7a8q') sawQ = true;
    }
    const slips = humanSlipMoves(promoB, 'w', { elo: 1400, moveNumber: 20,
      considered: new Set(['a7a8q']) });
    const slipUnder = slips.some(s => s.uci.length === 5 && s.uci[4] !== 'q');
    return !sawN && sawQ && nulls === 0 && !slipUnder;
  })());
check('picker: v6.3.3 slips are suppressed while in check or when the just-moved piece can be captured',
  (() => {
    // After 1.e4 c5 2.Nf3 d6 3.d4 cxd4: the opponent just moved to d4 and
    // Nxd4 is legal. A 0.999 roll is a slip normally, but never in this spot.
    const recapB = parseBoard('rnbqkbnr/pp2pppp/3p4/8/3pP3/5N2/PPP2PPP/RNBQKBNR w KQkq - 0 1');
    const cands = [{ uci: 'f3d4', scoreWhite: { cp: 0.2 } },
      { uci: 'd2d3', scoreWhite: { cp: 0.18 } }, { uci: 'e4e5', scoreWhite: { cp: 0.17 } }];
    const open = humanPickMove({ boardBefore: recapB, side: 'w', candidates: cands, elo: 1200,
      complexity: 0.5, rng: seqRng([0.999, 0, 0]) });
    const blocked = humanPickMove({ boardBefore: recapB, side: 'w', candidates: cands, elo: 1200,
      complexity: 0.5, lastOppTo: 'd4', rng: seqRng([0.999, 0, 0]) });
    const checkB = parseBoard('rnbkr1nr/pppp1ppp/8/8/8/8/PPPP1PPP/RNB1K1NR');
    const kc = [{ uci: 'e1d1', scoreWhite: { cp: 0.2 } }, { uci: 'e1f1', scoreWhite: { cp: -0.7 } }];
    const inChk = humanPickMove({ boardBefore: checkB, side: 'w', candidates: kc, elo: 1200,
      complexity: 0.5, rng: seqRng([0.999, 0, 0]) });
    return open && open.kind === 'slip' && blocked && blocked.kind !== 'slip' &&
      inChk && inChk.kind !== 'slip';
  })());
check('picker: null when there are no valid candidates or no usable scores',
  humanPickMove({ boardBefore: start, side: 'w', candidates: [], elo: 1400 }) === null &&
  humanPickMove({ boardBefore: start, side: 'w', candidates: [{ foo: 1 }], elo: 1400 }) === null &&
  humanPickMove({ boardBefore: start, side: 'w', candidates: [{ uci: 'e2' }], elo: 1400 }) === null);
check('picker: duplicate UCI keeps the best EP score and squashes cp loss',
  (() => {
    const dup = [
      { uci: 'e2e4', scoreWhite: { cp: 0.05 } },
      { uci: 'e2e4', scoreWhite: { cp: 0.20 } },
      { uci: 'a2a4', scoreWhite: { cp: -1.8 } },
      { uci: 'f2f4', scoreWhite: { cp: -4.3 } },
    ];
    const p = humanPickMove({ boardBefore: start, side: 'w', candidates: dup, elo: 1800,
      complexity: 0.5, rng: seqRng([pc18 - 0.001, 0]) });
    const m = humanPickMove({ boardBefore: start, side: 'w', candidates: dup, elo: 1800,
      complexity: 0.5, rng: seqRng([pc18 + 0.001]) });
    return p && p.uci === 'e2e4' && p.kind === 'clean' && p.lossCp === 0 && near(p.epLoss, 0, 1e-12) &&
      m && m.uci === 'a2a4' && m.kind === 'mistake' && m.lossCp === 200;
  })());

// --- Statistical acceptance: simulated class/bucket/slip rates per band ----
console.log('\nSimulated class / bucket / slip rates (20k picks per band):');
const bandSim = {};
for (const elo of [100, 600, 1400, 2200, 3000, 3600]) {
  const p = humanBandParams(elo);
  const rng = mulberry32(elo * 7919 + 17);
  const N = 20000;
  const cls = { clean: 0, mistake: 0, blunder: 0, slip: 0 };
  const buck = [0, 0, 0, 0];
  const slipCls = { clean: 0, mistake: 0, blunder: 0 };
  const candSet = new Set(fixtureCands.map(c => c.uci));
  let epSum = 0, illegal = 0, onList = 0, nulls = 0, otherKind = 0, epCount = 0;
  for (let i = 0; i < N; i++) {
    const x = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo, rng, complexity: 0.5 });
    if (!x) { nulls++; continue; }
    if (cls[x.kind] == null) { otherKind++; continue; }
    cls[x.kind]++;
    if (x.kind === 'clean') {
      buck[x.bucket]++;
      epSum += x.epLoss; epCount++;
      if (!candSet.has(x.uci)) onList++;
    } else if (x.kind === 'mistake' || x.kind === 'blunder') {
      epSum += x.epLoss; epCount++;
      if (!candSet.has(x.uci)) onList++;
    } else {
      slipCls[x.slipClass]++;
      if (!legalMoves(start, 'w').includes(x.uci)) illegal++;
      if (candSet.has(x.uci)) onList++;
    }
  }
  bandSim[elo] = {
    N, cls, buck, slipCls, illegal, onList, nulls, otherKind,
    shares: { clean: cls.clean / N, mistake: cls.mistake / N, blunder: cls.blunder / N, slip: cls.slip / N },
    meanEp: epSum / Math.max(1, epCount),
  };
  const r = bandSim[elo];
  console.log('  ' + elo + ': clean ' + (r.shares.clean * 100).toFixed(1) + '% mistake ' +
    (r.shares.mistake * 100).toFixed(1) + '% blunder ' + (r.shares.blunder * 100).toFixed(1) +
    '% slip ' + (r.shares.slip * 100).toFixed(1) + '% | buckets ' +
    r.buck.map(v => (v / N * 100).toFixed(1)).join('/') + '% | slip classes ' +
    [1, 2, 3].map(k => (r.slipCls[['clean', 'mistake', 'blunder'][k - 1]] / Math.max(1, cls.slip) * 100).toFixed(1)).join('/') + '%');
  check('sim ' + elo + ': class frequencies match the band table (clean/mistake/blunder/slip)',
    near(r.shares.clean, p.topCleanProb, 0.015) && near(r.shares.mistake, p.topMistakeProb, 0.015) &&
    near(r.shares.blunder, p.topBlunderProb, 0.012) && near(r.shares.slip, p.slipProb, 0.012),
    [p.topCleanProb, p.topMistakeProb, p.topBlunderProb, p.slipProb].map(v => v.toFixed(3)).join('/'));
  check('sim ' + elo + ': clean bucket frequencies match rankShares * topCleanProb',
    [0, 1, 2, 3].every(k => near(buck[k] / N, p.rankShares[k] * p.topCleanProb, 0.015)),
    buck.map((v, k) => (v / N * 100).toFixed(1) + ' vs ' + (p.rankShares[k] * p.topCleanProb * 100).toFixed(1)).join(' '));
  // High bands have very few slips after the v6.3.3 trim (e.g. ~4 slips in
  // 20k picks at 3600), so the conditional slipShares are only statistically
  // meaningful up to 2200; above that just require the slips to be valid.
  check('sim ' + elo + ': slip conditional classes match slipShares',
    (elo > 2200 || (near(slipCls.clean / Math.max(1, cls.slip), p.slipShares[0], 0.07) &&
      near(slipCls.mistake / Math.max(1, cls.slip), p.slipShares[1], 0.07) &&
      near(slipCls.blunder / Math.max(1, cls.slip), p.slipShares[2], 0.06))) &&
    slipCls.clean + slipCls.mistake + slipCls.blunder === cls.slip,
    [slipCls.clean, slipCls.mistake, slipCls.blunder].map(v => (v / Math.max(1, cls.slip)).toFixed(3)).join('/') +
    ' vs ' + p.slipShares.map(v => v.toFixed(3)).join('/') + ' n=' + cls.slip);
  check('sim ' + elo + ': slips are legal and off-list; no null/bad kinds',
    r.illegal === 0 && r.onList === 0 && r.nulls === 0 && r.otherKind === 0,
    'illegal=' + r.illegal + ' onList=' + r.onList + ' nulls=' + r.nulls + ' other=' + r.otherKind);
}
check('sim: mean EP loss on graded picks falls with Elo (600 > 1400 > 2200 > 3000)',
  bandSim[600].meanEp > bandSim[1400].meanEp && bandSim[1400].meanEp > bandSim[2200].meanEp &&
  bandSim[2200].meanEp > bandSim[3000].meanEp && bandSim[3600].meanEp < bandSim[2200].meanEp,
  [100, 600, 1400, 2200, 3000, 3600].map(e => e + ':' + bandSim[e].meanEp.toFixed(4)).join(' '));
check('skill ladder: effective error and blunder shares fall monotonically across all 36 bands',
  (() => {
    let prevErr = Infinity, prevBl = Infinity;
    for (const e of BANDS36) {
      const p = humanBandParams(e);
      const err = p.topMistakeProb + p.topBlunderProb + p.slipProb * (p.slipShares[1] + p.slipShares[2]);
      const bl = p.topBlunderProb + p.slipProb * p.slipShares[2];
      if (err > prevErr + 1e-9 || bl > prevBl + 1e-9) return false;
      prevErr = err; prevBl = bl;
    }
    return true;
  })());
check('skill ladder: phase multipliers move smoothly (openings cleaner with Elo, endgames relatively less clean)',
  BANDS36.every((e, i) => i === 0 ||
    (humanBandParams(e).openingErrMul <= humanBandParams(BANDS36[i - 1]).openingErrMul + 1e-9 &&
     humanBandParams(e).endgameErrMul >= humanBandParams(BANDS36[i - 1]).endgameErrMul - 1e-9)) &&
  humanBandParams(3600).openingErrMul < humanBandParams(100).openingErrMul * 0.3 &&
  humanBandParams(3600).endgameErrMul > humanBandParams(100).endgameErrMul * 1.7);
check('skill ladder: fixture decision quality improves every 300 Elo (100 > 400 > ... > 3400 > 3600)',
  (() => {
    const seq = [100, 400, 700, 1000, 1300, 1600, 1900, 2200, 2500, 2800, 3100, 3400, 3600];
    let prev = Infinity;
    for (const e of seq) {
      const rng = mulberry32(e * 31 + 7); let s = 0; const n = 4000;
      for (let i = 0; i < n; i++) {
        const x = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: e, complexity: 0.5, rng });
        s += x.kind === 'slip' ? 0.1 : (x.epLoss != null ? x.epLoss : 0.05);
      }
      const m = s / n;
      if (m >= prev) return false;
      prev = m;
    }
    return true;
  })());
// --- Pool availability folding, implausible-error filter and weighting ----
console.log('\nPool folding, implausible-error filter and pool weighting:');
check('pools: unavailable mistake/blunder pools fold into clean',
  (() => {
    const only = [{ uci: 'e2e4', scoreWhite: { cp: 0.20 } }];
    const cleanMax = 1 - eS18;
    const a = humanPickMove({ boardBefore: start, side: 'w', candidates: only, elo: 1800,
      complexity: 0.5, rng: seqRng([cleanMax - 0.002, 0]) });
    const b = humanPickMove({ boardBefore: start, side: 'w', candidates: only, elo: 1800,
      complexity: 0.5, rng: seqRng([cleanMax + 0.002, 0, 0]) });
    return a && a.kind === 'clean' && a.uci === 'e2e4' &&
      b && b.kind === 'slip' && b.collapsed === true;
  })());
check('pools: unavailable blunder pool folds into clean (start->endgame board)',
  (() => {
    const sw = parseBoard('4k3/8/8/8/8/8/8/3QK3');
    const kc = [{ uci: 'd1d2', scoreWhite: { cp: .5 } }, { uci: 'e1e2', scoreWhite: { cp: -.7 } }];
    const th = 1 - eM18 - eS18; // blunder mass folded into clean
    const a = humanPickMove({ boardBefore: sw, side: 'w', candidates: kc, elo: 1800,
      complexity: 0.5, rng: seqRng([th - 0.002, 0]), moveNumber: 20, phase: 'middlegame' });
    const b = humanPickMove({ boardBefore: sw, side: 'w', candidates: kc, elo: 1800,
      complexity: 0.5, rng: seqRng([th + 0.002]), moveNumber: 20, phase: 'middlegame' });
    return a && a.kind === 'clean' && a.uci === 'd1d2' && a.bucket === 0 &&
      b && b.kind === 'mistake' && b.uci === 'e1e2' && near(b.epLoss, .109978, 1e-5);
  })());
check('pools: noSlip disables the slip pool and folds its mass into clean',
  (() => {
    const roll = 1 - eS18 * 0.5;
    const withSlip = neutralPick(1800, { rng: seqRng([roll, 0, 0]) });
    const noSlip = neutralPick(1800, { noSlip: true, rng: seqRng([roll]) });
    // A roll just past the with-slip clean boundary is a mistake normally, but
    // clean once the disabled slip mass is folded into the clean probability.
    const foldedRoll = 1 - eM18 - eB18 - 0.001;
    const normal = neutralPick(1800, { rng: seqRng([foldedRoll]) });
    const atClean = neutralPick(1800, { noSlip: true, rng: seqRng([foldedRoll, 0]) });
    return withSlip.kind === 'slip' && (noSlip.kind === 'mistake' || noSlip.kind === 'blunder') &&
      normal.kind === 'mistake' && atClean.kind === 'clean' && atClean.uci === 'e2e4';
  })());
check('pools: slipProb/collapseProb override the band slip rate',
  (() => {
    const eSov = 0.2 * (0.85 + 0.30 * 0.5); // baseMul neutral, comp .5 -> 1
    const pClean = 1 - eM18 - eB18 - eSov;
    const a = neutralPick(1800, { slipProb: 0.2, rng: seqRng([pClean - 0.002, 0]) });
    const b = neutralPick(1800, { collapseProb: 0.2, rng: seqRng([pClean + eM18 + eB18 + 0.002, 0, 0]) });
    const zeroMid = neutralPick(1800, { collapseProb: 0, rng: seqRng([pc18 + eS18 * 0.5]) });
    const zeroMistake = neutralPick(1800, { collapseProb: 0, rng: seqRng([1 - eM18 - eB18 + 0.002]) });
    const c = neutralPick(1800, { collapseProb: 0, rng: seqRng([1 - eM18 - eB18 - 0.002, 0]) });
    const rng = mulberry32(3131);
    let zeroSlips = 0;
    for (let i = 0; i < 1500; i++) {
      const x = neutralPick(1800, { collapseProb: 0, rng });
      if (x.kind === 'slip') zeroSlips++;
    }
    return a.kind === 'clean' && a.uci === 'e2e4' && b.kind === 'slip' && b.slipClass === 'clean' &&
      zeroMid.kind === 'clean' && zeroMistake.kind === 'mistake' && zeroMistake.uci === 'a2a4' &&
      zeroSlips === 0 && c.kind === 'clean' && c.uci === 'e2e4';
  })());
check('pools: only available clean buckets are drawn, folded weights renormalised',
  (() => {
    const three = [{ uci: 'e2e4', scoreWhite: { cp: .20 } },
      { uci: 'd2d4', scoreWhite: { cp: .18 } }, { uci: 'c2c4', scoreWhite: { cp: .16 } }];
    const r0 = p1800.rankShares[0], r1 = p1800.rankShares[1];
    const w0 = r0 / (r0 + r1);
    const a = humanPickMove({ boardBefore: start, side: 'w', candidates: three, elo: 1800,
      complexity: .5, noSlip: true, rng: seqRng([0, w0 - 0.02]) });
    const b = humanPickMove({ boardBefore: start, side: 'w', candidates: three, elo: 1800,
      complexity: .5, noSlip: true, rng: seqRng([0, w0 + 0.02, 0]) });
    const rng = mulberry32(9090);
    let b0 = 0, b1 = 0, bad = 0;
    for (let i = 0; i < 6000; i++) {
      const x = humanPickMove({ boardBefore: start, side: 'w', candidates: three, elo: 1800,
        complexity: .5, noSlip: true, rng });
      if (x.kind === 'clean' && x.bucket === 0) b0++; else if (x.kind === 'clean' && x.bucket === 1) b1++; else bad++;
    }
    return a && a.uci === 'e2e4' && a.bucket === 0 && b && b.uci === 'd2d4' && b.bucket === 1 &&
      bad === 0 && near(b0 / 6000, w0, 0.03) && near(b1 / 6000, 1 - w0, 0.03);
  })());
const kingCands = [{ uci: 'e1d1', scoreWhite: { cp: .2 } }, { uci: 'e1f1', scoreWhite: { cp: -.7 } }];
const quietKing = parseBoard('rnbkn1nr/pppp1ppp/8/8/8/8/PPPP1PPP/RNB1K1NR');
const checkKing = parseBoard('rnbkr1nr/pppp1ppp/8/8/8/8/PPPP1PPP/RNB1K1NR');
const rookB = parseBoard('rnbqkbnr/pppppppp/8/8/8/8/1PPPPPPP/RNBQKBNR');
const rookCands = [{ uci: 'e2e4', scoreWhite: { cp: .2 } }, { uci: 'a1a3', scoreWhite: { cp: -1.8 } }];
check('filter: aimless non-castle king moves stay out of error pools (middlegame)',
  (() => {
    const th = 1 - eM18 - eS18; // blunder pool empty folds into clean
    const p = humanPickMove({ boardBefore: quietKing, side: 'w', candidates: kingCands, elo: 1800,
      complexity: .5, rng: seqRng([th + 0.002]), moveNumber: 20, phase: 'middlegame' });
    const p2 = humanPickMove({ boardBefore: quietKing, side: 'w', candidates: kingCands, elo: 1800,
      complexity: .5, rng: seqRng([th - 0.002, 0]), moveNumber: 20, phase: 'middlegame' });
    return p && p.kind === 'clean' && p.uci === 'e1d1' && p2 && p2.kind === 'clean';
  })(), JSON.stringify(humanPickMove({ boardBefore: quietKing, side: 'w', candidates: kingCands, elo: 1800, complexity: .5, rng: seqRng([1 - eM18 - eS18 + 0.002]), moveNumber: 20, phase: 'middlegame' })));
check('filter: king error is allowed when in check and in the endgame phase',
  (() => {
    // In check the v6.3.3 slip pool is suppressed (mass folds into clean) and
    // the blunder pool is empty here, so clean runs up to 1 - eM.
    const thMid = 1 - eM18;
    const inCheck = humanPickMove({ boardBefore: checkKing, side: 'w', candidates: kingCands, elo: 1800,
      complexity: .5, rng: seqRng([thMid + 0.002]), moveNumber: 20, phase: 'middlegame' });
    const eMend = eM18 * p1800.endgameErrMul;
    const thEnd = 1 - eMend;
    const endgame = humanPickMove({ boardBefore: quietKing, side: 'w', candidates: kingCands, elo: 1800,
      complexity: .5, rng: seqRng([thEnd + 0.002]), moveNumber: 35, phase: 'endgame' });
    return inCheck && inCheck.kind === 'mistake' && inCheck.uci === 'e1f1' &&
      endgame && endgame.kind === 'mistake' && endgame.uci === 'e1f1';
  })());
check('filter: early quiet rook moves stay out of error pools; later/capturing rook moves allowed',
  (() => {
    const eMo = eM18 * p1800.openingErrMul, eSo = eS18 * p1800.openingErrMul;
    const thOpenAllowed = 1 - eMo - eSo;
    const open = humanPickMove({ boardBefore: rookB, side: 'w', candidates: rookCands, elo: 1800,
      complexity: .5, rng: seqRng([thOpenAllowed + 0.002]), moveNumber: 10, phase: 'opening' });
    const mid = humanPickMove({ boardBefore: rookB, side: 'w', candidates: rookCands, elo: 1800,
      complexity: .5, rng: seqRng([1 - eM18 - eS18 + 0.002]), moveNumber: 20, phase: 'middlegame' });
    const capB = parseBoard('rnbqkbnr/pppppppp/8/8/8/p7/1PPPPPPP/RNBQKBNR');
    const capCands = [{ uci: 'e2e4', scoreWhite: { cp: .2 } }, { uci: 'a1a3', scoreWhite: { cp: -1.8 } }];
    const cap = humanPickMove({ boardBefore: capB, side: 'w', candidates: capCands, elo: 1800,
      complexity: .5, rng: seqRng([thOpenAllowed + 0.002]), moveNumber: 10, phase: 'opening' });
    return open && open.kind === 'clean' && open.uci === 'e2e4' &&
      mid && mid.kind === 'mistake' && mid.uci === 'a1a3' &&
      cap && cap.kind === 'mistake' && cap.uci === 'a1a3';
  })());
const multiCands = [
  ['e2e4', 0.20], ['d2d4', 0.18], ['c2c4', 0.16], ['g1f3', 0.14], ['a2a3', 0.02],
  ['e2e3', -0.05], ['d2d3', -0.75], ['b2b3', -1.2], ['f2f3', -3.0], ['f2f4', -4.3],
].map(([uci, cp]) => ({ uci, scoreWhite: { cp } }));
const poolWeightProbe = (() => {
  const elo = 2200, p = humanBandParams(elo);
  const style = { aggression: 1, errorBias: 1, speed: 1, patience: 1, planStickiness: 1, gambitTendency: 1 };
  const threatBefore = humanThreatInfo(start, 'w');
  const plan = humanPlanUpdate(null, start, 'w', { elo, style, moveNumber: null,
    materialDiff: undefined, threatBefore, ply: null });
  const priorOf = (uci) => humanMovePrior({ boardBefore: start, uci, side: 'w', elo, style, plan,
    moveNumber: undefined, phase: undefined, materialDiff: undefined, threatBefore });
  const mistakePool = [['d2d3', 95], ['b2b3', 140]];
  const mw = mistakePool.map(([u, loss]) => priorOf(u) * Math.exp(-Math.max(0, loss - 60) / p.mistakeTempCp));
  const mShare = mw[0] / (mw[0] + mw[1]);
  const blunderPool = [['f2f3', 320], ['f2f4', 450]];
  const bw = blunderPool.map(([u, loss]) => priorOf(u) * Math.exp(-Math.max(0, loss - 200) / p.blunderTempCp));
  const bShare = bw[0] / (bw[0] + bw[1]);
  const base = { boardBefore: start, side: 'w', candidates: multiCands, elo, complexity: 0.5 };
  const m1 = humanPickMove(Object.assign({}, base, { rng: seqRng([p.topCleanProb + 0.001, Math.max(0.001, mShare - 0.02)]) }));
  const m2 = humanPickMove(Object.assign({}, base, { rng: seqRng([p.topCleanProb + 0.001, Math.min(0.999, mShare + 0.02)]) }));
  const b1 = humanPickMove(Object.assign({}, base, { rng: seqRng([p.topCleanProb + p.topMistakeProb + 0.001, Math.max(0.001, bShare - 0.02)]) }));
  const b2 = humanPickMove(Object.assign({}, base, { rng: seqRng([p.topCleanProb + p.topMistakeProb + 0.001, Math.min(0.999, bShare + 0.02)]) }));
  const rng = mulberry32(4111);
  let mTot = 0, mFirst = 0, bTot = 0, bFirst = 0;
  for (let i = 0; i < 40000; i++) {
    const x = humanPickMove(Object.assign({}, base, { rng }));
    if (x.kind === 'mistake') { mTot++; if (x.uci === 'd2d3') mFirst++; }
    else if (x.kind === 'blunder') { bTot++; if (x.uci === 'f2f3') bFirst++; }
  }
  const ok = !!(m1 && m1.kind === 'mistake' && m1.uci === 'd2d3' &&
    m2 && m2.kind === 'mistake' && m2.uci === 'b2b3' &&
    b1 && b1.kind === 'blunder' && b1.uci === 'f2f3' &&
    b2 && b2.kind === 'blunder' && b2.uci === 'f2f4' &&
    mTot > 200 && bTot > 60 &&
    near(mFirst / mTot, mShare, 0.05) && near(bFirst / bTot, bShare, 0.06) &&
    Math.abs(mShare - mw[0] / (mw[0] + mw[1])) < 1e-12);
  const msg = 'mShare=' + mShare.toFixed(3) + ' obs=' + (mFirst / mTot).toFixed(3) +
    ' bShare=' + bShare.toFixed(3) + ' obs=' + (bFirst / bTot).toFixed(3) +
    ' pools m=' + mTot + ' b=' + bTot;
  return { ok, msg };
})();
check('pools: mistake/blunder picks weight prior by exp(-max(0,lossCp-floor)/temp)', poolWeightProbe.ok, poolWeightProbe.msg);

// --- Plans and tilt / form state machine -----------------------------------
console.log('\nPlans, phase and tilt form:');
const queenHangBoard = parseBoard('4k3/8/8/4p3/3Q4/8/8/4K3');
const defendPlan = humanPlanUpdate(null, queenHangBoard, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0 });
const priorsWithPlan = ['d4d2', 'e1f1'].map(u => humanMovePrior({
  boardBefore: queenHangBoard, uci: u, side: 'w', elo: 1400, moveNumber: 20,
  phase: 'middlegame', materialDiff: 0, plan: defendPlan,
}));
const developPlan = { kind: 'develop', side: 'w', startMove: 20, untilMove: 26, targetSide: 'kingside', phase: 'middlegame' };
const priorsDevelop = ['d4d2', 'e1f1'].map(u => humanMovePrior({
  boardBefore: queenHangBoard, uci: u, side: 'w', elo: 1400, moveNumber: 20,
  phase: 'middlegame', materialDiff: 0, plan: developPlan,
}));
check('plan: hanging queen triggers defend plan and boosts saving the piece',
  defendPlan.kind === 'defend' && priorsWithPlan[0] > priorsWithPlan[1] * 2 &&
  priorsWithPlan[0] > priorsDevelop[0] * 1.15,
  'defend ' + priorsWithPlan.map(v => v.toFixed(3)).join('/') + ' develop ' + priorsDevelop.map(v => v.toFixed(3)).join('/'));
check('plan: defend plan is carried in picked moves and saves the queen far more often',
  (() => {
    const rng = mulberry32(6101);
    let saved = 0, ignored = 0, cap = 0, slip = 0;
    const cands = [{ uci: 'd4e5', scoreWhite: { cp: .20 } },
      { uci: 'd4d2', scoreWhite: { cp: .18 } }, { uci: 'e1f1', scoreWhite: { cp: .18 } }];
    for (let i = 0; i < 4000; i++) {
      const p = humanPickMove({ boardBefore: queenHangBoard, side: 'w', candidates: cands, elo: 1400,
        rng, complexity: .4, moveNumber: 20, phase: 'middlegame', materialDiff: 0, plan: defendPlan });
      if (!p) continue;
      if (p.uci === 'd4d2') saved++; else if (p.uci === 'e1f1') ignored++;
      else if (p.kind === 'slip') slip++; else cap++;
    }
    const one = humanPickMove({ boardBefore: queenHangBoard, side: 'w', candidates: [cands[1]],
      elo: 1400, rng: mulberry32(1), complexity: .4, moveNumber: 20, phase: 'middlegame',
      materialDiff: 0, plan: defendPlan });
    return saved > ignored * 1.8 && saved + ignored + cap + slip === 4000 &&
      one && one.plan && one.plan.kind === 'defend';
  })());
check('plan: phase/objective selection (develop/convert/complicate/endgame/defend)',
  (() => {
    const opening = humanPlanUpdate(null, start, 'w', { elo: 1400, moveNumber: 1 });
    const lowMat = parseBoard('4k3/8/8/8/8/8/8/4K3');
    const endg = humanPlanUpdate(null, lowMat, 'w', { elo: 1400, moveNumber: 40 });
    const advMat = parseBoard('4k3/8/8/8/8/8/4Q3/4K3');
    const adv = humanPlanUpdate(null, advMat, 'w', { elo: 1400, moveNumber: 20, materialDiff: 4 });
    const behind = humanPlanUpdate(null, advMat, 'w', { elo: 1400, moveNumber: 20, materialDiff: -4 });
    const idem = humanPlanUpdate(defendPlan, queenHangBoard, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0 });
    return opening.kind === 'develop' && opening.phase === 'opening' && opening.side === 'w' &&
      opening.startMove === 1 && opening.untilMove >= 3 &&
      endg.kind === 'endgame' && endg.phase === 'endgame' &&
      adv.kind === 'convert' && behind.kind === 'complicate' &&
      idem === defendPlan;
  })());
check('plan: stickiness scales the plan duration/expiry',
  (() => {
    const low = humanPlanUpdate(null, queenHangBoard, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0, style: { planStickiness: 0.75 } });
    const high = humanPlanUpdate(null, queenHangBoard, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0, style: { planStickiness: 1.30 } });
    return low.kind === 'defend' && high.kind === 'defend' && high.untilMove > low.untilMove;
  })());
check('plan: humanPhaseOf reports opening/middlegame/endgame/neutral correctly',
  humanPhaseOf(start, 1) === 'opening' && humanPhaseOf(start, 10) === 'opening' &&
  humanPhaseOf(start, 11) === 'middlegame' && humanPhaseOf(start, 30) === 'middlegame' &&
  humanPhaseOf(start, 31) === 'endgame' && humanPhaseOf(start, null) === 'neutral' &&
  humanPhaseOf(parseBoard('4k3/8/8/8/8/8/8/4K3'), null) === 'endgame' &&
  humanPhaseOf(start, null, 'custom') === 'custom');
check('form: clean/mistake/blunder/opponent tilt transition matches the fitted state machine',
  (() => {
    const from5 = humanFormUpdate({ tilt: 0.5, streak: 2 }, { played: true, kind: 'clean' });
    const b0 = humanFormUpdate({ tilt: 0, streak: 0 }, { played: true, kind: 'blunder' });
    const b5 = humanFormUpdate({ tilt: 0.5, streak: 2 }, { played: true, kind: 'blunder' });
    const m0 = humanFormUpdate({ tilt: 0, streak: 0 }, { played: true, kind: 'mistake' });
    const m5 = humanFormUpdate({ tilt: 0.5, streak: 2 }, { played: true, kind: 'mistake' });
    const opp = humanFormUpdate({ tilt: 0.5, streak: 3 }, { played: false });
    const book = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, kind: 'book' });
    const slipM = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, kind: 'slip', slipClass: 'mistake' });
    const slipB = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, kind: 'slip', slipClass: 'blunder' });
    const slipC = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, kind: 'slip', slipClass: 'clean' });
    const legacyB = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, collapsed: true, lossCp: 20 });
    const legacyM = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, lossCp: 70 });
    const legacyC = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, lossCp: 30 });
    const cap = humanFormUpdate({ tilt: 1, streak: 0 }, { played: true, kind: 'blunder' });
    const custom = humanFormUpdate({ tilt: 0.5, streak: 0 }, { played: true, kind: 'blunder' }, { tiltBlunder: 0.5, tiltMistake: 0.2, tiltDecay: 0.5 });
    return near(from5.tilt, 0.5 * 0.72 - 0.015, 1e-9) && from5.streak === 0 &&
      near(b0.tilt, p1400.tiltBlunder, 1e-9) && b0.streak === 1 &&
      near(b5.tilt, 0.5 * p1400.tiltDecay + p1400.tiltBlunder, 1e-9) && b5.streak === 3 &&
      near(m0.tilt, p1400.tiltMistake, 1e-9) && m0.streak === 1 &&
      near(m5.tilt, 0.5 * p1400.tiltDecay + p1400.tiltMistake, 1e-9) && m5.streak === 3 &&
      near(opp.tilt, 0.45, 1e-9) && opp.streak === 3 &&
      near(book.tilt, 0.5 * 0.72 - 0.015, 1e-9) &&
      near(slipM.tilt, 0.5 * p1400.tiltDecay + p1400.tiltMistake, 1e-9) &&
      near(slipB.tilt, 0.5 * p1400.tiltDecay + p1400.tiltBlunder, 1e-9) &&
      near(slipC.tilt, 0.5 * 0.72 - 0.015, 1e-9) &&
      near(legacyB.tilt, 0.5 * p1400.tiltDecay + p1400.tiltBlunder, 1e-9) &&
      near(legacyM.tilt, 0.5 * p1400.tiltDecay + p1400.tiltMistake, 1e-9) &&
      near(legacyC.tilt, 0.5 * 0.72 - 0.015, 1e-9) &&
      near(cap.tilt, 1, 1e-9) && near(custom.tilt, 0.75, 1e-9);
  })());
check('form: band-specific tilt gains apply when params/elo are passed',
  (() => {
    const p2200 = humanBandParams(2200);
    const b = humanFormUpdate({ tilt: 0.2, streak: 0 }, { played: true, kind: 'blunder', elo: 2200 });
    const m = humanFormUpdate({ tilt: 0, streak: 0 }, { played: true, kind: 'mistake' }, p2200);
    return near(b.tilt, 0.2 * p2200.tiltDecay + p2200.tiltBlunder, 1e-9) &&
      near(m.tilt, p2200.tiltMistake, 1e-9) && near(p2200.tiltBlunder, 0.48, 0.011) &&
      near(p2200.tiltMistake, 0.15, 0.011);
  })());
// --- Context multipliers: exact boundary checks against the fit algebra ----
console.log('\nContext multipliers (phase/complexity/pressure/tilt/bias/cap):');
function expectedErrors(elo, ctx) {
  const o = ctx || {}, p = humanBandParams(elo);
  const phase = o.phase === 'opening' || o.phase === 'endgame' ? o.phase : 'neutral';
  const phaseErr = phase === 'opening' ? p.openingErrMul : phase === 'endgame' ? p.endgameErrMul : 1;
  const complexity = o.complexity != null ? Math.max(0, Math.min(1, o.complexity)) : 0.5;
  const compScale = 0.85 + 0.30 * complexity;
  const tilt = Math.max(0, Math.min(1, o.tilt != null ? o.tilt : 0));
  const pressure = Math.max(0, Math.min(1, o.timePressure || 0));
  const eb = o.style && o.style.errorBias != null ? o.style.errorBias : 1;
  const baseMul = (1 + 0.9 * tilt) * phaseErr * compScale;
  let eM = p.topMistakeProb * baseMul * (1 + 0.50 * pressure) * eb;
  let eB = p.topBlunderProb * baseMul * (1 + 0.50 * pressure) * (1 + 0.15 * pressure) * eb;
  let eS = p.slipProb * baseMul * (1 + 0.30 * pressure) * eb;
  const rawTot = eM + eB + eS;
  if (rawTot > 0.50) { const k = 0.50 / rawTot; eM *= k; eB *= k; eS *= k; }
  return { eM, eB, eS, rawTot, pClean: 1 - eM - eB - eS };
}
function verifyContext(elo, ctx) {
  const x = expectedErrors(elo, ctx);
  const base = { boardBefore: start, side: 'w', candidates: fixtureCands, elo,
    complexity: ctx && ctx.complexity != null ? ctx.complexity : 0.5 };
  const mk = (rng) => humanPickMove(Object.assign({}, base, ctx || {}, { rng }));
  // Probe the middle of each class band (the tiny high-band error masses made
  // fixed +0.0015 offsets spill across class boundaries after the v6.3.3 trim).
  const clean = mk(seqRng([x.pClean * 0.5, 0, 0]));
  const mistake = mk(seqRng([x.pClean + x.eM * 0.5]));
  const blunder = mk(seqRng([x.pClean + x.eM + x.eB * 0.5]));
  const slip = mk(seqRng([x.pClean + x.eM + x.eB + x.eS * 0.5, 0, 0]));
  return clean && clean.kind === 'clean' && clean.uci === 'e2e4' &&
    mistake && mistake.kind === 'mistake' && mistake.uci === 'a2a4' &&
    blunder && blunder.kind === 'blunder' && blunder.uci === 'f2f4' &&
    slip && slip.kind === 'slip' && slip.uci === 'b2b4' && slip.slipClass === 'clean';
}
const ctxCases = [
  [100, {}], [600, {}], [1400, {}], [2200, {}], [3000, {}], [3600, {}],
  [600, { phase: 'opening', moveNumber: 5 }], [1400, { phase: 'opening', moveNumber: 5 }],
  [2200, { phase: 'opening', moveNumber: 5 }], [3600, { phase: 'opening', moveNumber: 5 }],
  [600, { phase: 'endgame', moveNumber: 35 }], [1400, { phase: 'endgame', moveNumber: 35 }],
  [2200, { phase: 'endgame', moveNumber: 35 }], [3600, { phase: 'endgame', moveNumber: 35 }],
  [1400, { timePressure: 1 }], [2200, { timePressure: 0.5 }],
  [1400, { tilt: 0.9 }], [3000, { tilt: 0.5 }], [100, { tilt: 1 }],
  [1400, { complexity: 0 }], [1400, { complexity: 1 }], [1400, { complexity: 0.5 }],
  [2200, { style: { errorBias: 1.18 } }], [2200, { style: { errorBias: 0.82 } }],
  [1400, { tilt: 0.6, timePressure: 0.4, complexity: 0.8, phase: 'endgame', moveNumber: 35 }],
  [100, { tilt: 1, timePressure: 1, complexity: 1, phase: 'opening', moveNumber: 5, style: { errorBias: 1.18 } }],
];
let ctxPass = 0;
for (const [elo, ctx] of ctxCases) if (verifyContext(elo, ctx)) ctxPass++;
check('context: all calibrated multiplier cases match exact class boundaries',
  ctxPass === ctxCases.length, ctxPass + '/' + ctxCases.length);
const pCleanNeutral = (e) => expectedErrors(e, {}).pClean;
const pCleanOf = (e, c) => expectedErrors(e, c).pClean;
check('context: 2200 opening cleaner than endgame, both cleaner than neutral baseline',
  pCleanOf(2200, { phase: 'opening' }) > pCleanOf(2200, { phase: 'endgame' }) &&
  pCleanOf(2200, { phase: 'endgame' }) > pCleanNeutral(2200),
  [pCleanNeutral(2200), pCleanOf(2200, { phase: 'endgame' }), pCleanOf(2200, { phase: 'opening' })].map(v => v.toFixed(3)).join(' < '));
check('context: 600 endgames are much cleaner than neutral, openings dirtier',
  pCleanOf(600, { phase: 'endgame' }) > pCleanNeutral(600) &&
  pCleanNeutral(600) > pCleanOf(600, { phase: 'opening' }) &&
  expectedErrors(600, { phase: 'endgame' }).eM + expectedErrors(600, { phase: 'endgame' }).eB <
    (expectedErrors(600, { phase: 'opening' }).eM + expectedErrors(600, { phase: 'opening' }).eB) * 0.5,
  [pCleanOf(600, { phase: 'opening' }), pCleanNeutral(600), pCleanOf(600, { phase: 'endgame' })].map(v => v.toFixed(3)).join(' < '));
check('context: pressure, tilt, complexity and errorBias each raise error mass; cap at 0.50; 1200 stays sane under pressure',
  pCleanNeutral(1400) > pCleanOf(1400, { timePressure: 1 }) &&
  pCleanNeutral(1400) > pCleanOf(1400, { tilt: 0.9 }) &&
  pCleanOf(1400, { complexity: 0 }) > pCleanNeutral(1400) &&
  pCleanOf(1400, { complexity: 1 }) < pCleanNeutral(1400) &&
  pCleanNeutral(2200) > pCleanOf(2200, { style: { errorBias: 1.18 } }) &&
  pCleanNeutral(2200) < pCleanOf(2200, { style: { errorBias: 0.82 } }) &&
  expectedErrors(1200, { timePressure: 0.8 }).pClean >= 0.80 &&
  expectedErrors(1400, { timePressure: 1 }).pClean >= 0.82 &&
  expectedErrors(100, { tilt: 1, timePressure: 1, complexity: 1, phase: 'opening', style: { errorBias: 1.18 } }).pClean >= 0.499,
  [pCleanNeutral(1200), pCleanOf(1200, { timePressure: 0.8 }), pCleanOf(1400, { timePressure: 1 })].map(v => v.toFixed(3)).join('/'));

// --- Natural slip generator: legal, off-list, plausible, risk-weighted -----
console.log('\nSlip generation plausibility audit:');
const slipFixtureConsidered = new Set(fixtureCands.map(c => c.uci));
const slipStart = humanSlipMoves(start, 'w', { elo: 1800, moveNumber: 20, considered: slipFixtureConsidered });
const slipStartMap = Object.fromEntries(slipStart.map(s => [s.uci, s.weight]));
check('slips: start fixture offers the 8 natural off-list moves with fitted weights',
  slipStart.length === 8 &&
  near(slipStartMap.b2b4, 1.23, 0.01) && near(slipStartMap.c2c3, 1.56, 0.01) &&
  near(slipStartMap.f2f3, 1.56, 0.01) && near(slipStartMap.g2g4, 1.23, 0.01) &&
  near(slipStartMap.h2h3, 1.23, 0.01) && near(slipStartMap.h2h4, 1.23, 0.01) &&
  near(slipStartMap.b1a3, 1.76, 0.01) && near(slipStartMap.g1h3, 1.76, 0.01) &&
  slipStart.every(s => slipFixtureConsidered.has(s.uci) === false &&
    legalMoves(start, 'w').includes(s.uci) && s.weight > 0 && s.weight <= 20),
  slipStart.map(s => s.uci + ':' + s.weight.toFixed(2)).join(' '));
const castleBoard = parseBoard('4k3/8/8/8/8/8/8/R3K2R');
const castleSlips = humanSlipMoves(castleBoard, 'w', { elo: 1400, moveNumber: 12 });
check('slips: castling is offered and boosted; non-castle king strolls are never offered',
  castleSlips.some(s => s.uci === 'e1g1' && near(s.weight, 5.46, 0.01)) &&
  castleSlips.some(s => s.uci === 'e1c1' && near(s.weight, 5.46, 0.01)) &&
  !castleSlips.some(s => /^e1(d|e|f)[12]$/.test(s.uci)) &&
  castleSlips.every(s => legalMoves(castleBoard, 'w').includes(s.uci)),
  JSON.stringify(castleSlips));
const onlyKing = parseBoard('4k3/8/8/8/8/8/8/4K3');
check('slips: empty when the only legal moves are king moves',
  humanSlipMoves(onlyKing, 'w', { elo: 1400, moveNumber: 30 }).length === 0 &&
  humanSlipMoves(onlyKing, 'w', { elo: 1400, moveNumber: null }).length === 0 &&
  humanSlipMoves(null, 'w', {}) .length === 0 &&
  humanSlipMoves(start, null, {}) .length === 0);
check('slips: early quiet rook moves excluded; checks/captures and later rook moves allowed',
  (() => {
    const rb = parseBoard('4k3/8/8/8/8/8/8/R3K3');
    const isCastleUci = (u) => u === 'e1c1' || u === 'e1g1';
    const early = humanSlipMoves(rb, 'w', { elo: 1400, moveNumber: 10 });
    const earlyNull = humanSlipMoves(rb, 'w', { elo: 1400, moveNumber: null });
    const late = humanSlipMoves(rb, 'w', { elo: 1400, moveNumber: 25 });
    const quietEarly = early.filter(s => !isCastleUci(s.uci) && !isInCheck(applyUci(rb, s.uci), 'b')).map(s => s.uci);
    const quietNull = earlyNull.filter(s => !isCastleUci(s.uci) && !isInCheck(applyUci(rb, s.uci), 'b')).map(s => s.uci);
    const capB = parseBoard('4k3/8/8/8/8/p7/8/R3K3');
    const capEarly = humanSlipMoves(capB, 'w', { elo: 1400, moveNumber: 10 }).map(s => s.uci);
    return quietEarly.length === 0 && quietNull.length === 0 &&
      early.some(s => s.uci === 'a1a8') && early.some(s => s.uci === 'e1c1') &&
      late.filter(s => /^a1/.test(s.uci)).length >= 5 &&
      capEarly.includes('a1a3');
  })());
check('slips: hanging-piece risk is damped; captures and central development are favoured',
  (() => {
    const nb = parseBoard('4k3/8/8/8/8/2p5/8/1N2K3');
    const sm = Object.fromEntries(humanSlipMoves(nb, 'w', { elo: 1400, moveNumber: 20 })
      .map(s => [s.uci, s.weight]));
    return sm.b1a3 > sm.b1d2 * 2.5 && sm.b1c3 > sm.b1a3 && sm.b1d2 > 0;
  })(), JSON.stringify(Object.fromEntries(humanSlipMoves(parseBoard('4k3/8/8/8/8/2p5/8/1N2K3'), 'w',
    { elo: 1400, moveNumber: 20 }).map(s => [s.uci, +s.weight.toFixed(3)]))));
{
  const positions = [
    [start, 'w'], [castleBoard, 'w'], [parseBoard('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R'), 'w'],
    [parseBoard('4k3/8/8/3p4/8/2N5/8/4K3'), 'w'],
    [parseBoard('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R'), 'b'],
    [checkKing, 'w'],
  ];
  let total = 0, bad = 0, castles = 0;
  for (const [b, side] of positions) {
    for (const mn of [10, 25]) {
      const legal = new Set(legalMoves(b, side));
      const enemy = side === 'w' ? 'b' : 'w';
      for (const s of humanSlipMoves(b, side, { elo: 1400, moveNumber: mn })) {
        total++;
        if (!legal.has(s.uci) || !(s.weight > 0) || !isFinite(s.weight)) { bad++; continue; }
        const fr = 'abcdefgh'.indexOf(s.uci[0]), tr = 'abcdefgh'.indexOf(s.uci[2]);
        const frRank = 8 - Number(s.uci[1]), trRank = 8 - Number(s.uci[3]);
        const mover = b[frRank][fr];
        const t = mover.toLowerCase();
        const target = b[trRank][tr];
        const isCap = !!target && (side === 'w' ? target === target.toLowerCase() : target === target.toUpperCase());
        const isCastle = t === 'k' && Math.abs(tr - fr) === 2;
        const givesCheck = isInCheck(applyUci(b, s.uci), enemy);
        if (t === 'k' && !isCastle) bad++;
        if (t === 'k' && isCastle) castles++;
        if (t === 'r' && !isCastle && !isCap && !givesCheck && (mn == null || mn <= 24)) bad++;
      }
    }
  }
  check('slips: audit across positions has no illegal moves, king strolls or early quiet rooks',
    total > 80 && bad === 0 && castles >= 4,
    'total=' + total + ' bad=' + bad + ' castles=' + castles);
}
check('slips: v6.3.3 quiet back-rank retreats are damped vs active knight moves',
  (() => {
    // Knight on c3 (not on its home rank): quiet retreats to b1/d1 land on the
    // back rank and must be far rarer than normal forward/central moves.
    const nb = parseBoard('4k3/8/8/8/8/2N5/8/4K3');
    const sm = Object.fromEntries(humanSlipMoves(nb, 'w', { elo: 1400, moveNumber: 20 })
      .map(s => [s.uci, s.weight]));
    return sm.c3b1 > 0 && sm.c3d1 > 0 && sm.c3b5 > 0 && sm.c3d5 > 0 &&
      sm.c3b1 < sm.c3b5 * 0.3 && sm.c3d1 < sm.c3d5 * 0.3;
  })());
// --- Think-time model: calibrated per band + deterministic formula checks --
console.log('\nThink-time model:');
const TANK_SEQ = [0.99, 0.5, 0.25, 0.99, 0.5];
const NOTANK_SEQ = [0.99, 0.5, 0.25, 0.5];
const tdelay = (elo, extra, seq) => humanThinkDelayMs(Object.assign({
  elo, mode: 'game', complexity: 0.5, rng: seqRng(seq || TANK_SEQ),
}, extra || {}));
check('timing: neutral deterministic think delay matches base*complexity*lognormal formula at every band (1.0x calibrated base)',
  BANDS36.every(e => {
    const p = humanBandParams(e);
    const expected = Math.round(p.thinkBaseMs * 1.025 * 1.05 *
      Math.exp(-0.5 * p.thinkSigma * p.thinkSigma) * 1.01);
    return humanThinkDelayMs({ elo: e, mode: 'game', complexity: 0.5, rng: seqRng(TANK_SEQ) }) === expected;
  }), [600, 1400, 2200, 3000, 3600].map(e => e + ':' +
    humanThinkDelayMs({ elo: e, mode: 'game', complexity: 0.5, rng: seqRng(TANK_SEQ) })).join(' '));
check('timing: mode scales think time (puzzle x0.8, puzzle-rush x0.45; no-clock game x1.05)',
  (() => {
    const p = p1400;
    const lf = p.thinkBaseMs * 1.025 * Math.exp(-0.5 * p.thinkSigma * p.thinkSigma) * 1.01;
    return humanThinkDelayMs({ elo: 1400, mode: 'puzzle', complexity: 0.5, rng: seqRng(TANK_SEQ) }) === Math.round(lf * 0.8) &&
      humanThinkDelayMs({ elo: 1400, mode: 'puzzle-rush', complexity: 0.5, rng: seqRng(TANK_SEQ) }) === Math.round(lf * 0.45) &&
      humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, rng: seqRng(TANK_SEQ) }) === Math.round(lf * 1.05);
  })());
check('timing: shape multipliers (book/early .42, recapture .32, capture/check .72, critical 1.45, blunder .80, no first-move penalty)',
  (() => {
    const base = tdelay(1400);
    const r = (v) => Math.round(base * v);
    const approx = (a, b) => Math.abs(a - b) <= 1;
    const book = tdelay(1400, { isBook: true }, NOTANK_SEQ);
    const early = tdelay(1400, { moveNumber: 2 }, NOTANK_SEQ);
    const recap = tdelay(1400, { isRecapture: true }, NOTANK_SEQ);
    const cap = tdelay(1400, { isCapture: true }, TANK_SEQ);
    const chk = tdelay(1400, { isCheck: true }, TANK_SEQ);
    const crit = tdelay(1400, { isCritical: true }, TANK_SEQ);
    const blun = tdelay(1400, { isBlunder: true }, TANK_SEQ);
    const first = tdelay(1400, { isFirstMove: true }, TANK_SEQ);
    const mat = tdelay(1400, { materialDiff: -3 }, TANK_SEQ);
    const tilt = tdelay(1400, { tilt: 0.5 }, TANK_SEQ);
    const fast = tdelay(1400, { style: { speed: 0.78 } }, TANK_SEQ);
    const slow = tdelay(1400, { style: { speed: 1.4 } }, TANK_SEQ);
    const c0 = tdelay(1400, { complexity: 0 }, TANK_SEQ);
    const c1 = tdelay(1400, { complexity: 1 }, TANK_SEQ);
    // Openings are never "critical": a book/opening critical flag adds no boost.
    const critOpen = tdelay(1400, { isCritical: true, phase: 'opening' }, NOTANK_SEQ);
    const noCritOpen = tdelay(1400, { phase: 'opening' }, NOTANK_SEQ);
    return approx(book, r(0.42)) && approx(early, r(0.42)) && approx(recap, r(0.32)) &&
      approx(cap, r(0.72)) && approx(chk, r(0.72)) && approx(crit, r(1.45)) &&
      approx(blun, r(0.80)) && approx(first, base) && approx(mat, r(0.85)) &&
      approx(tilt, r(1 - 0.15 * 0.5)) && approx(fast, r(0.78)) && approx(slow, r(1.4)) &&
      approx(c0, Math.round(base * 0.75 / 1.025)) && approx(c1, Math.round(base * 1.30 / 1.025)) &&
      approx(critOpen, noCritOpen);
  })());
check('timing: phase inverted-U (opening and endgame quicker than middlegame, opening slope by Elo)',
  (() => {
    return [600, 1400, 2200, 2800].every(e => {
      const p = humanBandParams(e);
      const en = Math.max(0, Math.min(1, (p.elo - 100) / 3500));
      const base = tdelay(e);
      const op = tdelay(e, { phase: 'opening' }, NOTANK_SEQ);
      const mid = tdelay(e, { phase: 'middlegame' });
      const eg = tdelay(e, { phase: 'endgame' });
      const approx = (a, b) => Math.abs(a - b) <= 2;
      return approx(op, Math.max(180, Math.round(base * (0.62 - 0.26 * en)))) &&
        approx(mid, base) &&
        approx(eg, Math.max(180, Math.round(base * (0.62 - 0.04 * en)))) &&
        op < mid && eg < mid;
    });
  })(), [600, 2200, 2800].map(e => e + ':' + tdelay(e, { phase: 'opening' }, NOTANK_SEQ) + '/' +
    tdelay(e, { phase: 'middlegame' }) + '/' + tdelay(e, { phase: 'endgame' })).join(' '));
check('timing: quick reflex branch (220-560ms snaps, 110-280ms scramble) and quickChance boosts/clamps (incl. first move and fast opponent)',
  (() => {
    function expectChance(elo, o) {
      const p = humanBandParams(elo);
      const myMs = o.myTimeMs != null ? o.myTimeMs : null;
      const fastClock = myMs != null && myMs <= 75000;
      const timeShort = myMs != null && myMs < 15000;
      const earlyMove = o.moveNumber != null && o.moveNumber <= 2;
      let q = p.quickRate;
      if (o.isBook || earlyMove) q += 0.26;
      if (o.isRecapture) q += 0.34; else if (o.isCapture || o.isCheck) q += 0.12;
      if (o.isCritical) q *= 0.25;
      if (o.isBlunder) q += 0.08;
      if (timeShort || fastClock) q += 0.14;
      if (o.phase === 'opening') q += 0.05;
      if (o.phase === 'endgame') q += 0.05;
      if (o.isFirstMove) q += 0.10;
      if (o.oppPaceMs != null && o.oppPaceMs > 0 && o.oppPaceMs <= 800) q += 0.08;
      return Math.max(0, Math.min(0.62, q));
    }
    const cases = [
      [100, {}], [1400, {}], [3600, {}],
      [1400, { isBook: true }], [1400, { moveNumber: 2 }], [1400, { isRecapture: true, isCapture: true }],
      [1400, { isCapture: true }], [1400, { isCheck: true }],
      [1400, { isCritical: true }], [1400, { isBlunder: true }],
      [1400, { phase: 'opening' }], [1400, { phase: 'endgame' }],
      [1400, { isFirstMove: true }], [1400, { oppPaceMs: 700 }], [1400, { oppPaceMs: 1200 }],
      [100, { isCritical: true, isBlunder: true }],
      [3600, { isBook: true, isRecapture: true, isCapture: true, phase: 'opening' }],
      [3600, { isBook: true, isRecapture: true, isCapture: true, isFirstMove: true, phase: 'opening', myTimeMs: 60000 }],
    ];
    const QUICK_MID = 390; // 220 + 0.5 * (560 - 220)
    let ok = 0;
    for (const [elo, flags] of cases) {
      const chance = expectChance(elo, flags);
      const inside = Math.max(0.0001, chance - 0.002);
      const outside = Math.min(0.9999, chance + 0.002);
      const fast = flags.isBook || flags.isRecapture; // tank draw is skipped
      const dIn = humanThinkDelayMs(Object.assign({ elo, mode: 'game', complexity: 0.5,
        rng: seqRng([inside, 0.5]) }, flags));
      const tail = fast ? NOTANK_SEQ : TANK_SEQ;
      const dOut = humanThinkDelayMs(Object.assign({ elo, mode: 'game', complexity: 0.5,
        rng: seqRng([outside, ...tail.slice(1)]) }, flags));
      if (dIn === QUICK_MID && dOut !== QUICK_MID) ok++;
    }
    // Clock-triggered quick draws: 220-560ms normal, 110-280ms in a scramble.
    const shortFast = humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5,
      myTimeMs: 10000, rng: seqRng([0.001, 0.5]) });
    const fastClock = humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5,
      myTimeMs: 60000, rng: seqRng([0.001, 0.5]) });
    const rushQuick = humanThinkDelayMs({ elo: 1400, mode: 'puzzle-rush', complexity: 0.5,
      rng: seqRng([0.001, 0.5]) });
    // The first move CAN be a reflex snap now (like real players at the
    // board) — a 0.0001 roll lands on the 220ms end of the quick branch.
    const firstQuickTry = humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5,
      isFirstMove: true, isBook: true, phase: 'opening', moveNumber: 1,
      rng: seqRng([0.0001, 0.0001, 0.5, 0.5, 0.6]) });
    return ok === cases.length && shortFast === 195 && fastClock === 390 && rushQuick === 390 &&
      firstQuickTry === 220;
  })());
const p14 = p1400;
const base14 = p14.thinkBaseMs * 1.025 * Math.exp(-0.5 * p14.thinkSigma * p14.thinkSigma);
const tcFactorAt = (ms) => Math.max(1, Math.min(1.75, 1 + (ms - 75000) / 300000 * 0.45));
check('timing: clock factors, clock-budget time management, time-control scaling and fast-clock caps',
  (() => {
    const approx = (a, b) => Math.abs(a - b) <= 2;
    const md = (extra) => humanThinkDelayMs(Object.assign({ elo: 1400, mode: 'game', complexity: 0.5,
      rng: seqRng(TANK_SEQ) }, extra));
    // clock-budget factor (complexity .5, no phase => movesLeft 18, share .355)
    const budgetAt = (raw, myMs) => {
      const fast = myMs <= 75000;
      const desired = Math.max(250, (myMs / 18) * 0.355);
      return Math.max(0.5, Math.min(fast ? 1.0 : 1.08, Math.sqrt(desired / Math.max(350, raw))));
    };
    const raw5 = base14 * tcFactorAt(300000);
    const even5 = md({ myTimeMs: 300000, oppTimeMs: 300000 });
    const exp5 = raw5 * budgetAt(raw5, 300000) * 1.01;
    const raw10 = base14 * tcFactorAt(600000);
    const even10 = md({ myTimeMs: 600000, oppTimeMs: 600000 });
    const exp10 = raw10 * budgetAt(raw10, 600000) * 1.01;
    const raw1 = base14 * 0.45;
    const oneMin = md({ myTimeMs: 60000, oppTimeMs: 60000 });
    const exp1 = raw1 * budgetAt(raw1, 60000) * 1.01;
    const rawA = base14 * tcFactorAt(600000) * 1.12;
    const ahead = md({ myTimeMs: 600000, oppTimeMs: 60000 });
    const expAhead = rawA * budgetAt(rawA, 600000) * 1.01;
    const rawShort = base14 * 0.30 * 0.65;
    const short = md({ myTimeMs: 12000, oppTimeMs: 300000 });
    // Under 15s the tank roll is short-circuited, so the jitter draw lands on .99.
    const expShort = rawShort * budgetAt(rawShort, 12000) * (0.88 + 0.99 * 0.26);
    const raw30 = base14 * 0.45 * 0.65;
    const near30 = md({ myTimeMs: 20000, oppTimeMs: 300000 });
    const expNear30 = raw30 * budgetAt(raw30, 20000) * 1.01;
    return approx(even5, exp5) && approx(even10, exp10) && approx(oneMin, exp1) &&
      approx(ahead, expAhead) && approx(short, expShort) && approx(near30, expNear30) &&
      tcFactorAt(600000) <= 1.75 && tcFactorAt(300000) < 1.4 &&
      budgetAt(raw10, 600000) > 1.05 && budgetAt(raw1, 60000) === 1 &&
      budgetAt(rawShort, 12000) < 0.9 &&
      inBounds(even5, 180, 4500) && inBounds(oneMin, 180, 2100) && inBounds(short, 80, 420);
    function inBounds(v, lo, hi) { return v >= lo && v <= hi; }
  })(), '5min=' + tdelay(1400, { myTimeMs: 300000, oppTimeMs: 300000 }) +
  ' 1min=' + tdelay(1400, { myTimeMs: 60000, oppTimeMs: 60000 }));
check('timing: clock-budget time management (hard positions use more of a big clock; openings/bullet are never slowed)',
  (() => {
    const run = (opts) => humanThinkDelayMs(Object.assign({ elo: 1400, mode: 'game', rng: seqRng(TANK_SEQ) }, opts));
    const sig = Math.exp(-0.5 * p14.thinkSigma * p14.thinkSigma);
    const routineBig = run({ complexity: 0.5, phase: 'middlegame', myTimeMs: 600000, oppTimeMs: 600000 });
    const hardBig = run({ complexity: 0.9, phase: 'middlegame', myTimeMs: 600000, oppTimeMs: 600000 });
    const criticalBig = run({ complexity: 0.1, isCritical: true, phase: 'middlegame', myTimeMs: 600000, oppTimeMs: 600000 });
    const routineNoClock = run({ complexity: 0.5, phase: 'middlegame' });
    // Opening book move at 10+0 gets no budget increase: equals the plain
    // phase/book/time-control formula (budget factor clamped at 1.0; the tank
    // roll is skipped for book moves so the jitter lands on .99).
    const bookExp = Math.round(p14.thinkBaseMs * (0.75 + 0.55 * 0.8) * (0.62 - 0.26 * ((1400 - 100) / 3500)) *
      0.42 * tcFactorAt(600000) * sig * (0.88 + 0.99 * 0.26));
    const bookBig = run({ complexity: 0.8, isBook: true, phase: 'opening', moveNumber: 4, myTimeMs: 600000, oppTimeMs: 600000 });
    // Bullet (60s): the budget never slows fast controls down.
    const bulletBig = run({ complexity: 0.5, phase: 'middlegame', myTimeMs: 60000, oppTimeMs: 60000 });
    const bulletExp = Math.round(base14 * 0.45 * 1.01);
    return hardBig > routineBig * 1.2 && criticalBig > routineBig &&
      routineBig > routineNoClock && bookBig === bookExp && bulletBig === bulletExp;
  })(), 'routine/mid/critical=' + [
    humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, phase: 'middlegame', myTimeMs: 600000, oppTimeMs: 600000, rng: seqRng(TANK_SEQ) }),
    humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.9, phase: 'middlegame', myTimeMs: 600000, oppTimeMs: 600000, rng: seqRng(TANK_SEQ) }),
    humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.1, isCritical: true, phase: 'middlegame', myTimeMs: 600000, oppTimeMs: 600000, rng: seqRng(TANK_SEQ) }),
  ].join('/'));
check('timing: AR(1) lag interpolation toward previous think time and clamping at 8s',
  (() => {
    let ok = true;
    for (const [e, prev] of [[600, 3000], [1400, 3000], [3600, 3000], [1400, 200], [1400, 99999]]) {
      const p = humanBandParams(e);
      const rawe = p.thinkBaseMs * 1.025 * 1.05 * Math.exp(-0.5 * p.thinkSigma * p.thinkSigma);
      const rho = p.lagRho * 0.8;
      const prevC = Math.max(100, Math.min(8000, prev));
      const expected = Math.round(Math.exp((1 - rho) * Math.log(rawe) + rho * Math.log(prevC)) * 1.01);
      const obs = humanThinkDelayMs({ elo: e, mode: 'game', complexity: 0.5, prevThinkMs: prev,
        rng: seqRng(TANK_SEQ) });
      if (Math.abs(obs - expected) > 1) ok = false;
    }
    const sameLo = tdelay(1400, { prevThinkMs: 30000 });
    const sameHi = tdelay(1400, { prevThinkMs: 99999 });
    return ok && sameLo === sameHi && tdelay(1400, { prevThinkMs: 200 }) < tdelay(1400, { prevThinkMs: 3000 });
  })());
check('timing: pace matching blends opponent pace with a tight bounded pull; banked clock adds little; <=3.5% fast-clock cap',
  (() => {
    const md = (extra) => humanThinkDelayMs(Object.assign({ elo: 1400, mode: 'game', complexity: 0.5,
      rng: seqRng(TANK_SEQ) }, extra));
    const budgetAt = (raw, myMs) => {
      const fast = myMs <= 75000;
      const desired = Math.max(250, (myMs / 18) * 0.355);
      return Math.max(0.5, Math.min(fast ? 1.0 : 1.08, Math.sqrt(desired / Math.max(350, raw))));
    };
    // Middlegame pace replication: 42% blend toward the opponent's recent
    // pace (clamped to 8s), bounded so a slow/AFK opponent adds at most
    // +40% + 300ms (+20% + 100ms on a fast clock).
    const pace = (raw, oppPace) => Math.min(raw * 0.58 + Math.min(oppPace, 8000) * 0.42, raw * 1.40 + 300);
    const raw5 = base14 * tcFactorAt(300000) * budgetAt(base14 * tcFactorAt(300000), 300000);
    const slow = md({ myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: 2500 });
    const fast = md({ myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: 700 });
    const expSlow = Math.round(pace(raw5, 2500) * 1.01);
    const expFast = Math.round(pace(raw5, 700) * 1.01);
    const raw400 = base14 * tcFactorAt(400000);
    const rawAhead = raw400 * budgetAt(raw400, 400000);
    const aheadPace = md({ myTimeMs: 400000, oppTimeMs: 360000, oppPaceMs: 2000 });
    const expAheadPace = Math.round((pace(rawAhead, 2000) + 160) * 1.01);
    // A huge opponent pace must not pin every move to the cap: bounded pull.
    const afkPace = md({ myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: 120000 });
    const mid2000 = md({ myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: 2000 });
    const bulletSlow = md({ myTimeMs: 55000, oppTimeMs: 55000, oppPaceMs: 4000 });
    const rawB = base14 * 0.45 * budgetAt(base14 * 0.45, 55000);
    // Opening moves lean less on the opponent's pace (20%, capped at 6s,
    // slow bound +25% + 220ms) — an opening opponent's clock use is noisier.
    const opSlow = md({ myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: 2500, phase: 'opening' });
    const opFast = md({ myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: 700, phase: 'opening' });
    return Math.abs(slow - expSlow) <= 2 && Math.abs(fast - expFast) <= 2 &&
      Math.abs(aheadPace - expAheadPace) <= 2 && slow > fast * 1.3 &&
      aheadPace > mid2000 &&
      afkPace > slow && afkPace <= Math.ceil((raw5 * 1.40 + 300) * 1.01) &&
      bulletSlow <= Math.ceil((rawB * 1.20 + 100) * 1.01) &&
      opSlow > opFast && opSlow - opFast < slow - fast;
  })());
check('timing: caps by mode/clock, trimmed opening/book/recapture caps, clock-share limit and floors (normal 180ms, scramble 80ms)',
  (() => {
    const huge = [0.99, 1e-6, 0.01, 0.99, 0.5];
    const h = (extra) => humanThinkDelayMs(Object.assign({ elo: 1400, mode: 'game', complexity: 0.5,
      rng: seqRng(huge) }, extra));
    const norm = h({});
    const longClock = h({ myTimeMs: 600000 });
    const five = h({ myTimeMs: 300000 });
    const one = h({ myTimeMs: 60000 });
    const scramble = h({ myTimeMs: 12000 });
    const tiny = h({ myTimeMs: 1000 });
    const puzzle = h({ mode: 'puzzle' });
    const rush = h({ mode: 'puzzle-rush' });
    const hugeNoTank = [0.99, 1e-6, 0.01, 0.5];
    const oh = (extra) => humanThinkDelayMs(Object.assign({ elo: 1400, mode: 'game', complexity: 1,
      rng: seqRng(hugeNoTank) }, extra));
    const opBook = oh({ phase: 'opening', isBook: true, moveNumber: 5, myTimeMs: 600000, oppTimeMs: 600000 });
    const opNonBook = oh({ phase: 'opening', moveNumber: 6, myTimeMs: 600000, oppTimeMs: 600000 });
    const firstMove = oh({ isFirstMove: true, isBook: true, moveNumber: 1, myTimeMs: 600000, oppTimeMs: 600000 });
    const midGame = oh({ phase: 'middlegame', isCritical: true, myTimeMs: 600000, oppTimeMs: 600000 });
    const recapHuge = oh({ phase: 'middlegame', isCritical: true, isRecapture: true, isCapture: true,
      myTimeMs: 600000, oppTimeMs: 600000 });
    const quickScramble = humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5,
      myTimeMs: 12000, rng: seqRng([0.001, 0.5]) });
    const quickNormal = humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5,
      rng: seqRng([0.001, 0.5]) });
    return norm === 4000 && longClock === 4500 && five === 4500 && one === 2100 &&
      scramble === 420 && tiny === 180 && puzzle === 4500 && rush === 1800 &&
      opBook === 800 && opNonBook === 1200 && firstMove === 800 && midGame === 4500 &&
      recapHuge === 1200 && quickScramble === 195 && quickNormal === 390;
  })());
check('timing: long-think tail is heavier at 2200 (sigma .67) than 600 (sigma .56); quickRate rises at 3000+',
  p2200.thinkSigma > p600.thinkSigma * 1.15 &&
  p3000.quickRate > p2200.quickRate * 2 && p3600.quickRate > p3000.quickRate &&
  p3000.thinkBaseMs < p1400.thinkBaseMs * 0.3 && p3600.thinkBaseMs === 260 &&
  p2200.lagRho > p600.lagRho);
check('timing: realistic 10+0 opening is fast at every band (book max<=800ms avg<=0.7s, non-book opening max<=1200ms avg<=1.2s)',
  BANDS36.every(e => {
    const rng = mulberry32(e + 4321);
    let sumB = 0, sumN = 0, maxB = 0, maxN = 0;
    const n = 400;
    for (let i = 0; i < n; i++) {
      const b = humanThinkDelayMs({ elo: e, mode: 'game', complexity: 0.8, phase: 'opening',
        moveNumber: 4, isBook: true, myTimeMs: 600000, oppTimeMs: 600000, oppPaceMs: 5000, rng });
      const nb = humanThinkDelayMs({ elo: e, mode: 'game', complexity: 0.8, phase: 'opening',
        moveNumber: 7, isBook: false, myTimeMs: 600000, oppTimeMs: 600000, oppPaceMs: 5000, rng });
      sumB += b; sumN += nb; if (b > maxB) maxB = b; if (nb > maxN) maxN = nb;
    }
    return maxB <= 800 && maxN <= 1200 && sumB / n <= 700 && sumN / n <= 1200;
  }), '1200: book avg ' + (() => {
    const rng = mulberry32(1200 + 4321); let s = 0;
    for (let i = 0; i < 400; i++) s += humanThinkDelayMs({ elo: 1200, mode: 'game', complexity: 0.8,
      phase: 'opening', moveNumber: 4, isBook: true, myTimeMs: 600000, oppTimeMs: 600000, oppPaceMs: 5000, rng });
    return Math.round(s / 400) + 'ms';
  })());
check('timing: first move of a game is fast like a real player (snaps allowed, cap 0.8s, avg well under 0.6s)',
  BANDS36.every(e => {
    const rng = mulberry32(e + 77);
    let min = Infinity, max = 0, sum = 0, snaps = 0;
    const n = 400;
    for (let i = 0; i < n; i++) {
      const d = humanThinkDelayMs({ elo: e, mode: 'game', complexity: 0.9, isBook: true,
        isFirstMove: true, phase: 'opening', moveNumber: 1, myTimeMs: 600000, oppTimeMs: 600000, rng });
      if (d < min) min = d; if (d > max) max = d; sum += d;
      if (d <= 560) snaps++;
    }
    return min >= 180 && max <= 800 && sum / n <= 600 && snaps >= 100;
  }));
check('timing: a fast opponent (small oppPaceMs) noticeably speeds up Human Mode via the pace blend',
  (() => {
    const md = (pace) => humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5,
      phase: 'middlegame', myTimeMs: 300000, oppTimeMs: 300000, oppPaceMs: pace, rng: seqRng(TANK_SEQ) });
    return md(500) < md(2000) && md(2000) < md(6000) && md(400) <= Math.round((base14 * tcFactorAt(300000) *
      Math.max(0.5, Math.min(1.08, Math.sqrt((Math.max(250, (300000 / 18) * 0.355)) /
      Math.max(350, base14 * tcFactorAt(300000))))) * 0.58 + 400 * 0.42) * 1.01) + 2;
  })());
check('timing: empirical AR(1) log correlation sits in the calibrated band',
  (() => {
    function ac(elo) {
      const rng = mulberry32(elo + 880);
      let prev = 0; const xs = [], ys = [];
      for (let i = 0; i < 3000; i++) {
        const d = humanThinkDelayMs({ elo, mode: 'game', complexity: rng(), phase: 'middlegame',
          myTimeMs: 300000, oppTimeMs: 300000, prevThinkMs: prev, rng });
        if (prev > 0) { xs.push(Math.log(prev)); ys.push(Math.log(d)); }
        prev = d;
      }
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let num = 0, dx = 0, dy = 0;
      for (let i = 0; i < xs.length; i++) {
        num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2;
      }
      return num / Math.sqrt(dx * dy);
    }
    const a600 = ac(600), a2200 = ac(2200);
    return a600 > 0.15 && a600 < 0.75 && a2200 > a600 && a2200 < 0.75;
  })());
// --- Auto resign and draw decisions -----------------------------------------
console.log('\nAuto resign / draw decisions:');
const p18 = humanBandParams(1800);
check('resign/draw: calibrated per-band thresholds (resignEval, drawEval, drawMoveMin, hazards)',
  (() => {
    const exp = {
      100: [-13.678, 0.900, 50], 600: [-10.133, 0.942, 58], 1400: [-10.723, 0.596, 41],
      1800: [-9.369, 0.300, 52], 2200: [-9.821, 0.712, 43], 3000: [-9.757, 0.500, 52],
      3600: [-8.783, 0.300, 64],
    };
    return BANDS36.every(e => {
      const p = humanBandParams(e);
      return near(p.resignHazard, 0.1, 1e-9) && near(p.drawHazard, 0.05, 1e-9) &&
        p.drawMoveMin === Math.round(p.drawMoveMin) && p.resignEval < -7 && p.resignEval > -16 &&
        p.drawEval >= 0.25 && p.drawEval <= 1 && p.drawMoveMin >= 35 && p.drawMoveMin <= 70 &&
        Object.keys(exp).every(k => e !== +k || (near(p.resignEval, exp[k][0], 0.002) &&
          near(p.drawEval, exp[k][1], 0.002) && p.drawMoveMin === exp[k][2]));
    }) && humanResignDrawDecision({}) === null;
  })(), JSON.stringify([100, 600, 1400, 1800, 2200, 3000, 3600].map(e => {
    const p = humanBandParams(e);
    return [e, +p.resignEval.toFixed(2), +p.drawEval.toFixed(2), p.drawMoveMin];
  })));
const rd = (extra) => humanResignDrawDecision(Object.assign({ elo: 1400 }, extra));
check('resign: lost position resigns only after minResignMove (or unknown move number)',
  JSON.stringify(rd({ evalPov: -12, moveNumber: 20, rng: fixedRng(0.05) })) === '{"action":"resign","reason":"lost-position"}' &&
  rd({ evalPov: -12, moveNumber: 20, rng: fixedRng(0.5) }) === null &&
  rd({ evalPov: -12, moveNumber: 5, rng: fixedRng(0) }) === null &&
  rd({ evalPov: -12, moveNumber: null, rng: fixedRng(0) }).action === 'resign' &&
  rd({ evalPov: -9, moveNumber: 20, rng: fixedRng(0) }) === null &&
  rd({ evalPov: -10.8, moveNumber: 20, rng: fixedRng(0) }).action === 'resign');
check('resign: per-band eval edge, early move block and no-hazard override behave exactly',
  BANDS36.every(e => {
    const p = humanBandParams(e);
    const atEdge = rd({ elo: e, evalPov: p.resignEval + 0.001, moveNumber: 100, rng: fixedRng(0) });
    const past = rd({ elo: e, evalPov: p.resignEval - 0.001, moveNumber: 100, rng: fixedRng(0) });
    const early = rd({ elo: e, evalPov: -20, moveNumber: 7, rng: fixedRng(0) });
    const customLate = rd({ elo: e, evalPov: -20, moveNumber: 7, minResignMove: 7, rng: fixedRng(0) });
    return atEdge === null && past && past.action === 'resign' && early === null &&
      customLate && customLate.action === 'resign' &&
      rd({ elo: e, evalPov: -20, moveNumber: 100, rng: fixedRng(0.0999) }).action === 'resign' &&
      rd({ elo: e, evalPov: -20, moveNumber: 100, rng: fixedRng(0.1001) }) === null &&
      rd({ elo: e, evalPov: -20, moveNumber: 100, resignHazard: 0, rng: fixedRng(0) }) === null &&
      rd({ elo: e, evalPov: -20, moveNumber: 100, resignHazard: 0.5, rng: fixedRng(0.4) }).action === 'resign';
  }));
check('draw: offered only on quiet eval or low clock, never before drawMoveMin',
  JSON.stringify(rd({ evalPov: 0.2, moveNumber: 60, rng: fixedRng(0.02) })) === '{"action":"draw","reason":"equal-position"}' &&
  rd({ evalPov: 0.2, moveNumber: 60, rng: fixedRng(0.5) }) === null &&
  rd({ evalPov: 0.2, moveNumber: 10, rng: fixedRng(0) }) === null &&
  rd({ evalPov: 2, myTimeMs: 20000, moveNumber: 60, rng: fixedRng(0.02) }).action === 'draw' &&
  rd({ evalPov: 2, myTimeMs: 20000, moveNumber: 60, rng: fixedRng(0.02) }).reason === 'low-time' &&
  rd({ evalPov: 2, myTimeMs: 20000, moveNumber: 10, rng: fixedRng(0) }) === null &&
  rd({ evalPov: 2, myTimeMs: 40000, moveNumber: 60, rng: fixedRng(0) }) === null &&
  rd({ evalPov: 2, myTimeMs: 40000, moveNumber: 60, lowTimeMs: 50000, rng: fixedRng(0) }).action === 'draw' &&
  rd({ evalPov: null, myTimeMs: 10000, moveNumber: 60, rng: fixedRng(0) }).action === 'draw' &&
  rd({ evalPov: 0.2, moveNumber: 60, drawHazard: 0, rng: fixedRng(0) }) === null &&
  rd({ evalPov: 0.2, moveNumber: 60, drawHazard: 0.2, rng: fixedRng(0.1) }).action === 'draw');
check('draw: per-band drawEval and drawMoveMin boundaries match the table',
  BANDS36.every(e => {
    const p = humanBandParams(e);
    const outside = rd({ elo: e, evalPov: p.drawEval + 0.001, myTimeMs: 300000, moveNumber: 200, rng: fixedRng(0) });
    const inside = rd({ elo: e, evalPov: p.drawEval - 0.001, myTimeMs: 300000, moveNumber: 200, rng: fixedRng(0) });
    const negInside = rd({ elo: e, evalPov: -(p.drawEval - 0.001), myTimeMs: 300000, moveNumber: 200, rng: fixedRng(0) });
    const early = rd({ elo: e, evalPov: 0, myTimeMs: 300000, moveNumber: p.drawMoveMin - 1, rng: fixedRng(0) });
    const atMin = rd({ elo: e, evalPov: 0, myTimeMs: 300000, moveNumber: p.drawMoveMin, rng: fixedRng(0) });
    const nullMove = rd({ elo: e, evalPov: 0, myTimeMs: 300000, moveNumber: null, rng: fixedRng(0) });
    return outside === null && inside && inside.action === 'draw' && inside.reason === 'equal-position' &&
      negInside && negInside.action === 'draw' && early === null &&
      atMin && atMin.action === 'draw' && nullMove === null;
  }));
check('draw declined: only a lost+late position or very low clock on a bad position resigns',
  JSON.stringify(rd({ evalPov: -12, moveNumber: 20, declinedDraw: true, rng: fixedRng(0.2) })) ===
    '{"action":"resign","reason":"declined-draw-lost"}' &&
  rd({ evalPov: -12, moveNumber: 20, declinedDraw: true, rng: fixedRng(0.3) }) === null &&
  rd({ evalPov: -12, moveNumber: 5, declinedDraw: true, rng: fixedRng(0) }) === null &&
  JSON.stringify(rd({ evalPov: -7, myTimeMs: 20000, moveNumber: 10, declinedDraw: true, rng: fixedRng(0) })) ===
    '{"action":"resign","reason":"declined-draw-low-time"}' &&
  rd({ evalPov: -6.2, myTimeMs: 20000, moveNumber: 10, declinedDraw: true, rng: fixedRng(0) }) === null &&
  rd({ evalPov: -7, myTimeMs: 40000, moveNumber: 10, declinedDraw: true, rng: fixedRng(0) }) === null &&
  rd({ evalPov: 0, myTimeMs: 60000, moveNumber: 60, declinedDraw: true, rng: fixedRng(0) }) === null &&
  rd({ evalPov: -12, moveNumber: 20, declinedDraw: true, resignHazard: 0.5, rng: fixedRng(0.85) }).action === 'resign' &&
  rd({ evalPov: -12, moveNumber: 20, declinedDraw: true, resignHazard: 0.5, rng: fixedRng(0.95) }) === null);
check('draw declined: per-band hazard*2.5 cap and resignEval*0.6 low-clock edge',
  BANDS36.every(e => {
    const p = humanBandParams(e);
    const under = rd({ elo: e, evalPov: -20, moveNumber: 100, declinedDraw: true, rng: fixedRng(0.2499) });
    const over = rd({ elo: e, evalPov: -20, moveNumber: 100, declinedDraw: true, rng: fixedRng(0.2501) });
    const lowTimeBad = rd({ elo: e, evalPov: p.resignEval * 0.6 - 0.01, myTimeMs: 15000, moveNumber: 3,
      declinedDraw: true, rng: fixedRng(0) });
    const lowTimeOk = rd({ elo: e, evalPov: p.resignEval * 0.6 - 0.01, myTimeMs: 35000, moveNumber: 3,
      declinedDraw: true, rng: fixedRng(0) });
    return under && under.action === 'resign' && over === null &&
      lowTimeBad && lowTimeBad.action === 'resign' && lowTimeBad.reason === 'declined-draw-low-time' &&
      lowTimeOk === null;
  }));
check('resign/draw: robustness to missing/garbage inputs', (() => {
  const cases = [
    {}, { elo: 1400 }, { elo: NaN, evalPov: NaN, moveNumber: 'x' }, { elo: 99999, evalPov: -50, moveNumber: 99 },
    { elo: -50, evalPov: 0, moveNumber: 99 }, { evalPov: null, myTimeMs: null, moveNumber: null },
  ];
  return cases.every(c => humanResignDrawDecision(Object.assign({ rng: fixedRng(0) }, c)) === null ||
    typeof humanResignDrawDecision(Object.assign({ rng: fixedRng(0) }, c)).action === 'string');
})());

// --- Expected score and stylised match outcomes -----------------------------
console.log('\nExpected score and decision-quality match:');
check('expected score: Elo logistic formula and symmetry',
  near(humanExpectedScore(1200, 1200), 0.5, 1e-12) &&
  near(humanExpectedScore(1200, 400), 1 / (1 + Math.pow(10, -2)), 1e-12) &&
  near(humanExpectedScore(1200, 1600), 1 / 11, 1e-12) &&
  near(humanExpectedScore(1200, 2000), 1 / 101, 1e-12) &&
  near(humanExpectedScore(600, 1400), 1 / 101, 1e-12) &&
  BANDS36.every(e => near(humanExpectedScore(e, e + 400) + humanExpectedScore(e + 400, e), 1, 1e-12)));
const lossOfPick = (x) => {
  if (!x) return 400;
  if (x.kind === 'slip') return 240;
  if (x.lossCp != null) return x.lossCp;
  if (x.epLoss != null) return x.epLoss * 1000;
  return 100;
};
function simDecisionMatch(eloW, eloB, games, seed, plies) {
  const rng = mulberry32(seed);
  let scoreW = 0, w = 0, d = 0, l = 0;
  const pl = plies || 24;
  for (let g = 0; g < games; g++) {
    let lw = 0, lb = 0;
    for (let i = 0; i < pl; i++) {
      // Same side/POV for both contestants: a symmetric decision-quality bout
      // on the validated start-position candidates (like-for-like).
      const xw = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: eloW,
        complexity: 0.5, rng, moveNumber: 20, phase: 'middlegame' });
      const xb = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: eloB,
        complexity: 0.5, rng, moveNumber: 20, phase: 'middlegame' });
      lw += lossOfPick(xw); lb += lossOfPick(xb);
    }
    if (Math.abs(lw - lb) <= 60) { scoreW += 0.5; d++; }
    else if (lw < lb) { scoreW += 1; w++; }
    else l++;
  }
  return { scoreW: scoreW / games, w, d, l };
}
const mEq = simDecisionMatch(1400, 1400, 600, 77001);
const mHi = simDecisionMatch(2200, 1400, 600, 77002);
const mLo = simDecisionMatch(1400, 2200, 600, 77002);
const mBig = simDecisionMatch(3600, 600, 600, 77003);
const mSmall = simDecisionMatch(600, 1400, 600, 77004);
check('match sim: equal bands split near 50%',
  mEq.scoreW > 0.42 && mEq.scoreW < 0.58 && mEq.w + mEq.d + mEq.l === 600,
  mEq.scoreW.toFixed(3) + ' (W/D/L ' + mEq.w + '/' + mEq.d + '/' + mEq.l + ')');
check('match sim: higher band beats lower band symmetrically',
  mHi.scoreW > 0.70 && mLo.scoreW < 0.30 &&
  near(mHi.scoreW + mLo.scoreW, 1, 0.02) && mLo.scoreW < mHi.scoreW - 0.35,
  '2200v1400=' + mHi.scoreW.toFixed(3) + ' 1400v2200=' + mLo.scoreW.toFixed(3));
check('match sim: larger rating gaps produce ordered, one-sided scorelines',
  mBig.scoreW > mHi.scoreW && mHi.scoreW > mSmall.scoreW &&
  mBig.scoreW > 0.90 && mSmall.scoreW > 0.10 && mSmall.scoreW < 0.40,
  '3600v600=' + mBig.scoreW.toFixed(3) + ' 2200v1400=' + mHi.scoreW.toFixed(3) +
  ' 600v1400=' + mSmall.scoreW.toFixed(3));
check('match sim: higher band commits fewer severe errors than lower band',
  (() => {
    const rng = mulberry32(424242);
    let bad1400 = 0, bad2200 = 0, n = 4000;
    for (let i = 0; i < n; i++) {
      const a = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: 1400,
        complexity: 0.5, rng, moveNumber: 20, phase: 'middlegame' });
      const b = humanPickMove({ boardBefore: start, side: 'w', candidates: fixtureCands, elo: 2200,
        complexity: 0.5, rng, moveNumber: 20, phase: 'middlegame' });
      if (lossOfPick(a) >= 150) bad1400++;
      if (lossOfPick(b) >= 150) bad2200++;
    }
    return bad1400 > bad2200 * 1.25;
  })());

// --- v6.3.0: viral/classic opening repertoire, Human premoves, fast-reply detection ---
console.log('\nHuman repertoire, premoves and fast opponent detection (v6.3.0):');

check('repertoire: expanded named lines (69) cover Alien Gambit, Caro-Kann, King\'s/Queen\'s Gambit, classics, viral gambits',
  HUMAN_REPERTOIRE_LINES.length === 69 &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4g5 h7h6 g5f7 e8f7')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('e2e4 e7e5 f2f4 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('d2d4 d7d5 c2c4 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('c2c4 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('e2e4 e7e5 g1f3 b8c6 f1c4 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('e2e4 e7e5 g1f3 b8c6 f1b5 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('e2e4 c7c5 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('e2e4 c7c6 d2d4 d7d5 e4e5 ')) &&
  HUMAN_REPERTOIRE_LINES.some(l => l.startsWith('d2d4 g8f6 c2c4 g7g6 ')) &&
  ['e2e4', 'd2d4', 'c2c4', 'b1c3', 'g1f3'].every(u => humanRepertoireMoves([]).has(u)),
  HUMAN_REPERTOIRE_LINES.length + ' lines');
check('repertoire: every named line is a legal move sequence from the start position',
  HUMAN_REPERTOIRE_LINES.every(line => {
    let b = start;
    const mvs = line.split(' ');
    for (let i = 0; i < mvs.length; i++) {
      const side = i % 2 === 0 ? 'w' : 'b';
      if (!legalMoves(b, side).includes(mvs[i])) return false;
      b = applyUci(b, mvs[i]);
    }
    return true;
  }));
check('repertoire: all named lines are part of the opening book for Book grading',
  HUMAN_REPERTOIRE_LINES.every(l => OPENING_BOOK_LINES.includes(l)));

check('repertoire: corpus gate humanRepertoireChance is clamped 0.25..0.85 with key corpus rates',
  (() => {
    let inRange = true;
    for (let e = 100; e <= 3600; e += 100) for (const s of ['w', 'b']) {
      const c = humanRepertoireChance(e, s);
      if (!(c >= 0.25 && c <= 0.85)) inRange = false;
    }
    return inRange &&
      near(humanRepertoireChance(100, 'w'), 0.85, 1e-9) &&
      near(humanRepertoireChance(1200, 'w'), 0.25, 1e-9) &&
      near(humanRepertoireChance(1200, 'b'), 0.85, 1e-9) &&
      near(humanRepertoireChance(3000, 'w'), 0.4366667, 1e-6) &&
      near(humanRepertoireChance(3000, 'b'), 0.5464706, 1e-6) &&
      near(humanRepertoireChance(1400, 'w'), 0.0832 / 0.12, 1e-9) &&
      near(humanRepertoireChance(2400, 'b'), 0.1865 / 0.34, 1e-9);
  })(), '3000w=' + humanRepertoireChance(3000, 'w').toFixed(4) + ' 3000b=' + humanRepertoireChance(3000, 'b').toFixed(4));
check('repertoire: humanRepertoirePlan is gated by repertoireWill (legacy callers stay always active)',
  (() => {
    const s0 = { repertoireSeed: 0.5, openingSeed: 0.5 };
    const legacy = humanRepertoirePlan([], 3000, s0);
    const high = humanRepertoirePlan([], 3000, Object.assign({ repertoireWill: 0.99 }, s0));
    const low = humanRepertoirePlan([], 3000, Object.assign({ repertoireWill: 0.10 }, s0));
    const blkHigh = humanRepertoirePlan(['e2e4'], 3000, Object.assign({ repertoireWill: 0.60 }, s0));
    const blkLow = humanRepertoirePlan(['e2e4'], 3000, Object.assign({ repertoireWill: 0.10 }, s0));
    const p1 = humanRepertoirePriority(3, 0.42), p2 = humanRepertoirePriority(3, 0.42);
    return !!legacy && high === null && !!low && blkHigh === null && !!blkLow &&
      p1 === p2 && p1 >= 0 && p1 < 1;
  })());

check('repertoire: seeded Alien Gambit plan plays g5f7 after 1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Ng5 h6',
  (() => {
    const prefix = ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'b1c3', 'd5e4', 'c3e4', 'g8f6', 'e4g5', 'h7h6'];
    const style = { repertoireSeed: 0, openingSeed: 0, repertoireWill: 0 };
    let b = start;
    for (const u of prefix) b = applyUci(b, u);
    const legal = legalMoves(b, 'w');
    const plan = humanRepertoirePlan(prefix, 3000, style);
    const w = humanBookWeights(prefix, 3000, style) || {};
    const base = humanBookWeights(prefix, 3000) || {};
    const after = humanRepertoirePlan(prefix.concat('g5f7'), 3000, style);
    const dev = humanRepertoirePlan(prefix.concat('g5f3'), 3000, style);
    // The unseeded trie/legacy tables never saw this line at 3000 — the
    // repertoire injection is what puts g5f7 on the board.
    return plan && plan.next === 'g5f7' && plan.side === 'w' && plan.pliesLeft === 3 &&
      legal.includes('g5f7') && !(base.g5f7 > 0) &&
      w.g5f7 > 0 && Object.keys(w).every(k => w[k] <= w.g5f7) &&
      after && after.next === 'e8f7' && after.side === 'b' && dev === null;
  })());
check('repertoire: cooperative games follow plan.next legally at every Elo (named-line injection, fallback at line end)',
  (() => {
    let plans = 0, illegal = 0, longLines = 0, firstOk = true;
    for (const elo of [600, 1200, 1800, 2600, 3000]) {
      for (let i = 0; i < 30; i++) {
        const seed = (i + 0.37) / 30;
        const style = { repertoireSeed: seed, openingSeed: seed, repertoireWill: 0 };
        let b = start, h = [], run = 0;
        for (let ply = 0; ply < 10; ply++) {
          const plan = humanRepertoirePlan(h, elo, style);
          if (!plan) break;
          plans++; run++;
          const side = h.length % 2 === 0 ? 'w' : 'b';
          if (!legalMoves(b, side).includes(plan.next)) { illegal++; break; }
          if (ply === 0 && plan.next !== humanPrimaryFirstFromSeed(elo, seed)) firstOk = false;
          // Every planned move is represented in the book weights with a boost.
          const w = humanBookWeights(h, elo, style) || {};
          if (!(w[plan.next] > 0)) illegal++;
          b = applyUci(b, plan.next); h.push(plan.next);
        }
        if (run === 10) longLines++;
      }
    }
    return illegal === 0 && plans > 900 && longLines > 30 && firstOk;
  })());
check('repertoire: as Black the seeded plan selects Caro-Kann (1...c6) and boosts its book weight; gate-off equals base',
  (() => {
    let seed = null;
    for (let i = 0; i < 5000 && seed === null; i++) {
      const s = i / 5000;
      const p = humanRepertoirePlan(['e2e4'], 2000, { repertoireSeed: s, repertoireWill: 0 });
      if (p && p.next === 'c7c6') seed = s;
    }
    if (seed === null) return false;
    const style = { repertoireSeed: seed, repertoireWill: 0 };
    const plan = humanRepertoirePlan(['e2e4'], 2000, style);
    const w = humanBookWeights(['e2e4'], 2000, style) || {};
    const base = humanBookWeights(['e2e4'], 2000) || {};
    const gated = humanBookWeights(['e2e4'], 2000, { repertoireSeed: seed, repertoireWill: 0.99 }) || {};
    return plan.side === 'b' && plan.next === 'c7c6' && w.c7c6 > base.c7c6 &&
      near(gated.c7c6, base.c7c6, 1e-9);
  })());

check('premove chance: corpus instant-move table mapped to 0.06..0.92, opening higher, rises with Elo',
  (() => {
    let openOk = true;
    for (let e = 100; e <= 3600; e += 100) {
      if (humanPremoveChance(e, true) < humanPremoveChance(e, false)) openOk = false;
    }
    return openOk &&
      near(humanPremoveChance(1400, false), 0.11859, 1e-5) &&
      near(humanPremoveChance(1400, true), 0.202965, 1e-5) &&
      near(humanPremoveChance(100, false), 0.102255, 1e-5) &&
      near(humanPremoveChance(3600, true), 0.92, 1e-9) &&
      humanPremoveChance(3000, false) > humanPremoveChance(1000, false) &&
      humanPremoveChance(3000, true) > humanPremoveChance(1000, true);
  })(), '1400: ' + humanPremoveChance(1400, false).toFixed(3) + '/' + humanPremoveChance(1400, true).toFixed(3));
check('premove pick: recapture of an attacked piece is premoved (and only when a safe defender exists)',
  (() => {
    const rec = humanPickPremove({
      board: parseBoard('4k3/8/8/3p4/4N3/3P4/8/4K3'), side: 'w', elo: 1600, history: [],
    });
    const noDef = humanPickPremove({
      board: parseBoard('4k3/8/8/3p4/4N3/8/8/4K3'), side: 'w', elo: 1600, history: [],
    });
    const nothing = humanPickPremove({
      board: parseBoard('4k3/8/8/8/8/8/8/4K3'), side: 'w', elo: 1600, history: [],
    });
    const badSide = humanPickPremove({ board: start, side: null, elo: 1600 });
    return rec && rec.uci === 'd3e4' && rec.reason === 'recapture' && rec.reply === 'd5e4' &&
      noDef === null && nothing === null && badSide === null;
  })());
check('premove pick: pawn-level recaptures are NOT premoved (no premove churn on every attacked pawn)',
  (() => {
    // White pawn e4 is attacked by ...d5xe4 and defended by d3 (the old rule
    // premoved d3e4 every single opponent turn); v6.3.3 only insures pieces
    // worth a minor piece or more.
    const pawnBoard = parseBoard('4k3/8/8/3p4/4P3/3P4/8/4K3');
    const pick = humanPickPremove({ board: pawnBoard, side: 'w', elo: 1600, history: [] });
    return pick === null;
  })());
check('premove pick: forced replies (unique legal answer to an opponent check) are premoved',
  (() => {
    // Black knight d4 can check on b3 (Nd4-b3+); white's ONLY legal reply is
    // a2xb3 (king boxed in by own knight b1 + pawns a2/b2). For any other
    // black move a2b3 is illegal, so the premove can only fire when forced.
    const forcedBoard = parseBoard('7k/8/8/8/3n4/8/PP6/KN6');
    const pick = humanPickPremove({ board: forcedBoard, side: 'w', elo: 1600, history: [] });
    const replies = legalMoves(applyUci(forcedBoard, 'd4b3'), 'w');
    // Same idea without the b1 knight: after ...Nb3+ white has TWO legal
    // answers (Kb1 and axb3), so nothing is forced and nothing is premoved.
    const freeKingBoard = parseBoard('7k/8/8/8/3n4/8/PP6/K7');
    const freePick = humanPickPremove({ board: freeKingBoard, side: 'w', elo: 1600, history: [] });
    const freeReplies = legalMoves(applyUci(freeKingBoard, 'd4b3'), 'w');
    return pick && pick.uci === 'a2b3' && pick.reason === 'forced' && pick.reply === 'd4b3' &&
      replies.length === 1 && freeReplies.length === 2 && freePick === null;
  })());
check('premove pick: guaranteed mate-in-1 (same mating move after EVERY opponent reply) is premoved',
  (() => {
    const mateBoard = parseBoard('8/8/8/3Q4/3p4/5K2/7k/6p1');
    const pick = humanPickPremove({ board: mateBoard, side: 'w', elo: 1600, history: [] });
    return pick && pick.uci === 'd5h5' && pick.reason === 'mate' && pick.reply === null;
  })());
check('premove pick: speculative book / PV / castling guesses are NOT premoved (v6.3.2 forced-only)',
  (() => {
    const afterE4 = applyUci(start, 'e2e4');
    const bookW = { e7e5: 0.6, c7c5: 0.3, e7e6: 0.1 };
    const bookPick = humanPickPremove({ board: afterE4, side: 'w', elo: 1600, history: ['e2e4'], bookWeights: bookW });
    const pvPick = humanPickPremove({ board: afterE4, side: 'w', elo: 1600, history: ['e2e4'],
      bookWeights: bookW, pv: ['e7e5', 'g1f3'] });
    const pvOnly = humanPickPremove({ board: afterE4, side: 'w', elo: 1600, history: ['e2e4'],
      bookWeights: null, pv: ['e7e5', 'g1f3'] });
    // Castling is available and "obvious", but it is legal after every
    // opponent reply without being forced -> never premoved.
    const castlePos = parseBoard('r3k2r/8/8/8/8/8/3PPP2/R3K2R');
    const castlePick = humanPickPremove({ board: castlePos, side: 'w', elo: 1600,
      pv: ['e8g8', 'e1g1'], bookWeights: { e8g8: 1 } });
    return bookPick === null && pvPick === null && pvOnly === null && castlePick === null;
  })());

check('double-ply: exact legal two-ply matcher for quiet moves, capture+recapture, castling, promotion, en passant',
  (() => {
    const dp2 = (a, b) => findDoublePly(start, applyUci(applyUci(start, a), b), 'w', {});
    const q1 = dp2('e2e4', 'e7e5'), q2 = dp2('d2d4', 'd7d5'), q3 = dp2('g1f3', 'g8f6');
    const single = findDoublePly(start, applyUci(start, 'e2e4'), 'w', {});
    // 1.e4 d5 2.exd5 Qxd5 from the position after 1...d5: side-to-move w only.
    const bd5 = applyUci(applyUci(start, 'e2e4'), 'd7d5');
    const bq = applyUci(applyUci(bd5, 'e4d5'), 'd8d5');
    const cap = findDoublePly(bd5, bq, 'w', {});
    const capWrong = findDoublePly(bd5, bq, 'b', {});
    // Castling needs a legal blocked e-file position.
    const cp = parseBoard('r3k2r/8/8/8/8/8/3PPP2/R3K2R');
    const castleBoth = findDoublePly(cp, applyUci(applyUci(cp, 'e1g1'), 'e8g8'), 'w', {});
    const castleQ = findDoublePly(cp, applyUci(applyUci(cp, 'd2d4'), 'e8c8'), 'w', {});
    // Promotion with capture.
    const pp = parseBoard('1r2k3/P7/8/8/8/8/8/4K3');
    const promo = findDoublePly(pp, applyUci(applyUci(pp, 'a7b8q'), 'e8d7'), 'w', {});
    // En passant: ...f7f5 exf6 e.p. (the one-square ...f7f6 exf6 path reaches the same board).
    const epPos = parseBoard('4k3/5p2/8/4P3/8/8/8/4K3');
    const epEnd = applyUci(applyUci(epPos, 'f7f5'), 'e5f6');
    const ep = findDoublePly(epPos, epEnd, 'b', {});
    return q1 && q1.first.uci === 'e2e4' && q1.second.uci === 'e7e5' && q1.epSquare === 'e6' && q1.castleLost === '' &&
      q2 && q2.first.uci === 'd2d4' && q2.second.uci === 'd7d5' && q2.epSquare === 'd6' &&
      q3 && q3.first.uci === 'g1f3' && q3.second.uci === 'g8f6' && q3.epSquare === '-' &&
      single === null && capWrong === null &&
      cap && cap.first.uci === 'e4d5' && cap.first.captured === 'p' && cap.second.uci === 'd8d5' &&
      cap.second.captured === 'P' && cap.castleLost === '' && cap.epSquare === '-' &&
      castleBoth && castleBoth.first.uci === 'e1g1' && castleBoth.second.uci === 'e8g8' &&
      castleBoth.castleLost === 'KQkq' && castleBoth.epSquare === '-' &&
      castleQ && castleQ.first.uci === 'd2d4' && castleQ.second.uci === 'e8c8' &&
      castleQ.castleLost === 'kq' && castleQ.epSquare === '-' &&
      promo && promo.first.uci === 'a7b8q' && promo.first.captured === 'r' &&
      promo.second.uci === 'e8d7' && promo.castleLost === 'kq' &&
      ep && ['f7f6', 'f7f5'].includes(ep.first.uci) && ep.second.uci === 'e5f6' &&
      ep.epSquare === '-' && boardToFenPart(ep.boardAfterSecond) === boardToFenPart(epEnd) &&
      boardToFenPart(cap.boardAfterSecond) === boardToFenPart(bq);
  })());

// --- v6.3.1: premove visual echo / cancelled premove autoplay recovery ---
console.log('\nPremove visual echo and cancelled-premove recovery (v6.3.1):');

check('premove visual echo: recognises the site rendering our premoved piece on its target (quiet, capture, recapture, castle)',
  (() => {
    // Quiet premove d2d4 while black is to move after 1.e4.
    const base = parseBoard('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR');
    const visual = parseBoard('rnbqkbnr/pppppppp/8/8/3PP3/8/PPP2PPP/RNBQKBNR');
    const quiet = isPremoveVisualBoard(base, visual, 'd2d4', 'w');
    // Premove capture e4d5 visual (black pawn on d5 replaced by our pawn).
    const capBase = parseBoard('4k3/p7/8/3p4/4P3/8/8/4K3');
    const capVisual = parseBoard('4k3/p7/8/3P4/8/8/8/4K3');
    const cap = isPremoveVisualBoard(capBase, capVisual, 'e4d5', 'w');
    // Recapture premove e2f3 onto our OWN piece on f3: diffBoards cannot read
    // this (dest stays our colour), so it is classified ambiguous — yet it is
    // still the premove visual and must be ignored.
    const recBase = parseBoard('4k3/8/8/8/6p1/5N2/4P3/4K3');
    const recVisual = parseBoard('4k3/8/8/8/6p1/5P2/8/4K3');
    const rec = isPremoveVisualBoard(recBase, recVisual, 'e2f3', 'w');
    // Castling premove e1g1: king AND rook shown on castled squares.
    const casBase = parseBoard('4k3/8/8/8/8/8/8/4K2R');
    const casVisual = parseBoard('4k3/8/8/8/8/8/8/5RK1');
    const cas = isPremoveVisualBoard(casBase, casVisual, 'e1g1', 'w');
    // Wrong side / opponent move / unrelocated source must NOT match.
    const wrongSide = isPremoveVisualBoard(base, visual, 'd2d4', 'b');
    const oppMove = parseBoard('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR');
    const notVisual = isPremoveVisualBoard(base, capVisual, 'd2d4', 'w');
    const partial = isPremoveVisualBoard(capBase, capVisual, 'e4d5', 'b');
    return quiet && cap && rec && cas && !wrongSide && !notVisual && !partial &&
      diffBoards(recBase, recVisual) === null &&
      classifyBoardTransition(recBase, recVisual).type === 'ambiguous';
  })());

check('cancelled premove: diffing from the clean base gives the opponent move + our turn (not the stale visual board)',
  (() => {
    // Black to move; white premoved e4d5 while black pawn sits on d5.
    const base = parseBoard('4k3/p7/8/3p4/4P3/8/8/4K3');
    const visual = parseBoard('4k3/p7/8/3P4/8/8/8/4K3');
    // ...d5d4 escapes the capture → premove cancelled. Final board.
    const cancelled = parseBoard('4k3/p7/8/8/3pP3/8/8/4K3');
    const cleanDiff = diffBoards(base, cancelled);
    // The old bug diffed visual → cancelled and attributed it to our white
    // pawn (d5e4) leaving side-to-move = black (stall); document that shape.
    const staleDiff = diffBoards(visual, cancelled);
    return isPremoveVisualBoard(base, visual, 'e4d5', 'w') &&
      cleanDiff && cleanDiff.uci === 'd5d4' && cleanDiff.mover === 'b' &&
      findDoublePly(base, cancelled, 'b', {}) === null &&
      staleDiff && staleDiff.mover === 'w';
  })());

check('executed premove: opponent move + our premove is a clean double-ply from the clean base (side stays opponent)',
  (() => {
    const base = parseBoard('4k3/p7/8/3p4/4P3/8/8/4K3');
    // ...a7a6 then exd5 executes.
    const executed = parseBoard('4k3/8/p7/3P4/8/8/8/4K3');
    const dp = findDoublePly(base, executed, 'b', {});
    return dp && dp.first.uci === 'a7a6' && dp.second.uci === 'e4d5' &&
      boardToFenPart(dp.boardAfterSecond) === boardToFenPart(executed);
  })());

check('premove pick: promotion premoves (5-char) are never returned (no picker while opponent moves)',
  (() => {
    const promoBoard = parseBoard('4k3/1P6/8/8/8/8/8/4K3');
    const promoPick = humanPickPremove({
      board: promoBoard, side: 'w', elo: 1600, pv: ['e8d8', 'b7b8q'],
    });
    const bookPromo = humanPickPremove({
      board: promoBoard, side: 'w', elo: 1600, history: [], pv: ['e8d8', 'b7b8q'],
    });
    return promoPick === null && bookPromo === null;
  })());

console.log('\n=== ' + passes + ' passed, ' + failures + ' failed ===');
if (failures > 0) process.exit(1);
