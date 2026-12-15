// Capture-rule harness for Checkers index.html. Usage: node harness.js <path-to-index.html> [trials]
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8');
const TRIALS = +(process.argv[3] || 20000);

function grab(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  let j = src.indexOf('{', i), d = 0;
  for (;; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (d === 0) break; } }
  return src.slice(i, j + 1);
}
const wStart = html.indexOf('const WORKER_SRC = `') + 20;
const wEnd = html.indexOf('`;', wStart);
const workerSrc = html.slice(wStart, wEnd);
const mainSrc = html.slice(wEnd);

const names = ['getMoves', 'getSingleCaptures', 'getCaptures', 'applyMove', 'buildOrderedPath', 'reconstructPath'];
const G = new Function('const ROWS=10,COLS=10,ALL_DIRS=[[-1,-1],[-1,1],[1,-1],[1,1]];' +
  names.map(n => grab(mainSrc, n)).join('\n') + ';return {' + names.join(',') + '};')();
const W = new Function(['getCaptures'].map(n => grab(workerSrc, n)).join('\n').replace(/^/, 'const ROWS=10,COLS=10,ALL_DIRS=[[-1,-1],[-1,1],[1,-1],[1,1]];') + ';return {getCaptures};')();

const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const inB = (r, c) => r >= 0 && r < 10 && c >= 0 && c < 10;
const clone = bd => bd.map(row => row.map(x => x ? { ...x } : null));

// ---- independent reference -------------------------------------------------
// One jump: piece (colour col, king?) standing on `from`, board `bd` has the mover's ORIGIN square
// emptied and every captured ("dead") piece still in place. Returns the captured square or null.
function legalJump(bd, col, king, from, to, dead) {
  const dr = Math.sign(to.r - from.r), dc = Math.sign(to.c - from.c);
  if (Math.abs(to.r - from.r) !== Math.abs(to.c - from.c) || dr === 0) return null;
  if (!inB(to.r, to.c) || bd[to.r][to.c]) return null;
  const dist = Math.abs(to.r - from.r);
  if (!king && dist !== 2) return null;
  let found = null;
  for (let k = 1; k < dist; k++) {
    const r = from.r + dr * k, c = from.c + dc * k, x = bd[r][c];
    if (!x) continue;
    if (found) return null;                      // two pieces in the way
    if (x.color === col || dead.has(r + ',' + c)) return null;
    found = { r, c };
  }
  return found;
}
// all maximal capture sequences: [{path:[sq...], caps:[sq...]}]
function refSequences(bd0, r0, c0) {
  const p = bd0[r0][c0], bd = clone(bd0); bd[r0][c0] = null;
  const out = [];
  (function rec(pos, dead, path, caps) {
    let any = false;
    for (const [dr, dc] of DIRS) for (let k = 2; k < 10; k++) {
      const to = { r: pos.r + dr * k, c: pos.c + dc * k };
      if (!inB(to.r, to.c)) break;
      const cap = legalJump(bd, p.color, p.king, pos, to, dead);
      if (!cap) continue;
      any = true;
      const d2 = new Set(dead); d2.add(cap.r + ',' + cap.c);
      rec(to, d2, [...path, to], [...caps, cap]);
    }
    if (!any && caps.length) out.push({ path, caps });
  })({ r: r0, c: c0 }, new Set(), [], []);
  return out;
}
// Same, under the house rule: behind one jumped piece a king may only stop on the squares
// whose continuation captures the most. Returns [{path, caps}].
function ruleSequences(bd0, r0, c0) {
  const p = bd0[r0][c0], bd = clone(bd0); bd[r0][c0] = null;
  function rec(pos, dead) {
    const out = [];
    for (const [dr, dc] of DIRS) {
      const opts = []; let best = 0;
      for (let k = 2; k < 10; k++) {
        const to = { r: pos.r + dr * k, c: pos.c + dc * k };
        if (!inB(to.r, to.c)) break;
        const cap = legalJump(bd, p.color, p.king, pos, to, dead);
        if (!cap) continue;
        const d2 = new Set(dead); d2.add(cap.r + ',' + cap.c);
        const sub = rec(to, d2);
        const n = sub.reduce((m, s) => Math.max(m, s.caps.length), 0);
        best = Math.max(best, n); opts.push({ to, cap, sub, n });
      }
      for (const o of opts) {
        if (o.n < best) continue;
        if (!o.sub.length) out.push({ path: [o.to], caps: [o.cap] });
        else for (const s of o.sub) out.push({ path: [o.to, ...s.path], caps: [o.cap, ...s.caps] });
      }
    }
    return out;
  }
  return rec({ r: r0, c: c0 }, new Set());
}
const capKey = caps => caps.map(c => c.r + ',' + c.c).sort().join(' ');
const moveKey = m => m.r + ',' + m.c + '|' + capKey(m.caps);

