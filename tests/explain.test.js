// Unit tests for the DOM-free chess/explanation logic inside scripts/main.js
// Run: node tests/explain.test.js
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'chess-pure.js'), 'utf8');
const m = src.match(/\/\/ ==== PURE-CHESS-START ====([\s\S]*?)\/\/ ==== PURE-CHESS-END ====/);
if (!m) { console.error('FAIL: pure-chess block markers not found'); process.exit(1); }
const EXTRA_EXPORTS = 'humanRepertoirePlan, humanRepertoirePriority, humanRepertoireChance, humanPremoveChance, humanPickPremove, findDoublePly, detectDoublePly, parsePageBridge';
const api = new Function(m[1] + '\nreturn {START_FEN_PART, parseBoard, applyUci, diffBoards, explainMove, isInCheck, isAttacked, moveLabel, classifyLoss, countChanged, hasBackRankPawn, classifyBoardTransition, inferSideToMoveFromCheck, resolvePuzzleSide, fastMovetimeMs, beastMovetimeMs, humanMovetimeMs, humanBandParams, legalMoves, humanSlipMoves, humanPickMove, humanThinkDelayMs, humanExpectedScore, humanMovePrior, humanBookWeights, humanBookTrust, humanRepertoireMoves, humanFormUpdate, humanNewStyle, humanPhaseOf, humanThreatInfo, humanPlanUpdate, humanPlanPrior, humanFirstMoveShares, humanBookDepthPlies, humanProfileSummary, brilliantPickMove, brilliantAttackScore, brilliantEnPrise, brilliantMovetimeMs, uciToSan, sansToUcis, chessComSpecialFlags, chessComPawnSac, chessComAccuracy, chessComMoveAccuracy, chessComEvalBarPct, moveSacrificeInfoPure, boardNonPawnMaterial, isOpeningPhase, castlingField, castleRightsMissing, mergeCastleLost, castleRightsLostByMove, epSquareAfter, engineFen, fullFenExtras, resolveFenExtras, buildGoCommand, boardToFenPart, expectedFenAfter, castleRookMove, highlightSquares, materialFor, moveSacrificesMaterial, expectedPoints, classifyMove, isBookMove, OPENING_BOOK_LINES, HUMAN_REPERTOIRE_LINES, pickNewGameLabel, ' + EXTRA_EXPORTS + '};')();
const { START_FEN_PART, parseBoard, applyUci, diffBoards, explainMove, isInCheck, isAttacked, moveLabel, classifyLoss, countChanged, hasBackRankPawn, classifyBoardTransition, inferSideToMoveFromCheck, resolvePuzzleSide, fastMovetimeMs, beastMovetimeMs, humanMovetimeMs, humanBandParams, legalMoves, humanSlipMoves, humanPickMove, humanThinkDelayMs, humanExpectedScore, humanMovePrior, humanBookWeights, humanBookTrust, humanRepertoireMoves, humanFormUpdate, humanNewStyle, humanPhaseOf, humanThreatInfo, humanPlanUpdate, humanPlanPrior, humanFirstMoveShares, humanBookDepthPlies, humanProfileSummary, brilliantPickMove, brilliantAttackScore, brilliantEnPrise, brilliantMovetimeMs, uciToSan, sansToUcis, chessComSpecialFlags, chessComPawnSac, chessComAccuracy, chessComMoveAccuracy, chessComEvalBarPct, moveSacrificeInfoPure, boardNonPawnMaterial, isOpeningPhase, castlingField, castleRightsMissing, mergeCastleLost, castleRightsLostByMove, epSquareAfter, engineFen, fullFenExtras, resolveFenExtras, buildGoCommand, boardToFenPart, expectedFenAfter, castleRookMove, highlightSquares, materialFor, moveSacrificesMaterial, expectedPoints, classifyMove, isBookMove, OPENING_BOOK_LINES, HUMAN_REPERTOIRE_LINES, pickNewGameLabel, humanRepertoirePlan, humanRepertoirePriority, humanRepertoireChance, humanPremoveChance, humanPickPremove, findDoublePly, detectDoublePly, parsePageBridge } = api;

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (cond ? '' : '  -> ' + (extra || '')));
  if (!cond) failures++;
}
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const start = parseBoard(START);

// 1. diffBoards: e2e4 from the start position is detected, mover = white
let d = diffBoards(start, applyUci(start, 'e2e4'));
check('diff detects e2e4 by white', !!d && d.uci === 'e2e4' && d.mover === 'w', JSON.stringify(d));

// 2. diffBoards: black reply e7e5
const afterE4 = applyUci(start, 'e2e4');
d = diffBoards(afterE4, applyUci(afterE4, 'e7e5'));
check('diff detects e7e5 by black', !!d && d.uci === 'e7e5' && d.mover === 'b', JSON.stringify(d));

// 3. diffBoards: capture exd5
let b = parseBoard('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR');
d = diffBoards(b, applyUci(b, 'e4d5'));
check('diff detects capture e4d5', !!d && d.uci === 'e4d5' && d.captured === 'p', JSON.stringify(d));

// 4. diffBoards: castling O-O
b = parseBoard('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R');
d = diffBoards(b, applyUci(b, 'e1g1'));
check('diff detects O-O as white castle', !!d && d.mover === 'w' && d.isCastle === 'O-O', JSON.stringify(d));

// 5. Explanation: centre pawn move mentions the centre
let ex = explainMove({ boardBefore: start, uci: 'e2e4', pv: ['e2e4', 'e7e5'], scoreWhiteBefore: { cp: 0.3 }, scoreWhiteAfter: { cp: 0.3 }, mover: 'w', depth: 12 });
check('e2e4 explanation mentions centre', ex.points.some(p => /centre/i.test(p)), ex.points.join(' | '));
check('e2e4 explanation has engine line', ex.points.some(p => /Engine line/.test(p)), ex.points.join(' | '));

// 6. Explanation: scholar's mate threat check (Qxf7+)
b = parseBoard('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR');
ex = explainMove({ boardBefore: b, uci: 'h5f7', pv: ['h5f7'], scoreWhiteBefore: { mate: 1 }, scoreWhiteAfter: { mate: 1 }, mover: 'w', depth: 12 });
check('Qxf7+ explanation mentions capturing pawn / check-or-mate', ex.points.some(p => /Captures the pawn|checkmate/i.test(p)), ex.points.join(' | '));
check("Qxf7+ really gives check", isInCheck(applyUci(b, 'h5f7'), 'b'));

// 7. Explanation: escaping an attacked queen
b = parseBoard('rnb1kbnr/pppp1ppp/8/4p3/4Pq2/5N2/PPPP1PPP/RNBQKB1R'); // black queen attacks e4 pawn... use knight escape below instead
b = parseBoard('rnbqkbnr/pppp1ppp/8/8/3p4/4P3/PPPP1PPP/RNBQKBNR'); // nothing special, fallback must still produce text
ex = explainMove({ boardBefore: b, uci: 'e3d4', pv: [], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 10 });
check('fallback explanation is never empty', ex.points.length >= 1 && ex.points[0].length > 0, JSON.stringify(ex.points));

// 8. Hanging piece gets captured in explanation: Nxe4 wins a pawn
b = parseBoard('rnbqkb1r/pppp1ppp/5n2/8/3PP3/8/PPP2PPP/RNBQKBNR'); // Nf6 attacks e4
ex = explainMove({ boardBefore: b, uci: 'f6e4', pv: [], scoreWhiteBefore: { cp: 0 }, scoreWhiteAfter: { cp: -1 }, mover: 'b', depth: 12 });
check('...Nxe4 explanation mentions capture', ex.points.some(p => /Captures/i.test(p)), ex.points.join(' | '));

// 9. Blunder classification: queen blunder loses ~9 pawns
ex = explainMove({ boardBefore: start, uci: 'e2e4', pv: [], scoreWhiteBefore: { cp: 9 }, scoreWhiteAfter: { cp: 0 }, mover: 'w', depth: 12 });
check('9-pawn swing classified as blunder', classifyLoss(9) === 'Blunder (??)', classifyLoss(9));
check('cpLoss computed from eval swing', ex.cpLoss === 9, String(ex.cpLoss));

// 10. Promotion diff + explanation
b = parseBoard('8/P6k/8/8/8/8/K7/8');
d = diffBoards(b, applyUci(b, 'a7a8q'));
check('diff detects promotion a7a8q', !!d && d.uci === 'a7a8q', JSON.stringify(d));
ex = explainMove({ boardBefore: b, uci: 'a7a8q', pv: [], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 12 });
check('promotion explanation mentions promoting', ex.points.some(p => /Promotes/i.test(p)), ex.points.join(' | '));

// 11. move label is readable
check('moveLabel reads like a human move', /pawn e2→e4/.test(moveLabel(start, 'e2e4')), moveLabel(start, 'e2e4'));

// 12. En passant capture is recognised and explained as such
b = parseBoard('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR'); // black pawn just played d7-d5
ex = explainMove({ boardBefore: b, uci: 'e5d6', pv: ['e5d6'], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 12 });
check('en passant explanation mentions en passant', ex.points.some(p => /en passant/i.test(p)), ex.points.join(' | '));
check('en passant label shows the capture', /en passant\)/.test(ex.label), ex.label);

// 13. "Attacks the queen" names the QUEEN's square, not the destination square
b = parseBoard('4k3/8/4q3/8/N7/8/8/4K3'); // Na4-c5 attacks Qe6
ex = explainMove({ boardBefore: b, uci: 'a4c5', pv: [], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 12 });
check('queen attack names the queen square e6', ex.points.some(p => /Attacks the queen on e6/.test(p)), ex.points.join(' | '));

// 14. Pin: Bd7-line — bishop arrives on b5 pinning the d7 knight to the e8 king
b = parseBoard('4k3/3n4/B7/8/8/8/8/4K3');
ex = explainMove({ boardBefore: b, uci: 'a6b5', pv: ['a6b5'], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 12 });
check('pin explanation mentions the pinned knight on d7', ex.points.some(p => /Pin!/.test(p) && /knight on d7/.test(p)), ex.points.join(' | '));

// 15. Blocking a check: Ng1-e2 interposes on the e-file rook check
b = parseBoard('k7/8/8/8/4r3/8/8/4K1N1');
ex = explainMove({ boardBefore: b, uci: 'g1e2', pv: ['g1e2'], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 12 });
check('block explanation mentions blocking the check', ex.points.some(p => /Blocks the check/.test(p)), ex.points.join(' | '));

// 16. Skewer: Re1 lines up Qe6 with Re8 behind it
b = parseBoard('4r3/8/4q3/8/8/8/8/R5K1');
ex = explainMove({ boardBefore: b, uci: 'a1e1', pv: ['a1e1'], scoreWhiteBefore: null, scoreWhiteAfter: null, mover: 'w', depth: 12 });
check('skewer explanation mentions the skewer', ex.points.some(p => /Skewer!/.test(p)), ex.points.join(' | '));

// 17. Judging the opponent: a blunder that hangs the queen names the punishing reply
b = parseBoard('4k3/p7/8/3q4/5N2/8/8/4K3'); // black plays a6?? and Nxd5 wins the queen
ex = explainMove({ boardBefore: b, uci: 'a7a6', pv: ['a7a6'], scoreWhiteBefore: { cp: 0 }, scoreWhiteAfter: { cp: 5 }, mover: 'b', depth: 12, followUpUci: 'f4d5' });
check('bad opponent move is punished by name', ex.points.some(p => /Punished by knight f4→d5/.test(p)), ex.points.join(' | '));
check('punishment point explains the capture', ex.points.some(p => /Punished by/.test(p) && /captures the queen/i.test(p)), ex.points.join(' | '));

// 18. classifyBoardTransition: a played move vs a brand-new Rush puzzle position
let t = classifyBoardTransition(start, applyUci(start, 'e2e4'));
check('transition: single move classified as move with mover', t.type === 'move' && t.diff.uci === 'e2e4' && t.diff.mover === 'w', JSON.stringify(t));
t = classifyBoardTransition(start, start);
check('transition: identical boards classified as none', t.type === 'none' && t.changed === 0, JSON.stringify(t));
// Next puzzle in Puzzle Rush: dozens of squares change at once, same URL —
// must be a NEW POSITION (re-derive turn), never "alternate the turn".
const rushNext = parseBoard('r1bqk2r/pppp1ppp/2n5/2B1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R');
t = classifyBoardTransition(start, rushNext);
check('transition: mass change classified as new-position', t.type === 'new-position' && t.changed > 5, JSON.stringify(t));
// A piece changing colour in place cannot be a move diff => ambiguous
t = classifyBoardTransition(parseBoard('4k3/8/8/8/4P3/8/8/4K3'), parseBoard('4k3/8/8/8/4p3/8/8/4K3'));
check('transition: colour-flip in place is ambiguous', t.type === 'ambiguous', JSON.stringify(t));
check('countChanged counts differing squares', countChanged(start, applyUci(start, 'e2e4')) === 2);
check('back-rank pawn: white pawn on rank 8 detected (picker open)', hasBackRankPawn('P7/8/8/8/8/8/8/4K2k') === true);
check('back-rank pawn: black pawn on rank 1 detected (picker open)', hasBackRankPawn('4k2K/8/8/8/8/8/8/7p') === true);
check('back-rank pawn: start position has none', hasBackRankPawn('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') === false);
check('back-rank pawn: pawn on rank 7 is fine, not a picker', hasBackRankPawn('4k3/P7/8/8/8/8/8/4K3') === false);
check('back-rank pawn: null/garbage fen is false', hasBackRankPawn(null) === false && hasBackRankPawn('8/8') === false);

// 19. inferSideToMoveFromCheck: exactly one king in check => that side to move
check('in-check inference: white in check => white to move', inferSideToMoveFromCheck(parseBoard('4k3/8/8/8/4r3/8/8/4K3')) === 'w');
check('in-check inference: black in check => black to move', inferSideToMoveFromCheck(parseBoard('4k3/8/8/8/8/8/8/2K1R3')) === 'b');
check('in-check inference: no check => null', inferSideToMoveFromCheck(start) === null);
check('in-check inference: both in check => null', inferSideToMoveFromCheck(parseBoard('R3k3/8/8/8/4r3/8/8/4K3')) === null);

