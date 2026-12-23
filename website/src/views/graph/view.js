//@region j32-L6289
/* ---------- connection evidence ----------
   Every link in the investigator graph has a reason behind it. explain() reads
   that reason back out of the data so a line can be interrogated rather than
   just trusted: which award both names sit on, which department they share,
   which terms their lab descriptions and paper titles have in common. */
function termMap(p){
  if(!p._tm){
    const m = new Map(), w = p.w||[];
    for(let i=0;i<w.length;i+=2) m.set(w[i], w[i+1]);
    p._tm = m;
  }
  return p._tm;
}
function explain(a, b){
  const A = PIS[a], B = PIS[b];
  const grants = (grantPair.get(pkey(a,b))||[]).map(g=>GNAMES[g]);
  const pubs = (pubPair.get(pkey(a,b))||[]).map(g=>PNAMES[g]);
  const depts = (A.d||[]).filter(x=>(B.d||[]).includes(x)).map(x=>DEPTS[x]);
  const dset = new Set(depts.map(x=>x.i));
  let insts = (A.i||[]).filter(x=>(B.i||[]).includes(x) && !dset.has(x)).map(x=>INSTS[x]);
  // sharing a 6,000-person school is not a connection; keep it only when it is
  // the only thing the two have in common
  const small = insts.filter(x=>(instCount[x.k]||0) <= 2000);
  // the terms that actually drove this edge, stored alongside it at build time
  let terms = null, sim = null;
  const pick = (p, other) => (p.s||[]).forEach(e=>{
    if(e[0]!==other) return;
    if(sim==null || e[1]>sim) sim = e[1];
    if(e[2] && e[2].length && !terms) terms = e[2].map(t=>VOCAB[t]);
  });
  pick(A, b); pick(B, a);
  if(!terms){
    // nothing stored for this pair: fall back to what the two profiles share
    const ma = termMap(A), mb = termMap(B), acc = [];
    ma.forEach((wa,t)=>{ const wb = mb.get(t); if(wb) acc.push([VOCAB[t], wa+wb]); });
    acc.sort((x,y)=>y[1]-x[1]);
    terms = acc.slice(0,6).map(t=>t[0]);
    if(!terms.length) terms = (A.k||[]).filter(k=>(B.k||[]).includes(k)).slice(0,6);
  }
  // a full-weight edge between two people with no lab description on file is a
  // department match dressed up as a topic match - say so rather than imply more
  const thin = sim!=null && sim>0.999 && !A.b && !B.b;
  if(grants.length || pubs.length || depts.length || small.length || terms.length) insts = small;
  return {a, b, grants, pubs, depts, insts, terms, sim, thin,
          any: grants.length || pubs.length || depts.length || terms.length};
}
function evidenceHTML(ev){
  const A = PIS[ev.a], B = PIS[ev.b];
  let h = '<div class="pair">'+esc(A.n)+'<i>and</i>'+esc(B.n)+'</div>';
  const stated = [];
  if(ev.grants.length) stated.push(ev.grants.length+(ev.grants.length>1?' shared awards':' shared award'));
  if(ev.pubs.length) stated.push(ev.pubs.length+(ev.pubs.length>1?' co-authored papers':' co-authored paper'));
  h += '<div class="meta">'+(stated.length
        ? stated.join(' · ')
        : ev.thin ? (ev.depts.length ? 'Same department, nothing further on file'
                                      : 'A department-name match, nothing further on file')
        : ev.any ? 'Nothing stated. Linked by where they sit and what they write about'
        : 'Nothing on file links these two directly')+'</div>';
  if(ev.grants.length){
    h += '<div class="ev"><div class="ev-src">Shared grant <b>stated in the source</b></div>'+
         ev.grants.map(g=>'<div class="ev-item grant">'+esc(g)+'</div>').join('')+'</div>';
  }
  if(ev.pubs.length){
    h += '<div class="ev"><div class="ev-src">Co-authored paper <b>both list it</b></div>'+
         ev.pubs.map(p=>'<div class="ev-item pub">'+esc(p)+'</div>').join('')+'</div>';
  }
  if(ev.depts.length || ev.insts.length){
    h += '<div class="ev"><div class="ev-src">Shared appointment</div>'+
      ev.depts.map(x=>'<div class="ev-item unit">'+esc(x.n)+'<small>'+esc(INSTS[x.i].label)+
        ' &middot; '+fmtN(x.c)+' investigators</small></div>').join('')+
      ev.insts.map(x=>'<div class="ev-item unit">'+esc(x.label)+
        '<small>same school or center, different department &middot; '+fmtN(instCount[x.k]||0)+
        ' investigators</small></div>').join('')+
      '</div>';
  }
  if(ev.terms.length){
    h += '<div class="ev"><div class="ev-src">Overlapping terms'+
         (ev.sim!=null?' <b>'+Math.round(ev.sim*100)+'% similarity</b>':'')+'</div>'+
         '<div class="ev-terms">'+ev.terms.map(t=>'<span class="ev-term">'+esc(t)+'</span>').join('')+'</div></div>';
  }
  if(!ev.any){
    h += '<div class="ev-none">Nothing in the source ties these two together directly. '+
         'They sit near each other because of a chain of connections as opposed to a direct link.</div>';
  }
  const notes = [];
  if(ev.grants.length) notes.push('Both names are listed on the same grant on NIH RePORTER.');
  if(ev.pubs.length) notes.push('A co-authored paper means both people list it. The source keeps only a few papers each, so the absence of one here is not evidence they have never published together.');
  if(ev.thin) notes.push('Neither has a lab description on file, so the score above rests on their department name alone. Treat it as a weak link.');
  else if(ev.terms.length) notes.push('Term overlap is derived from lab descriptions and publication titles. It does not by itself mean the two have worked together.');
  if(notes.length) h += '<div class="ev-caveat">'+notes.join(' ')+'</div>';
  return h;
}

const instCount = {};
PIS.forEach(p=>(p.i||[]).forEach(x=>{ const k = INSTS[x].k; instCount[k] = (instCount[k]||0)+1; }));

const TOTAL = PIS.length;
const LABN = LAB.map(()=>0);
let CLASSIFIED = 0;
PIS.forEach(p=>{ LABN[p.l]++; if(p.l>0) CLASSIFIED++; });
const UNLABELLED = LABN[0];
/* Copy that quotes a count has to survive the count changing. Every sheet is now
   classified, so the wording about unlabeled rows only appears if any exist. */
$('#mastNote').innerHTML = '<em>'+fmtN(TOTAL)+'</em> investigators &nbsp;·&nbsp; <em>'+fmtN(DEPTS.length)+
  '</em> departments &amp; centers &nbsp;·&nbsp; ' + (UNLABELLED
    ? '<em>'+fmtN(CLASSIFIED)+'</em> with a lab setting on file'
    : '<em>every</em> row carries a lab setting');
$('#railCount').textContent = fmtN(TOTAL);


//@endregion j32-L6289
//@region j32-L9652
/* ---------- GRAPH ---------- */
const cv = $('#gcanvas'), ctx = cv.getContext('2d');
let gMode = 'units', useSim = true, useGrant = true, usePub = true, egoDepth = 2;
let gLabF = -1;                    // -1 all, else a side from labSide()
const passLab = id => gLabF<0 ||
  (gLabF===0 ? !PIS[id].l : labSide(PIS[id].l)===gLabF);
const labFName = () => gLabF<0 ? '' : gLabF===0 ? 'unclassified labs'
  : (gLabF===1?'wet':gLabF===2?'dry':'hybrid')+' labs';
let nodes = [], links = [], view = {x:0,y:0,k:1}, alpha = 0, seedId = -1, fitted = false;
// whether any fit has run against a canvas that had been laid out yet
let layoutFitted = false;
let hoverNode = null, selNode = null, dragNode = null, panning = false, last = {x:0,y:0};

function sizeCanvas(){
  const r = cv.parentElement.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio||1);
  cv.width = Math.max(1, r.width*dpr); cv.height = Math.max(1, r.height*dpr);
  cv._w = r.width; cv._h = r.height; cv._dpr = dpr;
  draw();
}
window.addEventListener('resize', ()=>{ if(currentView==='graph') sizeCanvas(); });

/* ---------- the map: schools, then departments, then people ----------
   One view at three depths. Clicking a circle flies the camera into it and the
   next depth resolves inside the frame you just entered, so the hierarchy is
   traveled rather than switched between. */
const deptMembers = new Map();
PIS.forEach((p,i)=>(p.d||[]).forEach(di=>{
  if(!deptMembers.has(di)) deptMembers.set(di,[]);
  deptMembers.get(di).push(i);
}));
const instPairs = new Map();      // people who sit in two schools at once
PIS.forEach(p=>{
  const is = p.i||[];
  for(let a=0;a<is.length;a++) for(let b=a+1;b<is.length;b++){
    const k = Math.min(is[a],is[b])+':'+Math.max(is[a],is[b]);
    instPairs.set(k, (instPairs.get(k)||0)+1);
  }
});
const PEOPLE_CAP = 72;
let gPage = 0, gPageDi = null, gPageTotal = 0;   // v115: paging through a unit larger than the cap
const UNIT_MIN = 8;               // below this a row is a fragment, not a department

/* The source writes some units twice over - "Aflac (Aflac)" - and gives a
   combined row to anyone who listed two centers, so CHOA arrives as 117 units
   where it has about a dozen. Collapse the repeats, fold each combined row into
   the center it names first, then drop what is left below UNIT_MIN. */
function cleanUnit(s){
  return String(s)
    .replace(/([A-Za-z0-9&.\-]+)\s*\(\1\)/gi, '$1')   // Aflac (Aflac) -> Aflac
    .replace(/\s{2,}/g, ' ').trim();
}
const unitGroupCache = new Map();
function deptGroups(ii){
  if(unitGroupCache.has(ii)) return unitGroupCache.get(ii);
  const refs = DEPTS.map((d,k)=>k).filter(k=>DEPTS[k].i===ii);
  const byName = new Map();
  refs.forEach(k=>{
    const name = cleanUnit(DEPTS[k].n);
    if(!byName.has(name)) byName.set(name, {label:name, refs:[]});
    byName.get(name).refs.push(k);
  });
  let groups = [...byName.values()];
  const size = g => g.refs.reduce((s,k)=>s+DEPTS[k].c, 0);
  groups.sort((a,b)=>size(b)-size(a));
  // a longer name that opens with a larger unit's name is that unit's row
  const kept = [];
  groups.forEach(g=>{
    const host = kept.find(h => g.label.length > h.label.length &&
                                g.label.toLowerCase().startsWith(h.label.toLowerCase()+' '));
    if(host) host.refs.push(...g.refs); else kept.push(g);
  });
  kept.forEach(g=>{
    const seen = new Set();
    g.refs.forEach(k=>(deptMembers.get(k)||[]).forEach(p=>seen.add(p)));
    g.members = [...seen].sort((a,b)=>a-b);
    const l = emptyLabCounts();
    g.members.forEach(p=>{ l[PIS[p].l||0]++; });
    g.agg = {n:g.members.length, l, money:moneyOf(g.members)};
    g.key = g.refs[0];
  });
  kept.sort((a,b)=>b.agg.n-a.agg.n);
  unitGroupCache.set(ii, kept);
  return kept;
}
function groupOf(key){
  return deptGroups(DEPTS[key].i).find(g=>g.refs.includes(key));
}
let mapPath = [];                 // [] | [inst] | [inst, dept]
let mapNote = '';                 // caption when a level is showing a subset
let mapHalf = 300;                // outer ring radius, known before the sim runs

