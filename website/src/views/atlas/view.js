//@region j32-L6569
/* ---------- ATLAS ---------- */
const emptyLabCounts = () => LAB.map(()=>0);


//@endregion j32-L6569
//@region j32-L6602
const instAgg = INSTS.map((_,i)=>({n:0,l:emptyLabCounts(),money:0,depts:new Set(),ids:[]}));
PIS.forEach(p=>{
  (p.i||[]).forEach(ii=>{
    const a = instAgg[ii]; a.n++; a.l[p.l]++; a.ids.push(p.id);
  });
  (p.d||[]).forEach(di=>instAgg[DEPTS[di].i].depts.add(di));
});
instAgg.forEach(a=>{ a.money = moneyOf(a.ids); });
const deptAgg = DEPTS.map(()=>({n:0,l:emptyLabCounts(),money:0,ids:[]}));
PIS.forEach(p=>(p.d||[]).forEach(di=>{ const a=deptAgg[di]; a.n++; a.l[p.l]++; a.ids.push(p.id); }));
deptAgg.forEach(a=>{ a.money = moneyOf(a.ids); });

const totalMoney = moneyOf(PIS.map(p=>p.id));
const FUNDED = PIS.filter(p=>p.m).length;
if(NIH && $('#discNihSrc')) $('#discNihSrc').textContent =
  'as NIH RePORTER recorded it on '+NIH.generated+', with each award counted once in any total';
const STATS = [
  {v:TOTAL,                                        f:fmtN,        label:'Investigators'},
  {v:DEPTS.length,                                 f:fmtN,        label:'Departments &amp; centers'},
  {v:totalMoney,                                   f:fmtM,        label:MONEY_LABEL}
];
$('#coverage').innerHTML = STATS.map((s,i)=>
  '<div class="stat rise" style="--d:'+(0.72+i*0.06).toFixed(2)+'s">'+
  '<b data-k="'+i+'">'+s.f(s.v)+'</b><span>'+s.label+
  (/NIH/.test(s.label) ? '<button class="why" data-why="money" title="What this figure leaves out">&#105;</button>'
   : /Setting|hybrid/i.test(s.label) ? '<button class="why" data-why="lab" title="How the setting is worked out">&#105;</button>' : '')+
  '</span></div>').join('');

/* the figures roll up once the row has risen into place, which is the only
   moment on the page where a number is worth watching rather than reading */
let statRaf = null;
function countStats(){
  if(REDUCE) return;
  const els = [...document.querySelectorAll('.stat b[data-k]')];
  if(!els.length) return;
  if(statRaf) cancelAnimationFrame(statRaf);
  const t0 = performance.now() + 620, DUR = 1000;
  const step = now => {
    const t = Math.max(0, Math.min(1, (now-t0)/DUR)), e = 1-Math.pow(1-t,3);
    els.forEach(el=>{
      const s = STATS[+el.dataset.k];
      el.textContent = s.f(Math.max(s.v?1:0, Math.round(s.v*e)));
    });
    statRaf = t<1 ? requestAnimationFrame(step) : null;
  };
  statRaf = requestAnimationFrame(step);
}

function barHTML(l, total){
  const seg = k => l[k] ? '<i style="width:'+(l[k]/total*100)+'%;background:'+labVar(k)+'"></i>' : '';
  return '<div class="bar">'+LAB_FILTER_ORDER.map(seg).join('')+
    (l[0] ? '<i class="u" style="width:'+(l[0]/total*100)+'%"></i>' : '')+'</div>';
}
function miniHTML(l){
  const bits = [];
  LAB_FILTER_ORDER.forEach(k=>{ if(l[k]) bits.push('<em style="color:'+labVar(k)+'">'+LAB[k].short+'</em> '+fmtN(l[k])); });
  if(l[0]) bits.push(fmtN(l[0])+' unclassified');
  // the states are already told apart by color, so they are set apart by
  // space rather than by a chain of middle dots
  return '<div class="mini">'+(bits.join('<span class="gap"></span>')||'no rows')+'</div>';
}
function renderUnitList(){
  $('#unitList').innerHTML = INSTS.map((inst,i)=>{
  const a = instAgg[i];
  const subs = [...a.depts].sort((x,y)=>deptAgg[y].n-deptAgg[x].n);
  return '<div class="unit" data-i="'+i+'">'+
    '<div class="unit-row"><span class="caret">▶</span>'+
      photoHTML(inst.k, 'unit-thumb', inst.label, i)+
      '<div class="unit-name">'+esc(inst.k)+'<small>'+esc(inst.label)+'</small></div>'+
      '<div class="bar-cell">'+barHTML(a.l,a.n||1)+miniHTML(a.l)+'</div>'+
      '<div class="num-r">'+fmtN(a.n)+'<small>people</small></div>'+
      '<div class="num-r">'+fmtM(a.money)+'<small>'+MONEY_SHORT+'</small></div>'+
    '</div>'+
    '<div class="subunits"><div class="sub-in">'+ (subs.length ? subs.map(di=>{
        const d = deptAgg[di];
        return '<div class="sub" data-d="'+di+'"><div class="sub-name">'+esc(DEPTS[di].n)+'</div>'+
          '<div>'+barHTML(d.l,d.n||1)+'</div>'+
          '<div class="num-r">'+fmtN(d.n)+'</div></div>';
      }).join('') : '<div class="mini" style="padding:8px 16px">This sheet lists no departments, so there is nothing to open.</div>')+
    '</div></div></div>';
  }).join('');
}
renderUnitList();
renderUnitList();
$('#unitList').addEventListener('click', e=>{
  const sub = e.target.closest('.sub');
  if(sub){ openDirectory({dept:+sub.dataset.d}); return; }
  const row = e.target.closest('.unit-row');
  if(row) row.parentElement.classList.toggle('open');
});