// 20. resolvePuzzleSide: solver is bottom colour, but the BOT may move first
// Black (bot) is in check as White solver at bottom => bot to move, CONFIRMED —
// the old bottom-colour vote got exactly this case wrong.
let r = resolvePuzzleSide(parseBoard('4k3/8/8/8/8/8/8/2K1R3'), 'w');
check('puzzle side: bot-in-check position resolves to bot, confirmed', r.side === 'b' && r.confirmed === true && r.source === 'check', JSON.stringify(r));
// Quiet position, solver is Black (bottom): default guess is solver, UNConfirmed
// (autoplay must wait for an observed move / grace period for this one).
r = resolvePuzzleSide(start, 'b');
check('puzzle side: quiet position defaults to solver, unconfirmed', r.side === 'b' && r.confirmed === false, JSON.stringify(r));
// White solver in check (bot just checked) => solver to move, confirmed
r = resolvePuzzleSide(parseBoard('4k3/8/8/8/4r3/8/8/4K3'), 'w');
check('puzzle side: solver-in-check resolves to solver, confirmed', r.side === 'w' && r.confirmed === true, JSON.stringify(r));

// 21. Full Rush sequence: new puzzle -> bot moves first -> solver replies ->
// bot replies -> solver again. Turn must track every ply via diffs alone.
let seqBoard = rushNext; // arbitrary Rush puzzle position
let seqSide = resolvePuzzleSide(seqBoard, 'w').side;
let seq = [];
for (const uci of ['f3e5', 'c6e5', 'd1h5', 'a7a6']) { // Nf3xe5, Nc6xe5, Qd1-h5, a7-a6 — alternating movers
  const dd = diffBoards(seqBoard, applyUci(seqBoard, uci));
  seq.push(dd && dd.mover);
  seqBoard = applyUci(seqBoard, uci);
}
check('rush sequence movers alternate w,b,w,b via diffs', seq.join(',') === 'w,b,w,b', seq.join(','));

// 22. Fast mode: full-strength time budgets per mode + go-command shape.
check('fast movetime: game 700ms', fastMovetimeMs('game') === 700);
check('fast movetime: puzzle 1000ms', fastMovetimeMs('puzzle') === 1000);
check('fast movetime: puzzle-rush 700ms', fastMovetimeMs('puzzle-rush') === 700);
check('fast go command is time-limited with high depth cap',
  buildGoCommand({ fast: true, mode: 'game', depth: 11 }) === 'go depth 30 movetime 700' &&
  buildGoCommand({ fast: true, mode: 'puzzle-rush', depth: 11 }) === 'go depth 30 movetime 700');
check('balanced go command uses fixed depth',
  buildGoCommand({ fast: false, mode: 'puzzle', depth: 13 }) === 'go depth 13');
// Beast mode: newest NNUE engine, deep search, long per-move budget.
check('beast movetime: game 5000ms', beastMovetimeMs('game') === 5000);
check('beast movetime: puzzle 5000ms', beastMovetimeMs('puzzle') === 5000);
check('beast movetime: puzzle-rush 2500ms', beastMovetimeMs('puzzle-rush') === 2500);
check('beast go command is a deep, long search',
  buildGoCommand({ beast: true, mode: 'game', depth: 11 }) === 'go depth 60 movetime 5000' &&
  buildGoCommand({ beast: true, mode: 'puzzle-rush', depth: 11 }) === 'go depth 60 movetime 2500');
check('beast wins over fast when both are set',
  buildGoCommand({ beast: true, fast: true, mode: 'game' }) === 'go depth 60 movetime 5000');

// 23. Castling autoplay helpers: king must be played ONTO the rook, and the
// verification FEN must require the rook to actually move.
b = parseBoard('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R');
let cr = castleRookMove(b, 'e1g1');
check('castle O-O: rook h1->f1', !!cr && cr.rookFrom === 'h1' && cr.rookTo === 'f1', JSON.stringify(cr));
cr = castleRookMove(b, 'e8c8');
check('castle O-O-O (black): rook a8->d8', !!cr && cr.rookFrom === 'a8' && cr.rookTo === 'd8', JSON.stringify(cr));
check('non-castle king move is not a castle', castleRookMove(b, 'e1e2') === null);
check('non-king move is not a castle', castleRookMove(b, 'a1a2') === null);
const castleFen = expectedFenAfter(b, 'e1g1');
check('castle expected FEN has rook on f1 and king on g1', castleFen.split('/')[7] === 'R4RK1', castleFen);
check('king-only castle result FAILS expected-FEN verification', castleFen.split('/')[7] !== 'R5KR', castleFen);
check('boardToFenPart round-trips the start position', boardToFenPart(start) === START, boardToFenPart(start));

// 24. Promotion expected FEN: pawn gone, promoted piece on the last rank.
b = parseBoard('8/P6k/8/8/8/8/K7/8');
const promoFen = expectedFenAfter(b, 'a7a8q');
check('promotion expected FEN has queen on a8', promoFen.split('/')[0] === 'Q7', promoFen);
check('promotion is not a castle', castleRookMove(b, 'a7a8q') === null);
const knightFen = expectedFenAfter(b, 'a7a8n');
check('underpromotion expected FEN has knight on a8', knightFen.split('/')[0] === 'N7', knightFen);

// 25. Highlight grid positions (screen col/row 0..7 from top-left), for both
// board orientations. No DOM — this is exactly what the fixed overlay uses.
let hs = highlightSquares('e2e4', false);
check('highlight e2e4 white-bottom: from col4/row6', hs[0].kind === 'from' && hs[0].col === 4 && hs[0].row === 6, JSON.stringify(hs[0]));
check('highlight e2e4 white-bottom: to col4/row4', hs[1].kind === 'to' && hs[1].col === 4 && hs[1].row === 4, JSON.stringify(hs[1]));
hs = highlightSquares('e2e4', true);
check('highlight e2e4 flipped: from col3/row1', hs[0].col === 3 && hs[0].row === 1, JSON.stringify(hs[0]));
check('highlight e2e4 flipped: to col3/row3', hs[1].col === 3 && hs[1].row === 3, JSON.stringify(hs[1]));
hs = highlightSquares('b1c3', false);
check('highlight b1c3: b1 col1/row7, c3 col2/row5', hs[0].col === 1 && hs[0].row === 7 && hs[1].col === 2 && hs[1].row === 5, JSON.stringify(hs));
check('highlight of a null/short move is empty', highlightSquares('', false).length === 0 && highlightSquares(null, false).length === 0);

// 26. Move-quality badges: material arithmetic.
check('start position material is 39 per side',
  materialFor(start, 'w') === 39 && materialFor(start, 'b') === 39,
  materialFor(start, 'w') + '/' + materialFor(start, 'b'));
// A queen "sacrifice" that the king simply takes in the engine line.
b = parseBoard('4k3/8/8/8/8/8/8/3QK3');
check('Qd1-d8+ into Kxd8 counts as a 9-pawn sacrifice',
  moveSacrificesMaterial(b, 'd1d8', ['e8d8']) === 9,
  moveSacrificesMaterial(b, 'd1d8', ['e8d8']));
// A normal developing move is not a sacrifice.
check('e2e4 with ...e7e5 is not a sacrifice',
  moveSacrificesMaterial(start, 'e2e4', ['e7e5']) === 0,
  moveSacrificesMaterial(start, 'e2e4', ['e7e5']));
// An equal trade is not a sacrifice either: Nxe5, dxe5 nets the same material.
b = parseBoard('4k3/8/3p4/4n3/8/3N4/8/4K3');
check('equal knight trade is not a sacrifice',
  moveSacrificesMaterial(b, 'd3e5', ['d6e5']) === 0,
  moveSacrificesMaterial(b, 'd3e5', ['d6e5']));
// Captures ELSEWHERE in the PV are not a sacrifice of the moved piece:
// after 1.e4 e5 2.Nf3, black's ...d6 while White plays Nxe5 is just a pawn move.
b = applyUci(applyUci(applyUci(start, 'e2e4'), 'e7e5'), 'g1f3');
check('pawn move with PV capture elsewhere is not a sacrifice',
  moveSacrificesMaterial(b, 'd7d6', ['f3e5']) === 0,
  moveSacrificesMaterial(b, 'd7d6', ['f3e5']));
// Regression (E2E fake Brilliant): a normal equal exchange of the moved piece
// that the PV immediately recaptures is NOT a piece sacrifice. After
// 1.e4 e5 2.d4 c5 3.dxe5 d6 4.Nf3, the engine line is 4...Nc6 5.Bb5 Bg4
// 6.Nc3 Bxf3 7.Qxf3: 6...Bxf3 takes the knight, 7.Qxf3 takes the bishop back.
b = parseBoard('rnbqkbnr/pp3ppp/3p4/2p1P3/4P3/8/PPP2PPP/RNBQKBNR');
const nf3ExchangePv = ['b8c6', 'f1b5', 'c8g4', 'b1c3', 'g4f3', 'd1f3', 'd6e5', 'f3h5'];
check('Nf3 ...Bxf3 Qxf3 equal exchange is not a sacrifice',
  moveSacrificesMaterial(b, 'g1f3', nf3ExchangePv) === 0,
  moveSacrificesMaterial(b, 'g1f3', nf3ExchangePv));
// Same search data: top move with a flat exchange is Best (★), never Brilliant.
let exBadge = classifyMove({ mover: 'w', bestScoreWhite: { cp: 3.02 }, secondScoreWhite: { cp: 2.96 },
  playedScoreWhite: { cp: 3.02 }, playedIsBest: true,
  sacrifice: moveSacrificesMaterial(b, 'g1f3', nf3ExchangePv), rating: 1800 });
check('equal exchange in PV => Best, not Brilliant', exBadge && exBadge.kind === 'best', JSON.stringify(exBadge));
// But an exchange that does NOT get recaptured still counts as a sacrifice.
b = parseBoard('4k1n1/6p1/8/4P3/8/8/8/4K3');
check('...Nf6 exf6 gxf6 (knight for pawn) counts as a 2-pawn sacrifice',
  moveSacrificesMaterial(b, 'g8f6', ['e5f6', 'g7f6']) === 2,
  moveSacrificesMaterial(b, 'g8f6', ['e5f6', 'g7f6']));
b = parseBoard('6k1/8/8/8/8/3B4/8/4K3');
check('Bxh7+ Kxh7 with nothing recaptured counts as a 3-pawn sacrifice',
  moveSacrificesMaterial(b, 'd3h7', ['g8h7']) === 3,
  moveSacrificesMaterial(b, 'd3h7', ['g8h7']));

// 27. Move classification: Chess.com's published Expected Points table.
let cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: 0.5 }, playedIsBest: true, sacrifice: 0 });
check('engine top move => Best (★)', cm && cm.kind === 'best' && cm.symbol === '★', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: 0.5 }, playedIsBest: false, sacrifice: 0 });
check('equal-eval non-top move => Excellent (not Best)', cm && cm.kind === 'excellent', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: 0.3 }, playedIsBest: false, sacrifice: 0 });
check('~0.018 EP loss => Excellent', cm && cm.kind === 'excellent', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: 0 }, playedIsBest: false, sacrifice: 0 });
check('~0.046 EP loss => Good', cm && cm.kind === 'good', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: -0.5 }, playedIsBest: false, sacrifice: 0 });
check('~0.09 EP loss => Inaccuracy', cm && cm.kind === 'inaccuracy', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: -1.5 }, playedIsBest: false, sacrifice: 0 });
check('~0.18 EP loss => Mistake', cm && cm.kind === 'mistake', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, playedScoreWhite: { cp: -3 }, playedIsBest: false, sacrifice: 0 });
check('~0.28 EP loss => Blunder', cm && cm.kind === 'blunder', JSON.stringify(cm));
// The same cp loss counts for less in an already-decided position (EP model).
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 6 }, playedScoreWhite: { cp: 4.3 }, playedIsBest: false, sacrifice: 0 });
check('1.7 pawn drop while +6 ahead => only Inaccuracy', cm && cm.kind === 'inaccuracy', JSON.stringify(cm));
// Scores are White-POV: Black gaining a pawn (1.0 -> 0.0) lost nothing.
cm = classifyMove({ mover: 'b', bestScoreWhite: { cp: 1.0 }, playedScoreWhite: { cp: 0.0 }, playedIsBest: true, sacrifice: 0 });
check('Black move graded from Black POV', cm && cm.kind === 'best', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: null, playedScoreWhite: { cp: 0 }, playedIsBest: false, sacrifice: 0 });
check('missing eval => no badge', cm === null);
// Expected Points model (Chess.com-aligned): same cp loss counts less when
// the position is already decided.
check('expectedPoints: equal = 50%, +1 pawn ≈ 59%',
  Math.abs(expectedPoints({ cp: 0 }, 'w') - 0.5) < 0.002 &&
  Math.abs(expectedPoints({ cp: 1 }, 'w') - 0.591) < 0.002 &&
  Math.abs(expectedPoints({ cp: 1 }, 'b') - 0.409) < 0.002);

// Brilliant: best/nearly best + a real piece sacrifice, not already winning.
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.2 }, playedScoreWhite: { cp: 0.3 }, playedIsBest: true, sacrifice: 3, rating: 1200 });
check('sound piece sacrifice => Brilliant (!!)', cm && cm.kind === 'brilliant' && cm.symbol === '!!', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 8 }, playedScoreWhite: { cp: 8 }, playedIsBest: true, sacrifice: 9, rating: 1200 });
check('sacrifice while already completely winning => Best', cm && cm.kind === 'best', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.2 }, playedScoreWhite: { cp: -1.6 }, playedIsBest: true, sacrifice: 3, rating: 1200 });
check('sacrifice leaving a bad position => not Brilliant', cm && cm.kind !== 'brilliant', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.2 }, playedScoreWhite: { cp: 0.1 }, playedIsBest: true, sacrifice: 0, enPrise: true, rating: 1200 });
check('en-prise sacrifice with flat eval => Brilliant', cm && cm.kind === 'brilliant', JSON.stringify(cm));

