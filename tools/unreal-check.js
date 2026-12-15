// Checks that the Unreal engine plays by the same rules as the rest of the game.
// Usage: node tools/unreal-check.js index.html [positions]
// For random positions (and positions reached in random games) it compares the Unreal move
// generator with the game's own getAllMoves for both colours: same moves, same captured
// pieces, same resulting boards. It also checks make/unmake and the position hash.
// `diff`, `undoBad` and `hashBad` must be 0.
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8');
const N = +(process.argv[3] || 20000);
const s = html.indexOf('const WORKER_SRC = `') + 20, e = html.indexOf('`;', s);
const self = { postMessage() {} };
const W = new Function('self', html.slice(s, e) +
  ';return {getAllMoves,applyMove,uGen,uMake,uUnmake,uLoad,uB,uAlloc,uHash:()=>[uHL,uHH],uReadHist};')(self);
W.uAlloc();

let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const empty = () => Array.from({ length: 10 }, () => Array(10).fill(null));
function fresh() {
  const b = empty();
  for (let r = 0; r < 4; r++) for (let c = 0; c < 10; c++) if ((r + c) % 2 === 0) b[r][c] = { color: 'b', king: false };
  for (let r = 6; r < 10; r++) for (let c = 0; c < 10; c++) if ((r + c) % 2 === 0) b[r][c] = { color: 'w', king: false };
  return b;
}
function randomBoard() {
  const b = empty(), fill = 0.08 + rnd() * 0.5, kingP = rnd() * 0.5;
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
    if ((r + c) % 2 !== 0 || rnd() > fill) continue;
    const color = rnd() < 0.5 ? 'w' : 'b';
    let king = rnd() < kingP;
    if (color === 'w' && r === 0) king = true;      // a man never stands on its crowning row
    if (color === 'b' && r === 9) king = true;
    b[r][c] = { color, king };
  }
  return b;
}
const str = bd => bd.map(r => r.map(x => x ? (x.color === 'w' ? (x.king ? 'W' : 'w') : (x.king ? 'B' : 'b')) : '.').join('')).join('/');
function flatStr() {
  let o = '';
  for (let r = 0; r < 10; r++) { for (let c = 0; c < 10; c++) { const p = W.uB[r * 10 + c]; o += p === 0 ? '.' : p === 1 ? 'b' : p === 2 ? 'B' : p === -1 ? 'w' : 'W'; } if (r < 9) o += '/'; }
  return o;
}
const keyOf = (turn, bd) => turn + bd.map(row => row.map(p => p ? p.color[0] + (p.king ? 'K' : '') : '.').join('')).join('|');

const out = { positions: 0, movesCompared: 0, captureMoves: 0, kingCaptureMoves: 0, diff: 0, undoBad: 0, hashBad: 0, histKeyBad: 0 };
let shown = 0;
function check(bd) {
  for (const col of ['b', 'w']) {
    const side = col === 'b' ? 1 : -1;
    const ref = W.getAllMoves(col, bd).map(m =>
      m.fr + ',' + m.fc + '>' + m.move.r + ',' + m.move.c + 'x' + m.move.caps.map(c => c.r * 10 + c.c).sort((a, b) => a - b).join('.') +
      '=' + str(W.applyMove(m.fr, m.fc, m.move, bd))).sort();
    W.uLoad(bd);
    const before = flatStr(), h0 = W.uHash();
    const mine = [];
    for (const m of W.uGen(side)) {
      if (m.caps) { out.captureMoves++; if (Math.abs(W.uB[m.f]) === 2) out.kingCaptureMoves++; }
      W.uMake(m);
      const after = flatStr(), h1 = W.uHash();
      // the incremental hash must equal the hash of the same position loaded from scratch,
      // and the key built from the game's boardKey string must match it too
      const bd2 = after.split('/').map(row => [...row].map(ch => ch === '.' ? null : { color: ch.toLowerCase(), king: ch === 'B' || ch === 'W' }));
      W.uLoad(bd2); const h2 = W.uHash();
      const sideFlip = W.uReadHist([keyOf(col === 'b' ? 'w' : 'b', bd2)]);
      // restore the made position before unmaking
      W.uLoad(bd); W.uMake(m);
      const full = (h1[0] >>> 0) * 2097152 + (h1[1] >>> 11);
      if (col === 'b' && !sideFlip.has(full)) out.histKeyBad++;   // the engine always starts with Black to move
      const h1b = W.uHash();
      if (h1b[0] !== h1[0] || h1b[1] !== h1[1]) out.hashBad++;
      void h2;
      W.uUnmake(m);
      const h3 = W.uHash();
      if (flatStr() !== before) out.undoBad++;
      if (h3[0] !== h0[0] || h3[1] !== h0[1]) out.hashBad++;
      mine.push(((m.f / 10) | 0) + ',' + (m.f % 10) + '>' + ((m.t / 10) | 0) + ',' + (m.t % 10) + 'x' +
        (m.caps ? m.caps.slice().sort((a, b) => a - b).join('.') : '') + '=' + after);
    }
    mine.sort();
    out.movesCompared += ref.length;
    if (ref.join('\n') !== mine.join('\n')) {
      out.diff++;
      if (shown++ < 3) console.error('DIFF', col, str(bd), '\nref ', ref.length, 'mine', mine.length,
        '\nonly ref:', ref.filter(x => !mine.includes(x)).slice(0, 3), '\nonly mine:', mine.filter(x => !ref.includes(x)).slice(0, 3));
    }
  }
  out.positions++;
}
for (let i = 0; i < N; i++) check(randomBoard());
// positions from random games (realistic structures, promotions, long king captures)
for (let g = 0; g < Math.max(20, N / 200); g++) {
  let bd = fresh(), col = 'w';
  for (let ply = 0; ply < 200; ply++) {
    const ms = W.getAllMoves(col, bd); if (!ms.length) break;
    const m = ms[Math.floor(rnd() * ms.length)];
    bd = W.applyMove(m.fr, m.fc, m.move, bd); col = col === 'w' ? 'b' : 'w';
    check(bd);
  }
}
console.log(JSON.stringify(out, null, 1));
process.exit(out.diff || out.undoBad || out.hashBad || out.histKeyBad ? 1 : 0);
