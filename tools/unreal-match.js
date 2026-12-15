// Plays the computer levels against each other, with the game's own draw rules.
// Usage: node tools/unreal-match.js <new index.html> <old index.html> <mode> <pairs> <timeMs> <seed>
//   mode "match":   Unreal (new file, level 9) against Strong (old file, level 7)
//   mode "exploit": a simple material-and-advance player ("Pusher", written here, shares no
//                   search or evaluation with either level) against Strong, then against Unreal
// Every opening (4 random plies) is played twice with the sides switched, so `pairs` 12 = 24 games.
// The side to move is always shown to its engine as Black, by turning the board round.
const fs = require('fs');
const [newFile, oldFile, mode, pairsArg, timeArg, seedArg] = process.argv.slice(2);
const PAIRS = +(pairsArg || 12), TIME = +(timeArg || 2200);
let seed = +(seedArg || 1);
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
Math.random = rnd;                                   // the engines' own randomness is repeatable too

function load(file) {
  const html = fs.readFileSync(file, 'utf8');
  const s = html.indexOf('const WORKER_SRC = `') + 20, e = html.indexOf('`;', s);
  const self = { out: null, postMessage(m) { this.out = m; } };
  const api = new Function('self', html.slice(s, e) +
    ';return {getAllMoves,applyMove,depthDone:()=>typeof uDepthDone==="undefined"?0:uDepthDone};')(self);
  return { self, api };
}
const NEW = load(newFile), OLD = load(oldFile), R = OLD.api;   // R: the rules, from the live game

function engine(E, depth, name) {
  const st = { name, moves: 0, ms: 0, maxMs: 0, depthSum: 0 };
  const play = (board, hist, noCap) => {
    E.self.out = null;
    const t = Date.now();
    E.self.onmessage({ data: { board, depth, timeMs: TIME, reqId: 1, hist, noCap } });
    const ms = Date.now() - t;
    st.moves++; st.ms += ms; if (ms > st.maxMs) st.maxMs = ms; st.depthSum += E.api.depthDone();
    const o = E.self.out;
    return !o || o.noMoves ? null : o.bestMove;
  };
  play.st = st; return play;
}
// Pusher: plain 4-ply alpha-beta on material and advancement. Stands in for a patient human
// who keeps the men together, moves up the board and takes what is left hanging.
function pusher() {
  const ev = bd => {
    let s = 0;
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      const p = bd[r][c]; if (!p) continue;
      if (p.color === 'b') s += p.king ? 3 : 1 + r * 0.03; else s -= p.king ? 3 : 1 + (9 - r) * 0.03;
    }
    return s;
  };
  const ab = (bd, d, a, b, mx) => {
    const ms = R.getAllMoves(mx ? 'b' : 'w', bd);
    if (!ms.length) return mx ? -100 : 100;
    if (d <= 0 && ms[0].move.caps.length === 0) return ev(bd);
    if (d < -6) return ev(bd);
    let best = mx ? -1e9 : 1e9;
    for (const m of ms) {
      const v = ab(R.applyMove(m.fr, m.fc, m.move, bd), d - 1, a, b, !mx);
      if (mx) { if (v > best) best = v; if (best > a) a = best; } else { if (v < best) best = v; if (best < b) b = best; }
      if (b <= a) break;
    }
    return best;
  };
  const st = { name: 'Pusher', moves: 0, ms: 0, maxMs: 0, depthSum: 0 };
  const play = board => {
    const ms = R.getAllMoves('b', board); if (!ms.length) return null;
    let best = -1e9, pick = [];
    for (const m of ms) {
      const v = ab(R.applyMove(m.fr, m.fc, m.move, board), 3, -1e9, 1e9, false);
      if (v > best + 1e-9) { best = v; pick = [m]; } else if (Math.abs(v - best) < 1e-9) pick.push(m);
    }
    st.moves++;
    return pick[Math.floor(rnd() * pick.length)];
  };
  play.st = st; return play;
}

const fresh = () => {
  const b = Array.from({ length: 10 }, () => Array(10).fill(null));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 10; c++) if ((r + c) % 2 === 0) b[r][c] = { color: 'b', king: false };
  for (let r = 6; r < 10; r++) for (let c = 0; c < 10; c++) if ((r + c) % 2 === 0) b[r][c] = { color: 'w', king: false };
  return b;
};
const flip = bd => { const n = Array.from({ length: 10 }, () => Array(10).fill(null));
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) { const p = bd[r][c]; if (p) n[9 - r][9 - c] = { color: p.color === 'w' ? 'b' : 'w', king: p.king }; }
  return n; };
const keyOf = (turn, bd) => turn + bd.map(row => row.map(p => p ? p.color[0] + (p.king ? 'K' : '') : '.').join('')).join('|');
const count = (bd, col) => { let m = 0, k = 0, back = 0; const home = col === 'b' ? 0 : 9;
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) { const p = bd[r][c]; if (!p || p.color !== col) continue;
    if (p.king) k++; else { m++; if (r === home) back++; } }
  return { m, k, back }; };