// --- Brilliant mode: sound attacking sacrifices (never random) ---
const greekBoard = parseBoard('r1bqr1k1/ppp2ppp/2n1p3/3nP3/1b1P4/2NBBN2/PP3PPP/R2Q1RK1');
const greekLines = [
  { uci: 'c3d5', scoreWhite: { cp: 3.32 },
    pv: 'c3d5 e6d5 f3g5 g7g6 g5h7 b4e7 f2f4 f7f5 h7g5 e7g5 f4g5 c6b4'.split(' ') },
  { uci: 'd3h7', scoreWhite: { cp: 3.10 },
    pv: 'd3h7 g8h7 f3g5 h7g6 d1d3 f7f5 e5f6 g6f6 e3d2 e8f8 a1e1 d5c3'.split(' ') },
  { uci: 'f3g5', scoreWhite: { cp: 3.10 },
    pv: 'f3g5 f7f5 c3d5 e6d5 d1h5 h7h6 g5h3 e8f8 a2a3 b4a5 e3h6 g7h6'.split(' ') },
];
const gp = brilliantPickMove({ boardBefore: greekBoard, side: 'w', candidates: greekLines,
  beforeScoreWhite: { cp: 3.0 }, rating: 1200 });
check('brilliant: picks the sound Greek Gift Bxh7+ over the higher-eval non-sacrifice',
  gp && gp.uci === 'd3h7' && gp.brilliant === true && gp.badge && gp.badge.kind === 'brilliant' &&
  gp.sacrifice >= 2 && gp.attack > 1.5 && gp.scoreWhite.cp >= 3.0,
  JSON.stringify(gp && { uci: gp.uci, sac: gp.sacrifice, attack: gp.attack, badge: gp.badge }));
check('brilliant: same-search badge grading agrees with the picked Brilliant line',
  (() => {
    if (!gp) return false;
    const badge = classifyMove({
      mover: 'w', bestScoreWhite: greekLines[0].scoreWhite, playedScoreWhite: gp.scoreWhite,
      secondScoreWhite: greekLines[1].scoreWhite, playedIsBest: false,
      sacrifice: moveSacrificesMaterial(greekBoard, gp.uci, gp.pv.slice(1)),
      enPrise: brilliantEnPrise(greekBoard, 'w', gp.uci, gp.pv.slice(1)), rating: 1200,
    });
    return badge && badge.kind === 'brilliant';
  })());
const unsound = brilliantPickMove({ boardBefore: greekBoard, side: 'w',
  candidates: [greekLines[0], Object.assign({}, greekLines[1], { scoreWhite: { cp: -1.6 } })],
  beforeScoreWhite: { cp: 3.0 }, rating: 1200 });
check('brilliant: rejects an unsound sacrifice that worsens the position',
  unsound && unsound.uci === 'c3d5' && !unsound.brilliant, JSON.stringify(unsound && { uci: unsound.uci, brilliant: unsound.brilliant }));
const wonLines = [
  { uci: 'd3h7', scoreWhite: { cp: 8.0 }, pv: greekLines[1].pv },
  { uci: 'c3d5', scoreWhite: { cp: 8.1 }, pv: greekLines[0].pv },
];
const won = brilliantPickMove({ boardBefore: greekBoard, side: 'w', candidates: wonLines,
  beforeScoreWhite: { cp: 8.0 }, rating: 1200 });
check('brilliant: no pointless sacrifice in an already completely winning position',
  won && won.uci === 'c3d5' && !won.brilliant, JSON.stringify(won && { uci: won.uci, brilliant: won.brilliant }));
check('brilliant go command: turbo 2.5s search (1.5s rush, 500ms bullet), depth 60',
  brilliantMovetimeMs('game') === 2500 && brilliantMovetimeMs('game', 60000) === 500 &&
  brilliantMovetimeMs('game', 12000) === 300 && brilliantMovetimeMs('puzzle-rush') === 1500 &&
  buildGoCommand({ brilliant: true, mode: 'game' }) === 'go depth 60 movetime 2500');
// v5.2: more sound brilliants via wider Good-or-better sacrifice tolerance
// (0.05 EP instead of 0.02) and a broader genuine en-prise definition.
const offerBoard = parseBoard('6k1/8/4n3/8/8/2P5/8/3QK3');
check('brilliant: en prise detects a queen offered to a cheaper knight even when pawn-defended',
  brilliantEnPrise(offerBoard, 'w', 'd1d4', []) === true);
check('brilliant: default grading still rejects a 0.04 EP loss sacrificial move, Brilliant mode accepts it',
  (() => {
    const cmStrict = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 },
      playedScoreWhite: { cp: 0.02 }, playedIsBest: false, sacrifice: 0, enPrise: true, rating: 1000 });
    const cmBrilliant = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 },
      playedScoreWhite: { cp: 0.02 }, playedIsBest: false, sacrifice: 0, enPrise: true,
      rating: 1000, epTolerance: 0.05 });
    return cmStrict && cmStrict.kind !== 'brilliant' && cmBrilliant && cmBrilliant.kind === 'brilliant';
  })());
// Real SF19 depth-20 MultiPV lines: Fried Liver knight sac + deeper Greek Gift.
const friedBoard = parseBoard('r1bqkb1r/ppp1pppp/8/3n2N1/2B5/8/PPPP1PPP/RNBQK2R');
const friedLines = [
  { uci: 'd1f3', scoreWhite: { cp: 7.79 },
    pv: 'd1f3 c8e6 b1c3 c7c6 g5e6 f7e6 c3e4 g7g6 e1g1 f8g7 d2d3 h8f8'.split(' ') },
  { uci: 'g5f7', scoreWhite: { cp: 7.78 },
    pv: 'g5f7 e8f7 d1f3 f7e8 c4d5 d8d7 d2d3 d7f5 c1e3 g7g5 b1d2 g5g4'.split(' ') },
];
const fp = brilliantPickMove({ boardBefore: friedBoard, side: 'w', candidates: friedLines,
  beforeScoreWhite: { cp: 7.0 }, rating: 1000, epTolerance: 0.05 });
check('brilliant: Fried Liver 6.Nxf7 knight sac is chosen and grades Brilliant (!!)',
  fp && fp.uci === 'g5f7' && fp.brilliant && fp.badge && fp.badge.kind === 'brilliant' &&
  fp.sacrifice >= 2 && fp.scoreWhite.cp > 7.5, JSON.stringify(fp && { uci: fp.uci, sac: fp.sacrifice, badge: fp.badge }));
const greekDeep = [
  { uci: 'c3d5', scoreWhite: { cp: 3.93 }, pv: greekLines[0].pv },
  { uci: 'd3h7', scoreWhite: { cp: 3.25 }, pv: greekLines[1].pv },
];
const gdp = brilliantPickMove({ boardBefore: greekBoard, side: 'w', candidates: greekDeep,
  beforeScoreWhite: { cp: 3.0 }, rating: 1000, epTolerance: 0.05 });
check('brilliant: Good-or-better (<=0.05 EP) tolerance surfaces the Greek Gift even when a quiet line scores higher',
  gdp && gdp.uci === 'd3h7' && gdp.brilliant && gdp.epLoss > 0.02 && gdp.epLoss <= 0.05,
  JSON.stringify(gdp && { uci: gdp.uci, epLoss: gdp.epLoss, badge: gdp.badge }));

// Great: the only good move (every alternative gives up real EP).
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, secondScoreWhite: { cp: -1.2 }, playedScoreWhite: { cp: 0.5 }, playedIsBest: true, sacrifice: 0, rating: 1200 });
check('only good move => Great (!)', cm && cm.kind === 'great' && cm.symbol === '!', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, secondScoreWhite: { cp: -0.8 }, playedScoreWhite: { cp: 0.5 }, playedIsBest: true, sacrifice: 0, rating: 1200 });
check('moderately better move => Best, not Great', cm && cm.kind === 'best', JSON.stringify(cm));
cm = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 }, secondScoreWhite: { cp: 0.4 }, playedScoreWhite: { cp: 0.5 }, playedIsBest: true, sacrifice: 0, rating: 1200 });
check('several near-equal moves => Best, not Great', cm && cm.kind === 'best', JSON.stringify(cm));

// Book: only when the game was observed from move 1.
check('opening book recognises 1.e4 e5', isBookMove(['e2e4', 'e7e5']));
check('opening book rejects a non-book continuation', !isBookMove(['e2e4', 'e7e5', 'g1f3', 'c7c5']));
check('empty history is never Book', !isBookMove([]));
cm = classifyMove({ book: true, mover: 'w' });
check('book move => Book', cm && cm.kind === 'book' && cm.label === 'Book', JSON.stringify(cm));

// Every book line must be legal from the start position.
let bookLegal = true, bookBad = '';
for (const line of OPENING_BOOK_LINES) {
  let bd = parseBoard(START);
  for (const uci of line.split(' ')) {
    const before = boardToFenPart(bd);
    bd = applyUci(bd, uci);
    if (boardToFenPart(bd) === before) { bookLegal = false; bookBad = line + ' @ ' + uci; break; }
  }
  if (!bookLegal) break;
}
check('every opening-book line is legal from the start', bookLegal, bookBad);
// ...and every move is legal per legalMoves(), the generator the repertoire
// path actually uses to validate book choices (catches e.g. en-passant or
// castling assumptions that differ between applyUci and legalMoves).
let bookGenLegal = true, bookGenBad = '';
for (const line of OPENING_BOOK_LINES) {
  let bd = parseBoard(START), side = 'w';
  for (const uci of line.split(' ')) {
    if (!legalMoves(bd, side).includes(uci)) {
      bookGenLegal = false; bookGenBad = line + ' @ ' + uci; break;
    }
    bd = applyUci(bd, uci); side = side === 'w' ? 'b' : 'w';
  }
  if (!bookGenLegal) break;
}
check('every opening-book move is generated by legalMoves()', bookGenLegal, bookGenBad);
// Human think time + Elo expectancy.
check('humanExpectedScore: equal 0.5, -400 ≈ 0.091, +400 ≈ 0.909',
  Math.abs(humanExpectedScore(1200, 1200) - 0.5) < 0.002 &&
  Math.abs(humanExpectedScore(1200, 1600) - 0.0909) < 0.002 &&
  Math.abs(humanExpectedScore(1600, 1200) - 0.9091) < 0.002);
const halfRng = () => 0.5;
const zeroRng = () => 0;
check('humanThinkDelay: never instant (floor 160ms even for rush recapture)',
  humanThinkDelayMs({ elo: 600, mode: 'puzzle-rush', complexity: 0, isRecapture: true, rng: zeroRng }) >= 160);
check('humanThinkDelay: rises with complexity',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 1, rng: halfRng }) >
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0, rng: halfRng }));
check('humanThinkDelay: recapture faster than quiet move',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, isRecapture: true, rng: halfRng }) <
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, rng: halfRng }));
check('humanThinkDelay: Puzzle Rush faster than game',
  humanThinkDelayMs({ elo: 1400, mode: 'puzzle-rush', complexity: 0.5, rng: halfRng }) <
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, rng: halfRng }));
check('humanThinkDelay: much less time than opponent => much faster',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, myTimeMs: 10000, oppTimeMs: 300000, rng: halfRng }) <
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, rng: halfRng }));
check('humanThinkDelay: ahead on the clock => slower (can afford to think)',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, myTimeMs: 600000, oppTimeMs: 60000, rng: halfRng }) >=
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, rng: halfRng }));
check('humanThinkDelay: scramble floor is 80ms, still never instant',
  humanThinkDelayMs({ elo: 1400, mode: 'puzzle-rush', complexity: 0, isRecapture: true, myTimeMs: 8000, oppTimeMs: 600000, rng: zeroRng }) >= 80);
check('humanThinkDelay: slow opponent pace => slower thinking',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, oppPaceMs: 4000, rng: halfRng }) >
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, oppPaceMs: 600, rng: halfRng }));
check('humanThinkDelay: banked clock time gets spent (ahead => slower)',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, oppPaceMs: 4000, myTimeMs: 600000, oppTimeMs: 300000, rng: halfRng }) >
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, oppPaceMs: 4000, rng: halfRng }));
check('humanThinkDelay: behind on clock + slow pace still hurries',
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, oppPaceMs: 4000, myTimeMs: 60000, oppTimeMs: 300000, rng: halfRng }) <
  humanThinkDelayMs({ elo: 1400, mode: 'game', complexity: 0.5, oppPaceMs: 4000, rng: halfRng }));
const constRng42 = () => 0.42;
const thinkWithPrev = (prev) => humanThinkDelayMs({
  elo: 1400, mode: 'game', complexity: 0.5, myTimeMs: 300000, oppTimeMs: 300000,
  prevThinkMs: prev, rng: constRng42,
});
const tPrevLow = thinkWithPrev(200), tPrevHigh = thinkWithPrev(2500);
check('humanThinkDelay: AR(1) previous think pulls the next think (slow streak stays slower)',
  tPrevHigh > tPrevLow * 1.2, tPrevLow + 'ms vs ' + tPrevHigh + 'ms');
const thinkPhase = (phase, moveNumber, elo) => humanThinkDelayMs({
  elo, mode: 'game', complexity: 0.5, phase, moveNumber,
  myTimeMs: 300000, oppTimeMs: 300000, rng: constRng42,
});
const tOpen1400 = thinkPhase('opening', 4, 1400), tMid1400 = thinkPhase('middlegame', 16, 1400);
const tEnd1400 = thinkPhase('endgame', 36, 1400);
check('humanThinkDelay: inverted-U phase timing (opening + endgame quicker than middlegame)',
  tOpen1400 < tMid1400 && tEnd1400 < tMid1400, [tOpen1400, tMid1400, tEnd1400].join(' / '));