const domLab = l => LAB_ORDER.some(k=>k && l[k]) ? LAB_ORDER.filter(k=>k).reduce((b,k)=>(l[k]||0)>(l[b]||0)?k:b,LAB_ORDER.find(k=>k&&l[k])||1) : 0;
// rings keep the frame predictable: the radius is fixed, the angle relaxes
function seedRings(spec){
  const rings = [];
  let i = 0;
  spec.forEach(([count, minR])=>{
    const group = [];
    for(let k=0;k<count && i<nodes.length;k++,i++) group.push(nodes[i]);
    if(!group.length) return;
    // a ring has to be wide enough to hold what sits on it: 117 departments on a
    // 480px circle would overlap, so the radius follows the contents
    const need = group.reduce((s,n)=>s + (2*n.r + 26), 0) / (Math.PI*2);
    const R = Math.max(minR, need);
    group.forEach((n,k)=>{
      n.ring = R;
      const a = (k/group.length)*Math.PI*2 + R*0.013;
      n.x = Math.cos(a)*R; n.y = Math.sin(a)*R; n.vx = n.vy = 0;
    });
    rings.push(R);
  });
  mapHalf = Math.max(...rings, 120) + 60;
}

function buildInsts(){
  mapPath = []; mapNote = '';
  const order = INSTS.map((x,i)=>i).sort((a,b)=>instAgg[b].n-instAgg[a].n);
  const maxN = instAgg[order[0]].n;
  nodes = order.map(ii=>{
    const a = instAgg[ii];
    return {ref:ii, kind:'inst', label:INSTS[ii].label, sub:INSTS[ii].k, inst:ii, n:a.n,
            r: 20 + 58*Math.sqrt(a.n/maxN), lab: domLab(a.l), x:0, y:0, vx:0, vy:0};
  });
  const pos = new Map(order.map((ii,k)=>[ii,k]));
  // nine schools would otherwise draw as a near-complete mesh, so keep each
  // one's strongest ties and let the line weight carry the headcount
  const cand = [];
  instPairs.forEach((w,k)=>{
    const [a,b] = k.split(':').map(Number);
    if(pos.has(a) && pos.has(b)) cand.push({s:pos.get(a), t:pos.get(b), raw:w});
  });
  cand.sort((a,b)=>b.raw-a.raw);
  const top = cand.length ? cand[0].raw : 1;
  const deg = new Array(nodes.length).fill(0);
  links = [];
  for(const e of cand){
    if(deg[e.s]>=3 && deg[e.t]>=3) continue;
    deg[e.s]++; deg[e.t]++;
    links.push({s:e.s, t:e.t, w:Math.sqrt(e.raw/top), kind:'sim', n:e.raw});
  }
  // the largest school holds the middle; the rest orbit it
  nodes[0].x = nodes[0].y = 0; nodes[0].pin = true; nodes[0].ring = null;
  const rest = nodes.length-1, R = 300;
  nodes.slice(1).forEach((n,k)=>{
    const a = (k/rest)*Math.PI*2 - Math.PI/2;
    n.ring = R; n.x = Math.cos(a)*R; n.y = Math.sin(a)*R; n.vx = n.vy = 0;
  });
  mapHalf = R + 90;
  anchors = [];
}

function buildDepts(ii){
  mapPath = [ii]; mapNote = '';
  const all = deptGroups(ii);
  // no padding: where a school's unit column is mostly free text - the Vaccine
  // Center writes job titles there - showing two real units beats inventing six
  let keep = all.filter(g=>g.agg.n >= UNIT_MIN);
  if(!keep.length) keep = all.slice(0, 1);
  const hidden = all.filter(g=>!keep.includes(g));
  if(hidden.length){
    const shown = new Set();
    keep.forEach(g=>g.members.forEach(p=>shown.add(p)));
    let only = 0;
    hidden.forEach(g=>g.members.forEach(p=>{ if(!shown.has(p)){ shown.add(p); only++; } }));
    mapNote = fmtN(hidden.length)+' smaller row'+(hidden.length===1?'':'s')+' not shown' +
      (only ? ' · '+fmtN(only)+' investigator'+(only===1?'':'s')+' only listed there' : '');
  }
  const idx = new Map();
  keep.forEach((g,k)=>g.refs.forEach(r=>idx.set(r,k)));
  nodes = keep.map(g=>({
    ref:g.key, refs:g.refs, members:g.members, agg:g.agg,
    kind:'dept', label:g.label, sub:INSTS[ii].k, inst:ii, n:g.agg.n,
    r: 7 + Math.sqrt(g.agg.n)*0.92, lab: domLab(g.agg.l), x:0, y:0, vx:0, vy:0
  }));
  const rolled = new Map();
  (D.dedges||[]).forEach(([a,b,w])=>{
    if(!idx.has(a) || !idx.has(b)) return;
    const s = idx.get(a), t = idx.get(b);
    if(s === t) return;                       // an edge inside one merged unit
    const k = Math.min(s,t)+'-'+Math.max(s,t);
    rolled.set(k, (rolled.get(k)||0) + w);
  });
  const cand = [...rolled.entries()].map(([k,raw])=>{
    const [s,t] = k.split('-').map(Number);
    return {s, t, raw};
  });
  cand.sort((a,b)=>b.raw-a.raw);
  const deg = new Array(nodes.length).fill(0);
  links = [];
  for(const e of cand){
    if(deg[e.s]>=3 && deg[e.t]>=3) continue;
    deg[e.s]++; deg[e.t]++;
    links.push({s:e.s, t:e.t, w:Math.min(1, e.raw/26), kind:'sim'});
  }
  const n = nodes.length;
  if(n <= 10) seedRings([[n, 210]]);
  else if(n <= 26) seedRings([[Math.ceil(n*0.35), 190], [n, 350]]);
  else seedRings([[8, 170], [Math.ceil(n*0.4), 330], [n, 480]]);
  anchors = [];
}

function buildPeople(di){
  const g = groupOf(di);
  if(di !== gPageDi){ gPage = 0; gPageDi = di; }
  gPageTotal = 0;
  mapPath = [DEPTS[di].i, g ? g.key : di]; mapNote = '';
  const everyone = g ? g.members : (deptMembers.get(di) || []);
  const all = gLabF<0 ? everyone : everyone.filter(passLab);
  const tie = id => (grantAdj.get(id)||[]).length + (pubAdj.get(id)||[]).length;
  let show = all;
  if(gLabF>=0) mapNote = fmtN(all.length)+' of '+fmtN(everyone.length)+' on the '+labFName();
  if(all.length > PEOPLE_CAP){
    // a department can hold a thousand people, so show the ones with the most
    // stated collaboration first and say plainly how many are being left out
    const pages = Math.ceil(all.length/PEOPLE_CAP);
    gPage = Math.max(0, Math.min(gPage, pages - 1)); gPageTotal = all.length;
    const from = gPage*PEOPLE_CAP, to = Math.min(all.length, from + PEOPLE_CAP);
    show = all.slice().sort((a,b)=> tie(b)-tie(a) || (PIS[b].m||0)-(PIS[a].m||0)
                                    || PIS[a].n.localeCompare(PIS[b].n))
              .slice(from, to);
    mapNote = fmtN(from + 1)+'\u2013'+fmtN(to)+' of '+fmtN(all.length)+
      (gLabF>=0 ? ' on the '+labFName() : '')+', most connected first';
  }
  show = show.slice().sort((a,b)=> tie(b)-tie(a));
  const pos = new Map(show.map((id,k)=>[id,k]));
  nodes = show.map(id=>{
    const p = PIS[id];
    return {ref:id, kind:'pi', mapNode:true, label:p.n, sub:(p.units[0]||{n:''}).n,
            r: 6 + Math.min(4, tie(id)*0.7), lab:p.l||0, cs:p.cs, x:0, y:0, vx:0, vy:0};
  });
  links = [];
  const cand = [], seenEdge = new Set();
  const addCand = (a,b,w,kind,rank)=>{
    if(!pos.has(a) || !pos.has(b)) return;
    const key = Math.min(a,b)+'-'+Math.max(a,b);
    if(seenEdge.has(key)) return;
    seenEdge.add(key); cand.push({a:pos.get(a), b:pos.get(b), w, kind, rank});
  };
  show.forEach(id=>{
    if(useGrant) (grantAdj.get(id)||[]).forEach(([j,w])=>addCand(id,j,Math.min(1,.5+w*.15),'grant',3+w));
    if(usePub)   (pubAdj.get(id)||[]).forEach(([j,w])=>addCand(id,j,Math.min(1,.45+w*.15),'pub',2+w));
    if(useSim)   (PIS[id].s||[]).slice(0,2).forEach(e=>addCand(id,e[0],e[1],'sim',e[1]));
  });
  cand.sort((a,b)=>b.rank-a.rank || b.w-a.w);
  const degLine = new Array(show.length).fill(0), maxLines = Math.min(92, Math.max(32, Math.round(show.length*1.25)));
  for(const e of cand){
    if(links.length >= maxLines) break;
    if(degLine[e.a] >= 4 || degLine[e.b] >= 4) continue;
    degLine[e.a]++; degLine[e.b]++;
    links.push({s:e.a, t:e.b, w:e.w, kind:e.kind});
  }
  const n = nodes.length;
  if(n <= 12) seedRings([[n, 175]]);
  else if(n <= 34) seedRings([[Math.ceil(n*0.32), 165], [n, 320]]);
  else seedRings([[10, 150], [Math.ceil(n*0.42), 300], [n, 445]]);
  anchors = [];
}