//@endregion j32-L6602
//@region j32-L11076
/* ---------- title constellation ----------
   The panel is a live sample of the data rather than an ornament. Each cycle
   draws one real investigator and their true first-degree ties - amber where
   the two are named on the same award - and the caption names the evidence
   behind the strongest one. Clicking opens that person in the graph. */
const REDUCE = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const heroCv = $('#heroCanvas'), hctx = heroCv.getContext('2d');
let heroFeat = [], heroI = 0, heroSt = null, heroRaf = null, heroHover = null;
const HIN = 760, HOLD = 4400, HOUT = 560, HCYCLE = HIN + HOLD + HOUT;

(function pickFeatured(){
  const scored = new Map();
  const bump = (id, n)=>{ const p = PIS[id]; if(!facultyDesc(p)) return;   // needs a Faculty View description
    scored.set(id, (scored.get(id)||Math.min(6,(p.s||[]).length)) + n); };
  grantAdj.forEach((list, id)=>bump(id, list.length*2));
  pubAdj.forEach((list, id)=>bump(id, list.length*1.5));
  const arr = [...scored.entries()];
  arr.sort((a,b)=>b[1]-a[1]);
  const scoredTop = arr;
  const pool = scoredTop.slice(0, 18).map(x=>x[0]);
  for(let i=pool.length-1;i>0;i--){ const j=(Math.random()*(i+1))|0; [pool[i],pool[j]]=[pool[j],pool[i]]; }
  heroFeat = pool.slice(0, 6);
})();