const ratioOpen600 = thinkPhase('opening', 4, 600) / thinkPhase('middlegame', 16, 600);
const ratioOpen2200 = thinkPhase('opening', 4, 2200) / thinkPhase('middlegame', 16, 2200);
check('humanThinkDelay: stronger players spend proportionally less time in the opening',
  ratioOpen2200 < ratioOpen600 * 0.85, ratioOpen600.toFixed(2) + ' vs ' + ratioOpen2200.toFixed(2));

// --- Rank push: new-game label priority (same mode first) ---
check('rankPush: New Game beats Rematch',
  pickNewGameLabel(['Rematch', 'New Game']) === 1);
check('rankPush: New Bot beats Rematch (bot games)',
  pickNewGameLabel(['New Bot', 'Rematch']) === 0);
check('rankPush: New Game beats New Bot',
  pickNewGameLabel(['New Bot', 'New Game']) === 1);
check('rankPush: Play Again beats Rematch',
  pickNewGameLabel(['Rematch', 'Play Again']) === 1);
check('rankPush: no suitable label => -1',
  pickNewGameLabel(['Sign Up', 'Log In', 'Close']) === -1 && pickNewGameLabel([]) === -1);
check('rankPush: suffixed label matches by prefix',
  pickNewGameLabel(['Close', 'New Game (10+5)']) === 1);
check('rankPush: bare Next is not trusted by prefix',
  pickNewGameLabel(['Next Move']) === -1);
check('rankPush: current live-game "New 1 min" button beats Rematch',
  pickNewGameLabel(['Game Review', 'New 1 min', 'Rematch']) === 1);
check('rankPush: time-control New labels beat Rematch in any order',
  pickNewGameLabel(['Rematch', 'New 1 min']) === 1 &&
  pickNewGameLabel(['Rematch', 'New 3 min']) === 1 &&
  pickNewGameLabel(['Rematch', 'New 10 min']) === 1 &&
  pickNewGameLabel(['New 10+5', 'Rematch']) === 0 &&
  pickNewGameLabel(['Rematch', 'New 1|0']) === 1 &&
  pickNewGameLabel(['Play 3 min', 'Rematch']) === 0 &&
  pickNewGameLabel(['Rematch', 'New 1']) === 1 &&
  pickNewGameLabel(['\u200BNew\u00a01 min', 'Rematch']) === 0);
check('rankPush: New Game still beats New 1 min',
  pickNewGameLabel(['New 1 min', 'New Game']) === 1 &&
  pickNewGameLabel(['Rematch', 'New Game (10+5)', 'New 1 min']) === 1);
check('rankPush: rematch-offer labels are never treated as New Game',
  pickNewGameLabel(['Accept Rematch']) === -1 &&
  pickNewGameLabel(['Decline Rematch', 'Cancel Rematch']) === -1 &&
  pickNewGameLabel(['Rematch']) === 0);

// --- Castling rights, en-passant square and real engine FEN (v4.6) ---
// The engine used to receive "w - - 0 1" always: it could never generate a
// castle (so it shuffled the king instead) or an en-passant capture.
check('castlingField: start position has all four rights', castlingField(start, '') === 'KQkq', castlingField(start, ''));
check('castlingField: rights vanish with a rook or king off its home square',
  castlingField(parseBoard('4k3/8/8/8/8/8/8/R3K2R'), '') === 'KQ' &&
  castlingField(parseBoard('r3k3/8/8/8/8/8/8/4K3'), '') === 'q' &&
  castlingField(parseBoard('4k3/8/8/8/8/8/8/4K3'), '') === '-');
check('castlingField: revoked mask removes rights even with pieces home',
  castlingField(start, 'KQ') === 'kq' && castlingField(start, 'KQkq') === '-' && castlingField(start, 'Qq') === 'Kk');
check('castleRightsMissing: complement of placement rights (records skipped moves)',
  castleRightsMissing(start) === '' &&
  castleRightsMissing(parseBoard('4k3/8/8/8/8/8/8/R3K3')) === 'Kkq' &&
  castleRightsMissing(parseBoard('r3k3/8/8/8/8/8/8/4K3')) === 'KQk' &&
  castleRightsMissing(parseBoard('4k3/8/8/8/8/8/8/4K3')) === 'KQkq');
check('mergeCastleLost: unions and de-duplicates', mergeCastleLost('KQ', 'kq') === 'KQkq' && mergeCastleLost('K', 'Kq') === 'Kq');
check('castleRightsLostByMove: king move kills both, rook move kills its side',
  castleRightsLostByMove(start, 'e2e4') === '' &&
  castleRightsLostByMove(start, 'e1g1') === 'KQ' &&
  castleRightsLostByMove(start, 'h1h2') === 'K' &&
  castleRightsLostByMove(start, 'a1a2') === 'Q' &&
  castleRightsLostByMove(start, 'a8a7') === 'q' &&
  castleRightsLostByMove(start, 'h8h7') === 'k' &&
  castleRightsLostByMove(start, 'e8e7') === 'kq');
check('castleRightsLostByMove: capturing a rook on its home corner kills that right',
  castleRightsLostByMove(start, 'd5h1') === 'K' && castleRightsLostByMove(start, 'd4a8') === 'q');
check('epSquareAfter: double push leaves the skipped square, anything else "-"',
  epSquareAfter(start, 'e2e4') === 'e3' && epSquareAfter(start, 'd2d4') === 'd3' &&
  epSquareAfter(start, 'e2e3') === '-' && epSquareAfter(start, 'g1f3') === '-' &&
  epSquareAfter(start, 'e7e5') === 'e6' && epSquareAfter(start, 'e4d5') === '-');
check('engineFen: carries castling + en-passant (never the old "- -" default)',
  engineFen(START, 'w', { castling: 'KQkq', ep: '-' }) === START + ' w KQkq - 0 1' &&
  engineFen(START, 'b', { castling: 'KQkq', ep: 'e3' }) === START + ' b KQkq e3 0 1' &&
  engineFen(START, 'w', { castling: 'bogus', ep: 'z9' }) === START + ' w - - 0 1');
let fe = fullFenExtras(START + ' w KQkq e3 0 1', START);
check('fullFenExtras: parses a matching full FEN',
  !!fe && fe.castling === 'KQkq' && fe.ep === 'e3' && fe.side === 'w', JSON.stringify(fe));
check('fullFenExtras: rejects another board, a bad side or a truncated FEN',
  fullFenExtras('4k3/8/8/8/8/8/8/4K3 w - - 0 1', START) === null &&
  fullFenExtras(START + ' x KQkq -', START) === null &&
  fullFenExtras(START + ' w KQkq', START) === null &&
  fullFenExtras(START + ' w ZZZ -', START) === null &&
  fullFenExtras(null, START) === null);
const castleBoard = parseBoard('4k3/8/8/8/8/8/8/R3K2R');
const castleFenPart = '4k3/8/8/8/8/8/8/R3K2R';
let re = resolveFenExtras({ board: castleBoard, fenPart: castleFenPart, side: 'w', lost: '', lastEp: '-' });
check('resolveFenExtras: infers both white castles from placement',
  re.castling === 'KQ' && re.ep === '-' && re.source === 'inferred', JSON.stringify(re));
re = resolveFenExtras({ board: castleBoard, fenPart: castleFenPart, side: 'w', lost: 'K', lastEp: 'e6' });
check('resolveFenExtras: honours tracked revocation + last double push',
  re.castling === 'Q' && re.ep === 'e6', JSON.stringify(re));
re = resolveFenExtras({ board: castleBoard, fenPart: castleFenPart, side: 'w', lost: '', lastEp: '-', pageFen: castleFenPart + ' b KQ - 0 1' });
check('resolveFenExtras: ignores a page FEN for the wrong side',
  re.castling === 'KQ' && re.source === 'inferred', JSON.stringify(re));
re = resolveFenExtras({ board: castleBoard, fenPart: castleFenPart, side: 'w', lost: 'KQ', lastEp: '-', pageFen: castleFenPart + ' w KQ - 0 1' });
check('resolveFenExtras: validated page FEN (matching board + side) is authoritative',
  re.castling === 'KQ' && re.source === 'page', JSON.stringify(re));
const qOnly = parseBoard('4k3/8/8/8/8/8/8/R3K3');
re = resolveFenExtras({ board: qOnly, fenPart: '4k3/8/8/8/8/8/8/R3K3', side: 'w', lost: '', lastEp: '-', pageFen: '4k3/8/8/8/8/8/8/R3K3 w KQ e3 0 1' });
check('resolveFenExtras: page FEN intersected with what the board permits',
  re.castling === 'Q' && re.ep === 'e3', JSON.stringify(re));

check('legalMoves: generates both castles when path clear and unattacked',
  legalMoves(castleBoard, 'w').includes('e1g1') && legalMoves(castleBoard, 'w').includes('e1c1'),
  legalMoves(castleBoard, 'w').join(','));
check('legalMoves: castling honours the castleLost mask',
  legalMoves(castleBoard, 'w', { castleLost: 'K' }).includes('e1c1') &&
  !legalMoves(castleBoard, 'w', { castleLost: 'K' }).includes('e1g1') &&
  !legalMoves(castleBoard, 'w', { castleLost: 'KQ' }).some(u => u === 'e1g1' || u === 'e1c1'));
check('legalMoves: no castling through an attacked square',
  !legalMoves(parseBoard('4k3/8/8/8/8/8/5r2/R3K2R'), 'w').includes('e1g1') &&
  legalMoves(parseBoard('4k3/8/8/8/8/8/5r2/R3K2R'), 'w').includes('e1c1'));
check('legalMoves: no castling out of check or through a blocked square',
  !legalMoves(parseBoard('4k3/8/8/8/4r3/8/8/R3K2R'), 'w').some(u => u === 'e1g1' || u === 'e1c1') &&
  !legalMoves(parseBoard('4k3/8/8/8/8/8/8/R3KB1R'), 'w').includes('e1g1') &&
  legalMoves(parseBoard('4k3/8/8/8/8/8/8/R3KB1R'), 'w').includes('e1c1'));
check('legalMoves: black castles too',
  legalMoves(parseBoard('r3k2r/8/8/8/8/8/8/4K3'), 'b').includes('e8g8') &&
  legalMoves(parseBoard('r3k2r/8/8/8/8/8/8/4K3'), 'b').includes('e8c8'));
check('boardNonPawnMaterial: start is 62, bare kings are 0',
  boardNonPawnMaterial(start) === 62 && boardNonPawnMaterial(parseBoard('4k3/8/8/8/8/8/8/4K3')) === 0);
check('isOpeningPhase: move number <= 16 or lots of material when history unknown',
  isOpeningPhase(start, 5) === true && isOpeningPhase(start, 20) === false &&
  isOpeningPhase(start, null) === true && isOpeningPhase(parseBoard('4k3/8/8/8/8/8/8/4K3'), null) === false);

// --- Human mode: Behavioral Clone band params, legal generator, pick model ---
// 36 bands (100..3600) fitted from the graded Chess.com corpus. Per-band
// values are empirical, so single-step comparisons can be noisy; the checks
// below assert the table contract and the broad calibrated trends.
const hp100 = humanBandParams(100), hp600 = humanBandParams(600), hp1400 = humanBandParams(1400);
const hp2200 = humanBandParams(2200), hp3000 = humanBandParams(3000), hp3600 = humanBandParams(3600);
const avgParam = (from, to, key) => {
  let s = 0, n = 0;
  for (let e = from; e <= to; e += 100) { s += humanBandParams(e)[key]; n++; }
  return s / n;
};
check('human params: error pools and slips fall strongly from beginner to top bands',
  avgParam(100, 600, 'topMistakeProb') > avgParam(3000, 3600, 'topMistakeProb') &&
  avgParam(100, 600, 'topBlunderProb') > avgParam(3000, 3600, 'topBlunderProb') &&
  avgParam(100, 600, 'slipProb') > avgParam(3000, 3600, 'slipProb') &&
  avgParam(100, 600, 'topCleanProb') < avgParam(3000, 3600, 'topCleanProb'),
  JSON.stringify([avgParam(100, 600, 'topCleanProb'), avgParam(3000, 3600, 'topCleanProb')]));
check('human params: blunders are rarer than mistakes, much more so at top bands',
  hp600.mistakeProb > hp600.blunderProb && hp3600.mistakeProb > hp3600.blunderProb * 2.5 &&
  hp2200.mistakeProb > hp2200.blunderProb * 2,
  [hp600.mistakeProb / hp600.blunderProb, hp3600.mistakeProb / hp3600.blunderProb].map(v => v.toFixed(2)).join(' / '));
check('human params: blunder-severity temperature exceeds mistake temperature in every band',
  (() => {
    for (let e = 100; e <= 3600; e += 100) {
      const p = humanBandParams(e);
      if (!(p.mistakeTempCp >= 80 && p.mistakeTempCp <= 400 &&
            p.blunderTempCp >= 140 && p.blunderTempCp <= 700 &&
            p.blunderTempCp > p.mistakeTempCp * 1.5)) return false;
    }
    return true;
  })(), JSON.stringify([hp600.mistakeTempCp, hp600.blunderTempCp, hp3600.mistakeTempCp, hp3600.blunderTempCp]));
check('human params: Elo clamps to 100..3600, with slider top 3700 on the 3600 band',
  hp100.elo === 100 && humanBandParams(50).elo === 100 &&
  humanBandParams(9999).elo === 3600 && humanBandParams(3700).elo === 3600 &&
  humanBandParams(3700).topCleanProb === hp3600.topCleanProb &&
  Math.abs(humanBandParams(1250).topCleanProb - (humanBandParams(1200).topCleanProb + humanBandParams(1300).topCleanProb) / 2) < 1e-12);