function buildUnits(){
  const keep = DEPTS.map((d,i)=>i).filter(i=>DEPTS[i].c>=3);
  const idx = new Map(keep.map((d,i)=>[d,i]));
  nodes = keep.map(di=>{
    const d = DEPTS[di], a = deptAgg[di];
    const dom = domLab(a.l);
    return {ref:di, kind:'dept', label:d.n, sub:INSTS[d.i].k, n:d.c, inst:d.i,
            r:6+Math.sqrt(d.c)*0.95,
            lab: dom, x:0,y:0,vx:0,vy:0};
  });
  // keep only each unit's strongest ties, so the map reads as a backbone rather than a mesh
  const cand = [];
  (D.dedges||[]).forEach(([a,b,w])=>{
    if(idx.has(a)&&idx.has(b)) cand.push({s:idx.get(a), t:idx.get(b), raw:w});
  });
  cand.sort((a,b)=>b.raw-a.raw);
  const deg = new Array(nodes.length).fill(0);
  const TOPK = 3;
  links = [];
  for(const e of cand){
    if(deg[e.s]>=TOPK && deg[e.t]>=TOPK) continue;
    deg[e.s]++; deg[e.t]++;
    links.push({s:e.s, t:e.t, w:Math.min(1, e.raw/26), kind: e.raw>=18 ? 'grant' : 'sim'});
  }
  layoutAnchors();
  seedRing();
}
// buildUnits() is kept for reference; the map view uses the three builders above
var gradMode = false;   /* v103 R5: Graduate view removed; compatibility flag only. */

function buildMap(level){
  if(!level || !level.length) buildInsts();
  else if(level.length === 1) buildDepts(level[0]);
  else buildPeople(level[1]);
  // the map is a layout, not a simulation: rings are placed once and stay put
  alpha = 0; selNode = null; selEdge = null; hoverEdge = null; fitted = true;
  fitBox(mapHalf);
  renderCrumbs(); renderHelp();
}
// institutes get their own territory, so clusters separate instead of piling up
let anchors = [];
function layoutAnchors(){
  const used = [...new Set(nodes.map(n=>n.inst))];
  anchors = [];
  const R = 250 + used.length*22;
  used.forEach((ii,k)=>{
    const a = (k/used.length)*Math.PI*2 - Math.PI/2;
    anchors.push({inst:ii, x:Math.cos(a)*R, y:Math.sin(a)*R*0.78, label:INSTS[ii].k});
  });
  const byInst = new Map(anchors.map(a=>[a.inst,a]));
  nodes.forEach(n=>{ n.anchor = byInst.get(n.inst); });
}
const RING = [0, 190, 350, 505];
function buildEgo(id, depth){
  depth = Math.max(1, Math.min(3, depth||egoDepth));
  egoDepth = depth;
  const seen = new Map([[id,0]]);
  const parentOf = new Map();   // v118: who each person was reached through
  let frontier = [id];
  const perDeg = [1, 16, 30, 40], cap = 96;
  for(let d=0; d<depth && seen.size<cap; d++){
    const next = [];
    let addedThisRing = 0;
    for(const cur of frontier){
      const p = PIS[cur];
      if(!p) continue;
      const nb = [];
      if(useSim) (p.s||[]).forEach(e=>{ if(Array.isArray(e) && PIS[e[0]]) nb.push([e[0],e[1],'sim']); });
      if(useGrant) (grantAdj.get(cur)||[]).forEach(([j,w])=>nb.push([j,Math.min(1,0.55+w*0.12),'grant']));
      if(usePub) (pubAdj.get(cur)||[]).forEach(([j,w])=>nb.push([j,Math.min(1,0.5+w*0.12),'pub']));
      if(d===0){
        /* v120: the inner ring is for the people who actually work with the centered investigator. Everyone on a
           shared award or a shared paper comes first, most awards and papers shared first; topic matches fill only
           the places left. One entry per person, so a pair tied twice does not take two of the 24 places. */
        const stated = new Map(), sim = new Map();
        if(useGrant) (grantAdj.get(cur)||[]).forEach(([j,n])=>stated.set(j, (stated.get(j)||0) + n));
        if(usePub) (pubAdj.get(cur)||[]).forEach(([j,n])=>stated.set(j, (stated.get(j)||0) + n));
        nb.forEach(([j,w,k])=>{ if(k==='sim') sim.set(j, Math.max(sim.get(j)||0, w)); });
        const rank = [...new Set(nb.map(e=>e[0]))].map(j=>[j, stated.get(j)||0, sim.get(j)||0]);
        rank.sort((a,b)=>(b[1]>0)-(a[1]>0) || b[1]-a[1] || b[2]-a[2]);
        nb.length = 0;
        rank.forEach(([j,n,w])=>nb.push([j, n ? 1 : w, n ? 'stated' : 'sim']));
      } else nb.sort((a,b)=>b[1]-a[1]);
      /* The cut comes after the filters, not before. Taking the strongest 24
         and then dropping the ones that do not pass leaves almost nothing.
         The seed is never dropped. */
      const ok = nb.filter(([j])=>!seen.has(j) && passLab(j));
      for(const [j] of ok.slice(0, d===0?24:6)){
        if(seen.size>=cap || addedThisRing>=perDeg[d+1]) break;
        if(!seen.has(j)){ seen.set(j,d+1); parentOf.set(j, cur); next.push(j); addedThisRing++; }
      }
    }
    frontier = next;
    if(!next.length) break;
  }
  const ids = [...seen.keys()];
  const pos = new Map(ids.map((x,i)=>[x,i]));
  nodes = ids.map(x=>{
    const p = PIS[x], dep = seen.get(x);
    return {ref:x, kind:'pi', label:p.n, sub:(p.units[0]||{n:''}).n, n:1, deg:dep,
            r: dep===0?12:(dep===1?7.5:dep===2?6:5), lab:p.l, cs:p.cs,
            ring:RING[dep], pin:dep===0, x:0,y:0,vx:0,vy:0};
  });
  links = [];
  const added = new Set();
  ids.forEach(x=>{
    const p = PIS[x];
    if(useSim) (p.s||[]).forEach(e=>{
      if(!Array.isArray(e)) return;
      const [j,w] = e;
      if(pos.has(j)){ const key = Math.min(x,j)+'-'+Math.max(x,j)+'s';
        if(!added.has(key)){ added.add(key); links.push({s:pos.get(x),t:pos.get(j),w,kind:'sim'}); } }
    });
    if(useGrant) (grantAdj.get(x)||[]).forEach(([j,w])=>{
      if(pos.has(j)){ const key = Math.min(x,j)+'-'+Math.max(x,j)+'g';
        if(!added.has(key)){ added.add(key); links.push({s:pos.get(x),t:pos.get(j),w:Math.min(1,0.5+w*0.15),kind:'grant'}); } }
    });
    if(usePub) (pubAdj.get(x)||[]).forEach(([j,w])=>{
      if(pos.has(j)){ const key = Math.min(x,j)+'-'+Math.max(x,j)+'p';
        // a pair on the same award and the same paper needs only the stronger line
        const gk = Math.min(x,j)+'-'+Math.max(x,j)+'g';
        if(!added.has(key) && !added.has(gk)){ added.add(key);
          links.push({s:pos.get(x),t:pos.get(j),w:Math.min(1,0.45+w*0.15),kind:'pub'}); } }
    });
  });
  anchors = [];
  // v118: each first-degree colleague gets a slice of the circle sized to the people reached through them, and
  // those people sit inside it, so a branch reads as a branch instead of lines crossing the whole graph
  const kids = new Map(ids.map(x=>[x, []]));
  parentOf.forEach((par, ch)=>{ if(kids.has(par)) kids.get(par).push(ch); });
  const weight = new Map();
  const wOf = x => { if(weight.has(x)) return weight.get(x); const w = 1 + kids.get(x).reduce((a, c)=>a + wOf(c)*0.8, 0); weight.set(x, w); return w; };
  const angle = new Map();
  const place = (x, a0, a1) => {
    const ch = kids.get(x).slice().sort((a, b)=>wOf(b) - wOf(a));
    // the heaviest branches alternate sides, so neighbouring slices are not all crowded together
    const order = []; ch.forEach((c, i)=>{ if(i % 2) order.push(c); else order.unshift(c); });
    const tot = order.reduce((a, c)=>a + wOf(c), 0) || 1;
    let a = a0;
    order.forEach(c=>{ const span = (a1 - a0)*wOf(c)/tot; angle.set(c, a + span/2); place(c, a, a + span); a += span; });
  };
  place(id, -Math.PI/2, Math.PI*1.5);
  nodes.forEach(n=>{
    if(n.deg===0){ n.x = n.y = 0; return; }
    const a = angle.has(n.ref) ? angle.get(n.ref) : Math.random()*Math.PI*2;
    n.x = Math.cos(a)*n.ring; n.y = Math.sin(a)*n.ring; n.a0 = a;
  });
  alpha = 1; selNode = null; selEdge = null; hoverEdge = null; fitted = true;
  settleNow();
  // the outer ring radius is known up front, so frame it now rather than waiting
  // for the simulation to settle - this is what makes centering feel immediate
  const maxDeg = nodes.reduce((m,n)=>Math.max(m,n.deg),0);
  fitBox(RING[maxDeg] + 46);
}
function seedRing(){
  nodes.forEach((n,i)=>{
    const a = i*2.399963, rad = 26*Math.sqrt(i+1);
    n.x = Math.cos(a)*rad; n.y = Math.sin(a)*rad; n.vx = n.vy = 0;
  });
  view = {x:cv._w/2||400, y:cv._h/2||300, k:1};
  alpha = 1; selNode = null; fitted = false;
  settleNow();
}
function fitBox(half){
  if(!cv._w) return;
  const k = Math.max(0.22, Math.min(1.5, Math.min(cv._w/(half*2+90), cv._h/(half*2+90))));
  view.k = k; view.x = cv._w/2; view.y = cv._h/2;
  layoutFitted = true;
}
// what Reset view does, minus the clearing - used the first time the graph is
// opened, because everything before that ran against a zero-width canvas
function refitGraph(){
  if(!cv._w || !nodes.length) return;
  if(gMode==='units') fitBox(mapHalf);
  else fitBox(RING[nodes.reduce((m,n)=>Math.max(m,n.deg),0)] + 46);
  draw();
}
function fitView(){
  if(!nodes.length || !cv._w) return;
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
  for(const n of nodes){ x0=Math.min(x0,n.x-n.r); y0=Math.min(y0,n.y-n.r); x1=Math.max(x1,n.x+n.r); y1=Math.max(y1,n.y+n.r); }
  const pad = 64;
  const k = Math.max(0.2, Math.min(1.6, Math.min((cv._w-pad*2)/Math.max(1,x1-x0), (cv._h-pad*2)/Math.max(1,y1-y0))));
  view.k = k;
  view.x = cv._w/2 - (x0+x1)/2*k;
  view.y = cv._h/2 - (y0+y1)/2*k;
  layoutFitted = true;
  draw();
}
function tick(){
  if(!nodes.length) return;
  if(alpha < 0.004){ if(!fitted){ fitted = true; fitView(); } return; }
  const N = nodes.length;
  const rep = gMode==='units' ? 9000 : 3400;
  for(let i=0;i<N;i++){
    const a = nodes[i];
    for(let j=i+1;j<N;j++){
      const b = nodes[j];
      let dx = b.x-a.x, dy = b.y-a.y, d2 = dx*dx+dy*dy;
      if(d2 < 1e-4){ dx = (Math.random()-0.5); dy = (Math.random()-0.5); d2 = 0.25; }
      const minD = (a.r+b.r+(gMode==='units'?10:16));
      const f = rep/d2;
      const d = Math.sqrt(d2), ux = dx/d, uy = dy/d;
      a.vx -= ux*f*alpha; a.vy -= uy*f*alpha;
      b.vx += ux*f*alpha; b.vy += uy*f*alpha;
      if(d < minD){ const push = (minD-d)*0.4*alpha; a.vx -= ux*push; a.vy -= uy*push; b.vx += ux*push; b.vy += uy*push; }
    }
    if(a.pin){ a.x = 0; a.y = 0; a.vx = a.vy = 0; continue; }
    if(a.ring!=null){
      // hold each node at its degree's radius; angle stays free
      const d = Math.hypot(a.x,a.y)||1;
      const pull = (a.ring - d)*0.16*alpha;
      a.vx += (a.x/d)*pull; a.vy += (a.y/d)*pull;
    }
    else if(a.anchor){ a.vx += (a.anchor.x-a.x)*0.022*alpha; a.vy += (a.anchor.y-a.y)*0.022*alpha; }
    else { a.vx -= a.x*0.0016*alpha; a.vy -= a.y*0.0016*alpha; }
  }
  for(const l of links){
    const a = nodes[l.s], b = nodes[l.t];
    const dx = b.x-a.x, dy = b.y-a.y, d = Math.hypot(dx,dy)||1;
    const ideal = a.r + b.r + (gMode==='units'?74:58) - l.w*22;
    const f = (d-ideal)*(gMode==='units'?0.012:0.004)*(0.35+l.w)*alpha;
    const ux = dx/d, uy = dy/d;
    a.vx += ux*f; a.vy += uy*f; b.vx -= ux*f; b.vy -= uy*f;
  }
  for(const n of nodes){
    if(n===dragNode){ n.vx = n.vy = 0; continue; }
    n.vx *= settling ? 0.82 : 0.6; n.vy *= settling ? 0.82 : 0.6;
    n.x += Math.max(-24,Math.min(24,n.vx));
    n.y += Math.max(-24,Math.min(24,n.vy));
  }
  alpha *= settling ? 0.976 : 0.95;
}
/* A new layout is settled before it is shown. The simulation runs to rest off
   screen, the camera is framed on where everything ends up, and the nodes then
   glide once from their seeds to their places. Nothing drifts afterwards, and
   dragging a node moves that node alone instead of swinging its neighbors. */