// players: {b: fn, w: fn}; White moves first. opening: list of random numbers for the first plies.
function playGame(players, opening) {
  let bd = fresh(), turn = 'w', noCap = 0;
  const seen = new Map(), histB = [], histW = [], snaps = {};
  for (let ply = 0; ply < 400; ply++) {
    if (ply === 30 || ply === 50 || ply === 70) snaps[ply] = { b: count(bd, 'b'), w: count(bd, 'w') };
    const frame = turn === 'b' ? bd : flip(bd);
    let m;
    if (ply < opening.length) { const ms = R.getAllMoves('b', frame); m = ms.length ? ms[Math.floor(opening[ply] * ms.length)] : null; }
    else m = players[turn](frame, turn === 'b' ? histB : histW, noCap);
    if (!m) return { result: turn === 'b' ? 'w' : 'b', plies: ply, snaps, end: { b: count(bd, 'b'), w: count(bd, 'w') } };
    // the move must be legal under the live game's rules
    const legal = R.getAllMoves('b', frame).some(x => x.fr === m.fr && x.fc === m.fc && x.move.r === m.move.r && x.move.c === m.move.c &&
      x.move.caps.length === m.move.caps.length && x.move.caps.every(c => m.move.caps.some(d => d.r === c.r && d.c === c.c)));
    if (!legal) return { result: 'illegal-' + turn, plies: ply, snaps, end: {} };
    const nf = R.applyMove(m.fr, m.fc, m.move, frame);
    bd = turn === 'b' ? nf : flip(nf);
    noCap = m.move.caps.length ? 0 : noCap + 1;
    turn = turn === 'b' ? 'w' : 'b';
    const k = keyOf(turn, bd); seen.set(k, (seen.get(k) || 0) + 1);
    histB.push(k); histW.push(keyOf(turn === 'b' ? 'w' : 'b', flip(bd)));
    const end = { b: count(bd, 'b'), w: count(bd, 'w') };
    if (noCap >= 50) return { result: 'draw', why: '50', plies: ply + 1, snaps, end };
    if (seen.get(k) >= 3) return { result: 'draw', why: 'rep', plies: ply + 1, snaps, end };
  }
  return { result: 'draw', why: 'length', plies: 400, snaps, end: { b: count(bd, 'b'), w: count(bd, 'w') } };
}

// A against B over PAIRS openings, both colours each. Reports from A's side.
function series(A, B, label) {
  const tot = { label, games: 0, aWins: 0, draws: 0, bWins: 0, illegal: 0, plies: 0 };
  const back = { a: { 30: [], 50: [], 70: [] }, b: { 30: [], 50: [], 70: [] } }, lead = { 30: [], 50: [], 70: [] };
  for (let p = 0; p < PAIRS; p++) {
    const opening = [rnd(), rnd(), rnd(), rnd()];
    for (const aCol of ['w', 'b']) {
      const bCol = aCol === 'w' ? 'b' : 'w';
      const g = playGame({ [aCol]: A, [bCol]: B }, opening);
      tot.games++; tot.plies += g.plies;
      if (g.result === aCol) tot.aWins++; else if (g.result === bCol) tot.bWins++; else if (g.result === 'draw') tot.draws++; else tot.illegal++;
      for (const n of [30, 50, 70]) if (g.snaps[n]) {
        const a = g.snaps[n][aCol], b = g.snaps[n][bCol];
        back.a[n].push(a.back); back.b[n].push(b.back); lead[n].push((a.m + 3 * a.k) - (b.m + 3 * b.k));
      }
      console.log(JSON.stringify({ series: label, game: tot.games, [A.st.name]: aCol === 'w' ? 'White (first)' : 'Black',
        result: g.result === aCol ? A.st.name + ' wins' : g.result === bCol ? B.st.name + ' wins' : g.result + (g.why ? ' (' + g.why + ')' : ''),
        plies: g.plies, endPieces: g.end[aCol] && { [A.st.name]: g.end[aCol].m + '+' + g.end[aCol].k + 'K', [B.st.name]: g.end[bCol].m + '+' + g.end[bCol].k + 'K' } }));
    }
  }
  const avg = a => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null;
  const sum = { ...tot, avgPlies: Math.round(tot.plies / tot.games),
    backRowMenAtPly: { [A.st.name]: { 30: avg(back.a[30]), 50: avg(back.a[50]), 70: avg(back.a[70]) }, [B.st.name]: { 30: avg(back.b[30]), 50: avg(back.b[50]), 70: avg(back.b[70]) } },
    ['materialLeadOf' + A.st.name + 'AtPly']: { 30: avg(lead[30]), 50: avg(lead[50]), 70: avg(lead[70]) } };
  for (const P of [A, B]) if (P.st.ms) sum[P.st.name + 'Timing'] = { moves: P.st.moves, avgMs: Math.round(P.st.ms / P.st.moves), maxMs: P.st.maxMs, avgDepth: +(P.st.depthSum / P.st.moves).toFixed(1) };
  delete sum.plies;
  console.log('SUMMARY ' + JSON.stringify(sum));
}

if (mode === 'match') series(engine(NEW, 9, 'Unreal'), engine(OLD, 7, 'Strong'), 'Unreal v Strong');
else {
  series(pusher(), engine(OLD, 7, 'Strong'), 'Pusher v Strong');
  series(pusher(), engine(NEW, 9, 'Unreal'), 'Pusher v Unreal');
}