// validate a displayed route (waypoints + caps in order) jump by jump
function validateRoute(bd0, r0, c0, waypoints, caps) {
  const p = bd0[r0][c0], bd = clone(bd0); bd[r0][c0] = null;
  let pos = { r: r0, c: c0 }; const dead = new Set();
  if (waypoints.length !== caps.length) return `route has ${waypoints.length} hops but ${caps.length} captures`;
  for (let i = 0; i < waypoints.length; i++) {
    const cap = legalJump(bd, p.color, p.king, pos, waypoints[i], dead);
    if (!cap) return `hop ${i + 1} (${pos.r},${pos.c})->(${waypoints[i].r},${waypoints[i].c}) is not a legal jump`;
    if (cap.r !== caps[i].r || cap.c !== caps[i].c) return `hop ${i + 1} jumps (${cap.r},${cap.c}) but removes (${caps[i].r},${caps[i].c})`;
    dead.add(cap.r + ',' + cap.c); pos = waypoints[i];
  }
  return null;
}

// ---- random positions ------------------------------------------------------
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
function randomBoard() {
  const bd = Array.from({ length: 10 }, () => Array(10).fill(null));
  const dark = []; for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if ((r + c) % 2 === 0) dark.push([r, c]);
  dark.sort(() => rnd() - 0.5);
  let i = 0;
  const put = (n, color, king) => { for (let k = 0; k < n; k++) { const [r, c] = dark[i++]; bd[r][c] = { color, king: king || (color === 'w' ? r === 0 : r === 9) }; } };
  const mover = rnd() < 0.5 ? 'w' : 'b', other = mover === 'w' ? 'b' : 'w';
  put(1 + Math.floor(rnd() * 2), mover, true);
  put(Math.floor(rnd() * 4), mover, false);
  put(3 + Math.floor(rnd() * 8), other, rnd() < 0.2);
  return { bd, mover };
}
function show(bd, marks = {}) {
  let s = '    ' + [...Array(10).keys()].join(' ') + '\n';
  for (let r = 0; r < 10; r++) {
    s += ' ' + r + '  ';
    for (let c = 0; c < 10; c++) {
      const x = bd[r][c];
      s += (marks[r + ',' + c] || (x ? (x.color === 'w' ? (x.king ? 'W' : 'w') : (x.king ? 'B' : 'b')) : ((r + c) % 2 === 0 ? '.' : ' '))) + ' ';
    }
    s += '\n';
  }
  return s;
}