var settling = false, layoutTween = null;
function settleNow(){
  if(!nodes.length) return;
  const from = nodes.map(n=>({x:n.x, y:n.y}));
  settling = true; alpha = 1;
  for(let it=0; alpha >= 0.004 && it < 700; it++) tick();
  settling = false; alpha = 0;
  nodes.forEach(n=>{ n.vx = n.vy = 0; });
  if(!fitted){ fitted = true; fitView(); }
  if(REDUCE) return;
  const to = nodes.map(n=>({x:n.x, y:n.y}));
  nodes.forEach((n,i)=>{ n.x = from[i].x; n.y = from[i].y; });
  layoutTween = {t0:performance.now(), dur:650, from, to, nodes};
}
function stepTween(){
  const L = layoutTween;
  if(!L) return false;
  if(L.nodes !== nodes){ layoutTween = null; return false; }
  const t = Math.min(1, (performance.now()-L.t0)/L.dur), e = 1 - Math.pow(1-t, 3);
  nodes.forEach((n,i)=>{ n.x = L.from[i].x + (L.to[i].x-L.from[i].x)*e; n.y = L.from[i].y + (L.to[i].y-L.from[i].y)*e; });
  if(t >= 1) layoutTween = null;
  return true;
}
let selEdge = null, hoverEdge = null;
function neighborsOf(i){
  const out = new Set();
  for(const l of links){ if(l.s===i) out.add(l.t); else if(l.t===i) out.add(l.s); }
  return out;
}
function mapDrillable(n){
  if(!n || gMode !== 'units'){
    return false;
  }
  if(n.kind === 'inst' || n.kind === 'school' || n.kind === 'area' || n.kind === 'fam' || n.kind === 'dept' || n.kind === 'prog'){
    return true;
  }
  return !!physMode && (n.kind === 'spec' || n.kind === 'ssub');
}
function mapLitSet(focus){
  if(focus == null){
    return null;
  }
  const n = nodes[focus];
  if(physMode && gMode === 'units' && n && (n.kind === 'spec' || n.kind === 'ssub')){
    return new Set([focus]);
  }
  const out = neighborsOf(focus);
  out.add(focus);
  return out;
}
function draw(){
  if(!cv._w) return;
  const dpr = cv._dpr;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,cv._w,cv._h);
  ctx.setTransform(dpr*view.k,0,0,dpr*view.k, dpr*view.x, dpr*view.y);
  const focus = hoverNode!=null ? hoverNode : selNode;
  const litSet = mapLitSet(focus);
  const FP = mapFade ? mapFade.p : 1;
  // the circle being entered holds on while everything around it clears
  const fadeOf = i => !mapFade ? 1
    : mapFade.kind==='in' ? FP
    : i===mapFade.keep ? Math.min(1, FP*2.2) : Math.pow(FP, 1.6);

  ctx.lineCap = 'round';

  // degree rings: the concentric frame that makes separation legible
  if(gMode==='people' && nodes.length){
    const maxDeg = nodes.reduce((m,n)=>Math.max(m,n.deg),0);
    ctx.save();
    for(let d=1; d<=maxDeg; d++){
      ctx.beginPath(); ctx.arc(0,0,RING[d],0,6.2832);
      ctx.strokeStyle = PAL.ring(0.13-d*0.025);
      ctx.lineWidth = 1/view.k; ctx.setLineDash([5/view.k, 6/view.k]); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }
  const edgeFocus = hoverEdge!=null ? hoverEdge : selEdge;
  ctx.globalAlpha = mapFade ? Math.pow(FP, 1.6) : 1;
  for(let li=0; li<links.length; li++){
    const l = links[li], a = nodes[l.s], b = nodes[l.t];
    const picked = li===edgeFocus;
    const lit = picked || (focus!=null && (l.s===focus||l.t===focus));
    const dim = !picked && ((focus!=null && !lit) || (edgeFocus!=null && !picked));
    const amber = l.kind==='grant' || l.kind==='pub';
    ctx.strokeStyle = amber
      ? (picked?PAL.amber(1):lit?PAL.amber(.85):dim?PAL.amber(.07):PAL.amber(.34))
      : (picked?PAL.lit(.95):lit?PAL.edge(.62):dim?PAL.edge(.04):PAL.edge(gMode==='people' && links.length>60 ? .09 : .15));
    ctx.lineWidth = (amber?1.5:1) * (gMode==='units' && !amber ? 0.6+l.w*2.4 : 1)
                    * (picked?2.6:lit?1.5:1) / Math.max(.6,view.k*0.85);
    if(l.kind==='pub') ctx.setLineDash([5/view.k, 4/view.k]);
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
    ctx.setLineDash([]);
  }
  // the two ends of a picked line stay bright even while everything else dims
  if(edgeFocus!=null && links[edgeFocus]){
    const l = links[edgeFocus];
    ctx.save();
    ctx.strokeStyle = PAL.lit(.9); ctx.lineWidth = 2/Math.max(.7,view.k*0.9);
    for(const n of [nodes[l.s], nodes[l.t]]){
      ctx.beginPath(); ctx.arc(n.x,n.y,n.r+4.5,0,6.2832); ctx.stroke();
    }
    ctx.restore();
  }
  const edgeEnds = edgeFocus!=null && links[edgeFocus]
    ? new Set([links[edgeFocus].s, links[edgeFocus].t]) : null;
  for(let i=0;i<nodes.length;i++){
    const n = nodes[i];
    const lit = focus===i, adj = (litSet && litSet.has(i)) || (edgeEnds && edgeEnds.has(i));
    const dim = (focus!=null && !adj) || (edgeEnds && !edgeEnds.has(i));
    ctx.globalAlpha = (dim ? 0.2 : 1) * fadeOf(i);
    const nc = nodeColor(n);
    const k = n.cs==null ? 1 : n.cs;
    ctx.beginPath(); ctx.arc(n.x,n.y,n.r,0,6.2832);
    if(n.kind==='dept'){ ctx.fillStyle = nc; ctx.fill(); }
    else {
      ctx.fillStyle = n.lab===0 ? PAL.ground : PAL.wash(nc, null, k); ctx.fill();
      const core = PAL.solid(nc, null, k);
      if(n.lab===1){ ctx.fillStyle = core; ctx.fill(); }
      else if(n.lab===3){
        ctx.save(); ctx.beginPath(); ctx.arc(n.x,n.y,n.r,Math.PI/2,Math.PI*1.5); ctx.closePath();
        ctx.fillStyle = core; ctx.fill(); ctx.restore();
      } else if(n.lab===4 || n.lab===5){
        ctx.beginPath(); ctx.arc(n.x,n.y,n.r*0.58,0,6.2832);
        ctx.fillStyle = core; ctx.fill();
        ctx.beginPath(); ctx.arc(n.x,n.y,n.r,0,6.2832);
      }
    }
    ctx.strokeStyle = lit ? PAL.ink : nc;
    ctx.lineWidth = (lit?2.2:1.4)/Math.max(.7,view.k*0.9);
    if(n.lab===0 && n.kind==='pi') ctx.setLineDash([2/view.k, 2.2/view.k]);
    ctx.stroke(); ctx.setLineDash([]);
    const sc = starCountOf(n);
    if(sc) drawStarMark(n, sc, dim);
    ctx.globalAlpha = 1;
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);

  if(gMode==='people' && nodes.length){
    const maxDeg = nodes.reduce((m,n)=>Math.max(m,n.deg),0);
    ctx.font = '10.5px "Atlas Text", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.letterSpacing = '1.5px';
    const ord = ['','1ST DEGREE','2ND DEGREE','3RD DEGREE'];
    for(let d=1; d<=maxDeg; d++){
      ctx.fillStyle = PAL.ring(0.42-d*0.06);
      ctx.fillText(ord[d], view.x, view.y - RING[d]*view.k - 9);
    }
    ctx.letterSpacing = '0px';
  }

  // faint territory labels behind everything else
  if(gMode==='units' && focus==null){
    ctx.font = '600 12px "Atlas Text", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.letterSpacing = '2px';
    const cen = new Map();
    for(const n of nodes){
      let c = cen.get(n.inst); if(!c){ c = {sx:0,n:0,top:1e9}; cen.set(n.inst,c); }
      c.sx += n.x; c.n++; c.top = Math.min(c.top, n.y-n.r);
    }
    for(const a of anchors){
      const c = cen.get(a.inst); if(!c) continue;
      ctx.fillStyle = PAL.inst[a.inst % PAL.inst.length]+'55';
      ctx.fillText(a.label.toUpperCase(), (c.sx/c.n)*view.k+view.x, (c.top)*view.k+view.y-9);
    }
    ctx.letterSpacing = '0px';
  }

  // labels are drawn in priority order and skipped when they would collide
  const taken = [];
  const fits = (x,y,w,h) => {
    if(x<-40 || y<-20 || x>cv._w+40 || y>cv._h+20) return false;
    for(const r of taken) if(x < r.x+r.w && x+w > r.x && y < r.y+r.h && y+h > r.y) return false;
    return true;
  };
  const order = nodes.map((n,i)=>i).sort((a,b)=>{
    const pr = x => focus===x ? 3 : (edgeEnds&&edgeEnds.has(x)) ? 3 : (litSet&&litSet.has(x)) ? 2 : starCountOf(nodes[x]) ? 1.5 : 0;
    const pa = pr(a), pb = pr(b);
    return (pb-pa) || (nodes[b].r-nodes[a].r);
  });
  ctx.font = '12.5px "Atlas Text", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let drawn = 0;
  for(const i of order){
    if(drawn > (gMode==='people' ? 32 : 55)) break;
    const n = nodes[i];
    const lit = focus===i, adj = (litSet && litSet.has(i)) || (edgeEnds && edgeEnds.has(i));
    if((focus!=null && !adj) || (edgeEnds && !edgeEnds.has(i))) continue;
    const st = n.kind==='pi' && starCountOf(n) > 0;
    // at rest the outer rings stay unlabeled until you zoom in or point at them
    if(gMode==='people' && focus==null && !edgeEnds && !st && n.deg>=2 && view.k<1.25) continue;
    const sx = n.x*view.k + view.x, sy = n.y*view.k + view.y + n.r*view.k + 5;
    const t = (st ? '\u2605 ' : '')+cvClip(n.label, 46);
    const w = ctx.measureText(t).width + 8, h = 15;
    if(!lit && !fits(sx-w/2, sy, w, h)) continue;
    taken.push({x:sx-w/2, y:sy, w, h});
    ctx.globalAlpha = fadeOf(i);
    ctx.fillStyle = PAL.plate(.82);
    ctx.fillRect(sx-w/2, sy, w, h);
    ctx.fillStyle = st ? PAL.amber(1) : lit ? PAL.ink : PAL.inkA(.78);
    ctx.fillText(t, sx, sy+1);
    ctx.globalAlpha = 1;
    drawn++;
  }

  /* the arrival ring: three strokes leaving the circle the camera was sent to,
     so a department that was named somewhere else is unmistakable when it is
     finally on screen */
  if(flash && nodes[flash.i]){
    const age = (performance.now()-flash.t0)/1500;
    if(age >= 1){ flash = null; }
    else {
      const n = nodes[flash.i];
      const sx = n.x*view.k + view.x, sy = n.y*view.k + view.y, base = Math.max(10, n.r*view.k);
      for(let r=0;r<3;r++){
        const t = Math.max(0, Math.min(1, age*1.45 - r*0.18));
        if(t <= 0 || t >= 1) continue;
        ctx.beginPath();
        ctx.arc(sx, sy, base + 6 + t*46, 0, Math.PI*2);
        ctx.strokeStyle = PAL.amber(0.5*(1-t));
        ctx.lineWidth = 2 - t;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(sx, sy, base + 4, 0, Math.PI*2);
      ctx.strokeStyle = PAL.amber(0.75*(1-age));
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.setTransform(1,0,0,1,0,0);
}
/* camera flight: fade the current depth out while flying into the circle that
   was clicked, then resolve the next depth from inside and pull back to frame */
let mapFade = null, mapAnim = null;
const easeIO = t => t<0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2;
function tweenView(to, dur, onDone){
  mapAnim = {t0:performance.now(), dur, from:{x:view.x, y:view.y, k:view.k}, to, onDone};
  /* A flight must never depend on something else happening to be running the
     frame loop: the descent to the next level happens in this tween's
     callback, so a tween that is never stepped leaves the map dead on a
     click. The loop currently runs continuously, which makes this a no-op;
     it is here so that parking the loop again cannot reintroduce that. */
  spin();
}
function stepAnim(){
  if(!mapAnim) return false;
  const t = Math.min(1, (performance.now()-mapAnim.t0)/mapAnim.dur), e = easeIO(t);
  const f = mapAnim.from, g = mapAnim.to;
  view.x = f.x+(g.x-f.x)*e; view.y = f.y+(g.y-f.y)*e; view.k = f.k+(g.k-f.k)*e;
  if(mapFade) mapFade.p = mapFade.kind==='out' ? 1-e : e;
  if(t >= 1){ const done = mapAnim.onDone; mapAnim = null; if(done) done(); }
  return true;
}
function flyInto(i, after){
  if(mapAnim) return;
  const n = nodes[i];
  const k = Math.max(view.k*2, Math.min(4, (Math.min(cv._w,cv._h)*0.46)/Math.max(9,n.r)));
  mapFade = {kind:'out', keep:i, p:1};
  tweenView({k, x:cv._w/2 - n.x*k, y:cv._h/2 - n.y*k}, 360, ()=>{
    if(n.kind==='inst') buildDepts(n.ref);
    else buildPeople(n.ref);
    arriveAtLevel(after);
    if(!after) showSideFor(n.kind==='inst' ? {kind:'inst', ref:n.ref} : n);
  });
}
function flyUpTo(depth){
  if(mapAnim) return;
  const k = Math.max(0.18, view.k*0.45);
  mapFade = {kind:'out', keep:-1, p:1};
  tweenView({k, x:cv._w/2, y:cv._h/2}, 300, ()=>{
    if(depth === 0) buildInsts();
    else buildDepts(mapPath[0]);
    arriveAtLevel();
    $('#gSide').classList.remove('on');
  });
}
function arriveAtLevel(after){
  renderCrumbs(); renderHelp();
  fitBox(mapHalf);
  const to = {x:view.x, y:view.y, k:view.k};
  view.k = to.k*2.4; view.x = cv._w/2; view.y = cv._h/2;
  mapFade = {kind:'in', p:0};
  alpha = 0; selNode = null; selEdge = null; fitted = true;
  tweenView(to, 520, ()=>{ mapFade = null; draw(); if(after) after(); });
}

/* ---------- traveling to a named department ----------
   A department suggested in Find is a place, and a place on this page is a
   circle on the map. Rather than cutting to it, the camera does what a reader
   clicking through would have done: the schools resolve, the camera flies into
   the right one, its departments open inside that frame, and the one that was
   asked for is centered and rung. Nothing here is a special case of the map; it
   is the same two flights the mouse already drives. */
let flash = null;                 // {i, t0} - the ring drawn around an arrival
function spotlight(i, note){
  const n = nodes[i];
  if(!n) return;
  // close enough to read, never so close that the level it sits in disappears
  const k = Math.min(1.8, view.k*1.55);
  tweenView({k, x:cv._w/2 - n.x*k, y:cv._h/2 - n.y*k}, 620, ()=>{
    flash = {i, t0:performance.now()};
    spin();                       // the ring fades over frames, so keep them coming
    selNode = i;
    showSideFor(n, i);
    if(note){ mapNote = note; renderCrumbs(); }
    spin();
  });
}
function flyToDept(ii, key){
  go('graph');
  if(gMode !== 'units') setMode('units');
  sizeCanvas();
  const land = ()=>{
    const g = groupOf(key);
    const want = g ? g.key : key;
    let i = nodes.findIndex(n=>n.kind==='dept' &&
      (n.ref===want || (n.refs||[]).includes(key) || (n.refs||[]).includes(want)));
    if(i < 0){
      // the unit sits below the map's minimum size and is folded into the
      // school's note rather than drawn, so say that instead of doing nothing
      mapNote = cleanUnit(DEPTS[key].n)+' is one of the smaller rows not drawn at this level';
      renderCrumbs(); spin(); return;
    }
    spotlight(i);
  };
  const atSchool = mapPath.length>=1 && mapPath[0]===ii;
  if(atSchool && mapPath.length===1){ land(); return; }
  // start from the schools, whichever depth the map was left at
  buildInsts(); fitBox(mapHalf); renderCrumbs(); renderHelp();
  alpha = 0; selNode = null; selEdge = null; fitted = true;
  mapFade = {kind:'in', p:0};
  const si = nodes.findIndex(n=>n.kind==='inst' && n.ref===ii);
  if(si < 0){ mapFade = null; spin(); return; }
  // the school ring is given a beat to land before the camera moves again, so
  // the flight reads as travel through the hierarchy rather than a jump cut
  tweenView({x:view.x, y:view.y, k:view.k}, REDUCE ? 0 : 360, ()=>{
    mapFade = null;
    if(REDUCE){ buildDepts(ii); renderCrumbs(); renderHelp(); fitBox(mapHalf); land(); return; }
    flyInto(si, land);
  });
  spin();
}
function renderCrumbs(){
  const el = $('#gCrumb');
  if(gMode !== 'units'){
    el.innerHTML = '';
    return;
  }
  const parts = [['All schools', 0]];
  if(mapPath.length >= 1) parts.push([INSTS[mapPath[0]].label, 1]);
  if(mapPath.length >= 2){
    const g = groupOf(mapPath[1]);
    parts.push([g ? g.label : DEPTS[mapPath[1]].n, 2]);
  }
  el.innerHTML = parts.map(([label, d], i)=>{
    const here = i === parts.length-1;
    return (i ? '<i>›</i>' : '') +
      '<button data-d="'+d+'"'+(here?' aria-current="true"':'')+'>'+esc(label)+'</button>';
  }).join('') + (mapNote ? '<span class="cap">'+esc(mapNote)+'</span>' : '');
}

$('#gCrumb').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  if(b.dataset.up){          // out of an ego network, back onto the map
    setMode('units');
    mapPath = [];
    buildMap(mapPath);
    fitBox(mapHalf); renderCrumbs(); renderHelp();
    alpha = 0; selNode = null; selEdge = null; fitted = true;
    kick();
    return;
  }
  const d = +b.dataset.d;
  if(d < mapPath.length) flyUpTo(d);
});
let keyShut = true;   // v118: folded until asked for
/* a drawn sample of the exact stroke the canvas uses, so the key cannot drift
   out of step with the renderer */
function lineSample(color, dash, wide){
  return '<svg width="26" height="8" viewBox="0 0 26 8" aria-hidden="true">'+
    '<line x1="1" y1="4" x2="25" y2="4" stroke="'+color+'" stroke-width="'+(wide?2.6:1.5)+'"'+
    (dash ? ' stroke-dasharray="5 4"' : '')+' stroke-linecap="round"/></svg>';
}
function renderHelp(){
  // the key only describes what is actually on screen at this level
  const people = gMode !== 'units' || mapPath.length === 2;
  const amber = 'rgb(var(--rgb-amber))', grey = 'rgba(var(--rgb-edge),.55)';
  const sec = (h, body) => '<div class="key-sec"><div class="key-h">'+h+'</div>'+body+'</div>';
  // every row reads as: this mark = this thing
  const eq = (mark, name, count) =>
    '<div class="key-eq"><span class="mk">'+mark+'</span><span class="is">=</span>'+
    '<span class="nm">'+name+'</span>'+(count!=null?'<span class="ct">'+fmtN(count)+'</span>':'')+'</div>';

  const lines = people
    ? eq(lineSample(amber,false), 'same grant')+
      eq(lineSample(amber,true),  'co-authored paper')+
      eq(lineSample(grey,false),  'shared topics')
    : eq(lineSample(grey,false),      'some shared topics')+
      eq(lineSample(grey,false,true), 'many shared topics');

  // the same glyphs the nodes are drawn with, each named outright
  const keyN = LABN;
  const states = LAB_ORDER.filter(l=>keyN[l]>0);
  const settings = states.length
    ? sec('Setting', states.map(l=>eq(glyph(l,15), LAB[l].name, keyN[l])).join(''))
    : '';

  const acts = gMode === 'units'
    ? [['click', mapPath.length===0 ? 'open a school' : mapPath.length===1 ? 'open a department' : 'inspect a person'],
       ['dbl',   mapPath.length===2 ? 'build their network' : 'jump straight in'],
       ['trail', 'step back out, top left']]
    : [['click', 'a line, to see the evidence'],
       ['dbl',   'anyone, to re-center the rings'],
       ['drag',  'to pan \u00b7 scroll to zoom']];

  const filter = gLabF>=0
    ? '<div class="key-filter"><span class="dot"></span><span>'+labFName()+
      ' only \u00b7 center always kept</span></div>' : '';

  $('#gHelp').className = 'ghelp' + (keyShut ? ' shut' : '');
  $('#gHelp').innerHTML =
    '<button class="key-toggle" id="keyToggle">Key <span class="caret">\u25be</span></button>'+
    '<div class="key-body"><div class="key-in">'+
      sec(people ? 'Lines' : 'Lines between units', lines)+
      (people ? settings : '')+
      sec('Try', '<ul class="key-do">'+acts.map(([k,v])=>'<li><b>'+k+'</b>'+v+'</li>').join('')+'</ul>')+
      filter+
    '</div></div>';
  $('#keyToggle').addEventListener('click', ()=>{
    keyShut = !keyShut;
    $('#gHelp').classList.toggle('shut', keyShut);
  });
}

let raf = null;
let graphActiveUntil = 0;
function graphShowing(){
  return currentView === 'graph' && !document.hidden;
}
function graphWake(ms){
  graphActiveUntil = Math.max(graphActiveUntil, performance.now() + (ms || 260));
  if(!raf && graphShowing()) raf = requestAnimationFrame(loop);
}
function loop(){
  raf = null;
  if(!graphShowing()) return;
  const animating = !!stepAnim();
  const tweening = !!stepTween();
  if(!animating && !tweening) tick();
  draw();
  const hot = animating || tweening || !!dragNode || !!panning || performance.now() < graphActiveUntil || alpha >= 0.004 || !!flash;
  if(hot && graphShowing()) raf = requestAnimationFrame(loop);
}
// layouts arrive settled, so a kick only makes sure frames are running
function kick(){ graphWake(360); }
// frames without heat: used by the map, where the rings are placed once and a
// redraw must not move anything
function spin(){ graphWake(180); }
document.addEventListener('visibilitychange', () => {
  if(!document.hidden) graphWake(360);
});

function toWorld(px,py){ return {x:(px-view.x)/view.k, y:(py-view.y)/view.k}; }
function hitTest(px,py){
  const w = toWorld(px,py);
  for(let i=nodes.length-1;i>=0;i--){
    const n = nodes[i];
    if((w.x-n.x)**2 + (w.y-n.y)**2 <= (n.r+4)**2) return i;
  }
  return null;
}
// distance from a point to a link, in screen pixels, so the tolerance stays
// the same however far the view is zoomed out
function hitEdge(px,py){
  if(gMode!=='people') return null;
  const w = toWorld(px,py), tol = 7/Math.max(0.2,view.k);
  let best = null, bestD = tol;
  for(let i=0;i<links.length;i++){
    const a = nodes[links[i].s], b = nodes[links[i].t];
    const dx = b.x-a.x, dy = b.y-a.y, L2 = dx*dx+dy*dy;
    if(L2 < 1e-6) continue;
    let t = ((w.x-a.x)*dx + (w.y-a.y)*dy)/L2;
    if(t < 0.06 || t > 0.94) continue;   // leave the node ends to the nodes
    const cx = a.x+t*dx, cy = a.y+t*dy;
    const d = Math.hypot(w.x-cx, w.y-cy);
    if(d < bestD){ bestD = d; best = i; }
  }
  return best;
}
cv.addEventListener('mousedown', e=>{
  const r = cv.getBoundingClientRect(), px = e.clientX-r.left, py = e.clientY-r.top;
  const h = hitTest(px,py);
  if(h!=null && mapDrillable(nodes[h])){
    selNode = null; selEdge = null; flyInto(h); last = {x:e.clientX, y:e.clientY}; return;   // a click is a descent
  }
  if(h!=null){ dragNode = nodes[h]; selNode = h; selEdge = null; showSide(h); }
  else {
    const le = hitEdge(px,py);
    if(le!=null){ selEdge = le; selNode = null; showEdge(le); draw(); }
    else { panning = true; cv.classList.add('drag'); }
  }
  last = {x:e.clientX, y:e.clientY};
});
window.addEventListener('mousemove', e=>{
  const r = cv.getBoundingClientRect(), px = e.clientX-r.left, py = e.clientY-r.top;
  if(dragNode){
    const w = toWorld(px,py); dragNode.x = w.x; dragNode.y = w.y; layoutTween = null; draw(); return;
  }
  if(panning){ view.x += e.clientX-last.x; view.y += e.clientY-last.y; last={x:e.clientX,y:e.clientY}; draw(); return; }
  if(currentView!=='graph') return;
  if(px<0||py<0||px>cv._w||py>cv._h){ if(hoverNode!=null){hoverNode=null;draw();} return; }
  const h = hitTest(px,py);
  const he = h==null ? hitEdge(px,py) : null;
  if(h!==hoverNode || he!==hoverEdge){
    hoverNode = h; hoverEdge = he;
    cv.style.cursor = (h!=null||he!=null) ? 'pointer' : (panning?'grabbing':'grab');
    draw();
  }
});
window.addEventListener('mouseup', ()=>{ dragNode=null; panning=false; cv.classList.remove('drag'); });
cv.addEventListener('wheel', e=>{
  e.preventDefault();
  const r = cv.getBoundingClientRect(), px = e.clientX-r.left, py = e.clientY-r.top;
  const before = toWorld(px,py);
  view.k = Math.max(0.18, Math.min(3.4, view.k * (e.deltaY<0?1.12:1/1.12)));
  view.x = px - before.x*view.k; view.y = py - before.y*view.k;
  draw();
}, {passive:false});
cv.addEventListener('dblclick', e=>{
  const r = cv.getBoundingClientRect();
  const h = hitTest(e.clientX-r.left, e.clientY-r.top);
  if(h==null) return;
  const n = nodes[h];
  if(n.kind==='dept') openDirectory({dept:n.ref});
  else if(n.kind==='inst') openDirectory({inst:n.ref});
  else if(n.kind==='spec') openDirectory({spec:n.ref, ss:''});
  else if(n.kind==='ssub') openDirectory({spec:mapPath[0] || '', ss:(physSubGroups[n.ref] ? physSubGroups[n.ref][0] : '')});
  else focusPI(n.ref, egoDepth);
});

function showSide(i){ showSideFor(nodes[i], i); }
function showSideFor(n, i){
  const box = $('#gSide');
  if(n.kind==='prog'){
    const a = n.agg || gradAgg(n.ref);
    box.innerHTML = '<h3>'+esc(gdName(n.ref))+'</h3><div class="meta">'+esc(n.ref)+
      ' \u00b7 GDBBS</div>'+
      '<p>'+plural(a.n,'investigator')+' on this program, '+fmtN(a.full)+' of them full members, '+
      'across '+plural(a.depts.size,'department and center','departments and centers')+
      (a.money?' \u00b7 '+fmtM(a.money)+MONEY_PHRASE:'')+'.</p>'+
      barHTML(a.l, a.n||1)+miniHTML(a.l)+
      '<div class="lk">Actions</div><button class="mini-act" id="sideOpen">Browse these labs</button>';
    box.classList.add('on');
    $('#sideOpen').onclick = ()=>openDirectory({gd:n.ref});
    return;
  }
  if(n.kind==='dept' && n.grad){
    const a = n.agg;
    box.innerHTML = '<h3>'+esc(n.label)+'</h3><div class="meta">'+esc(n.code)+' \u00b7 '+
      esc(gdName(n.code))+'</div>'+
      '<p>'+plural(a.n,'investigator')+' on this program sit here, '+fmtN(a.full)+' of them full members'+
      (a.money?' \u00b7 '+fmtM(a.money)+MONEY_PHRASE:'')+'.</p>'+
      barHTML(a.l, a.n||1)+miniHTML(a.l)+
      '<div class="lk">Actions</div><button class="mini-act" id="sideOpen">Browse these labs</button>';
    box.classList.add('on');
    $('#sideOpen').onclick = ()=>openDirectory({depts:n.refs.slice(), gd:n.code});
    return;
  }
  if(n.kind==='inst'){
    const a = instAgg[n.ref], x = INSTS[n.ref];
    box.innerHTML = '<h3>'+esc(x.label)+'</h3><div class="meta">'+esc(x.k)+'</div>'+
      '<p>'+plural(a.n,'investigator')+' across '+plural(a.depts.size,'department and center','departments and centers')+
      (a.money?' \u00b7 '+fmtM(a.money)+MONEY_PHRASE:'')+'.</p>'+
      barHTML(a.l, a.n||1)+miniHTML(a.l)+
      '<div class="lk">Actions</div><button class="mini-act" id="sideOpen">Browse people</button>';
    box.classList.add('on');
    $('#sideOpen').onclick = ()=>openDirectory({inst:n.ref});
    return;
  }
  if(n.kind==='pi' && n.mapNode){
    const p = PIS[n.ref], nb = i!=null ? neighborsOf(i) : new Set();
    box.innerHTML = '<h3>'+esc(p.n)+'</h3>'+facultyStatusBadge(p)+starBtn(p,true)+'<div class="meta">'+
      esc(p.units.map(u=>u.n).join(' \u00b7 ')||'No unit listed')+'</div>'+
      '<div style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--ink2);margin-bottom:10px">'+
      pglyph(p,14)+labText(p)+'</div>'+
      (p.m?'<div style="font-family:var(--mono);font-size:12px;color:var(--ink2);margin-bottom:10px">'+
        fmtM(p.m)+' active NIH'+(p.a?' \u00b7 '+plural(p.a,'grant'):'')+'</div>':'')+
      bioHTML(p)+
      '<div class="lk">'+plural(nb.size,'link')+' inside this department</div>'+
      '<button class="mini-act" id="sideProf">Full profile</button>'+
      '<button class="mini-act" id="sideEgo">Build their network</button>';
    box.classList.add('on');
    $('#sideProf').onclick = ()=>openProfile(n.ref);
    $('#sideEgo').onclick = ()=>focusPI(n.ref, egoDepth);
    return;
  }
  if(n.kind==='dept'){
    const g = n.agg ? n : null;
    const a = g ? g.agg : deptAgg[n.ref];
    const d = DEPTS[n.ref];
    const merged = n.refs && n.refs.length > 1;
    box.innerHTML = '<h3>'+esc(g ? g.label : d.n)+'</h3><div class="meta">'+esc(INSTS[d.i].label)+'</div>'+
      '<p>'+plural(a.n,'investigator')+(a.money?' · '+fmtM(a.money)+MONEY_PHRASE:'')+'.'+
      (merged ? ' Combines '+plural(n.refs.length,'row')+' that name this unit.' : '')+'</p>'+
      barHTML(a.l, a.n||1)+miniHTML(a.l)+
      '<div class="lk">Actions</div><button class="mini-act" id="sideOpen">Browse people</button>';
    box.classList.add('on');
    $('#sideOpen').onclick = ()=>openDirectory({depts:n.refs||[n.ref], dept:n.ref});
  } else {
    const p = PIS[n.ref], nb = neighborsOf(i);
    const ordinal = ['Centered','1st degree','2nd degree','3rd degree'][n.deg||0];
    // what ties this person to whoever the rings are centered on
    let tie = '';
    if(!n.pin && seedId>=0 && seedId!==n.ref){
      const ev = explain(seedId, n.ref);
      const bits = [];
      if(ev.grants.length) bits.push('<div class="ev-item grant">'+esc(ev.grants[0])+
        (ev.grants.length>1?'<small>and '+(ev.grants.length-1)+' more shared '+(ev.grants.length>2?'awards':'award')+'</small>':'')+'</div>');
      if(ev.pubs.length) bits.push('<div class="ev-item pub">'+esc(ev.pubs[0])+
        '<small>co-authored'+(ev.pubs.length>1?' · and '+(ev.pubs.length-1)+' more':'')+'</small></div>');
      if(ev.depts.length) bits.push('<div class="ev-item unit">'+esc(ev.depts[0].n)+'<small>shared department</small></div>');
      if(!bits.length && ev.terms.length) bits.push('<div class="ev-terms">'+
        ev.terms.slice(0,5).map(t=>'<span class="ev-term">'+esc(t[0])+'</span>').join('')+'</div>');
      tie = '<div class="lk">Link to '+esc(PIS[seedId].n)+'</div>' +
            (bits.length ? bits.join('') :
             '<div class="ev-none">Reached through other people rather than directly.</div>') +
            '<button class="mini-act" id="sideWhy" style="margin-top:9px">Show the full link</button>';
    }
    box.innerHTML = '<h3>'+esc(p.n)+'</h3>'+facultyStatusBadge(p)+starBtn(p,true)+'<div class="meta">'+esc(p.units.map(u=>u.n).join(' · ')||'No unit listed')+'</div>'+
      '<div style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--ink2);margin-bottom:10px">'+pglyph(p,14)+labText(p)+'</div>'+
      (p.m?'<div style="font-family:var(--mono);font-size:12px;color:var(--ink2);margin-bottom:10px">'+fmtM(p.m)+' active NIH'+(p.a?' · '+plural(p.a,'grant'):'')+'</div>':'')+
      bioHTML(p)+
      '<div class="lk">'+ordinal+' · '+plural(nb.size,'link')+' drawn here</div>'+ tie +
      '<div class="lk">Actions</div>'+
      '<button class="mini-act" id="sideProf">Full profile</button>'+
      (n.pin?'':'<button class="mini-act" id="sideGrow">Center here</button>');
    box.classList.add('on');
    $('#sideProf').onclick = ()=>openProfile(n.ref);
    const gw = $('#sideGrow'); if(gw) gw.onclick = ()=>focusPI(n.ref, egoDepth);
    const why = $('#sideWhy');
    if(why) why.onclick = ()=>{
      const li = links.findIndex(l=>{
        const r1 = nodes[l.s].ref, r2 = nodes[l.t].ref;
        return (r1===seedId&&r2===n.ref)||(r2===seedId&&r1===n.ref);
      });
      if(li>=0){ selEdge = li; selNode = null; showEdge(li); draw(); }
      else showPair(seedId, n.ref);
    };
  }
}
// panel for a line between two investigators
function showEdge(li){
  const l = links[li];
  showPair(nodes[l.s].ref, nodes[l.t].ref, l.kind);
}
function showPair(a, b, kind){
  const box = $('#gSide'), ev = explain(a, b);
  box.innerHTML = evidenceHTML(ev) +
    '<div class="lk">Actions</div>'+
    '<button class="mini-act" id="evA">Center on '+esc(PIS[a].n.split(' ').pop())+'</button>'+
    '<button class="mini-act" id="evB">Center on '+esc(PIS[b].n.split(' ').pop())+'</button>';
  box.classList.add('on');
  $('#evA').onclick = ()=>focusPI(a, egoDepth);
  $('#evB').onclick = ()=>focusPI(b, egoDepth);
}
function setMode(m){
  gMode = m;
  $('#gMode').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.m===m)));
  $('#gDepth').style.display = m==='people' ? '' : 'none';
  $('#gSide').classList.remove('on');
  renderCrumbs(); renderHelp();
  mapFade = null; mapAnim = null;
  if(m==='units'){ $('#gEmpty').style.display='none'; buildMap(mapPath); }
  else if(seedId>=0){ $('#gEmpty').style.display='none'; buildEgo(seedId, egoDepth); }
  else { nodes=[]; links=[]; $('#gEmpty').style.display=''; }
  kick();
}
function focusPI(id, depth){
  if(!PIS[id]) return;
  seedId = id; gMode='people';
  $('#gMode').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.m==='people')));
  $('#gDepth').style.display = '';
  $('#gEmpty').style.display='none';
  buildEgo(id, depth||egoDepth);
  $('#gDepth').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(+b.dataset.d===egoDepth)));
  $('#gSearch').value = PIS[id].n;
  $('#gSuggest').classList.remove('on');
  selNode = nodes.findIndex(n=>n.pin);
  if(selNode>=0) showSide(selNode);
  renderCrumbs(); renderHelp();
  kick();
}