function heroSize(){
  const r = heroCv.getBoundingClientRect();
  if(!r.width) return false;
  const dpr = Math.min(2, window.devicePixelRatio||1);
  heroCv.width = Math.round(r.width*dpr); heroCv.height = Math.round(r.height*dpr);
  heroCv._w = r.width; heroCv._h = r.height; heroCv._dpr = dpr;
  return true;
}
function heroBuild(id){
  const p = PIS[id], seen = new Map();
  (grantAdj.get(id)||[]).forEach(([j,w])=>seen.set(j, {w: 2+w, kind:'grant'}));
  (pubAdj.get(id)||[]).forEach(([j,w])=>{ if(!seen.has(j)) seen.set(j, {w: 1.5+w, kind:'pub'}); });
  (p.s||[]).forEach(e=>{ if(!seen.has(e[0])) seen.set(e[0], {w:e[1], kind:'sim'}); });
  const picked = [...seen.entries()].sort((a,b)=>b[1].w-a[1].w).slice(0, 8);
  const n = picked.length || 1;
  const nodes = picked.map(([j,meta],k)=>({
    ref:j, kind:meta.kind, grant:meta.kind!=='sim',
    ang: -Math.PI/2 + ((k+0.5)/n)*Math.PI*2 + ((id*7+k*13)%11-5)*0.012,
    delay: k*62
  }));
  // caption: lead with a stated grant if there is one, else the strongest topic tie
  let cap = '', plain = '';
  const lead = nodes.find(x=>x.kind==='grant') || nodes.find(x=>x.kind==='pub') || nodes[0];
  // a title that does not fit ends on a whole word rather than mid-syllable
  const clip = (s,n) => {
    if(s.length<=n) return s;
    const cut = s.slice(0,n), sp = cut.lastIndexOf(' ');
    return (sp > n*0.6 ? cut.slice(0,sp) : cut).replace(/[ ,;:\u2013\u2014-]+$/,'')+'\u2026';
  };
  if(lead){
    const ev = explain(id, lead.ref), who = PIS[lead.ref].n;
    if(ev.grants.length){
      cap = 'Shares <b>'+esc(clip(ev.grants[0], 168))+'</b> with '+esc(who);
      plain = 'shares the award '+clip(ev.grants[0],168)+' with '+who;
    } else if(ev.pubs.length){
      cap = 'Co-authored <b>'+esc(clip(ev.pubs[0], 168))+'</b> with '+esc(who);
      plain = 'co-authored '+clip(ev.pubs[0],168)+' with '+who;
    } else if(ev.terms.length){
      cap = 'Closest to '+esc(who)+' on <b>'+esc(ev.terms.slice(0,2).join(', '))+'</b>';
      plain = 'closest to '+who+' on '+ev.terms.slice(0,2).join(', ');
    } else {
      cap = 'Closest to '+esc(who); plain = 'closest to '+who;
    }
  }
  return {id, nodes, cap, plain, t0: performance.now()};
}
function heroCaption(){
  if(!heroSt) return;
  const p = PIS[heroSt.id], n = heroSt.nodes.length;
  $('#heroCap').innerHTML = '<b>'+esc(p.n)+'</b><i>'+n+' shown</i>'+
    (heroSt.cap ? '<em>'+heroSt.cap+'</em>' : '')+
    '<span class="spec-hint">click any node to open it in the graph</span>';
  heroCv.setAttribute('aria-label', p.n+', '+n+' first-degree connections'+
    (heroSt.plain ? '; '+heroSt.plain : '')+'. Opens in the graph.');
}
function heroGlyph(x, y, r, lab, lit, cs){
  const c = PAL.lab[lab], k = cs==null ? 1 : cs;
  const core = PAL.solid(c, PAL.panel, k);
  hctx.beginPath(); hctx.arc(x,y,r,0,6.2832);
  hctx.fillStyle = lab===0 ? PAL.panel : PAL.wash(c, PAL.panel, k); hctx.fill();
  if(lab===1){ hctx.fillStyle = core; hctx.fill(); }
  else if(lab===3){
    hctx.save(); hctx.beginPath(); hctx.arc(x,y,r,Math.PI/2,Math.PI*1.5); hctx.closePath();
    hctx.fillStyle = core; hctx.fill(); hctx.restore();
  } else if(lab===4 || lab===5){
    hctx.beginPath(); hctx.arc(x,y,r*0.58,0,6.2832); hctx.fillStyle = core; hctx.fill();
  }
  hctx.strokeStyle = lit ? PAL.ink : c;
  hctx.lineWidth = lit ? 2 : 1.4;
  if(lab===0) hctx.setLineDash([2,2.2]);
  hctx.beginPath(); hctx.arc(x,y,r,0,6.2832); hctx.stroke();
  hctx.setLineDash([]);
}
function heroDraw(now){
  if(!heroSt || !heroCv._w) return;
  const W = heroCv._w, H = heroCv._h, cx = W/2, cy = H/2;
  const R = Math.min(W, H)*0.34 + 14;
  const ph = REDUCE ? HIN + 400 : (now - heroSt.t0);
  const out = ph > HIN+HOLD ? 1 - Math.min(1, (ph-HIN-HOLD)/HOUT) : 1;
  const ease = t => 1 - Math.pow(1-t, 3);
  const spin = REDUCE ? 0 : ph/1000*0.055;                   // a slow orbit while the sample is held
  hctx.setTransform(heroCv._dpr,0,0,heroCv._dpr,0,0);
  hctx.clearRect(0,0,W,H);
  hctx.lineCap = 'round';
  const cp = Math.min(1, ph/460), ce = ease(cp);
  // a pool of light under the center, and two faint orbits
  const glow = hctx.createRadialGradient(cx, cy, 0, cx, cy, R*1.2);
  glow.addColorStop(0, PAL.amber(.12*out*ce)); glow.addColorStop(1, PAL.amber(0));
  hctx.globalAlpha = 1; hctx.fillStyle = glow; hctx.fillRect(0, 0, W, H);
  hctx.globalAlpha = out*ce*.6; hctx.strokeStyle = PAL.edge(.2); hctx.lineWidth = 1; hctx.setLineDash([1.5, 6]);
  hctx.beginPath(); hctx.arc(cx, cy, R, 0, 6.2832); hctx.stroke();
  hctx.beginPath(); hctx.arc(cx, cy, R*.56, 0, 6.2832); hctx.stroke();
  hctx.setLineDash([]);

  const pts = heroSt.nodes.map((nd, k)=>{
    const t = REDUCE ? 1 : Math.max(0, Math.min(1, (ph - 140 - nd.delay)/720));
    const e = ease(t), a = nd.ang + spin;
    const bob = REDUCE ? 0 : Math.sin(ph/950 + k*1.7)*3;
    const rad = R*(0.32 + 0.68*e) + bob;
    return {nd, t, e, a, x: cx + Math.cos(a)*rad, y: cy + Math.sin(a)*rad};
  });
  const bez = (q, u, mx, my) => [(1-u)*(1-u)*cx + 2*(1-u)*u*mx + u*u*q.x, (1-u)*(1-u)*cy + 2*(1-u)*u*my + u*u*q.y];

  // ties: a gentle curve, drawn from the center outward as each neighbour arrives
  pts.forEach((q,i)=>{
    if(q.t <= 0) return;
    const dim = heroHover!=null && heroHover!==i;
    const mx = (cx+q.x)/2 + Math.cos(q.a + Math.PI/2)*16, my = (cy+q.y)/2 + Math.sin(q.a + Math.PI/2)*16;
    hctx.globalAlpha = out * (dim ? .25 : 1);
    hctx.strokeStyle = q.nd.grant ? PAL.amber(.72) : PAL.edge(.34);
    hctx.lineWidth = q.nd.grant ? 1.6 : 1.1;
    if(q.nd.kind==='pub') hctx.setLineDash([5,4]);
    const steps = 28, n = Math.max(1, Math.round(steps*q.e));
    hctx.beginPath(); hctx.moveTo(cx, cy);
    for(let k = 1; k <= n; k++){ const xy = bez(q, k/steps, mx, my); hctx.lineTo(xy[0], xy[1]); }
    hctx.stroke(); hctx.setLineDash([]);
    if(!REDUCE && q.t >= 1){
      const u = ((ph/1700) + i*0.137) % 1, xy = bez(q, u, mx, my);
      hctx.globalAlpha = out * (dim ? .2 : .95) * Math.sin(u*Math.PI);
      hctx.fillStyle = q.nd.grant ? PAL.amber(1) : PAL.edge(.9);
      hctx.beginPath(); hctx.arc(xy[0], xy[1], q.nd.grant ? 2.4 : 1.8, 0, 6.2832); hctx.fill();
    }
  });

  // neighbours grow in
  pts.forEach((q,i)=>{
    if(q.t <= 0) return;
    hctx.globalAlpha = out * q.e * (heroHover!=null && heroHover!==i ? 0.42 : 1);
    heroGlyph(q.x, q.y, 4 + 2*q.e + (heroHover===i ? 1.5 : 0), PIS[q.nd.ref].l, heroHover===i, PIS[q.nd.ref].cs);
  });

  // the center: a ripple as each new person arrives, then a slow breath
  if(!REDUCE && ph < 1700){ const r = ph/1700; hctx.globalAlpha = out*(1-r)*.55; hctx.strokeStyle = PAL.amber(.85); hctx.lineWidth = 1.2;
    hctx.beginPath(); hctx.arc(cx, cy, 10 + ease(r)*R*.95, 0, 6.2832); hctx.stroke(); }
  hctx.globalAlpha = out;
  heroGlyph(cx, cy, 7 + 4*ce + (REDUCE ? 0 : Math.sin(ph/700)*.7), PIS[heroSt.id].l, true, PIS[heroSt.id].cs);

  // one name at a time: the center, or whichever neighbour is under the cursor
  const lbl = heroHover!=null ? PIS[pts[heroHover].nd.ref] : PIS[heroSt.id];
  const lx = heroHover!=null ? pts[heroHover].x : cx;
  const ly = (heroHover!=null ? pts[heroHover].y : cy) + (heroHover!=null ? 15 : 20);
  hctx.globalAlpha = out * (heroHover!=null ? 1 : ce);
  hctx.font = '12.5px "Atlas Text", sans-serif';
  hctx.textAlign = 'center'; hctx.textBaseline = 'top';
  const t = cvClip(lbl.n, 40);
  const tw = hctx.measureText(t).width;
  hctx.fillStyle = PAL.plate(.88);
  hctx.fillRect(Math.max(2, Math.min(W-tw-10, lx-tw/2-4)), ly, tw+8, 16);
  hctx.fillStyle = heroHover!=null ? PAL.ink : PAL.inkA(.8);
  hctx.fillText(t, Math.max(tw/2+6, Math.min(W-tw/2-6, lx)), ly+1);
  hctx.globalAlpha = 1;
  return pts;
}
let heroPts = [];
function heroLoop(){
  heroRaf = null;
  if(currentView!=='atlas' || document.hidden) return;   // idle when out of sight
  const now = performance.now();
  if(!heroSt) { heroSt = heroBuild(heroFeat[heroI]); heroCaption(); }
  else if(!REDUCE && now - heroSt.t0 > HCYCLE){
    heroI = (heroI+1) % heroFeat.length;
    heroSt = heroBuild(heroFeat[heroI]); heroHover = null; heroCaption();
  }
  heroPts = heroDraw(now) || [];
  if(!REDUCE) heroRaf = requestAnimationFrame(heroLoop);
}
function heroStart(){
  if(!heroFeat.length || heroRaf) return;
  if(!heroSize()) { setTimeout(heroStart, 120); return; }
  if(REDUCE){ if(!heroSt){ heroSt = heroBuild(heroFeat[heroI]); heroCaption(); } heroDraw(0); return; }
  heroRaf = requestAnimationFrame(heroLoop);
}
heroCv.addEventListener('mousemove', e=>{
  const r = heroCv.getBoundingClientRect(), px = e.clientX-r.left, py = e.clientY-r.top;
  let h = null;
  heroPts.forEach((q,i)=>{ if((px-q.x)**2 + (py-q.y)**2 <= 121) h = i; });
  if(h!==heroHover){ heroHover = h; if(REDUCE) heroDraw(0); }
});
heroCv.addEventListener('mouseleave', ()=>{ heroHover = null; if(REDUCE) heroDraw(0); });
heroCv.addEventListener('click', ()=>{
  if(!heroSt) return;
  const id = heroHover!=null && heroPts[heroHover] ? heroPts[heroHover].nd.ref : heroSt.id;
  go('graph'); focusPI(id, egoDepth);
});
heroCv.addEventListener('keydown', e=>{
  if(e.key!=='Enter' && e.key!==' ') return;
  e.preventDefault();
  if(heroSt){ go('graph'); focusPI(heroSt.id, egoDepth); }
});
window.addEventListener('resize', ()=>{ if(heroSize() && REDUCE) heroDraw(0); });
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) heroStart(); });