check('human params: calibrated timing/opening profile fields interpolate and stay sane',
  (() => {
    const p600 = humanBandParams(600), p1400 = humanBandParams(1400), p2200 = humanBandParams(2200);
    return p600.quickRate < p1400.quickRate && p1400.quickRate < p2200.quickRate &&
      p600.thinkSigma < p1400.thinkSigma && p1400.thinkSigma < p2200.thinkSigma &&
      p600.bookDepth < p1400.bookDepth && p1400.bookDepth < p2200.bookDepth &&
      p600.openingErrMul > p1400.openingErrMul && p1400.openingErrMul > p2200.openingErrMul &&
      p600.endgameErrMul < p1400.endgameErrMul && p600.endgameErrMul < p2200.endgameErrMul &&
      hp600.bookDepth === 11 && hp1400.bookDepth === 16 && hp2200.bookDepth === 21 && hp3000.bookDepth === 26 &&
      Math.abs(hp600.bookTrust - 0.5145) < 1e-9 && Math.abs(hp3600.bookTrust - 0.85) < 1e-9 &&
      p1400.quickRate > 0.05 && p1400.quickRate < 0.4 &&
      p1400.thinkSigma > 0.3 && p1400.thinkSigma < 0.8 &&
      p1400.lagRho >= 0.15 && p1400.lagRho <= 0.65 &&
      p1400.thinkBaseMs >= 260 && p1400.thinkBaseMs <= 1800 &&
      p1400.resignHazard === 0.1 && p1400.drawHazard === 0.05 &&
      hp3600.openingErrMul === 0.43 && hp3600.endgameErrMul === 0.8;
  })());
// --- Behavioral Clone: observed opening tries per band (HUMAN_BAND_OPENINGS) ---
check('profile: first moves follow the observed band tries (e4+d4 dominate, c4/Nf3 grow)',
  (() => {
    const s600 = humanFirstMoveShares(600), s1400 = humanFirstMoveShares(1400), s2200 = humanFirstMoveShares(2200);
    const s3600 = humanFirstMoveShares(3600);
    const sum = Object.values(s600).reduce((a, b) => a + b, 0);
    const off = (s) => (s.c2c4 || 0) + (s.g1f3 || 0);
    return Math.abs(sum - 1) < 1e-9 &&
      s600.e2e4 > 0.58 && s600.e2e4 < 0.63 && s600.d2d4 > 0.28 && s600.d2d4 < 0.33 &&
      Math.abs(s1400.e2e4 - 0.75) < 0.01 && s1400.d2d4 > 0.14 && s1400.d2d4 < 0.18 &&
      s2200.e2e4 > 0.46 && s2200.e2e4 < 0.52 && s2200.d2d4 > 0.37 && s2200.d2d4 < 0.42 &&
      (s600.g2g3 || 0) === 0 && (s600.c2c4 || 0) < 0.02 && (s600.g1f3 || 0) < 0.03 &&
      s600.e2e3 > 0.02 && s2200.e2e3 < s600.e2e3 * 0.5 &&
      off(s2200) > off(s600) * 2 &&
      Math.abs(s3600.e2e4 - 0.60) < 1e-9 && Math.abs(s3600.d2d4 - 0.30) < 1e-9 &&
      Math.abs(s3600.h2h4 - 0.10) < 1e-9;
  })());
check('profile: structured human bot summary matches the band table',
  (() => {
    const s600 = humanProfileSummary(600), s1400 = humanProfileSummary(1400), s2200 = humanProfileSummary(2200);
    return s600.elo === 600 && s2200.elo === 2200 &&
      s600.firstMove.e4 === 60 && s600.firstMove.d4 === 30 &&
      s1400.firstMove.e4 === 75 && s1400.firstMove.d4 === 16 &&
      s2200.firstMove.e4 === 49 && s2200.firstMove.d4 === 39 &&
      s600.bookDepthPlies === 11 && s1400.bookDepthPlies === 16 && s2200.bookDepthPlies === 21 &&
      s600.thinkSigma < s1400.thinkSigma && s1400.thinkSigma < s2200.thinkSigma &&
      s600.quickRate < s1400.quickRate && s1400.quickRate < s2200.quickRate &&
      s600.phase.openingErr > s2200.phase.openingErr &&
      s600.phase.endgameErr < s2200.phase.endgameErr &&
      s600.thinkBaseMs === 1302 && s2200.thinkBaseMs === 1302 &&
      s2200.lagRho > s600.lagRho && s2200.resign.eval > s600.resign.eval &&
      s2200.draw.eval < s600.draw.eval &&
      s600.firstMove.e4 + s600.firstMove.d4 + s600.firstMove.c4 + s600.firstMove.nf3 + s600.firstMove.other >= 99 &&
      s2200.firstMove.e4 + s2200.firstMove.d4 + s2200.firstMove.c4 + s2200.firstMove.nf3 + s2200.firstMove.other >= 99;
  })());
check('openings: black reply mix shifts from 1...e5 to the Sicilian as Elo rises',
  (() => {
    const w600 = humanBookWeights(['e2e4'], 600);
    const w2200 = humanBookWeights(['e2e4'], 2200);
    const norm = (w, u) => {
      const sum = Object.values(w || {}).reduce((a, b) => a + b, 0) || 1;
      return ((w || {})[u] || 0) / sum;
    };
    return w600 && w2200 &&
      norm(w600, 'e7e5') > 0.50 && norm(w2200, 'e7e5') < 0.40 &&
      norm(w2200, 'c7c5') > norm(w600, 'c7c5') * 2 &&
      norm(w600, 'c7c5') > 0.05 && norm(w2200, 'c7c5') > 0.25 &&
      norm(w600, 'd7d5') > 0.12 && norm(w2200, 'd7d5') < 0.14 &&
      norm(w2200, 'c7c6') > norm(w600, 'c7c6');
  })());
check('openings: low-Elo 2.Qh5 (Wayward Queen) is common-ish then vanishes at high Elo',
  (() => {
    const w600 = humanBookWeights(['e2e4', 'e7e5'], 600);
    const w1400 = humanBookWeights(['e2e4', 'e7e5'], 1400);
    const w2200 = humanBookWeights(['e2e4', 'e7e5'], 2200);
    const norm = (w, u) => {
      const sum = Object.values(w || {}).reduce((a, b) => a + b, 0) || 1;
      return ((w || {})[u] || 0) / sum;
    };
    return norm(w600, 'd1h5') > 0.05 && norm(w1400, 'd1h5') < norm(w600, 'd1h5') &&
      norm(w2200, 'd1h5') < 0.01 && norm(w2200, 'g1f3') > 0.60 &&
      norm(w600, 'g1f3') > 0.45 && norm(w600, 'g1f3') < norm(w2200, 'g1f3');
  })());
check('openings: book depth rises with Elo (table 8..26 plies) and never decreases',
  (() => {
    let prev = 0;
    for (let e = 100; e <= 3600; e += 100) {
      const d = humanBookDepthPlies(e);
      if (!(d >= 8 && d <= 26 && d >= prev)) return false;
      prev = d;
    }
    return humanBookDepthPlies(600) === 11 && humanBookDepthPlies(1400) === 16 &&
      humanBookDepthPlies(2200) === 21 && humanBookDepthPlies(3000) === 26 &&
      humanBookDepthPlies(3600) === 26 && humanBookDepthPlies(3700) === 26 &&
      humanBookDepthPlies(600) < humanBookDepthPlies(1000) &&
      humanBookDepthPlies(1000) < humanBookDepthPlies(1400) &&
      humanBookDepthPlies(1400) < humanBookDepthPlies(1800);
  })());
// --- v5: human plans, fear and flow ---
const queenHang = parseBoard('4k3/8/8/4p3/3Q4/8/8/4K3');
check('threats: detects a hanging queen (danger >= 0.5, material at risk)',
  (() => {
    const t = humanThreatInfo(queenHang, 'w');
    return t.danger >= 0.5 && t.hangingValue >= 8;
  })());
check('plan: hanging queen triggers defend; plan persists and keeps its expiry',
  (() => {
    const pDef = humanPlanUpdate(null, queenHang, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0 });
    const pStart = humanPlanUpdate(null, start, 'w', { elo: 1400, moveNumber: 4, materialDiff: 0 });
    const same = humanPlanUpdate(pStart, start, 'w', { elo: 1400, moveNumber: 4, materialDiff: 0 });
    const next = humanPlanUpdate(pStart, start, 'w', { elo: 1400, moveNumber: 5, materialDiff: 0 });
    const later = humanPlanUpdate(pStart, start, 'w', { elo: 1400, moveNumber: pStart.untilMove + 1, materialDiff: 0 });
    return pDef.kind === 'defend' && pStart.kind === 'develop' && same === pStart &&
      next.kind === pStart.kind && next.startMove === pStart.startMove &&
      next.untilMove === pStart.untilMove && later.untilMove > pStart.untilMove;
  })());
check('plan: material advantage chooses convert; deficit chooses complicate',
  (() => {
    const up = parseBoard('4k3/8/8/8/8/8/8/3QK3');
    const down = parseBoard('r3k3/8/8/8/8/8/8/4K3');
    return humanPlanUpdate(null, up, 'w', { elo: 1400, moveNumber: 25 }).kind === 'convert' &&
      humanPlanUpdate(null, down, 'w', { elo: 1400, moveNumber: 25 }).kind === 'complicate';
  })());
const attackBoard = parseBoard('r2qk2r/8/8/8/8/8/8/R2QK2R');
check('plan: exposed enemy king triggers attack for an aggressive personality',
  humanPlanUpdate(null, attackBoard, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0,
    style: { aggression: 1.15 } }).kind === 'attack');
check('plan: endgame plan prefers pushing a passed pawn / active king over retreat',
  (() => {
    const eg = parseBoard('4k3/8/8/8/4P3/8/4K3/8');
    const plan = humanPlanUpdate(null, eg, 'w', { elo: 1400, moveNumber: 40, materialDiff: 0 });
    const push = humanMovePrior({ boardBefore: eg, uci: 'e4e5', side: 'w', elo: 1400,
      moveNumber: 40, materialDiff: 0, plan });
    const retreat = humanMovePrior({ boardBefore: eg, uci: 'e2d1', side: 'w', elo: 1400,
      moveNumber: 40, materialDiff: 0, plan });
    return plan.kind === 'endgame' && push > retreat;
  })());
check('plan: defend prior saves the hanging queen instead of ignoring it',
  (() => {
    const plan = humanPlanUpdate(null, queenHang, 'w', { elo: 1400, moveNumber: 20, materialDiff: 0 });
    const save = humanMovePrior({ boardBefore: queenHang, uci: 'd4d2', side: 'w', elo: 1400,
      moveNumber: 20, materialDiff: 0, plan });
    const ignore = humanMovePrior({ boardBefore: queenHang, uci: 'e1f1', side: 'w', elo: 1400,
      moveNumber: 20, materialDiff: 0, plan });
    return save > ignore * 1.5;
  })());
check('plan: attack prior rewards a checking capture near the enemy king over a king shuffle',
  (() => {
    const plan = { kind: 'attack', side: 'w', targetSide: 'kingside' };
    const after = applyUci(attackBoard, 'a1a8');
    const pCheck = humanPlanPrior(plan, attackBoard, after, 'a1a8', 'w', { elo: 1400 });
    const pQuiet = humanPlanPrior(plan, attackBoard, applyUci(attackBoard, 'e1d1'), 'e1d1', 'w', { elo: 1400 });
    return pCheck > pQuiet;
  })());
check('legalMoves: start position has 20 white moves', legalMoves(start, 'w').length === 20,
  legalMoves(start, 'w').join(','));
check('legalMoves: promotion position has 9 moves (4 promo + 5 king)',
  legalMoves(parseBoard('4k3/P7/8/8/8/8/8/4K3'), 'w').length === 9,
  legalMoves(parseBoard('4k3/P7/8/8/8/8/8/4K3'), 'w').join(','));
check('legalMoves: pinned knight cannot move (only 4 king moves)',
  legalMoves(parseBoard('4r3/8/8/8/8/8/4N3/4K3'), 'w').length === 4,
  legalMoves(parseBoard('4r3/8/8/8/8/8/4N3/4K3'), 'w').join(','));
check('human go command: depth 24, 500ms budget (450ms rush)',
  buildGoCommand({ human: true, mode: 'game' }) === 'go depth 24 movetime 500' &&
  buildGoCommand({ human: true, mode: 'puzzle-rush' }) === 'go depth 24 movetime 450');
check('human go command: 1-minute clocks shorten engine time (350ms, 200ms under 15s)',
  humanMovetimeMs('game', 60000) === 350 && humanMovetimeMs('game', 55000) === 350 &&
  humanMovetimeMs('game', 14999) === 200 &&
  buildGoCommand({ human: true, mode: 'game', myTimeMs: 60000 }) === 'go depth 24 movetime 350' &&
  buildGoCommand({ human: true, mode: 'game', myTimeMs: 12000 }) === 'go depth 24 movetime 200' &&
  buildGoCommand({ human: true, mode: 'game', myTimeMs: 300000 }) === 'go depth 24 movetime 500' &&
  humanMovetimeMs('puzzle-rush', 60000) === 450 && humanMovetimeMs('puzzle', 60000) === 600);
check('human go command: opening moves use a short verification search (250ms; 200ms under 15s)',
  humanMovetimeMs('game', 300000, true) === 250 && humanMovetimeMs('game', 60000, true) === 250 &&
  humanMovetimeMs('game', 12000, true) === 200 && humanMovetimeMs('game', 300000, false) === 500 &&
  humanMovetimeMs('puzzle-rush', 60000, true) === 450 &&
  buildGoCommand({ human: true, mode: 'game', opening: true }) === 'go depth 24 movetime 250' &&
  buildGoCommand({ human: true, mode: 'game', myTimeMs: 300000 }) === 'go depth 24 movetime 500');
check('beast still wins over human when both set',
  buildGoCommand({ human: true, beast: true, mode: 'game' }).startsWith('go depth 60'));