// ---- tests -----------------------------------------------------------------
const stat = { positions: 0, moves: 0, genIllegal: 0, genMissing: 0, workerDiff: 0, routeBad: 0, routeBadKing: 0, routeTeleport: 0, humanBad: 0, humanSteps: 0, multiKing: 0, ruleMissing: 0, ruleExtra: 0, humanRuleBad: 0 };
const examples = {};
for (let t = 0; t < TRIALS; t++) {
  const { bd, mover } = randomBoard();
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
    const p = bd[r][c]; if (!p || p.color !== mover) continue;
    const ref = refSequences(bd, r, c);
    const refKeys = new Set(ref.map(s => s.path[s.path.length - 1].r + ',' + s.path[s.path.length - 1].c + '|' + capKey(s.caps)));
    const game = G.getCaptures(r, c, bd);
    const work = W.getCaptures(r, c, bd);
    if (!ref.length && !game.length) continue;
    stat.positions++;
    const gKeys = new Set(game.map(moveKey));
    if ([...new Set(work.map(moveKey))].sort().join(';') !== [...gKeys].sort().join(';')) stat.workerDiff++;
    // A: every generated move is a real continuous chain; and nothing legal is missing
    for (const m of game) {
      stat.moves++;
      if (new Set(m.caps.map(x => x.r + ',' + x.c)).size !== m.caps.length || !refKeys.has(moveKey(m))) {
        stat.genIllegal++; examples.genIllegal = examples.genIllegal || { bd, r, c, m };
      }
    }
    for (const k of refKeys) if (!gKeys.has(k)) { stat.genMissing++; examples.genMissing = examples.genMissing || { bd, r, c, k }; }
    // A2: exactly the moves the house rule allows
    const rule = ruleSequences(bd, r, c);
    const ruleKeys = new Set(rule.map(s => s.path[s.path.length - 1].r + ',' + s.path[s.path.length - 1].c + '|' + capKey(s.caps)));
    for (const k of ruleKeys) if (!gKeys.has(k)) { stat.ruleMissing++; examples.ruleMissing = examples.ruleMissing || { bd, r, c, k }; }
    for (const k of gKeys) if (!ruleKeys.has(k)) { stat.ruleExtra++; examples.ruleExtra = examples.ruleExtra || { bd, r, c, k }; }
    // B: the route the game DISPLAYS for a computer / online-opponent capture
    for (const m of game) {
      if (p.king && m.caps.length > 1) stat.multiKing++;
      const { waypoints, orderedCaps } = G.buildOrderedPath(r, c, m, bd);
      const err = validateRoute(bd, r, c, waypoints, orderedCaps);
      if (err) {
        stat.routeBad++; if (p.king) stat.routeBadKing++;
        if (waypoints.length !== m.caps.length) stat.routeTeleport++;
        const ex = { bd, r, c, m, waypoints, orderedCaps, err, real: ref.find(s => s.path[s.path.length - 1].r === m.r && s.path[s.path.length - 1].c === m.c && capKey(s.caps) === capKey(m.caps)) };
        if (!examples.route || (m.caps.length < examples.route.m.caps.length) ||
            (m.caps.length === examples.route.m.caps.length && countP(bd) < countP(examples.route.bd))) examples.route = ex;
      }
    }
    // C: human step-by-step chain, random taps
    if (game.length) {
      const snap = clone(bd); let pos = { r, c }; const removed = []; const way = [];
      for (;;) {
        const dead = new Set(removed.map(x => x.r + ',' + x.c));
        const lands = G.getSingleCaptures(pos.r, pos.c, snap, dead);
        if (!lands.length) break;
        const l = lands[Math.floor(rnd() * lands.length)];
        removed.push({ r: l.capR, c: l.capC });
        snap[l.r][l.c] = snap[pos.r][pos.c]; snap[pos.r][pos.c] = null; pos = { r: l.r, c: l.c }; way.push(pos);
        stat.humanSteps++;
      }
      const err = validateRoute(bd, r, c, way, removed);
      const maximal = refSequences(bd, r, c).some(s => s.path.length === way.length && s.path.every((q, i) => q.r === way[i].r && q.c === way[i].c));
      if (!rule.some(s => s.path.length === way.length && s.path.every((q, i) => q.r === way[i].r && q.c === way[i].c))) { stat.humanRuleBad++; examples.humanRule = examples.humanRule || { bd, r, c, way }; }
      if (err || !maximal) { stat.humanBad++; examples.human = examples.human || { bd, r, c, way, removed, err }; }
    }
  }
}
function countP(bd) { let n = 0; for (const row of bd) for (const x of row) if (x) n++; return n; }

console.log(JSON.stringify(stat, null, 1));
for (const [k, ex] of Object.entries(examples)) {
  if (k === 'genMissing') continue;   // expected: moves the house rule forbids
  console.log('\n=== example: ' + k + ' ===');
  console.log(show(ex.bd));
  const { bd, ...rest } = ex;
  console.log(JSON.stringify(rest));
}