/* ---------- the opening axis ----------
   A density ridge over P(wet) for every record the classifier could place. It
   is the page's claim drawn as a picture: most of Emory sits in the middle, the
   wet shoulder is heavy, and the dry tail is thin - which is exactly the caveat
   the Notes page spends two paragraphs on. Nothing here is decorative; the two
   hairlines are the printed thresholds the states are cut at.

   Motion: the ridge is wiped in from the wet end to the dry end once, because
   that is the direction the axis is read in. Then it stops. There is no loop. */
const axisCv = $('#axisCanvas');
let axisHist = null, axisRaf = null, axisT0 = 0, axisDrawn = false, axisHover = null;

const _axisHists = {};

//@endregion j32-L11076
//@region j32-L11480
/* the lede and the figure caption are counted off the data, not typed in, so
   they cannot drift from what the page is actually showing */
function axisCopy(){
  const on = gradMode && GD;
  let total = 0, placed = 0;
  PIS.forEach(p=>{
    if(on && !p.gd) return;
    total++;
    if(p.l && p.c!=null) placed++;
  });
  const lede = $('#openLede');
  if(lede) lede.textContent = on
    ? fmtN(total)+' Emory investigators on a GDBBS graduate program, placed between wet bench '+
      'and dry computation by what their own records say.'
    : fmtN(TOTAL)+' investigators across '+fmtN(DEPTS.length)+
      ' departments and centers, placed between wet bench and dry computation by what their own records say.';
  const mid = $('#axisMid');
  if(mid) mid.textContent = fmtN(placed)+' placed · '+fmtN(total-placed)+' too little text to read';
}
axisCopy();

$('#openGraph').onclick = ()=>go('graph');
$('#openFind').onclick  = ()=>go('find');


//@endregion j32-L11480
//@region atlas-tail

//@endregion atlas-tail