const seqRng = (vals) => { let i = 0; return () => vals[Math.min(i++, vals.length - 1)]; };
// EP buckets under the fitted model: e2e4 clean #1 (bucket 0), d2d4 clean #2
// (bucket 1 = rank 2-3), g1f3 mistake (0.06 < epLoss <= 0.20), b1c3 blunder.
const candSet = [
  { uci: 'e2e4', scoreWhite: { cp: 0.2 } },   // epLoss 0     -> clean bucket 0
  { uci: 'd2d4', scoreWhite: { cp: -0.3 } },  // loss 50cp    -> clean bucket 1
  { uci: 'g1f3', scoreWhite: { cp: -1.8 } },  // loss 200cp   -> mistake
  { uci: 'b1c3', scoreWhite: { cp: -5.8 } },  // loss 600cp   -> blunder
];
const p1800 = humanBandParams(1800);
const pickOpts = { boardBefore: start, side: 'w', candidates: candSet, elo: 1800,
  complexity: 0.5, phase: 'middlegame', moveNumber: 20 };
let pick = humanPickMove(Object.assign({}, pickOpts, { rng: seqRng([0.0, 0.0, 0.0]) }));
check('humanPick: clean roll in top bucket picks the engine best move',
  pick && pick.uci === 'e2e4' && pick.lossCp === 0 && pick.kind === 'clean' &&
  pick.bucket === 0 && !pick.collapsed && pick.epLoss === 0, JSON.stringify(pick));
pick = humanPickMove(Object.assign({}, pickOpts, { rng: seqRng([0.0, 0.999, 0.5]) }));
check('humanPick: clean roll in rank 2-3 bucket picks the near-equal alternative',
  pick && pick.uci === 'd2d4' && pick.lossCp === 50 && pick.kind === 'clean' &&
  pick.bucket === 1 && !pick.collapsed && pick.epLoss > 0 && pick.epLoss <= 0.06, JSON.stringify(pick));
pick = humanPickMove(Object.assign({}, pickOpts,
  { rng: seqRng([p1800.topCleanProb + 0.001, 0.0, 0.0]) }));
check('humanPick: mistake pool picks a real but human-sized EP error (0.06..0.20)',
  pick && pick.uci === 'g1f3' && pick.lossCp === 200 && pick.kind === 'mistake' &&
  pick.epLoss > 0.06 && pick.epLoss <= 0.20, JSON.stringify(pick));
pick = humanPickMove(Object.assign({}, pickOpts,
  { rng: seqRng([p1800.topCleanProb + p1800.topMistakeProb + 0.001, 0.0, 0.0]) }));
check('humanPick: blunder pool is rare and picks the decisive EP error (>0.20)',
  pick && pick.uci === 'b1c3' && pick.lossCp === 600 && pick.kind === 'blunder' &&
  pick.epLoss > 0.20, JSON.stringify(pick));
pick = humanPickMove({ boardBefore: start, side: 'w', candidates: candSet, elo: 600,
  rng: seqRng([0.99, 0.0, 0.0]), collapseProb: 0.3, complexity: 0.5, phase: 'middlegame', moveNumber: 20 });
check('humanPick: off-candidate slip is a natural legal move outside the candidates',
  pick && pick.collapsed === true && pick.kind === 'slip' && pick.lossCp === null &&
  pick.epLoss === null && !candSet.some(c => c.uci === pick.uci) &&
  legalMoves(start, 'w').includes(pick.uci) &&
  ['clean', 'mistake', 'blunder'].includes(pick.slipClass), JSON.stringify(pick));
check('humanPick: no candidates => null',
  humanPickMove({ boardBefore: start, side: 'w', candidates: [], elo: 1200 }) === null);
// An aimless non-castle king move that the ENGINE lists as a mistake must not
// be treated as a human error outside the endgame; in the endgame it is fair.
const richKingBoard = parseBoard('r2qk2r/8/8/8/8/8/8/R2QK2R');
const kingErrCands = [
  { uci: 'd1d2', scoreWhite: { cp: 0.5 } },  // best -> clean
  { uci: 'e1e2', scoreWhite: { cp: -0.7 } }, // loss 120 -> EP mistake, king filtered midgame
];
const richKingPicks = [];
for (const roll of [0.0, 0.5, p1800.topCleanProb - 0.01, p1800.topCleanProb + 0.001, 0.99]) {
  const p = humanPickMove({
    boardBefore: richKingBoard, side: 'w', candidates: kingErrCands, elo: 1800,
    rng: seqRng([roll, 0.0, 0.0]), noSlip: true, moveNumber: 20, phase: 'middlegame',
  });
  if (p) richKingPicks.push(p.uci + ':' + p.kind);
}
check('humanPick: aimless non-castle king "mistake" is filtered outside the endgame',
  richKingPicks.every(s => s === 'd1d2:clean'), richKingPicks.join(','));
const kingEndBoard = parseBoard('4k3/8/8/8/8/8/8/3QK3');
const kingEndPick = humanPickMove({
  boardBefore: kingEndBoard, side: 'w', candidates: kingErrCands, elo: 1800,
  complexity: 0.5,
  rng: seqRng([p1800.topCleanProb + p1800.topBlunderProb + 0.001, 0.0, 0.0]),
  moveNumber: 20, phase: 'middlegame',
});
check('humanPick: in the endgame the same king move is a plausible mistake',
  kingEndPick && kingEndPick.uci === 'e1e2' && kingEndPick.kind === 'mistake' &&
  kingEndPick.epLoss > 0.06, JSON.stringify(kingEndPick));
// Human slips (the old off-candidate "collapse"): natural eligibility only —
// never aimless king strolls or early quiet rook shuffles, but risky natural
// moves are allowed and damped by their feature weight.
const startSlips = humanSlipMoves(start, 'w', { elo: 600, moveNumber: 1 });
check('slips: start-position slips are legal, never king or early rook moves',
  startSlips.length > 0 &&
  startSlips.every(s => legalMoves(start, 'w').includes(s.uci) &&
    !s.uci.startsWith('e1') && !s.uci.startsWith('a1') && !s.uci.startsWith('h1')),
  startSlips.map(s => s.uci).join(','));
const slipCastles = humanSlipMoves(castleBoard, 'w', { elo: 1400, moveNumber: 10 });
const slipCastleW = slipCastles.find(s => s.uci === 'e1g1');
const slipCastleW2 = slipCastles.find(s => s.uci === 'e1c1');
const slipPawnW = slipCastles.find(s => /^a2a3$/.test(s.uci) || /^a2a4$/.test(s.uci));
check('slips: castling is generated and favoured over a quiet pawn push',
  !!slipCastleW && !!slipCastleW2 && (!slipPawnW || slipCastleW.weight > slipPawnW.weight),
  JSON.stringify(slipCastles));
const hangBoard = parseBoard('4k3/8/8/3p4/8/2N5/8/4K3');
const hangSlipList = humanSlipMoves(hangBoard, 'w', { elo: 600, moveNumber: 10 });
const hangSlips = hangSlipList.map(s => s.uci);
const slipW = (u) => (hangSlipList.find(s => s.uci === u) || {}).weight || 0;
check('slips: natural piece risk is allowed but damped (no hard risk filter)',
  hangSlips.includes('c3e4') && hangSlips.includes('c3b5') && hangSlips.includes('c3d5') &&
  slipW('c3e4') > 0 && slipW('c3e4') < slipW('c3b5') * 0.5,
  hangSlips.join(',') + ' weights ' + [slipW('c3e4'), slipW('c3b5'), slipW('c3d5')].join('/'));
const rookBoard = parseBoard('4k3/8/8/8/8/8/8/R3K3');
const earlyRookSlips = humanSlipMoves(rookBoard, 'w', { elo: 600, moveNumber: 12 }).map(s => s.uci);
const lateRookSlips = humanSlipMoves(rookBoard, 'w', { elo: 600, moveNumber: 25 }).map(s => s.uci);
check('slips: no quiet early rook shuffles; later rook moves/checks allowed',
  !earlyRookSlips.includes('a1a2') && earlyRookSlips.includes('a1a8') &&
  lateRookSlips.includes('a1a2'),
  earlyRookSlips.join(',') + ' | ' + lateRookSlips.join(','));
const slipPicks = [];
for (const roll of [0.0, 0.25, 0.5, 0.75, 0.99]) {
  const p = humanPickMove({
    boardBefore: castleBoard, side: 'w', candidates: [
      { uci: 'e1g1', scoreWhite: { cp: 0.2 } },
      { uci: 'e1c1', scoreWhite: { cp: 0.15 } },
    ], elo: 1400, rng: seqRng([0.99, roll]), collapseProb: 0.3, moveNumber: 10,
  });
  if (p) slipPicks.push(p);
}
check('humanPick: forced slip picks are marked collapsed/slip with no engine loss',
  slipPicks.length === 5 && slipPicks.every(p => p.kind === 'slip' && p.collapsed &&
    p.lossCp === null && ['clean', 'mistake', 'blunder'].includes(p.slipClass)),
  JSON.stringify(slipPicks));
// Capture prior: the fitted per-band captureBonus rewards captures; at this
// board the bonus is slightly higher at 600 than at 2400.
const capBoard = parseBoard('4k3/8/8/3p4/4P3/8/6N1/4K3');
const capPrior600 = humanMovePrior({ boardBefore: capBoard, uci: 'e4d5', side: 'w', elo: 600, moveNumber: 15 });
const capPrior2400 = humanMovePrior({ boardBefore: capBoard, uci: 'e4d5', side: 'w', elo: 2400, moveNumber: 15 });
const quietPrior = humanMovePrior({ boardBefore: capBoard, uci: 'g2f4', side: 'w', elo: 600, moveNumber: 15 });
check('humanPick: capture prior beats a quiet move and reflects the fitted captureBonus',
  capPrior600 > quietPrior && capPrior2400 > quietPrior && capPrior600 > capPrior2400 &&
  Math.abs(capPrior600 / capPrior2400 -
    (1 + humanBandParams(600).captureBonus * (0.55 + 0.65 / 9)) /
    (1 + humanBandParams(2400).captureBonus * (0.55 + 0.65 / 9))) < 1e-9,
  [capPrior600, capPrior2400, quietPrior].map(v => v.toFixed(3)).join(' / '));

// --- Context-dependent human errors: phase, time pressure, fatigue ---
function lcg(seed) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; };
}
function contextErrRate(opts) {
  const rng = lcg(9107);
  const elo = opts.elo != null ? opts.elo : 1400;
  let err = 0;
  const n = 12000;
  for (let i = 0; i < n; i++) {
    const p = humanPickMove(Object.assign({
      boardBefore: start, side: 'w', candidates: candSet, elo, rng, complexity: 0.5,
    }, opts));
    if (!p) continue;
    const loss = p.kind === 'slip' ? 120 : (p.lossCp || 0);
    if (loss > 60) err++;
  }
  return err / n;
}
const errCalmP = contextErrRate({ timePressure: 0 });
const errPanicP = contextErrRate({ timePressure: 1 });
check('context: time pressure makes the same human blunder more often',
  errPanicP > errCalmP * 1.35, (errCalmP * 100).toFixed(1) + '% vs ' + (errPanicP * 100).toFixed(1) + '%');
// Phase multipliers are calibrated per band (empirical; low bands have very
// clean endgames, 2200+ openers are cleaner than their endgames). With the
// natural band error pools at 2200 (middlegame neutral = 1.0) the simulated
// error share must follow the table multiplier.
const errOpen2200P = contextErrRate({ elo: 2200, moveNumber: 10, phase: 'opening' });
const errMid2200P = contextErrRate({ elo: 2200, moveNumber: 20, phase: 'middlegame' });
const errEnd2200P = contextErrRate({ elo: 2200, moveNumber: 35, phase: 'endgame' });
check('context: 2200 opening play is cleaner than the middlegame baseline',
  errOpen2200P < errMid2200P && errOpen2200P / errMid2200P > 0.50 && errOpen2200P / errMid2200P < 0.64,
  (errOpen2200P * 100).toFixed(1) + '% vs baseline ' + (errMid2200P * 100).toFixed(1) + '%');
check('context: 2200 endgame error rate reflects the band endgame multiplier',
  errEnd2200P < errMid2200P && errEnd2200P / errMid2200P > 0.70 && errEnd2200P / errMid2200P < 0.80,
  (errEnd2200P * 100).toFixed(1) + '% vs baseline ' + (errMid2200P * 100).toFixed(1) + '%');
check('context: calibrated phase multipliers separate low-band endgames and mid-band openings',
  humanBandParams(600).endgameErrMul < humanBandParams(600).openingErrMul * 0.5 &&
  humanBandParams(2200).openingErrMul < humanBandParams(2200).endgameErrMul &&
  humanBandParams(1400).openingErrMul > 0.65 && humanBandParams(1400).endgameErrMul > 0.6,
  [600, 1400, 2200].map(e => { const p = humanBandParams(e); return e + ':' + p.openingErrMul.toFixed(2) + '/' + p.endgameErrMul.toFixed(2); }).join(' '));

// --- Human-ness helpers: book variety, natural-move priors, tilt, style ---
check('human params: top-clean share is higher and top error share lower at 2200 than 600',
  hp2200.topCleanProb > hp600.topCleanProb + 0.08 &&
  hp2200.errorProb < hp600.errorProb * 0.75 &&
  hp2200.slipProb < hp600.slipProb * 0.6,
  [hp600.topCleanProb, hp2200.topCleanProb, hp600.errorProb, hp2200.errorProb].map(v => v.toFixed(3)).join(' / '));

const bookStart = humanBookWeights([]);
check('book: first move has real variety (e4, d4, c4, Nf3), not one forced move',
  !!bookStart && bookStart.e2e4 > 0 && bookStart.d2d4 > 0 && bookStart.c2c4 > 0 &&
  bookStart.g1f3 > 0 && bookStart.e2e4 > bookStart.c2c4);
const bookAfterE4 = humanBookWeights(['e2e4']);
check('book: after 1.e4 black has replies (e5/c5/e6/c6), no invented moves',
  !!bookAfterE4 && bookAfterE4.e7e5 > 0 && bookAfterE4.c7c5 > 0 &&
  bookAfterE4.e7e6 > 0 && bookAfterE4.c7c6 > 0 &&
  Object.keys(bookAfterE4).every(u => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)));