$('#gDepth').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b || seedId<0) return;
  focusPI(seedId, +b.dataset.d);
});
/* the wordmark returns you to the Atlas, and clears whatever was open on the way */
$('#homeLink').addEventListener('click', ()=>{
  closeSheet(); $('#gSide').classList.remove('on');
  go('atlas');   // go() already returns the scroll position to the top
});

$('#gMode').addEventListener('click', e=>{ const b=e.target.closest('button'); if(b) setMode(b.dataset.m); });
$('#gLab').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  gLabF = +b.dataset.gl;
  $('#gLab').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed', String(+x.dataset.gl===gLabF)));
  if(gMode==='people' && seedId>=0) buildEgo(seedId, egoDepth);
  else buildMap(mapPath);
  renderCrumbs(); renderHelp(); kick();
});
$('#gEdges').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  const on = b.getAttribute('aria-pressed')!=='true';
  b.setAttribute('aria-pressed', String(on));
  if(b.dataset.e==='sim') useSim = on;
  else if(b.dataset.e==='pub') usePub = on;
  else useGrant = on;
  if(gMode==='people' && seedId>=0) buildEgo(seedId, egoDepth);
  else { buildMap(mapPath); draw(); }
  kick();
});
$('#gReset').onclick = ()=>{
  selNode=null; selEdge=null; $('#gSide').classList.remove('on');
  if(gMode==='units'){
    if(mapPath.length) flyUpTo(0); else { fitBox(mapHalf); draw(); }
    return;
  }
  if(nodes.length) fitBox(RING[nodes.reduce((m,n)=>Math.max(m,n.deg),0)] + 46);
  draw();
};
function resetGraphAll(){
  mapAnim = null; mapFade = null;
  gMode = 'units'; mapPath = []; mapNote = ''; seedId = -1;
  try{ gradEgo = null; gradWidened = false; }catch(err){}   // v118: the graduate view is gone; this used to throw
  if(typeof gPage !== 'undefined'){ gPage = 0; gPageDi = null; gPageTotal = 0; }
  flash = null; dragNode = null;
  gLabF = -1; egoDepth = 2; useSim = true; useGrant = true; usePub = true;
  selNode = null; selEdge = null; hoverNode = null; hoverEdge = null; dragNode = null;
  $('#gSearch').value = ''; $('#gSuggest').classList.remove('on');
  $('#gSide').classList.remove('on'); $('#gEmpty').style.display = 'none';
  $('#gMode').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.m==='units')));
  $('#gEdges').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', 'true'));
  $('#gLab').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(+b.dataset.gl===-1)));
  $('#gDepth').style.display = 'none';
  $('#gDepth').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(+b.dataset.d===2)));
  buildMap([]);
  fitBox(mapHalf);
  renderCrumbs(); renderHelp();
  if(typeof arriveAtLevel === 'function') arriveAtLevel(); else draw();
  kick();
}
$('#gResetAll').onclick = resetGraphAll;

