// Unit tests for the DOM-free chess/explanation logic inside scripts/main.js
// Run: node tests/explain.test.js
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'main.js'), 'utf8');
const m = src.match(/\/\/ ==== PURE-CHESS-START ====([\s\S]*?)\/\/ ==== PURE-CHESS-END ====/);
if (!m) { console.error('FAIL: pure-chess block markers not found'); process.exit(1); }
const api = new Function(m[1] + '\nreturn {parseBoard, applyUci, diffBoards, explainMove, isInCheck, isAttacked, moveLabel, classifyLoss, countChanged, hasBackRankPawn, classifyBoardTransition, inferSideToMoveFromCheck, resolvePuzzleSide, fastMovetimeMs, beastMovetimeMs, buildGoCommand, boardToFenPart, expectedFenAfter, castleRookMove, highlightSquares, materialFor, moveSacrificesMaterial, gradeMoveBadge};')();
const { parseBoard, applyUci, diffBoards, explainMove, isInCheck, isAttacked, moveLabel, classifyLoss, countChanged, hasBackRankPawn, classifyBoardTransition, inferSideToMoveFromCheck, resolvePuzzleSide, fastMovetimeMs, beastMovetimeMs, buildGoCommand, boardToFenPart, expectedFenAfter, castleRookMove, highlightSquares, materialFor, moveSacrificesMaterial, gradeMoveBadge } = api;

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

// 27. Move-quality badges: grading from the eval before/after the move.
let gb = gradeMoveBadge({ scoreBefore: { cp: 0.5 }, scoreAfter: { cp: 0.5 }, mover: 'w', sacrifice: 0 });
check('stable eval => Best', gb && gb.kind === 'best' && gb.symbol === '★', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 0.5 }, scoreAfter: { cp: -0.3 }, mover: 'w', sacrifice: 0, wasBest: true });
check('engine top choice with eval jitter => still Best', gb && gb.kind === 'best', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 0.5 }, scoreAfter: { cp: -2.5 }, mover: 'w', sacrifice: 0, wasBest: true });
check('wasBest does not excuse a real 3-pawn drop', gb && gb.kind === 'mistake', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 0.2 }, scoreAfter: { cp: 0.4 }, mover: 'w', sacrifice: 9 });
check('sound queen sacrifice => Brilliant (!!)', gb && gb.kind === 'brilliant' && gb.symbol === '!!', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 8 }, scoreAfter: { cp: 8 }, mover: 'w', sacrifice: 9 });
check('sacrifice while already +8 is only Best', gb && gb.kind === 'best', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 0.2 }, scoreAfter: { cp: -1.5 }, mover: 'w', sacrifice: 0 });
check('1.7 pawn drop => Inaccuracy', gb && gb.kind === 'inaccuracy' && gb.symbol === '?!', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 0.2 }, scoreAfter: { cp: -2.8 }, mover: 'w', sacrifice: 0 });
check('3 pawn drop => Mistake', gb && gb.kind === 'mistake' && gb.symbol === '?', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: { cp: 0.2 }, scoreAfter: { cp: -6 }, mover: 'w', sacrifice: 0 });
check('6 pawn drop => Blunder', gb && gb.kind === 'blunder' && gb.symbol === '??', JSON.stringify(gb));
// Scores are White-POV: Black gaining a pawn (1.0 -> 0.0) lost nothing.
gb = gradeMoveBadge({ scoreBefore: { cp: 1.0 }, scoreAfter: { cp: 0.0 }, mover: 'b', sacrifice: 0 });
check('Black move graded from Black POV', gb && gb.kind === 'best', JSON.stringify(gb));
gb = gradeMoveBadge({ scoreBefore: null, scoreAfter: { cp: 0 }, mover: 'w', sacrifice: 0 });
check('missing pre-move eval => no badge', gb === null);
gb = gradeMoveBadge({ scoreBefore: { mate: 2 }, scoreAfter: { mate: 1 }, mover: 'w', sacrifice: 0 });
check('keeping the mate => Best', gb && gb.kind === 'best', JSON.stringify(gb));

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