check('book: off-book history returns null (no fake theory claims)',
  humanBookWeights(['e2e4', 'e7e5', 'd1h5', 'a7a6']) === null &&
  humanBookWeights(['e2e4', 'e7e5', 'g1f3', 'c7c5']) === null);

// Signature/viral opening repertoire: King's Gambit, Alien Gambit, Queen's
// Gambit, English (1.c4) and the popular online gambits must be in the book
// AND flagged as repertoire moves Human Mode can enter deliberately.
check('repertoire: King\'s Gambit 2.f4 is in the book and signature repertoire',
  (() => {
    const w = humanBookWeights(['e2e4', 'e7e5']);
    const w2 = humanBookWeights(['e2e4', 'e7e5', 'f2f4', 'e5f4']);
    return w && w.f2f4 > 0 && w.g1f3 > 0 && w2 && w2.g1f3 > 0 &&
      humanRepertoireMoves(['e2e4', 'e7e5']).has('f2f4');
  })());
check('repertoire: Alien Gambit 6.Nxf7 is in the book after 5...h6',
  (() => {
    const hist = ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'b1c3', 'd5e4',
      'c3e4', 'g8f6', 'e4g5', 'h7h6'];
    const w = humanBookWeights(hist);
    return w && w.g5f7 > 0 && humanRepertoireMoves(hist).has('g5f7');
  })());
check('repertoire: Queen\'s Gambit 2.c4 and English 1.c4 are in the book',
  (() => {
    const qg = humanBookWeights(['d2d4', 'd7d5']);
    const en = humanBookWeights([]);
    return qg && qg.c2c4 > 0 && humanRepertoireMoves(['d2d4', 'd7d5']).has('c2c4') &&
      en && en.c2c4 > 0 && humanRepertoireMoves([]).has('c2c4') &&
      humanRepertoireMoves(['c2c4']).has('e7e5');
  })());
check('repertoire: viral lines (Danish, Halloween, Fried Liver, Stafford, Budapest, Benko, Smith-Morra) are book lines',
  ['e2e4 e7e5 d2d4 e5d4 c2c3 d4c3',
   'e2e4 e7e5 g1f3 b8c6 f3e5 c6e5 d2d4',
   'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5',
   'e2e4 e7e5 g1f3 g8f6 f3e5 b8c6',
   'd2d4 g8f6 c2c4 e7e5 d4e5 f6g4',
   'd2d4 g8f6 c2c4 c7c5 d4d5 b7b5',
   'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3'].every(prefix => {
    const h = prefix.split(' ');
    return isBookMove(h) && Object.keys(humanBookWeights(h.slice(0, -1))).includes(h[h.length - 1]);
  }));
check('repertoire: every signature line is part of the opening book',
  HUMAN_REPERTOIRE_LINES.length >= 25 &&
  HUMAN_REPERTOIRE_LINES.every(l => OPENING_BOOK_LINES.includes(l)));
// Human Mode can deliberately play a repertoire move outside the engine's
// MultiPV window (2.f4 and 6.Nxf7 are routinely absent from the top 10).
const afterE4E5 = applyUci(applyUci(start, 'e2e4'), 'e7e5');
const pickKg = humanPickMove({
  boardBefore: afterE4E5, side: 'w',
  candidates: [{ uci: 'g1f3', scoreWhite: { cp: 0.3 } }, { uci: 'f1c4', scoreWhite: { cp: 0.2 } }],
  elo: 1400, rng: seqRng([0, 0]), collapseProb: 0,
  bookWeights: { f2f4: 1.5 }, bookMoves: ['f2f4'],
  history: ['e2e4', 'e7e5'], moveNumber: 2,
});
check('humanPick: repertoire picks King\'s Gambit 2.f4 even when engine candidates omit it',
  pickKg && pickKg.uci === 'f2f4' && pickKg.kind === 'book' && pickKg.book === true &&
  !pickKg.collapsed && !['g1f3', 'f1c4'].includes(pickKg.uci), JSON.stringify(pickKg));
const alienHist = ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'b1c3', 'd5e4',
  'c3e4', 'g8f6', 'e4g5', 'h7h6'];
const alienBoard = alienHist.reduce((b, u) => applyUci(b, u), start);
const alienBookW = humanBookWeights(alienHist);
const pickAlien = humanPickMove({
  boardBefore: alienBoard, side: 'w',
  candidates: [{ uci: 'g5f3', scoreWhite: { cp: -2.0 } }],
  elo: 1400, rng: seqRng([0, 0]), collapseProb: 0,
  bookWeights: alienBookW, bookMoves: Object.keys(alienBookW),
  history: alienHist, moveNumber: 6,
});
check('humanPick: repertoire picks Alien Gambit 6.Nxf7 even when engine candidates omit it',
  pickAlien && pickAlien.uci === 'g5f7' && pickAlien.kind === 'book' && pickAlien.book === true &&
  !pickAlien.collapsed, JSON.stringify(pickAlien));
check('book trust rises with Elo (beginners deviate, masters stay in theory)',
  humanBookTrust(600) < humanBookTrust(1400) && humanBookTrust(1400) < humanBookTrust(2200) &&
  humanBookTrust(2200) <= 1 && humanBookTrust(600) >= 0.35,
  [humanBookTrust(600), humanBookTrust(1400), humanBookTrust(2200)].map(v => v.toFixed(2)).join(' < '));

const capPriorLow = humanMovePrior({
  boardBefore: capBoard, uci: 'e4d5', side: 'w', elo: 600, moveNumber: 15,
});
const quietPriorLow = humanMovePrior({
  boardBefore: capBoard, uci: 'g2f4', side: 'w', elo: 600, moveNumber: 15,
});
const capPriorHigh = humanMovePrior({
  boardBefore: capBoard, uci: 'e4d5', side: 'w', elo: 2400, moveNumber: 15,
});
check('prior: capture beats a quiet move, more so at low Elo',
  capPriorLow > quietPriorLow && capPriorLow > capPriorHigh,
  [capPriorLow, quietPriorLow, capPriorHigh].map(v => v.toFixed(2)).join(' / '));
const earlyKing = humanMovePrior({ boardBefore: start, uci: 'e1d1', side: 'w', elo: 1200, moveNumber: 1 });
const earlyDevelop = humanMovePrior({ boardBefore: start, uci: 'g1f3', side: 'w', elo: 1200, moveNumber: 1 });
check('prior: no early king wandering in the opening (develop instead)',
  earlyDevelop > earlyKing * 2, earlyDevelop.toFixed(2) + ' vs ' + earlyKing.toFixed(2));
const bookDevelop = humanMovePrior({
  boardBefore: start, uci: 'e2e4', side: 'w', elo: 1200, moveNumber: 1,
  bookMoves: ['e2e4', 'd2d4', 'g1f3'],
});
check('prior: book moves are boosted, non-book opening moves damped',
  bookDevelop > humanMovePrior({ boardBefore: start, uci: 'a2a3', side: 'w', elo: 1200, moveNumber: 1 }),
  bookDevelop.toFixed(2));

const calm = humanFormUpdate({ tilt: 0 }, { played: true, lossCp: 10 });
const tilted = humanFormUpdate({ tilt: 0 }, { played: true, collapsed: true });
const tilted2 = humanFormUpdate(tilted, { played: true, lossCp: 400 });
const calmed = humanFormUpdate(tilted2, { played: true, lossCp: 5 });
check('form: a blunder raises tilt, a good move lowers it',
  tilted.tilt > calm.tilt && tilted2.tilt >= tilted.tilt && calmed.tilt < tilted2.tilt,
  [calm.tilt, tilted.tilt, tilted2.tilt, calmed.tilt].map(v => v.toFixed(2)).join(' -> '));

const style = humanNewStyle((() => { let i = 0; return () => [0.0, 0.25, 0.5, 0.75][i++ % 4]; })());
check('style: personality knobs stay in sane human ranges',
  style.speed >= 0.78 && style.speed <= 1.40 &&
  style.aggression >= 0.72 && style.aggression <= 1.28 &&
  style.errorBias >= 0.82 && style.errorBias <= 1.18 &&
  style.patience >= 0.80 && style.patience <= 1.30 &&
  style.planStickiness >= 0.75 && style.planStickiness <= 1.30 &&
  style.gambitTendency >= 0.50 && style.gambitTendency <= 1.60 &&
  style.openingSeed >= 0 && style.openingSeed <= 1,
  JSON.stringify(style));


// --- Chess.com Game Review parity helpers (Classification V2 + full game) ---
check('SAN: uciToSan formats pawn, piece, castle, disambiguation and check',
  uciToSan(start, 'e2e4') === 'e4' && uciToSan(start, 'g1f3') === 'Nf3' &&
  uciToSan(start, 'e1g1') === 'O-O' &&
  uciToSan(parseBoard('4k3/8/8/8/8/5N2/8/1N2K3'), 'b1d2') === 'Nbd2' &&
  uciToSan(parseBoard('4k3/8/8/8/8/5N2/8/1N2K3'), 'f3d2') === 'Nfd2' &&
  uciToSan(parseBoard('6k1/5ppp/8/8/8/8/8/4R1K1'), 'e1e8') === 'Re8#',
  [uciToSan(start, 'e2e4'), uciToSan(start, 'g1f3'), uciToSan(start, 'e1g1')].join(' '));
const sampleSans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'O-O'];
const parsedGame = sansToUcis(START_FEN_PART, sampleSans, { castling: 'KQkq' });
check('SAN: sansToUcis replays a full game and round-trips every move',
  parsedGame && parsedGame.ucis.length === 10 &&
  parsedGame.ucis.join(' ') === 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1 g8f6 d2d3 e8g8' &&
  parsedGame.sans.join(' ') === sampleSans.join(' '),
  JSON.stringify(parsedGame && { ucis: parsedGame.ucis, sans: parsedGame.sans }));
check('SAN: illegal/ambiguous move list returns null (never fabricates a game)',
  sansToUcis(START_FEN_PART, ['e4', 'e5', 'Qh8']) === null);
check('Game Review V2: Tricky and Miss labels use the published special classes',
  (() => {
    const tr = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 },
      playedScoreWhite: { cp: 0.12 }, playedIsBest: false, tricky: true });
    const ms = classifyMove({ mover: 'w', bestScoreWhite: { cp: 2.5 },
      playedScoreWhite: { cp: 0.0 }, playedIsBest: false, miss: true });
    const normal = classifyMove({ mover: 'w', bestScoreWhite: { cp: 0.5 },
      playedScoreWhite: { cp: 0.12 }, playedIsBest: false });
    return tr && tr.kind === 'tricky' && tr.symbol === '!?' &&
      ms && ms.kind === 'miss' && normal && normal.kind === 'good';
  })());
check('Game Review V2: special detector catches a missed win and rejects quiet retreats as Tricky',
  (() => {
    const miss = chessComSpecialFlags({ oppBlunder: true, bestEp: 0.82,
      playedEp: 0.52, epLoss: 0.30, rating: 1400 });
    const notTricky = chessComSpecialFlags({ boardBefore: start, uci: 'e2e4', side: 'w',
      rating: 1400, epLoss: 0.03, bestEp: 0.55, playedEp: 0.52, bestUci: 'd2d4' });
    return miss.miss === true && notTricky.tricky === false;
  })());
check('Game Review: accuracy is 100 for all-best play and drops with blunders',
  (() => {
    const perfect = chessComAccuracy(Array.from({ length: 20 }, () =>
      ({ kind: 'best', epLoss: 0, winDrop: 0, accuracy: 100 })));
    const sloppy = chessComAccuracy([
      { kind: 'best', epLoss: 0, winDrop: 0, accuracy: 100 },
      { kind: 'best', epLoss: 0, winDrop: 0, accuracy: 100 },
      { kind: 'blunder', epLoss: 0.4, winDrop: 40, accuracy: 20 },
      { kind: 'mistake', epLoss: 0.15, winDrop: 15, accuracy: 48 },
    ]);
    return perfect === 100 && sloppy < 75 && sloppy > 20 &&
      chessComMoveAccuracy(0) === 100 && chessComMoveAccuracy(20) < chessComMoveAccuracy(5);
  })());
check('eval bar: win-percentage curve (not linear cp), mate = 100% / 0%',
  Math.abs(chessComEvalBarPct({ cp: 1 }) - 59.1) < 0.6 &&
  Math.abs(chessComEvalBarPct({ cp: 3 }) - 75.1) < 0.6 &&
  Math.abs(chessComEvalBarPct({ cp: 5 }) - 86.3) < 0.6 &&
  chessComEvalBarPct({ mate: 3 }) === 100 && chessComEvalBarPct({ mate: -3 }) === 0 &&
  chessComEvalBarPct({ cp: 0 }) === 50,
  [1, 3, 5].map(cp => chessComEvalBarPct({ cp }).toFixed(1)).join(' / '));

// v6.0.3: sound pawn sacrifices (Fried Liver 4...d5) can be Brilliant, while
// useless/pointless pawn or piece offers are rejected.
const friedD5Board = parseBoard('r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R');
const friedD5Lines = [
  { uci: 'd7d5', scoreWhite: { cp: 0.12 },
    pv: 'd7d5 e4d5 c6a5 c4b5 c7c6 d5c6 b7c6 b5d3 f6d5 g5f3 f8d6 e1g1'.split(' ') },
  { uci: 'f8c5', scoreWhite: { cp: 0.93 },
    pv: 'f8c5 g5f7 c5f2 e1f1 d8e7 f7h8 d7d5 e4d5 c6d4 d5d6 e7d6 d2d3'.split(' ') },
];
const p5 = brilliantPickMove({ boardBefore: friedD5Board, side: 'b', candidates: friedD5Lines,
  beforeScoreWhite: { cp: 0.8 }, rating: 1400, epTolerance: 0.05 });
check('brilliant: sound pawn sacrifice 4...d5 (Fried Liver) counts as Brilliant (!!)',
  p5 && p5.uci === 'd7d5' && p5.brilliant && p5.pawnSac && p5.badge && p5.badge.kind === 'brilliant',
  JSON.stringify(p5 && { uci: p5.uci, pawnSac: p5.pawnSac, attack: p5.attack, badge: p5.badge }));