const gs = $('#gSearch'), gsug = $('#gSuggest');
gs.addEventListener('input', ()=>{
  const q = gs.value.trim().toLowerCase();
  if(q.length<2){ gsug.classList.remove('on'); return; }
  const parts = q.split(/[\s,.'-]+/).filter(x=>x.length>1);
  const hits = [];
  for(const p of PIS){
    const words = p._n.split(/[\s,.'-]+/).filter(Boolean);
    const ok = parts.length ? parts.every(t=>words.some(w=>w.startsWith(t)) || p._n.includes(t)) : p._n.includes(q);
    if(ok){ hits.push(p); if(hits.length>=12) break; }
  }
  gsug.innerHTML = hits.map(p=>'<div data-i="'+p.id+'">'+esc(p.n)+'<small>'+esc(p.units.map(u=>u.n)[0]||p.instKeys.join(' '))+'</small></div>').join('')
    || '<div style="color:var(--ink4);cursor:default">No investigator by that name</div>';
  gsug.classList.add('on');
});
gsug.addEventListener('click', e=>{ const d=e.target.closest('div[data-i]'); if(d) focusPI(+d.dataset.i, egoDepth); });
gs.addEventListener('keydown', e=>{ if(e.key==='Enter'){ const f=gsug.querySelector('div[data-i]'); if(f) focusPI(+f.dataset.i, egoDepth); } });
document.addEventListener('click', e=>{ if(!e.target.closest('.grow')) gsug.classList.remove('on'); });


//@endregion j32-L9652
//@region j39-L13957
(function v94Phone(){
  const small = matchMedia('(max-width:700px)');
  // the masthead slides away while reading down, back on the way up
  const panel = document.getElementById('atlasPanel'), head = document.getElementById('masthead');
  const main = panel && panel.querySelector('.shell > main');
  if(main && head){
    let last = 0;
    main.addEventListener('scroll', ()=>{
      if(!small.matches){ panel.classList.remove('v94-hide-head'); return; }
      const y = main.scrollTop;
      panel.style.setProperty('--v94-mh', head.offsetHeight+'px');
      if(y > last + 8 && y > 80) panel.classList.add('v94-hide-head');
      else if(y < last - 8 || y < 40) panel.classList.remove('v94-hide-head');
      last = y;
    }, {passive:true});
  }
  // the graph as a list
  const q = document.getElementById('v94GQ'), sug = document.getElementById('v94GSug'), out = document.getElementById('v94GOut');
  const view = document.getElementById('v-graph');
  if(!q || !view) return;
  document.getElementById('v94GMap').addEventListener('click', ()=>{ view.classList.add('v94-map'); if(typeof draw==='function') try{ draw(); }catch(e){} });
  let ADJ = null;
  const adj = () => {
    if(ADJ) return ADJ;
    ADJ = new Map();
    const add = (a, b, kind, titles) => {
      if(!ADJ.has(a)) ADJ.set(a, new Map());
      const m = ADJ.get(a); if(!m.has(b)) m.set(b, {pub:[], grant:[]});
      m.get(b)[kind].push(...titles);
    };
    (D.pubs||[]).forEach(([a,b,ts])=>{ add(a,b,'pub',ts); add(b,a,'pub',ts); });
    (D.grants||[]).forEach(([a,b,ts])=>{ add(a,b,'grant',ts); add(b,a,'grant',ts); });
    return ADJ;
  };
  const show = id => {
    const p = PIS[id]; sug.innerHTML = ''; q.value = p.n;
    const m = adj().get(id) || new Map();
    const rows = kind => [...m.entries()].filter(([,v])=>v[kind].length).sort((x,y)=>y[1][kind].length - x[1][kind].length)
      .slice(0, 40).map(([o,v])=>'<button type="button" class="v94-gl-row" data-pid="'+o+'"><b>'+esc(PIS[o].n)+'</b><small>'+
        plural(v[kind].length, kind==='pub' ? 'shared paper' : 'shared grant')+': '+esc(((kind==='pub' ? D.pnames : D.gnames)[v[kind][0]]||''))+'</small></button>').join('');
    const pubs = rows('pub'), grants = rows('grant');
    out.innerHTML = '<div class="v94-gl-head"><button type="button" class="v94-gl-row" data-pid="'+id+'" style="border:0;padding-left:0"><b>'+esc(p.n)+'</b><small>Open the profile</small></button></div>'+
      (pubs ? '<div class="v94-gl-sec">Co-authored papers</div>'+pubs : '')+
      (grants ? '<div class="v94-gl-sec">Shared grants</div>'+grants : '')+
      (!pubs && !grants ? '<p class="v94-glist-lede">No shared papers or grants on record for this person. The map also links people by the topics they share.</p>' : '');
  };
  q.addEventListener('input', ()=>{
    const s = q.value.trim().toLowerCase();
    if(s.length < 2){ sug.innerHTML = ''; return; }
    const hits = PIS.filter(p=>p.n.toLowerCase().split(/\s+/).some(w=>w.startsWith(s)) || p.n.toLowerCase().startsWith(s)).slice(0, 8);
    sug.innerHTML = hits.map(p=>'<button type="button" data-pick="'+p.id+'">'+esc(p.n)+'</button>').join('');
  });
  view.addEventListener('click', e=>{
    const k = e.target.closest('[data-pick]'); if(k){ show(+k.dataset.pick); return; }
    const r = e.target.closest('.v94-gl-row'); if(r) openProfile(+r.dataset.pid);
  });
  // a person already chosen elsewhere (Saved, a profile's "graph" link) starts the list
  const st = [...(typeof STARRED!=='undefined' ? STARRED : [])];
  if(st.length) show(st[0]);
  // v121: on a phone, centering someone (a profile's "Center in graph", Saved, a search) used to leave this list empty
  if(typeof focusPI === 'function'){
    const v121BaseFocus = focusPI;
    focusPI = function(id){ const r = v121BaseFocus.apply(this, arguments); try{ if(PIS[id]) show(id); }catch(e){} return r; };
  }
})();

//@endregion j39-L13957
//@region j46-L20458
/* ================= v118: navigating the map ================= */
(function v118graph(){
  "use strict";
  const bar = document.querySelector('#v-graph .gbar'); if(!bar) return;
  const $id = x => document.getElementById(x);
  // regroup the toolbar: what you look at, who, then what is drawn
  const grp = (label, els) => { const g = document.createElement('div'); g.className = 'v118-grp'; g.innerHTML = '<span class="v118-lbl">'+label+'</span>'; els.forEach(e => e && g.appendChild(e)); return g; };
  const mode = $id('gMode'), search = bar.querySelector('.grow'), edges = $id('gEdges'), lab = $id('gLab'), depth = $id('gDepth'), resetAll = $id('gResetAll'), saved = $id('gSaved'), spec = $id('gSpec'), reset = $id('gReset');
  bar.classList.add('v118');
  const row2 = document.createElement('div'); row2.className = 'v118-row2';
  row2.appendChild(grp('Show links', [edges]));
  row2.appendChild(grp('Lab setting', [lab]));
  const dg = grp('Distance', [depth]); dg.id = 'v118DepthGrp'; row2.appendChild(dg);
  [saved, spec, reset].forEach(e => e && row2.appendChild(e));
  bar.innerHTML = '';
  bar.appendChild(grp('View', [mode]));
  if(search){ search.querySelector('input').placeholder = 'Center the graph on someone by name'; bar.appendChild(search); }
  bar.appendChild(resetAll);
  bar.appendChild(row2);
  // the distance control only means something around a person
  const syncDepth = () => { dg.style.display = gMode === 'people' ? '' : 'none'; };
  // on-map controls
  const wrap = document.querySelector('#v-graph .gwrap');
  const nav = document.createElement('div'); nav.className = 'v118-nav'; nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', 'Move around the map');
  const ic = d => '<svg viewBox="0 0 24 24" aria-hidden="true">'+d+'</svg>';
  nav.innerHTML =
    '<button type="button" data-z="in" aria-label="Zoom in" title="Zoom in (+)">'+ic('<path d="M12 5v14M5 12h14"/>')+'</button>'+
    '<button type="button" data-z="out" aria-label="Zoom out" title="Zoom out (−)">'+ic('<path d="M5 12h14"/>')+'</button>'+
    '<button type="button" data-z="fit" aria-label="Fit everything in view" title="Fit in view (0)">'+ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>')+'</button>'+
    '<span class="sep"></span>'+
    '<button type="button" data-z="up" aria-label="Up one level" title="Up one level (Backspace)">'+ic('<path d="M12 19V5M5 12l7-7 7 7"/>')+'</button>';
  if(wrap) wrap.appendChild(nav);
  const zoom = f => {
    const cx = cv._w/2, cy = cv._h/2, k = Math.max(0.15, Math.min(4, view.k*f)), r = k/view.k;
    view.x = cx - (cx - view.x)*r; view.y = cy - (cy - view.y)*r; view.k = k; draw(); if(typeof graphWake === 'function') graphWake(200);
  };
  const fit = () => { selNode = null; selEdge = null; if(typeof refitGraph === 'function') refitGraph(); else { fitBox(mapHalf); draw(); } };
  const up = () => {
    if(gMode === 'people'){ setMode('units'); return; }
    if(mapPath.length) flyUpTo(mapPath.length - 1);
  };
  const syncNav = () => { const u = nav.querySelector('[data-z="up"]'); if(u) u.disabled = gMode === 'units' && !mapPath.length; syncDepth(); };
  nav.addEventListener('click', e => { const b = e.target.closest('button[data-z]'); if(!b || b.disabled) return;
    ({in: () => zoom(1.35), out: () => zoom(1/1.35), fit, up})[b.dataset.z](); setTimeout(syncNav, 600); });
  if(wrap){ wrap.tabIndex = wrap.tabIndex >= 0 ? wrap.tabIndex : 0; wrap.addEventListener('keydown', e => {
    if(e.target.closest('input,select,textarea')) return;
    if(e.key === '+' || e.key === '='){ e.preventDefault(); zoom(1.35); }
    else if(e.key === '-' || e.key === '_'){ e.preventDefault(); zoom(1/1.35); }
    else if(e.key === '0'){ e.preventDefault(); fit(); }
    else if(e.key === 'Backspace'){ e.preventDefault(); up(); setTimeout(syncNav, 600); }
  }); }
  // breadcrumb: a back step in front of the trail
  const baseCrumbs = renderCrumbs;
  renderCrumbs = function(){
    baseCrumbs.apply(this, arguments);
    try{
      const el = $id('gCrumb');
      if(el && gMode === 'units' && mapPath.length && !el.querySelector('.v118-back')){
        const b = document.createElement('button'); b.type = 'button'; b.className = 'v118-back'; b.textContent = '← Back';
        b.addEventListener('click', () => { up(); setTimeout(syncNav, 600); });
        el.insertBefore(b, el.firstChild);
      }
    }catch(err){}
    syncNav();
  };
  // the side panel: a long biography is clamped
  const baseSide = typeof showSideFor === 'function' ? showSideFor : null;
  if(baseSide){ showSideFor = function(){ const r = baseSide.apply(this, arguments);
    try{ const side = $id('gSide'); side.querySelectorAll('p').forEach(p => { if(p.textContent.length > 420) p.classList.add('v118-clamp'); }); }catch(err){}
    return r; }; }
  const baseSetMode = setMode; setMode = function(){ const r = baseSetMode.apply(this, arguments); syncNav(); return r; };
  const baseFocus = focusPI; focusPI = function(){ const r = baseFocus.apply(this, arguments); syncNav(); return r; };
  syncNav();
})();

//@endregion j46-L20458
//@region graph-tail

//@endregion graph-tail
