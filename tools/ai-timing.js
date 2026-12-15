// Times the computer's move search. Usage: node measure.js <index.html> <depth> <games>
const fs=require('fs');const html=fs.readFileSync(process.argv[2],'utf8');
const depth=+process.argv[3],GAMES=+process.argv[4];
const s=html.indexOf('const WORKER_SRC = `')+20,e=html.indexOf('`;',s);
let out=null;const self={postMessage:m=>{out=m;}};
const api=new Function('self',html.slice(s,e)+';return {getAllMoves,applyMove,getCaptures};')(self);
let seed=777;const rnd=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
function fresh(){const b=Array.from({length:10},()=>Array(10).fill(null));
  for(let r=0;r<4;r++)for(let c=0;c<10;c++)if((r+c)%2===0)b[r][c]={color:'b',king:false};
  for(let r=6;r<10;r++)for(let c=0;c<10;c++)if((r+c)%2===0)b[r][c]={color:'w',king:false};return b;}
const kings=b=>b.flat().filter(x=>x&&x.king).length, pieces=b=>b.flat().filter(Boolean).length;
const times=[];let worst={ms:0};
for(let g=0;g<GAMES;g++){
  let bd=fresh();
  for(let ply=0;ply<240;ply++){
    const wm=api.getAllMoves('w',bd);if(!wm.length)break;
    // white: prefers captures (forced anyway), otherwise random; keeps games varied and reaches king endgames
    const m=wm[Math.floor(rnd()*wm.length)];bd=api.applyMove(m.fr,m.fc,m.move,bd);
    out=null;const t=Date.now();self.onmessage({data:{board:bd,depth,timeMs:2200,reqId:1}});const ms=Date.now()-t;
    if(!out||out.noMoves)break;
    times.push({ms,k:kings(bd),p:pieces(bd)});
    if(ms>worst.ms)worst={ms,kings:kings(bd),pieces:pieces(bd),bd:bd.map(r=>r.map(x=>x?(x.color==='w'?(x.king?'W':'w'):(x.king?'B':'b')):'.').join('')).join('/')};
    bd=api.applyMove(out.bestMove.fr,out.bestMove.fc,out.bestMove.move,bd);
  }
}
const a=times.map(t=>t.ms).sort((x,y)=>x-y),q=p=>a[Math.min(a.length-1,Math.floor(a.length*p))];
const over=n=>times.filter(t=>t.ms>n).length;
console.log(JSON.stringify({depth,moves:a.length,median:q(.5),p90:q(.9),p99:q(.99),max:a[a.length-1],over1s:over(1000),over2500:over(2500),over5s:over(5000),
 byKings:[0,1,2,3,4,5].map(k=>{const x=times.filter(t=>k<5?t.k===k:t.k>=5).map(t=>t.ms);return {kings:k,n:x.length,avg:x.length?Math.round(x.reduce((p,c)=>p+c,0)/x.length):0,max:x.length?Math.max(...x):0};}),worst}));