check('brilliant: useless pawn pushes and profitable pawn offers are NOT pawn-sac brilliants',
  chessComPawnSac({ boardBefore: start, uci: 'a2a3', side: 'w', pvAfter: ['a2a3'],
    rating: 1000, epLoss: 0, attack: 0 }) === false &&
  chessComPawnSac({ boardBefore: start, uci: 'e2e4', side: 'w',
    pvAfter: ['e2e4', 'd7d5', 'e4d5'], rating: 1400, epLoss: 0, attack: 0.1 }) === false);
check('brilliant: unnecessary sacrifice in a clearly winning position is rejected',
  (() => {
    const lines = [
      { uci: 'd3h7', scoreWhite: { cp: 9.0 }, pv: greekLines[1].pv },
      { uci: 'c3d5', scoreWhite: { cp: 8.98 }, pv: greekLines[0].pv },
    ];
    const p = brilliantPickMove({ boardBefore: greekBoard, side: 'w', candidates: lines,
      beforeScoreWhite: { cp: 5.4 }, rating: 1000, epTolerance: 0.05 });
    return p && p.uci === 'd3h7' && !p.brilliant;
  })());

// v6.3.2: MAIN-world game bridge payload parsing (doubles as the autoplay
// reliability fix — the bridge FEN/turn/ply count is validated strictly and
// anything stale/corrupt falls back to DOM reading).
const bridgeNow = 1700000000000;
const bridgeFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
const goodBridgeRaw = JSON.stringify({
  v: 1, at: bridgeNow - 500, fen: bridgeFen, turn: 'b', playingAs: 'w',
  lastMove: { from: 'f1', to: 'c4', san: 'Bc4', color: 'w' },
  historyLen: 5, sansTail: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], state: 'Idle', gameOver: false,
});
const pb = parsePageBridge(goodBridgeRaw, bridgeNow);
check('parsePageBridge: accepts a fresh valid MAIN-world payload and normalizes fields',
  !!pb && pb.fen === bridgeFen && pb.boardFen === bridgeFen.split(' ')[0] &&
  pb.turn === 'b' && pb.castling === 'KQkq' && pb.ep === '-' && pb.historyLen === 5 &&
  pb.playingAs === 'w' && pb.age === 500 && pb.lastMove && pb.lastMove.from === 'f1' &&
  pb.lastMove.to === 'c4' && pb.lastMove.color === 'w' && pb.lastMove.san === 'Bc4' &&
  pb.sansTail.length === 5 && pb.v === 1 && pb.gameOver === false && pb.state === 'Idle',
  JSON.stringify(pb));
check('parsePageBridge: turn comes from the FEN active-colour field, not the turn hint',
  (() => {
    const raw = JSON.parse(goodBridgeRaw);
    raw.fen = bridgeFen.replace(' b ', ' w ');
    raw.turn = 'b';
    const r = parsePageBridge(raw, bridgeNow);
    return r && r.turn === 'w';
  })());
check('parsePageBridge: rejects stale, far-future, wrong-version and corrupt payloads',
  parsePageBridge(JSON.stringify(Object.assign(JSON.parse(goodBridgeRaw), { at: bridgeNow - 3501 })), bridgeNow) === null &&
  parsePageBridge(JSON.stringify(Object.assign(JSON.parse(goodBridgeRaw), { at: bridgeNow + 6000 })), bridgeNow) === null &&
  parsePageBridge(JSON.stringify(Object.assign(JSON.parse(goodBridgeRaw), { at: bridgeNow + 1000 })), bridgeNow) !== null &&
  parsePageBridge(JSON.stringify(Object.assign(JSON.parse(goodBridgeRaw), { v: 2 })), bridgeNow) === null &&
  parsePageBridge('{not json', bridgeNow) === null &&
  parsePageBridge(null, bridgeNow) === null &&
  parsePageBridge('', bridgeNow) === null &&
  parsePageBridge([], bridgeNow) === null &&
  parsePageBridge(goodBridgeRaw, bridgeNow, 100) === null);
check('parsePageBridge: rejects malformed FEN placement/ranks/fields',
  (() => {
    const mk = (fen) => parsePageBridge(JSON.stringify(Object.assign(JSON.parse(goodBridgeRaw), { fen })), bridgeNow);
    return mk('8/8/8/8/8/8/8/8 w - - 0 1') === null &&
      mk('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') !== null &&
      mk('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1') === null &&
      mk('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1') === null &&
      mk('rnbqkbnr/ppppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') === null &&
      mk('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') === null &&
      mk('') === null;
  })());
check('parsePageBridge: sanitizes castling/en-passant, clamps metadata, drops bad lastMove',
  (() => {
    const raw = JSON.parse(goodBridgeRaw);
    raw.fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w ZZZZ z9 - 0 1';
    raw.lastMove = { from: 'zz', to: 'e4' };
    raw.playingAs = 'white-ish';
    raw.historyLen = -4;
    raw.sansTail = null;
    const r = parsePageBridge(raw, bridgeNow);
    return r && r.castling === '-' && r.ep === '-' && r.lastMove === null &&
      r.playingAs === null && r.historyLen === 0 && r.sansTail.length === 0;
  })());
check('parsePageBridge: parses full castling/ep fields and last 12 SAN tail',
  (() => {
    const raw = JSON.parse(goodBridgeRaw);
    raw.fen = 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
    raw.sansTail = ['m1','m2','m3','m4','m5','m6','m7','m8','m9','m10','m11','m12','m13','m14'];
    const r = parsePageBridge(raw, bridgeNow);
    return r && r.castling === 'KQkq' && r.ep === 'd6' && r.sansTail.length === 12 &&
      r.sansTail[0] === 'm3' && r.sansTail[11] === 'm14';
  })());

// v6.3.2 live regression: Chess.com's promotion picker renders options as
// <div class="promotion-piece wq"> inside .promotion-window (not .piece.wq).
// Without this selector the picker stayed open and autoplay hung on promotions.
const mainSrcForPromo = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'main.js'), 'utf8');
check('promotion picker: selects .promotion-piece options (live Chess.com picker DOM)',
  /\[class\*="promotion-piece"\]/.test(mainSrcForPromo) &&
  /function promoChoiceElements/.test(mainSrcForPromo) &&
  /promoPickerOpen\(\)/.test(mainSrcForPromo));
check('clock reader: supports current Chess.com .move-time-content clock rows (plus legacy [class*=clock])',
  /\.move-time-content/.test(mainSrcForPromo) && /#player-top/.test(mainSrcForPromo) &&
  /#player-bottom/.test(mainSrcForPromo) && /\[class\*="clock"\]/.test(mainSrcForPromo) &&
  /function readClockEls\(\)/.test(mainSrcForPromo) && /function readClocks\(\)/.test(mainSrcForPromo));
check('time pressure: v6.3.3 scramble thresholds are gentle (no whole-game pressure in bullet)',
  /clocksPick\.mineMs < 10000\) timePressure = 0\.8/.test(mainSrcForPromo) &&
  /clocksPick\.mineMs < 20000\) timePressure = 0\.45/.test(mainSrcForPromo) &&
  /clocksPick\.mineMs < 40000\) timePressure = 0\.2/.test(mainSrcForPromo));
// v6.3.4: Human mode + autoplay in EVERY Chess.com mode (games, live, daily,
// puzzles, Puzzle Rush, analysis) and multi-board robustness.
const bridgeSrcForModes = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'page-bridge.js'), 'utf8');
check('v6.3.4: Human mode applies in every mode (games, puzzles, Puzzle Rush) and forces autoplay on',
  /if \(humanModeEnabled\) autoplayEnabled = true;/.test(mainSrcForPromo) &&
  /e\.target\.checked \|\| humanModeEnabled/.test(mainSrcForPromo) &&
  /if \(humanModeEnabled && S\.liveLines && isYourTurn\(\)\)/.test(mainSrcForPromo) &&
  /Human think time: applies in EVERY mode/.test(mainSrcForPromo) &&
  /function startHumanAutoplayIfNeeded/.test(mainSrcForPromo) &&
  /startHumanAutoplayIfNeeded\(10\)/.test(mainSrcForPromo) &&
  /autoStartCancelled/.test(mainSrcForPromo));
check('v6.3.4: bridge + live-board FEN work in every mode; game URLs are never misread as puzzles',
  /const bridge = readPageBridgeState\(\);/.test(mainSrcForPromo) &&
  /function activeBoardEl\(\)/.test(mainSrcForPromo) &&
  (mainSrcForPromo.match(/document\.querySelector\('wc-chess-board'\)/g) || []).length === 1 &&
  /play\\\/online/.test(mainSrcForPromo) &&
  /querySelectorAll\('wc-chess-board'\)/.test(bridgeSrcForModes) &&
  /histFensLen/.test(bridgeSrcForModes));
// v6.3.5: first-move reliability — never auto-open a foreground premove-settings
// tab mid-game, keep human drags working in hidden tabs, sync yourColor when
// the bridge has no playingAs (analysis/flipped/restored boards), and run a
// Human-mode auto-start watchdog independent of tick().
check('v6.3.5: premove-settings helper is manual-only (no automatic foreground tab that steals focus mid-game)',
  /function requestChessComPremoveSetup\(force\)/.test(mainSrcForPromo) &&
  /if \(!force\) \{/.test(mainSrcForPromo) &&
  /Premove settings helper is manual-only/.test(mainSrcForPromo) &&
  (mainSrcForPromo.match(/requestChessComPremoveSetup\(false\)/g) || []).length === 0 &&
  /requestChessComPremoveSetup\(true\)/.test(mainSrcForPromo));
check('v6.3.5: human drag/poll sleeps use MessageChannel pacing when the tab is hidden (no 20s background stall)',
  /function actionSleep\(ms\)/.test(mainSrcForPromo) &&
  /typeof MessageChannel === 'undefined'/.test(mainSrcForPromo) &&
  /new MessageChannel\(\)/.test(mainSrcForPromo) &&
  /const hidden = typeof document !== 'undefined' && document\.hidden/.test(mainSrcForPromo) &&
  /await actionSleep\(35 \+ Math\.random\(\) \* 90\)/.test(mainSrcForPromo) &&
  /await actionSleep\(90\)/.test(mainSrcForPromo) &&
  /await actionSleep\(120\)/.test(mainSrcForPromo));
check('v6.3.5: yourColor falls back to bottomColor when the bridge has no playingAs (flipped analysis/live boards)',
  /if \(bridge\.playingAs === 'w' \|\| bridge\.playingAs === 'b'\) S\.yourColor = bridge\.playingAs;\s*\n\s*else S\.yourColor = S\.bottomColor;/.test(mainSrcForPromo) &&
  (mainSrcForPromo.match(/else S\.yourColor = S\.bottomColor;/g) || []).length >= 2 &&
  /S\.mode === 'game' && bridgeActive && \(bridge\.playingAs === 'w' \|\| bridge\.playingAs === 'b'\)/.test(mainSrcForPromo));
check('v6.3.5: Human-mode auto-start watchdog interval runs even when tick() is not running yet',
  /Human mode auto-start watchdog \(independent of tick\)/.test(mainSrcForPromo) &&
  /if \(!humanModeEnabled \|\| !autoplayEnabled \|\| hackRunning \|\| autoStartCancelled \|\| autoStartInFlight\) return;/.test(mainSrcForPromo) &&
  /startHumanAutoplayIfNeeded\(3\)/.test(mainSrcForPromo));
// v6.3.6: live-game Draw/Resign triggers live inside a cc-popover-wrapper-component
// whose class matches [class*="popover"] and whose text includes "Draw"/"Resign".
// It is NOT an open confirmation dialog: only an actually open native [popover]
// (or a real modal) with a visible confirm button counts. This restores autoplay
// in live human games (auto resign/draw previously held every scheduled move).
check('v6.3.6: confirmation detection ignores closed cc-popover trigger wrappers and requires real open popovers/confirm controls',
  /function humanConfirmBoxIsWrapper\(box\)/.test(mainSrcForPromo) &&
  /popover-wrapper-component/.test(mainSrcForPromo) &&
  /querySelector\(':scope > \[popover\]'\)/.test(mainSrcForPromo) &&
  /matches\(':popover-open'\)/.test(mainSrcForPromo) &&
  /if \(humanConfirmBoxIsWrapper\(box\)\) return false;/.test(mainSrcForPromo) &&
  /function humanConfirmActionButton\(box, kind\)/.test(mainSrcForPromo) &&
  /if \(humanConfirmActionButton\(box, kind\)\) return true;/.test(mainSrcForPromo) &&
  /const btn = humanConfirmActionButton\(box, kind\);\s*\n\s*if \(btn\) \{ clickDomElement\(btn\); return true; \}/.test(mainSrcForPromo));
check('v6.3.6: resign/abort confirmations accept the Abort label and Abort title (pre-resign live games)',
  /txt\.includes\('resign'\) \|\| txt\.includes\('abort'\)/.test(mainSrcForPromo) &&
  /\^\(resign\|abort\|yes\|confirm\|ok\|sure\)/.test(mainSrcForPromo));
check('v6.3.6: autoplay timer hold is explicit and logged when a real auto-end surface is active',
  /\(S\.humanConfirmKind \|\| S\.humanAutoEnded \|\|\s*\n\s*humanConfirmDialogOpen\('resign'\) \|\| humanConfirmDialogOpen\('draw'\)\)\) \{/.test(mainSrcForPromo) &&
  /Autoplay timer held for auto resign\/draw/.test(mainSrcForPromo));
check('page bridge: manifest declares the MAIN-world document_start content script',
  (() => {
    const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    return man.version === '6.3.6' && Array.isArray(man.content_scripts) &&
      man.content_scripts.some(cs => cs.world === 'MAIN' && cs.run_at === 'document_start' &&
        Array.isArray(cs.js) && cs.js.includes('scripts/page-bridge.js'));
  })());

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
