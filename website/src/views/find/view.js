//@region j32-L6244
/* '' none \u00b7 'any' any GDBBS row \u00b7 'accepting' \u00b7 or one program code */
let gdFilter = '';
const gdPass = (p, filter=gdFilter) => !filter || (!!p.gd && (
  filter==='any' ? true : filter==='full' ? gdFull(p.gd) :
  filter==='accepting' ? !!p.gd.a : (p.gd.p||[]).includes(filter)));
function gdFilterLabel(){
  return gdFilter==='any' ? 'GDBBS graduate faculty'
    : gdFilter==='full' ? 'full graduate faculty'
    : gdFilter==='accepting' ? 'accepting graduate students'
    : gdName(gdFilter)+' program';
}
function setGdFilter(v){
  gdFilter = v || '';
  const seg = $('#fGd');
  if(seg) seg.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.g===gdFilter)));
  const dg = $('#dGd');
  if(dg && dg.value !== gdFilter) dg.value = gdFilter;
  gdNote();
}
function gdNote(){
  const el = $('#fGdCount');
  if(!el || !GD) return;
  el.textContent = !gdFilter
    ? fmtN(GD_COUNT)+' of these records are GDBBS graduate faculty, '+fmtN(GD_FULL)+
      ' of them full members, who are the ones able to act as dissertation advisors.'
    : gdFilter==='full' ? 'Only the '+fmtN(GD_FULL)+' who hold a full membership in some program.'
    : gdFilter==='accepting' ? 'Only the '+fmtN(GD_ACCEPTING)+' listed as accepting graduate students.'
    : gdFilter==='any' ? 'Only the '+fmtN(GD_COUNT)+' on a GDBBS program roster.'
    : 'Only the '+fmtN(GD_BY_PROGRAM[gdFilter]||0)+' on the '+esc(gdFilter)+' roster.';
}

const grantAdj = new Map(), grantPair = new Map();
const pubAdj = new Map(), pubPair = new Map();
const pkey = (a,b) => a<b ? a+':'+b : b+':'+a;
const adjPush = (m,a,b,w)=>{ if(!m.has(a)) m.set(a,[]); m.get(a).push([b,w]); };
(D.grants||[]).forEach(([a,b,gs])=>{
  adjPush(grantAdj,a,b,gs.length); adjPush(grantAdj,b,a,gs.length);
  grantPair.set(pkey(a,b), gs);
});
// two people listing the same paper are co-authors on it: stated, not inferred
(D.pubs||[]).forEach(([a,b,ps])=>{
  adjPush(pubAdj,a,b,ps.length); adjPush(pubAdj,b,a,ps.length);
  pubPair.set(pkey(a,b), ps);
});


//@endregion j32-L6244
//@region j32-L8924
/* ---------- FIND ----------
   One panel, not five questions. The old wizard asked for the subject, then
   asked again in different words, then hid three optional answers behind a Next
   button and capped what came back at sixty rows. What follows is a real index
   over every word in every record - names, units, topic vectors, descriptions,
   grant and paper titles - scored with BM25, widened by morphology, a synonym
   table and a one-edit fuzzy pass, and returned whole. */
let findLab = -1;
$('#fLab').innerHTML = '<button data-l="-1" aria-pressed="true">Any</button>'+
  LAB_FILTER_ORDER.filter(l=>LABN[l]>0).map(l=>
    '<button data-l="'+l+'" aria-pressed="false">'+glyph(l,11)+LAB[l].name+'</button>').join('');
/* A setting filter that silently drops the unclassified throws away most of the
   collection: those records were never read as "not wet", they simply had too
   little text to read at all. They are kept by default and the switch says so. */
let keepUnc = true;
function fLabNote(){
  const wrap = $('#fKeepWrap');
  wrap.hidden = findLab < 0 || !LABN[0];
  if(!wrap.hidden){
    $('#fKeepTxt').innerHTML = 'Also keep the <b>'+fmtN(LABN[0])+'</b> labs with no setting predicted. '+
      'Nothing was read as not being '+LAB[findLab].name.toLowerCase()+
      '. There was too little text to tell either way.';
  }
  const pool = findLab<0 ? TOTAL : LABN[findLab] + (keepUnc ? LABN[0] : 0);
  $('#fLabCount').textContent = findLab<0
    ? 'All '+fmtN(TOTAL)+' investigators stay in the running.'
    : fmtN(pool)+' of '+fmtN(TOTAL)+' investigators stay in the running: the '+
      fmtN(LABN[findLab])+' predicted '+LAB[findLab].name.toLowerCase()+
      (keepUnc ? ', plus the '+fmtN(LABN[0])+' with no setting predicted.' : ' only.');
}
$('#fKeepUnc').addEventListener('change', e=>{ keepUnc = e.target.checked; fLabNote(); });
$('#fLab').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  findLab = +b.dataset.l;
  $('#fLab').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed', String(+x.dataset.l===findLab)));
  fLabNote(); fUgNote();
  if(findState.ran) runFind();
});
fLabNote();
let findUg = '';
$('#fUg').innerHTML = '<button data-ug="" aria-pressed="true">Any</button>';
function fUgNote(){
  const n=ugStats();
  $('#fUgCount').textContent = n.yes ? fmtN(n.yes)+' saved experiences.' : 'No experiences saved in this browser yet.';
}
$('#fUg').addEventListener('click', e=>{
  const b=e.target.closest('button'); if(!b) return;
  findUg = b.dataset.ug || '';
  $('#fUg').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed', String((x.dataset.ug||'')===findUg)));
  fUgNote(); if(findState.ran) runFind(); else liveBranches();
});
fUgNote();

let findStatus = '';   /* v103 R2: Faculty status filter removed; profile badges remain. */

/* quick picks: a tap writes the term into the box it belongs to */
function pickRow(host, terms, target){
  $(host).innerHTML = terms.map((t,i)=>
    '<button class="pick" data-t="'+esc(t)+'" aria-pressed="false" style="animation-delay:'+(i*26)+'ms">'+
    esc(t)+'</button>').join('');
  $(host).addEventListener('click', e=>{
    const b = e.target.closest('.pick'); if(!b) return;
    const el = $(target), on = b.getAttribute('aria-pressed')!=='true';
    const have = el.value.split(',').map(x=>x.trim()).filter(Boolean);
    const term = b.dataset.t;
    const next = on ? have.concat(have.includes(term)?[]:[term])
                    : have.filter(x=>x.toLowerCase()!==term.toLowerCase());
    el.value = next.join(', ');
    b.setAttribute('aria-pressed', String(on));
    liveBranches();
  });
}
/* the picks are a way in, not the vocabulary: anything typed is matched against
   the whole index, which is why there are only a few of them now */
pickRow('#pickTopics', ['cancer','immunology','neuroscience','genetics','cardiovascular',
  'infectious disease','health disparities','aging','imaging','microbiome','machine learning',
  'clinical trials','drug discovery','gene therapy'], '#fTopics');

/* the unit box completes against every school, department and center */
(function unitOptions(){
  const seen = new Set(), out = [];
  INSTS.forEach(x=>{ out.push(x.k+' — '+x.label); });
  DEPTS.forEach(d=>{
    const n = cleanUnit(d.n);
    const key = n.toLowerCase()+'@'+d.i;
    if(n.length<3 || seen.has(key)) return;
    seen.add(key); out.push(n);
  });
  $('#unitOptions').innerHTML = out.map(o=>'<option value="'+esc(o)+'"></option>').join('');
})();


//@endregion j32-L8924
//@region j32-L9032
/* "hands-on bench work", "a wet lab", "computational", "coding": a statement
   about the setting, not a research topic. Pulled out of the text and applied
   as a filter on the side of the axis, which the results say and can undo. */
const INTENT = [
  {side:'wet', re:/\b(?:hands[- ]on(?:\s+(?:bench|lab|wet[- ]?lab|experimental))?(?:\s+(?:work|research|experience))?|(?:at\s+the\s+)?bench(?![- ]to[- ]bedside)(?:[- ]?(?:work|top|side|research))?|wet[- ]?lab(?:\s+work)?|wet[- ]bench|pipett\w*|experimental\s+lab(?:\s+work)?)\b/gi},
  {side:'dry', re:/\b(?:computational(?:\s+(?:work|research|lab|project))?|computer[- ]based(?:\s+work)?|computer\s+work|dry[- ]?lab(?:\s+work)?|coding|programming|in\s+silico)\b/gi}
];
let findIntentOff = false, findIntent = null;
function readIntent(raw){
  let side = null, said = [], text = String(raw||'');
  INTENT.forEach(it=>{ text = text.replace(it.re, m=>{ if(!side || side===it.side){ side = it.side; said.push(m.trim()); return ' '; } return m; }); });
  if(side && side==='wet' && /\b(computational|computer|coding|programming|dry)\b/i.test(text)) side = null;   // asked for both: no filter
  return {side, said, text: text.replace(/\s*,\s*(,\s*)+/g,', ').replace(/^[\s,]+|[\s,]+$/g,'')};
}
const INTENT_SIDES = {wet: new Set([1,4,3]), dry: new Set([2,5,3])};
const FIND_PER = 50;

function findAllow(){
  // the filters that do not depend on the words: applied before scoring, so a
  // narrow question is also a fast one
  const uf = unitFilter($('#fSettings').value);
  const nf = nameFilter($('#fNames').value);
  const needLab = findLab >= 0;
  const side = !needLab && findIntent && findIntent.side ? INTENT_SIDES[findIntent.side] : null;
  if(!needLab && !side && !findUg && !findStatus && (!uf || uf.miss) && !nf && !gdFilter) return {allow:null, uf, nf};
  const allow = new Uint8Array(PIS.length);
  for(let i=0;i<PIS.length;i++){
    const p = PIS[i];
    if(needLab && p.l!==findLab && !(keepUnc && !p.l)) continue;
    if(side && !side.has(p.l)) continue;
    if(uf && !uf.miss && !uf.test(p)) continue;
    if(nf && !nf(p)) continue;
    if(findUg && !ugPass(p, findUg)) continue;
    if(findStatus && !facultyStatusPass(p, findStatus)) continue;
    if(gdFilter && !gdPass(p)) continue;
    allow[i] = 1;
  }
  return {allow, uf, nf};
}

/* Words about the setting ("hands-on bench work", "computational") and whole comma parts that name a school or
   department are not research topics: they become filters before the topic words are ranked, so they can no longer
   pass for a topic match (a person matching 3 of "hands, bench, medicine, cancer" is not a cancer match). */
let v103IntentSeen = null;
function v103ApplyIntent(){
  const box = $('#fTopics'); if(!box) return;
  const raw = box.value.trim();
  const intentUnit = $('#fSettings');
  const clearIntentUnit = () => { if(intentUnit && intentUnit.dataset.v103Intent === 'true'){ intentUnit.value = ''; intentUnit.dataset.v103Intent = ''; } };
  if(v103IntentSeen && raw === v103IntentSeen.text){ clearIntentUnit(); return; }   // already applied to this text
  v103IntentSeen = null; findIntent = null;
  const note = document.getElementById('v103IntentNote');
  if(note) note.textContent = '';
  if(!raw){ clearIntentUnit(); return; }
  const it = readIntent(raw);
  const said = it.said.slice();
  const fold1 = x => String(x||'').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const labels = new Map();
  INSTS.forEach(x => { labels.set(fold1(x.label), x.label); labels.set(fold1(x.k), x.label); });
  DEPTS.forEach(d => labels.set(fold1(d.n), d.n));
  let units = [];
  const kept = [];
  const parts = it.text.split(',');
  parts.forEach(part => {
    const k = fold1(part);
    if(parts.length > 1 && k && labels.has(k) && !units.includes(labels.get(k))) units.push(labels.get(k)); else if(part.trim()) kept.push(part.trim());
  });
  if(units.length > 1) units = [];                      // two units named: leave the words alone
  const text = units.length ? kept.join(', ') : it.text;
  if(!it.side && !units.length){ clearIntentUnit(); return; }
  if(it.side) findIntent = {side: it.side, said};
  if(units.length && (!intentUnit.value.trim() || intentUnit.dataset.v103Intent === 'true')){ intentUnit.value = units[0]; intentUnit.dataset.v103Intent = 'true'; said.push(units[0]); }
  else if(units.length) return;
  box.value = text;
  v103IntentSeen = {text};
  let n = document.getElementById('v103IntentNote');
  if(!n){ n = document.createElement('p'); n.id = 'v103IntentNote'; n.className = 'hint'; n.setAttribute('role', 'status'); box.closest('.fx-searchbox, .finder, #v-find').appendChild(n); }
  n.textContent = 'Used as filters, not topic words: ' + said.join(', ') + '. Topic searched: ' + (text || 'none') + '.';
}
function runFind(){
  v103ApplyIntent();
  V95.seq++;
  if(!IDX.built){
    $('#fOut').innerHTML = '<div class="empty"><b>Reading every record</b>'+
      'The index over all '+fmtN(TOTAL)+' records is still being built. This happens once.</div>';
    setTimeout(()=>{ buildIndex(); runFind(); }, 24);
    return;
  }
  const raw = $('#fTopics').value.trim();
  const {allow, uf, nf} = findAllow();
  const q = parseQuery(raw);
  let res;
  if(uf && uf.miss){
    res = emptyResults(q);
    findState = {ran:true, res, page:0, weakPage:0, weakOpen:true, sort:findState.sort||'match', q, uf, nf, filterOnly:!raw};
    $('#fOut').innerHTML = '<div class="empty"><b>No unit matched "'+esc(uf.label || '')+'"</b>Clear the school, department or centre filter, or pick one from the list.</div>';
    $('#fBranches').hidden = true;
    return;
  }
  if(!raw){
    if(!uf && !nf && findLab<0 && !findUg && !findStatus && !gdFilter){
      $('#fOut').innerHTML = '<div class="empty"><b>Nothing to search on yet</b>Say what you want to work on, or pick a school, a setting or a name on the right.</div>';
      $('#fBranches').hidden = true;
      return;
    }
    res = [];
    for(let i=0;i<PIS.length;i++){
      if(allow && !allow[i]) continue;
      const p = PIS[i];
      res.push({id:i, sc:(1+Math.min(1.1,Math.log10((p.m||0)+1)*0.16))*sureMultiplier(p), bits:0, tier:'strong'});
    }
    res.sort((a,b)=>PIS[a.id].n.localeCompare(PIS[b.id].n)); res._concepts=[]; res._strong=res.slice(); res._weak=[]; res._interp=[];
  } else {
    try{
      res = searchAll(q, allow);
    }catch(e){
      console.warn('V95 keyword search failed', e);
      res = keywordErrorResults(q, e);
    }
  }
  findState = {ran:true, res, page:0, weakPage:0, weakOpen:!res._strong.length, sort:findState.sort||'match', q, uf, nf, filterOnly:!raw};
  renderFind(); renderBranches(res._strong.length ? res._strong : res, true);
  v95SemanticRerank(findState);
  v121ShowResults(false);
}

function sortFind(){
  const sortOne = arr => {
    const s=findState.sort;
    if(s==='match') arr.sort((a,b)=>b.sc-a.sc || PIS[a.id].n.localeCompare(PIS[b.id].n));
    else if(s==='name') arr.sort((a,b)=>PIS[a.id].n.localeCompare(PIS[b.id].n));
    else if(s==='money') arr.sort((a,b)=>(PIS[b.id].m||0)-(PIS[a.id].m||0) || b.sc-a.sc);
    else if(s==='pubs') arr.sort((a,b)=>(PIS[b.id].p||[]).length-(PIS[a.id].p||[]).length || b.sc-a.sc);
  };
  sortOne(findState.res._strong || []); sortOne(findState.res._weak || []);
}

function whyTags(r){
  const p = PIS[r.id], cs = findState.res._concepts || [];
  const out = [];
  cs.forEach((c,ci)=>{
    if(ci<32 && (r.bits & (1<<ci))){
      const word = c.label || c.word || '';
      const inName = p._n.includes(word.slice(0,4));
      const inUnit = p.units.some(u=>u.n.toLowerCase().includes(word.slice(0,4)));
      out.push('<span class="why-tag'+(inName?' t-name':inUnit?' t-unit':'')+'">'+esc(word)+'</span>');
    }
  });
  if(r.semanticRelated) out.push('<span class="why-tag">related by meaning</span>');
  if(findState.q && findState.q.phrases.length){
    findState.q.phrases.forEach(ph=>{
      if(p._s.includes(ph)) out.push('<span class="why-tag t-unit">&ldquo;'+esc(ph)+'&rdquo;</span>');
    });
  }
  return out.slice(0,7).join('');
}

function renderFind(){
  const res = findState.res, strong = res._strong || res.filter(r=>r.tier==='strong'), weak = res._weak || res.filter(r=>r.tier!=='strong');
  if(res._error){
    $('#fOut').innerHTML = '<div class="empty"><b>Keyword search failed</b>'+esc(res._error)+'</div>';
    return;
  }
  if(!res.length){
    if(findState.filterOnly){
      $('#fOut').innerHTML = '<div class="empty"><b>No records matched those filters</b>Clear one condition on the right or pick a broader unit.</div>';
      return;
    }
    const interp = (res._interp||[]).length ? '<div class="hint read-as">Read as: '+(res._interp||[]).map(esc).join(' · ')+'</div>' : '';
    const plan = findState.q || {};
    const nothingSearchable = !(plan.concepts || []).length && !(plan.unitIds || []).length && !(plan.phrases || []).length;
    $('#fOut').innerHTML = nothingSearchable
      ? '<div class="empty"><b>Nothing to search for</b>All the words were ignored (too short, numbers only, or common words). Add a topic word.'+interp+'</div>'
      : '<div class="empty"><b>Nothing matched that</b>Every word was widened - plurals, related terms and one-letter misspellings - and still came back empty. Try one fewer condition on the right, or a broader word.'+interp+'</div>';
    return;
  }
  sortFind();
  const cond = [];
  if(findState.uf && !findState.uf.miss) cond.push(esc(findState.uf.label));
  if(findLab>=0) cond.push(LAB[findLab].name.toLowerCase()+(keepUnc?' and unclassified':' only'));
  if(findUg) cond.push(findUg==='sure'?'undergraduate mentor record':'saved personal experience');
  if(findStatus) cond.push(findStatus==='limited'?'inactive / emeritus':findStatus==='emeritus'?'professor emeritus':'inactive');
  if(gdFilter) cond.push(gdFilterLabel());
  if(findState.nf) cond.push('name given');
  const interp = (res._interp||[]).length ? '<div class="hint read-as">Read as: '+(res._interp||[]).map(esc).join(' · ')+'</div>' : '';
  const countLine = findState.filterOnly ? fmtN(strong.length)+' matches' : fmtN(strong.length)+' strong matches · '+fmtN(weak.length)+' weaker';
  const pending = findState.pendingRefined ? '<button id="fApplyRefine" type="button" class="pick" aria-controls="fOut">Apply refined results</button>' : '';
  const head = '<div class="res-head"><div class="eyebrow">'+countLine+'</div>'+
    (cond.length ? '<div class="hint">'+cond.join(' &nbsp;·&nbsp; ')+'</div>' : '')+interp+
    '<div class="sortsel">Sort<select id="fSort">'+[['match','Match'],['name','Name'],['money','Active NIH funding'],['pubs','Publications listed']]
      .map(([v,l])=>'<option value="'+v+'"'+(findState.sort===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div><span id="fSemStatus" class="hint" aria-live="polite">'+pending+'</span></div>';
  const renderTier = (arr, pageName, title, tierName) => {
    const pages=Math.max(1,Math.ceil(arr.length/FIND_PER)); findState[pageName]=Math.max(0,Math.min(findState[pageName]||0,pages-1));
    const from=findState[pageName]*FIND_PER, slice=arr.slice(from,from+FIND_PER);
    const rows=slice.map(r=>{ const pct=Math.max(1,Math.min(100,Math.round((r.rel||0)*100))); return rowHTML(PIS[r.id], '<b>'+pct+'</b>', whyTags(r)); }).join('');
    return '<div data-tier="'+tierName+'"><div class="rows">'+rows+'</div><div class="pager"><button data-page="'+pageName+'" data-d="-1"'+(findState[pageName]?'':' disabled')+'>← previous</button>'+
      '<button data-page="'+pageName+'" data-d="1"'+(findState[pageName]<pages-1?'':' disabled')+'>next →</button><span class="sp">'+title+' '+fmtN(from+1)+'-'+fmtN(from+slice.length)+' of '+fmtN(arr.length)+' · page '+(findState[pageName]+1)+' of '+fmtN(pages)+'</span></div></div>';
  };
  let body = strong.length ? renderTier(strong,'page','strong','strong') : '<div class="hint">No strong matches; weaker matches are shown because the topic appears only in passing.</div>';
  if(weak.length){
    const open = findState.weakOpen || !strong.length;
    body += '<button id="weakToggle" type="button" class="pick" aria-controls="fOut" aria-expanded="'+open+'">'+
      (open ? 'Hide the '+fmtN(weak.length)+' weaker matches' : 'Show '+fmtN(weak.length)+' weaker matches - the topic appears only in passing (e.g. one paper title)')+'</button>';
    if(open) body += renderTier(weak,'weakPage','weaker','weak');
  }
  $('#fOut').innerHTML = head + body;
  $('#fOut').querySelectorAll('button[data-page]').forEach(b=>b.onclick=()=>{ findState.interacted=true; findState[b.dataset.page]+=+b.dataset.d; renderFind(); v121ShowResults(true); });
  // renderFind rebuilds #fOut, so the toggle the reader used gets focus back
  const wt=$('#weakToggle'); if(wt) wt.onclick=()=>{ findState.interacted=true; findState.weakOpen=!findState.weakOpen; renderFind(); const again=$('#weakToggle'); if(again) again.focus(); };
  const ap=$('#fApplyRefine'); if(ap) ap.onclick=()=>{ findState.res=findState.pendingRefined; findState.pendingRefined=null; findState.page=0; findState.weakPage=0; findState.interacted=false; renderFind(); };
  const ss=$('#fSort'); if(ss) ss.onchange=()=>{ findState.interacted=true; findState.sort=ss.value; findState.page=0; findState.weakPage=0; renderFind(); };
}

/* ---------- suggested departments and centers ----------
   The reader's real question is usually "where would I even look". These are
   the units the matches actually sit in, ranked by how much of the answer each
   one holds, and every one of them is a door onto the map. */
const deptGroupOfRef = new Map();
function groupIndex(){
  if(deptGroupOfRef.size) return deptGroupOfRef;
  INSTS.forEach((_,ii)=>deptGroups(ii).forEach(g=>g.refs.forEach(r=>deptGroupOfRef.set(r, {ii, g}))));
  return deptGroupOfRef;
}
function branchesFrom(res, limit){
  groupIndex();
  /* Only the records that actually answered the question get a say. A long
     result list has a long weak tail by construction - one shared word is
     enough to be in it - and counting that tail just ranks the biggest
     departments first, whatever was asked. The head is defined by score
     relative to the best match, not by a fixed number of rows. */
  // the reader may have re-sorted the list by name or by funding; the head is
  // always the strongest matches, whatever order they are being read in
  const arr = ((res._strong&&res._strong.length)?res._strong:res).slice().sort((a,b)=>b.sc-a.sc);
  const max = arr.length ? arr[0].sc : 0;
  const floor = max * 0.36;
  let cap = 0;
  while(cap < arr.length && cap < 400 && arr[cap].sc >= floor) cap++;
  cap = Math.max(Math.min(arr.length, 25), cap);
  const agg = new Map();
  for(let i=0;i<cap;i++){
    const r = arr[i], p = PIS[r.id];
    const hit = new Set();
    (p.d||[]).forEach(di=>{
      const e = deptGroupOfRef.get(di); if(!e || hit.has(e.g)) return;
      hit.add(e.g);
      let a = agg.get(e.g);
      if(!a){ a = {g:e.g, ii:e.ii, n:0, w:0}; agg.set(e.g, a); }
      a.n++; a.w += r.sc;
    });
  }
  const out = [...agg.values()];
  out.forEach(a=>{ a.head = cap; });
  return out.sort((a,b)=> b.w-a.w || b.n-a.n).slice(0, limit||6);
}
function renderBranches(res, full){
  const host = $('#fBranches');
  if(!res || !res.length){ host.hidden = true; return; }
  const list = branchesFrom(res, 6);
  if(!list.length){ host.hidden = true; return; }
  findState.branches = list;
  host.hidden = false;
  const head = list[0] ? list[0].head : 0;
  host.innerHTML = '<div class="branches-head">Where these labs sit'+
      '<span>'+(full ? 'Counted over the '+fmtN(head)+' strongest matches. Pick one to open it on the map, or to browse it as a list'
                     : 'Suggested from what you have typed so far')+'</span></div>'+
    '<div class="branch-row">'+list.map((a,k)=>{
      const l = a.g.agg.l, tot = a.g.agg.n || 1;
      const bar = LAB_ORDER.filter(x=>l[x]).map(x=>
        '<i style="width:'+(l[x]/tot*100).toFixed(1)+'%;background:'+labVar(x)+'"></i>').join('');
      return '<button class="branch" data-b="'+k+'">'+
        '<span><span class="bn">'+esc(a.g.label)+'</span>'+
        '<span class="bi">'+esc(INSTS[a.ii].k)+' · '+fmtN(a.g.agg.n)+' in the unit</span></span>'+
        '<span class="bar-mini">'+bar+'</span>'+
        '<span class="bc">'+fmtN(a.n)+'</span></button>';
    }).join('')+'</div>';
}
$('#fBranches').addEventListener('click', e=>{
  const b = e.target.closest('.branch[data-b]'); if(!b) return;
  const a = findState.branches[+b.dataset.b];
  if(a) openJump(a);
});

/* the suggestions do not wait for the search to be run: they follow the typing */
let liveT = null;
function liveBranches(){
  clearTimeout(liveT);
  liveT = setTimeout(()=>{
    const raw = $('#fTopics').value.trim();
    /* nothing (tiles, counts) appears until Search is pressed */
    if(!findState.ran){ $('#fBranches').hidden = true; const rd1 = $('#fReady'); if(rd1) rd1.textContent = ''; return; }
    if(raw.length < 3){ if(!findState.ran) $('#fBranches').hidden = true; const rd0 = $('#fReady'); if(rd0) rd0.textContent = ''; return; }
    // typing must never be the thing that pays for the index: the suggestions
    // wait for the background build and come back on their own when it lands
    if(!IDX.built){
      const rd = $('#fReady');
      if(rd) rd.textContent = 'reading the records\u2026';
      indexReady = liveBranches;
      return;
    }
    const {allow} = findAllow();
    const fa = findAllow();
    if(fa.uf && fa.uf.miss){
      const rd = $('#fReady');
      if(rd) rd.textContent = 'no unit matched';
      $('#fBranches').hidden = true;
      return;
    }
    let res;
    try{
      res = searchAll(parseQuery(raw), allow);
    }catch(e){
      console.warn('V95 keyword preview failed', e);
      res = keywordErrorResults(parseQuery(raw), e);
    }
    if(!findState.ran) findState.res = res;      // so a branch click has something to read
    renderBranches(res._strong && res._strong.length ? res._strong : res, findState.ran);
    const rd = $('#fReady');
    if(rd) rd.textContent = res._error ? 'keyword search failed'
      : (!res.length ? 'nothing matches yet'
      : plural((res._strong||res).length,'lab')+' would match'+(findState.ran ? ' — run it to list them' : ''));
  }, 230);
}
$('#fTopics').addEventListener('input', liveBranches);
['#fSettings','#fNames'].forEach(id=>$(id).addEventListener('input', liveBranches));
$('#fTopics').addEventListener('keydown', e=>{
  if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); runFind(); }
});
$('#fRun').addEventListener('click', runFind);
$('#fClear').addEventListener('click', ()=>{
  ['#fTopics','#fSettings','#fNames'].forEach(id=>$(id).value='');
  findLab = -1; findUg = ''; findStatus = ''; keepUnc = true; $('#fKeepUnc').checked = true;
  if($('#fPhys')) $('#fPhys').checked = false;
  if($('#fInclU')) $('#fInclU').checked = false;
  $('#fLab').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed', String(+x.dataset.l===-1)));
  $('#fUg').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed', String((x.dataset.ug||'')==='')));
  document.querySelectorAll('#pickTopics .pick').forEach(b=>b.setAttribute('aria-pressed','false'));
  setGdFilter('');
  fLabNote(); fUgNote();
  findState = {ran:false, res:[], page:0, sort:'match', q:null, branches:[]};
  $('#fOut').innerHTML = ''; $('#fBranches').hidden = true; $('#fReady').textContent = '';
  $('#fTopics').focus();
});

/* A department's research character, as Claude classified it, and how the model
   did on the people in it whose records Claude read and labeled. Said plainly as
   context for reading its bar, never as a verdict on anyone in it: each
   investigator is placed from their own work, not from their department. */
const DEPT_WD = WD && WD.depts ? WD.depts : null;
function deptType(k){
  const u = DEPT_WD && DEPT_WD.units[k];
  return u && u[0] ? (DEPT_WD.types[u[0]] || u[0]) : '';
}
function deptCharacter(refs){
  if(!DEPT_WD || !refs.length) return '';
  const size = {}; let hand = 0, scored = 0, ok = 0;
  refs.forEach(k=>{
    const u = DEPT_WD.units[k]; if(!u) return;
    size[u[0]] = (size[u[0]]||0) + (DEPTS[k].c||1);
    hand += u[1]; scored += u[2]; ok += u[3];
  });
  const t = Object.keys(size).sort((a,b)=>size[b]-size[a])[0];
  if(!t) return '';
  return '<b>'+esc(DEPT_WD.types[t]||t)+'</b> unit, by its research character. '+
    (hand ? fmtN(hand)+' of its investigators were read and labeled'+
      (scored ? '; of the '+fmtN(scored)+' held out for testing, the model put '+fmtN(ok)+' on the right side.' : '.')
      : 'None of its investigators have been labeled yet.')+
    ' Each person here is placed from their own work in addition to their department.';
}

/* ---------- the department card ----------
   Named in the results, opened here, and from here the camera travels to it. */
let jumpAt = null;
function openJump(a){
  jumpAt = a;
  const g = a.g, l = g.agg.l, tot = g.agg.n || 1;
  $('#jumpName').textContent = g.label;
  $('#jumpSub').textContent = INSTS[a.ii].label;
  $('#jumpStats').innerHTML =
    '<div><b>'+fmtN(a.n)+'</b><span>matching your search</span></div>'+
    '<div><b>'+fmtN(g.agg.n)+'</b><span>investigators in the unit</span></div>';
  $('#jumpBar').innerHTML = LAB_ORDER.filter(x=>l[x]).map(x=>
    '<i style="width:'+(l[x]/tot*100).toFixed(1)+'%;background:'+labVar(x)+'"></i>').join('');
  $('#jumpKey').innerHTML = LAB_ORDER.filter(x=>l[x]).map(x=>
    '<span><em>'+LAB[x].name+'</em> '+fmtN(l[x])+'</span>').join('');
  $('#jumpChar').innerHTML = deptCharacter(g.refs||[]);
  $('#jump').classList.add('on'); $('#jump').setAttribute('aria-hidden','false');
  $('#scrim').classList.add('on');
  setTimeout(()=>$('#jumpMap').focus({preventScroll:true}), 60);
}
function closeJump(){
  $('#jump').classList.remove('on'); $('#jump').setAttribute('aria-hidden','true');
  if(!$('#sheet').classList.contains('on') && !$('#disc').classList.contains('on'))
    $('#scrim').classList.remove('on');
}
$('#jumpX').onclick = closeJump;
$('#jumpList').onclick = ()=>{
  if(!jumpAt) return;
  const refs = jumpAt.g.refs.slice();
  closeJump();
  openDirectory({depts:refs});
};
$('#jumpMap').onclick = ()=>{
  if(!jumpAt) return;
  const a = jumpAt;
  closeJump();
  flyToDept(a.ii, a.g.key);
};


//@endregion j32-L9032
//@region j32-L10998
/* the chrome that only exists where there is a roster behind it */
function gdRefreshChrome(){
  const codes = Object.keys(GD_PROGRAMS).filter(k=>GD_BY_PROGRAM[k]);
  const rail = $('#railGd');
  if(rail){
    rail.hidden = !GD || gradMode;
    if(GD) rail.innerHTML = '<b>'+fmtN(GD_COUNT)+'</b> are GDBBS graduate faculty, '+
      '<b>'+fmtN(GD_FULL)+'</b> of them full members.';
  }
  const seg = $('#fGd');
  if(seg){
    $('#fGdWrap').hidden = !GD;
    seg.innerHTML = !GD ? '' :
      '<button data-g="" aria-pressed="'+(gdFilter===''?'true':'false')+'">Any</button>'+
      '<button data-g="any" aria-pressed="'+(gdFilter==='any')+'" title="Graduate faculty in any GDBBS program">Takes grad students</button>';
  }
  const dg = $('#dGd');
  if(dg){
    $('#dGdWrap').hidden = !GD;
    dg.innerHTML = !GD ? '' : '<option value="">Any</option><option value="any">Takes grad students ('+fmtN(GD_COUNT)+')</option>';
    dg.value = gdFilter;
  }
  gdNote();
}
$('#fGd').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  setGdFilter(b.dataset.g);
  if(findState.ran) runFind(); else liveBranches();
});

function gdRepaint(){
  gdRefreshChrome();
  renderDirectory();
  if(findState.ran) renderFind();
}
gdRepaint();


/* v103 R5: Graduate view removed. Keep only the research-view count refresh that
   older physician/off-path code still needs when returning to the atlas. */
const unesc = s => String(s).replace(/&amp;/g,'&');
function v103ResearchCounts(){
  const ln = LABN;
  const n = TOTAL;
  const nd = DEPTS.length;
  const mn = totalMoney;
  const rc = $('#railCount');
  if(rc) rc.textContent = fmtN(n);
  const lg = $('#legend');
  if(lg) lg.innerHTML = LAB_ORDER.filter(l=>ln[l]>0).map(l=>
    '<div>'+glyph(l,13)+LAB[l].name+'<small>'+fmtN(ln[l])+'</small></div>').join('');
  const lh = $('#legendHead');
  if(lh && lh.firstChild && lh.firstChild.nodeType === 3) lh.firstChild.textContent = 'Lab setting';
  statusLegend(null);
  const mn2 = $('#mastNote');
  if(mn2) mn2.innerHTML = '<em>'+fmtN(TOTAL)+'</em> investigators &nbsp;·&nbsp; <em>'+fmtN(DEPTS.length)+
    '</em> departments &amp; centers &nbsp;·&nbsp; ' + (UNLABELLED
      ? '<em>'+fmtN(CLASSIFIED)+'</em> with a lab setting on file'
      : '<em>every</em> row carries a lab setting');
  if(typeof axisCopy === 'function') axisCopy();
  const lede = $('#atlasLede');
  if(lede) lede.innerHTML = 'Every investigator in the source data, grouped by school or institute. The bar runs along the wet/dry axis, from '+
    LAB_ORDER.filter(l=>l && LABN[l]>0).map(l=>'<b>'+LAB[l].name.toLowerCase()+'</b>').join(' through ')+
    (UNLABELLED ? ', with unclassified rows hatched' : '')+
    '. Open a unit to see its departments and centers; click any of them to browse those investigators.';
  STATS[0].v = n;  STATS[0].label = 'Investigators';
  STATS[1].v = nd; STATS[1].label = 'Departments &amp; centers';
  STATS[2].v = mn;
  document.querySelectorAll('.stat b[data-k]').forEach(b=>{
    const s = STATS[+b.dataset.k];
    if(!s) return;
    b.textContent = s.f(s.v);
    const sp = b.nextElementSibling;
    if(sp && sp.firstChild && sp.firstChild.nodeType === 3) sp.firstChild.textContent = unesc(s.label);
  });
}
v103ResearchCounts();


//@endregion j32-L10998
//@region j42-L18468
/* ==V103-FIND-JS-BEGIN== */
const TOPIC_POOL = ["cancer immunotherapy", "tumor microenvironment", "breast cancer", "prostate cancer", "lung cancer", "colorectal cancer", "pancreatic cancer", "ovarian cancer", "head and neck cancer", "liver cancer", "leukemia", "lymphoma", "multiple myeloma", "melanoma", "glioblastoma", "pediatric oncology", "cancer disparities", "cancer screening", "cancer survivorship", "radiation oncology", "CAR T cells", "immune checkpoint inhibitors", "tumor suppressor genes", "metastasis", "cancer genomics", "drug resistance", "targeted therapy", "precision oncology", "liquid biopsy", "HIV", "HIV prevention", "HIV cure research", "tuberculosis", "malaria", "COVID-19", "long COVID", "influenza", "vaccine immunology", "vaccine development", "antibody responses", "B cell biology", "T cell exhaustion", "innate immunity", "inflammation", "autoimmune disease", "lupus", "rheumatoid arthritis", "multiple sclerosis", "allergy and asthma", "transplant immunology", "microbiome", "gut microbiota", "antibiotic resistance", "sepsis", "hepatitis B and C", "sexually transmitted infections", "emerging infectious diseases", "global health", "neglected tropical diseases", "antimicrobial stewardship", "fungal infections", "virology", "bacterial pathogenesis", "Alzheimer's disease", "Parkinson's disease", "dementia", "stroke", "epilepsy", "traumatic brain injury", "neurodegeneration", "neuroimaging", "brain-computer interfaces", "deep brain stimulation", "neural circuits", "synaptic plasticity", "sleep", "pain", "spinal cord injury", "neuromuscular disease", "movement disorders", "autism", "ADHD", "neurodevelopment", "depression", "anxiety disorders", "PTSD", "schizophrenia", "bipolar disorder", "substance use disorders", "opioid use disorder", "addiction", "suicide prevention", "mental health services", "child psychiatry", "cognitive behavioral therapy", "heart failure", "atrial fibrillation", "coronary artery disease", "hypertension", "cardiac imaging", "congenital heart disease", "cardiomyopathy", "vascular biology", "atherosclerosis", "cardiac surgery", "cardiovascular risk", "peripheral artery disease", "aortic disease", "diabetes", "obesity", "metabolic syndrome", "endocrinology", "thyroid disease", "bone health", "nutrition", "lipid metabolism", "insulin resistance", "kidney disease", "dialysis", "kidney transplantation", "liver disease", "fatty liver", "inflammatory bowel disease", "gastroenterology", "pancreatitis", "asthma", "COPD", "cystic fibrosis", "pulmonary hypertension", "lung transplantation", "critical care", "sleep apnea", "respiratory infections", "pediatric critical care", "neonatal intensive care", "preterm birth", "maternal health", "pregnancy complications", "reproductive health", "infertility", "contraception", "women's health", "menopause", "endometriosis", "newborn screening", "childhood obesity", "child development", "pediatric infectious diseases", "adolescent health", "sickle cell disease", "hemophilia", "blood disorders", "stem cell transplantation", "gene therapy", "cell therapy", "regenerative medicine", "tissue engineering", "drug delivery", "medical devices", "biomedical engineering", "orthopaedic surgery", "sports medicine", "osteoarthritis", "spine surgery", "trauma surgery", "wound healing", "plastic surgery", "burn injury", "surgical outcomes", "anesthesiology", "perioperative medicine", "transplant surgery", "robotic surgery", "ophthalmology", "retinal disease", "glaucoma", "hearing loss", "voice and swallowing", "dermatology", "skin cancer", "dental and oral health", "vision research", "cell biology", "cell signaling", "membrane trafficking", "mitochondria", "autophagy", "cell division", "cytoskeleton", "protein folding", "protein structure", "cryo-EM", "X-ray crystallography", "structural biology", "chemical biology", "medicinal chemistry", "drug discovery", "natural products", "RNA biology", "gene regulation", "epigenetics", "chromatin", "transcription factors", "DNA repair", "genome stability", "CRISPR", "developmental biology", "stem cells", "aging", "senescence", "longevity", "model organisms", "zebrafish", "mouse models", "Drosophila", "C. elegans", "yeast genetics", "evolution", "population genetics", "human genetics", "rare diseases", "genetic counseling", "pharmacogenomics", "genomic medicine", "single-cell sequencing", "spatial transcriptomics", "proteomics", "metabolomics", "lipidomics", "bioinformatics", "computational biology", "systems biology", "machine learning", "artificial intelligence in medicine", "deep learning for imaging", "medical image analysis", "natural language processing", "electronic health records", "clinical informatics", "biostatistics", "causal inference", "statistical genetics", "epidemiology", "infectious disease modeling", "spatial epidemiology", "global burden of disease", "health disparities", "health equity", "social determinants of health", "racial disparities", "rural health", "immigrant health", "health policy", "health economics", "health services research", "implementation science", "quality improvement", "patient safety", "primary care", "emergency medicine", "hospital medicine", "palliative care", "end-of-life care", "geriatrics", "falls prevention", "nursing research", "caregiving", "community health", "telehealth", "digital health", "mobile health", "behavioral interventions", "health behavior", "tobacco control", "physical activity", "diet and nutrition", "food insecurity", "environmental health", "air pollution", "climate and health", "toxicology", "occupational health", "exposome", "water and sanitation", "injury prevention", "violence prevention", "firearm injury", "disaster preparedness", "medical education", "physician workforce", "health communication", "patient-reported outcomes", "clinical trials", "comparative effectiveness", "pharmacoepidemiology", "pharmacology", "toxicity and drug safety", "anesthetic mechanisms", "imaging probes", "PET imaging", "MRI", "ultrasound", "radiology", "nuclear medicine", "interventional radiology", "pathology", "molecular diagnostics", "laboratory medicine", "biomarkers", "point-of-care diagnostics", "proteins in disease", "lysosomal storage diseases", "mitochondrial disease", "neuroendocrine tumors", "sarcoma", "pediatric cancer", "bone marrow failure", "immunodeficiency", "primary immune disorders", "mast cells", "eosinophils", "neutrophils", "macrophages", "dendritic cells", "natural killer cells", "cytokines", "complement system", "chemokines", "host-pathogen interactions", "nonhuman primate models", "SIV", "Ebola", "Zika", "dengue", "RSV", "norovirus", "Clostridioides difficile", "staph infections", "urinary tract infection", "cardiometabolic health", "cerebrovascular disease", "neuro-oncology", "neuro-ophthalmology", "motor control", "brain development", "memory and cognition", "decision making", "reward circuitry", "fear and stress", "social behavior", "primate behavior", "neuroethology", "psychophysics", "language and speech", "developmental disabilities", "intellectual disability", "Down syndrome", "fragile X", "Rett syndrome", "cerebral palsy", "rehabilitation", "prosthetics", "biomechanics", "gait and balance", "exercise physiology", "muscle biology", "fibrosis", "cardiac regeneration", "lymphatic system", "endothelial cells", "angiogenesis", "oxidative stress", "hypoxia", "iron metabolism", "calcium signaling", "ion channels", "GPCR signaling", "kinases", "phosphatases", "ubiquitin and proteasome", "lipid signaling", "extracellular matrix", "cell migration", "cell adhesion", "mechanobiology", "organoids", "microfluidics", "optogenetics", "live-cell imaging", "super-resolution microscopy", "electron microscopy", "mass spectrometry", "NMR spectroscopy", "synthetic biology", "metabolic engineering", "nanoparticles", "vaccines for cancer", "oncolytic viruses", "proton therapy", "tumor immunology", "cancer epigenetics", "hematologic malignancies", "bone and soft tissue tumors", "thyroid cancer", "kidney cancer", "bladder cancer", "cervical cancer", "gastric cancer", "esophageal cancer", "brain tumors"];
﻿(function(){
  const root = document.getElementById('v-find');
  if(!root || root.dataset.fxReady === 'true'){
    return;
  }
  root.dataset.fxReady = 'true';
  const q = s => root.querySelector(s);
  const byId = id => document.getElementById(id);
  const make = (tag, cls) => {
    const el = document.createElement(tag);
    if(cls) el.className = cls;
    return el;
  };
  const setText = (el, text) => {
    if(el) el.textContent = text;
  };
  const fireInput = el => {
    if(!el) return;
    el.dispatchEvent(new Event('input', {bubbles:true}));
    el.dispatchEvent(new Event('change', {bubbles:true}));
  };
  const clickIf = el => {
    if(el) el.click();
  };
  const ensureInputValue = (el, val) => {
    if(!el) return;
    el.value = val;
    fireInput(el);
  };
  const EXAMPLE_QUERIES = [
    'hands-on bench work in vaccine immunology',
    'maternal health and implementation science'
  ];
  const PLACEHOLDER_QUERIES = [
    'single-cell sequencing of tumor immune escape',
    'hands-on bench work in vaccine immunology',
    'maternal health disparities and implementation science',
    'protein structure by cryo-EM'
  ];

  function move(el, host){
    if(el && host && el.parentNode !== host){
      host.appendChild(el);
    }
  }
  function parentOf(id){
    const el = byId(id);
    return el ? el.closest('.f') || el : null;
  }
  let activePopover = null;
  let lastRunWasPhys = false;
  let lastResearchOrder = null;
  const intentUnitAttr = 'v103Intent';
  function pillButton(id, label, panelId){
    const btn = make('button', 'fx-pill');
    btn.type = 'button';
    btn.id = id;
    btn.dataset.fxLabel = label;
    btn.dataset.fxBase = label;
    btn.setAttribute('aria-expanded', 'false');
    if(panelId){
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-controls', panelId);
    }
    const text = make('span', 'fx-pill-text');
    text.textContent = label + (panelId ? ' ▾' : '');
    btn.appendChild(text);
    return btn;
  }
  function popover(id, label){
    const panel = make('div', 'fx-popover');
    panel.id = id;
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', label);
    panel.addEventListener('keydown', e => {
      if(e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closePopover(true);
    });
    return panel;
  }
  // Escape closes the open filter panel wherever the cursor is (on its pill, in the panel, or elsewhere in Find)
  document.addEventListener('keydown', e => {
    if(e.key !== 'Escape' || !activePopover) return;
    e.preventDefault();
    closePopover(true);
  });
  function closePopover(returnFocus){
    const panel = activePopover ? byId(activePopover) : null;
    const btn = panel ? byId(panel.dataset.fxOwner || '') : null;
    if(panel) panel.hidden = true;
    if(btn) btn.setAttribute('aria-expanded', 'false');
    activePopover = null;
    if(returnFocus && btn) btn.focus();
  }
  function openPopover(id){
    const panel = byId(id);
    const btn = panel ? byId(panel.dataset.fxOwner || '') : null;
    if(!panel || !btn) return;
    if(activePopover === id){
      closePopover(false);
      return;
    }
    closePopover(false);
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    activePopover = id;
    const host = panel.parentNode;
    if(host && window.matchMedia && !window.matchMedia('(max-width:640px)').matches){
      const b = btn.getBoundingClientRect();
      const h = host.getBoundingClientRect();
      const width = Math.min(340, Math.max(260, h.width));
      const left = Math.max(0, Math.min(b.left - h.left, h.width - width));
      panel.style.left = left + 'px';
    } else {
      panel.style.left = '';
    }
    if(id === 'fxDeptPanel') renderUnitPicker(false);
  }
  function hookPopoverButton(btn, panel){
    if(!btn || !panel) return;
    panel.dataset.fxOwner = btn.id;
    btn.addEventListener('click', e => {
      if(e.target.closest('[data-fx-clear-pill]')) return;
      openPopover(panel.id);
    });
  }
  function clearPillButton(label, fn){
    const clear = make('button', 'fx-pill-clear');
    clear.type = 'button';
    clear.dataset.fxClearPill = label;
    clear.textContent = '×';
    clear.setAttribute('aria-label', 'Clear ' + label);
    clear.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      fn();
      runIfRan();
      updateChrome();
      const owner = byId(label);
      if(owner && owner.focus) owner.focus();
    });
    return clear;
  }
  function closePanelAfterChoice(el){
    const panel = el ? el.closest('.fx-popover') : null;
    if(panel && panel.id !== 'fxMorePanel'){
      closePopover(false);
    }
  }
  function researchOrderKey(){
    return [
      byId('fTopics') ? byId('fTopics').value.trim() : '',
      typeof findLab !== 'undefined' ? findLab : '',
      typeof findUg !== 'undefined' ? findUg : '',
      typeof gdFilter !== 'undefined' ? gdFilter : '',
      typeof findStatus !== 'undefined' ? findStatus : '',
      byId('fSort') ? byId('fSort').value : (findState && findState.sort ? findState.sort : ''),
      byId('fSettings') ? byId('fSettings').value.trim() : '',
      byId('fNames') ? byId('fNames').value.trim() : '',
      byId('fKeepUnc') ? String(byId('fKeepUnc').checked) : '',
      byId('fPhys') ? String(byId('fPhys').checked) : '',
      byId('fInclU') ? String(byId('fInclU').checked) : ''
    ].join('\u001f');
  }
  function restoreResearchOrder(key){
    if(!lastResearchOrder || lastResearchOrder.key !== key || !findState || !Array.isArray(findState.res)) return false;
    const pos = new Map(lastResearchOrder.ids.map((id, i) => [String(id), i]));
    if(findState.res.length !== lastResearchOrder.ids.length) return false;
    if(!findState.res.every(r => pos.has(String(r.id)))) return false;
    findState.res.sort((a, b) => pos.get(String(a.id)) - pos.get(String(b.id)));
    renderFind();
    return true;
  }
  function unitCurrent(){
    return byId('fSettings') ? byId('fSettings').value.trim() : '';
  }
  function unitRows(){
    const rows = [{value:'', label:'Any department or center', code:'Any', ii:-1, group:'', any:true}];
    if(typeof INSTS === 'undefined') return rows;
    if(typeof dirUnitOptions === 'function'){
      dirUnitOptions().forEach(block => {
        const inst = INSTS[block.ii] || {};
        rows.push({
          value:(inst.k || inst.label || '') + ' — ' + (inst.label || inst.k || ''),
          label:inst.label || inst.k || '',
          code:inst.k || 'School',
          ii:block.ii,
          group:inst.label || ''
        });
        block.items.forEach(it => rows.push({
          value:it.label,
          label:it.label,
          code:inst.k || 'Dept',
          ii:block.ii,
          group:inst.label || ''
        }));
      });
    }
    return rows;
  }
  function unitMatches(row, q){
    if(!q) return true;
    return (row.label + ' ' + row.value + ' ' + row.code + ' ' + row.group).toLowerCase().includes(q);
  }
  function unitButton(row, selected){
    const b = make('button', 'fx-unit-row');
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(selected));
    b.dataset.value = row.value;
    b.dataset.group = row.group || '';
    const code = make('span', 'fx-unit-code');
    code.textContent = row.code;
    code.setAttribute('aria-hidden', 'true');
    const name = make('span', 'fx-unit-name');
    name.textContent = row.label;
    b.append(code, name);
    b.addEventListener('click', () => {
      if(byId('fSettings')) byId('fSettings').dataset[intentUnitAttr] = '';
      ensureInputValue(byId('fSettings'), row.value);
      renderUnitPicker(false);
      closePanelAfterChoice(b);
      runIfRan();
      updateChrome();
    });
    return b;
  }
  function renderUnitPicker(scrollSelected){
    const panel = byId('fxDeptPanel') || byId('fxAdvancedPanel');
    const list = byId('fxUnitList') || (panel && panel.querySelector('#fxUnitList'));
    if(!list) return;
    const qEl = byId('fxUnitQ') || (panel && panel.querySelector('#fxUnitQ'));
    const q = qEl ? qEl.value.trim().toLowerCase() : '';
    const current = unitCurrent();
    const rows = unitRows().filter(row => row.any || unitMatches(row, q));
    list.textContent = '';
    let lastGroup = null;
    let selectedEl = null;
    rows.forEach(row => {
      if(!row.any && row.group !== lastGroup){
        lastGroup = row.group;
        const h = make('div', 'dunit-h');
        h.textContent = row.group;
        list.appendChild(h);
      }
      const selected = row.value === current || (!row.value && !current);
      const b = unitButton(row, selected);
      if(selected) selectedEl = b;
      list.appendChild(b);
    });
    if(rows.length === 1 && q){
      const empty = make('div', 'fx-unit-empty');
      empty.textContent = 'No department or center by that name.';
      list.appendChild(empty);
    }
    if(scrollSelected && selectedEl) selectedEl.scrollIntoView({block:'nearest'});
  }
  function unitMissLabel(){
    const current = unitCurrent();
    if(!current || typeof unitFilter !== 'function') return '';
    const uf = unitFilter(current);
    return uf && uf.miss ? (uf.label || current) : '';
  }
  function updateUnitStatus(){
    const miss = unitMissLabel();
    const ready = byId('fReady');
    if(ready && miss){
      ready.textContent = 'no department matches "' + miss + '"';
    }
    root.dataset.fxUnitMiss = String(!!miss);
  }
  function buildUnitPicker(panel){
    const input = (panel && panel.querySelector('#fSettings')) || byId('fSettings');
    if(!panel || !input || byId('fxUnitList')) return;
    input.removeAttribute('list');
    const source = input.closest('.f');
    if(source) source.classList.add('fx-unit-source');
    const wrap = make('div', 'fx-unit-picker');
    const label = make('label', '');
    label.setAttribute('for', 'fxUnitQ');
    label.textContent = 'Filter departments or centers';
    const qInput = make('input', '');
    qInput.id = 'fxUnitQ';
    qInput.type = 'search';
    qInput.autocomplete = 'off';
    qInput.placeholder = 'Filter departments or centers';
    qInput.setAttribute('aria-label', 'Filter departments or centers');
    const list = make('div', '');
    list.id = 'fxUnitList';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Department or center');
    label.appendChild(qInput);
    wrap.append(label, list);
    panel.insertBefore(wrap, panel.firstChild);
    qInput.addEventListener('input', () => renderUnitPicker(false));
    panel.addEventListener('keydown', e => {
      if(e.key === 'Escape'){
        e.preventDefault();
        e.stopPropagation();
        closePopover(true);
        return;
      }
      if(e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
      const opts = [...panel.querySelectorAll('.fx-unit-row')];
      const i = opts.indexOf(document.activeElement);
      if(e.key === 'Enter' && i >= 0){
        e.preventDefault();
        opts[i].click();
        return;
      }
      if(e.key === 'ArrowDown'){
        e.preventDefault();
        (opts[Math.min(opts.length - 1, i + 1)] || opts[0] || qInput).focus();
      }
      if(e.key === 'ArrowUp'){
        e.preventDefault();
        (i <= 0 ? qInput : opts[i - 1]).focus();
      }
    });
    input.addEventListener('input', () => renderUnitPicker(false));
    input.addEventListener('change', () => renderUnitPicker(false));
    renderUnitPicker(false);
  }

  function buildChrome(){
    const h = root.querySelector('h2');
    setText(h, 'Find research that fits you.');
    setText(byId('findLede'), "Describe the work you want to do. We match it against every Emory investigator's research.");
    const topics = byId('fTopics');
    const run = byId('fRun');
    const clear = byId('fClear');
    if(topics){
      topics.rows = 1;
      topics.setAttribute('aria-label', 'Describe the research you want to do');
      topics.setAttribute('placeholder', 'Describe a research interest or clinical problem');
    }
    const keepUnc = byId('fKeepUnc');
    if(keepUnc) keepUnc.setAttribute('aria-label', 'Include unclassified lab-setting predictions');
    setText(run, 'Search');
    setText(clear, 'Reset');
    const hint = q('.fld-hint');
    if(hint) hint.remove();
    const pickLabel = q('.pick-label');
    setText(pickLabel, 'Explore an example');

    const finder = q('.finder');
    if(!finder || byId('fxChips')) return;
    const searchbox = make('div', 'fx-searchbox');
    const fieldWrap = make('div', 'fx-field-wrap');
    const rotate = make('span', 'fx-rotating-placeholder');
    rotate.id = 'fxRotatingPlaceholder';
    rotate.setAttribute('aria-hidden', 'true');
    const suggestions = make('div', 'fx-suggestions');
    suggestions.id = 'fxSuggestions';
    suggestions.setAttribute('role', 'listbox');
    suggestions.setAttribute('aria-label', 'Example searches');
    suggestions.hidden = true;
    EXAMPLE_QUERIES.concat(PLACEHOLDER_QUERIES.filter(x => !EXAMPLE_QUERIES.includes(x))).slice(0, 3).forEach((term, i) => {
      const opt = make('button', 'fx-suggestion');
      opt.type = 'button';
      opt.id = 'fxSuggestion' + i;
      opt.setAttribute('role', 'option');
      opt.dataset.query = term;
      opt.textContent = term;
      opt.addEventListener('click', () => chooseSuggestion(term));
      suggestions.appendChild(opt);
    });
    const textClear = make('button', 'fx-text-clear');
    textClear.type = 'button';
    textClear.textContent = '\u00d7';
    textClear.setAttribute('aria-label', 'Clear search text');
    textClear.addEventListener('click', () => {
      ensureInputValue(topics, '');
      updateChrome();
      topics.focus();
    });
    move(topics, fieldWrap);
    fieldWrap.append(rotate, suggestions);
    searchbox.appendChild(fieldWrap);
    move(textClear, searchbox);
    move(run, searchbox);
    finder.insertBefore(searchbox, finder.firstChild);

    const examples = make('div', 'fx-examples');
    if(pickLabel) examples.appendChild(pickLabel);
    const pick = byId('pickTopics');
    if(pick){
      pick.textContent = '';
      EXAMPLE_QUERIES.forEach((term, i) => {
        const b = make('button', 'pick');
        b.type = 'button';
        b.dataset.t = term;
        b.setAttribute('aria-pressed', 'false');
        b.style.animationDelay = (i * 26) + 'ms';
        b.textContent = term;
        pick.appendChild(b);
      });
      examples.appendChild(pick);
    }
    finder.appendChild(examples);

    const filterbar = make('div', 'fx-pillbar');
    filterbar.setAttribute('aria-label', 'Find filters');
    const deptBtn = pillButton('fxDeptButton', 'Department / center', 'fxDeptPanel');
    const labBtn = pillButton('fxLabButton', 'Lab setting', 'fxLabPanel');
    const expBtn = pillButton('fxExpButton', 'Experience', 'fxExpPanel');
    const physBtn = pillButton('fxPhysButton', 'Clinical view', '');
    physBtn.setAttribute('aria-pressed', 'false');
    const specBtn = pillButton('fxSpecButton', 'Specialty', 'fxSpecPanel');
    const inclBtn = pillButton('fxInclButton', 'Include unconfirmed', '');
    inclBtn.setAttribute('aria-pressed', 'false');
    const moreBtn = pillButton('fxMoreButton', 'More', 'fxMorePanel');
    filterbar.append(deptBtn, labBtn, expBtn, physBtn, specBtn, inclBtn, moreBtn);
    filterbar.querySelectorAll('.fx-pill:not(#fxPhysButton):not(#fxInclButton)').forEach(btn => {
      const slot = make('span', 'fx-pill-slot');
      btn.replaceWith(slot);
      slot.appendChild(btn);
    });
    if(parentOf('fPhys')) parentOf('fPhys').classList.add('fx-native-toggle');
    if(byId('fPhysFilters')) byId('fPhysFilters').classList.add('fx-native-toggle');
    finder.appendChild(filterbar);

    const popovers = make('div', 'fx-popovers');
    const deptPanel = popover('fxDeptPanel', 'Department or center filter');
    const labPanel = popover('fxLabPanel', 'Lab setting filter');
    const expPanel = popover('fxExpPanel', 'Experience filter');
    const specPanel = popover('fxSpecPanel', 'Specialty filter');
    const morePanel = popover('fxMorePanel', 'More filters');
    move(parentOf('fSettings'), deptPanel);
    buildUnitPicker(deptPanel);
    move(parentOf('fLab'), labPanel);
    move(parentOf('fUg'), expPanel);
    move(parentOf('fNames'), morePanel);
    move(byId('fKeepWrap'), morePanel);
    move(parentOf('fGd'), morePanel);
    if(parentOf('fUg')) parentOf('fUg').hidden = false;
    if(byId('fGdWrap')) byId('fGdWrap').hidden = false;
    if(byId('fSpec')) move(parentOf('fSpec'), specPanel);
    popovers.append(deptPanel, labPanel, expPanel, specPanel, morePanel);
    finder.appendChild(popovers);
    hookPopoverButton(deptBtn, deptPanel);
    hookPopoverButton(labBtn, labPanel);
    hookPopoverButton(expBtn, expPanel);
    hookPopoverButton(specBtn, specPanel);
    hookPopoverButton(moreBtn, morePanel);
    physBtn.addEventListener('click', () => {
      clickIf(byId('fPhys'));
      runIfRan();
      updateChrome();
    });
    inclBtn.addEventListener('click', () => {
      clickIf(byId('fInclU'));
      runIfRan();
      updateChrome();
    });
    document.addEventListener('pointerdown', e => {
      if(!activePopover) return;
      const panel = byId(activePopover);
      const btn = panel ? byId(panel.dataset.fxOwner || '') : null;
      if((panel && panel.contains(e.target)) || (btn && btn.contains(e.target))) return;
      closePopover(false);
    });
    const go = q('.finder-go');
    if(go){
      move(byId('fReady'), go);
      finder.appendChild(go);
    }
    const resultTools = make('div', 'fx-result-tools');
    const chips = make('div', '');
    chips.id = 'fxChips';
    chips.setAttribute('aria-label', 'Active filters');
    const clearFilters = make('button', '');
    clearFilters.id = 'fxClearFilters';
    clearFilters.type = 'button';
    clearFilters.textContent = 'Clear all filters';
    clearFilters.addEventListener('click', clearAllFilters);
    resultTools.appendChild(chips);
    filterbar.appendChild(clearFilters);
    root.insertBefore(resultTools, byId('fBranches'));

    topics.addEventListener('focus', () => {
      updateRotatingPlaceholder();
      showSuggestionsIfEmpty();
    });
    topics.addEventListener('blur', () => {
      setTimeout(() => {
        const box = byId('fxSuggestions');
        if(!box || !box.contains(document.activeElement)) hideSuggestions();
        updateRotatingPlaceholder();
      }, 120);
    });
    topics.addEventListener('keydown', e => {
      const box = byId('fxSuggestions');
      if(e.key === 'Escape' && box && !box.hidden){
        e.preventDefault();
        e.stopPropagation();
        hideSuggestions();
        topics.focus();
        return;
      }
      if(e.key === 'ArrowDown' && box && !box.hidden){
        const first = box.querySelector('.fx-suggestion');
        if(first){
          e.preventDefault();
          first.focus();
        }
      }
    });
    suggestions.addEventListener('keydown', e => {
      const opts = [...suggestions.querySelectorAll('.fx-suggestion')];
      const i = opts.indexOf(document.activeElement);
      if(e.key === 'Escape'){
        e.preventDefault();
        e.stopPropagation();
        hideSuggestions();
        topics.focus();
      } else if(e.key === 'ArrowDown'){
        e.preventDefault();
        (opts[Math.min(opts.length - 1, i + 1)] || opts[0]).focus();
      } else if(e.key === 'ArrowUp'){
        e.preventDefault();
        if(i <= 0) topics.focus();
        else opts[i - 1].focus();
      } else if(e.key === 'Enter' && i >= 0){
        e.preventDefault();
        opts[i].click();
      }
    });
    document.addEventListener('visibilitychange', updateRotatingPlaceholder);
    startPlaceholderRotation();
  }

  function chooseSuggestion(term){
    const topics = byId('fTopics');
    ensureInputValue(topics, term);
    hideSuggestions();
    liveBranches();
    updateChrome();
    if(topics) topics.focus();
  }
  function hideSuggestions(){
    const box = byId('fxSuggestions');
    if(box) box.hidden = true;
    root.dataset.fxSuggest = 'closed';
  }
  function showSuggestionsIfEmpty(){
    const topics = byId('fTopics');
    const box = byId('fxSuggestions');
    if(!topics || !box) return;
    box.hidden = true;               // v115: no example-search dropdown under the box
    root.dataset.fxSuggest = 'closed';
  }
  function reducedMotion(){
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function placeholderPaused(){
    const topics = byId('fTopics');
    return !topics || !!topics.value.trim() || document.activeElement === topics || document.hidden || reducedMotion();
  }
  function updateRotatingPlaceholder(){
    const overlay = byId('fxRotatingPlaceholder');
    if(!overlay) return;
    overlay.dataset.fxVisible = 'false'; // the bar's own placeholder stays still; the example chips rotate instead
  }
  function startPlaceholderRotation(){
    // The search bar keeps one steady placeholder. "Explore an example" is a slow, endless belt of research
    // topics (about 1000, mined from the atlas's own titles, shuffled per visit) drifting left to right.
    const overlay = byId('fxRotatingPlaceholder');
    const host = byId('pickTopics');
    if(overlay) overlay.dataset.fxVisible = 'false';
    if(!host || typeof TOPIC_POOL === 'undefined' || !TOPIC_POOL.length) return;
    const pool = TOPIC_POOL.slice();
    for(let k = pool.length - 1; k > 0; k--){ const j = Math.floor(Math.random()*(k + 1)); const tmp = pool[k]; pool[k] = pool[j]; pool[j] = tmp; }
    let ptr = 0;
    const nextTerm = () => pool[ptr++ % pool.length];
    const mk = term => {
      const b = make('button', 'pick');
      b.type = 'button';
      b.dataset.t = term;
      b.setAttribute('aria-pressed', 'false');
      b.textContent = term;
      return b;
    };
    host.textContent = '';
    host.classList.add('fx-belt');
    const track = make('div', 'fx-track');
    host.appendChild(track);
    const GAP = 8;
    let off = 0, hold = false, last = 0, raf = 0, on = false;
    const fill = () => {
      const need = host.clientWidth * 1.4 + 200;
      for(let n = 0; n < 60 && track.scrollWidth < need; n++) track.appendChild(mk(nextTerm()));
    };
    const place = () => { track.style.transform = 'translate3d(' + off.toFixed(2) + 'px,0,0)'; };
    const tick = now => {
      raf = 0;
      if(!on) return;
      const dt = Math.min(64, now - (last || now)); last = now;
      const hidden = document.hidden || !host.offsetParent || root.dataset.fx === 'results';
      if(!hold && !hidden){
        off += dt*.026;
        while(off > 0){
          const c = mk(nextTerm());
          track.insertBefore(c, track.firstChild);
          off -= c.offsetWidth + GAP;
        }
        const lim = host.clientWidth + 120;
        while(track.lastChild && track.children.length > 4 && track.lastChild.offsetLeft + off > lim) track.removeChild(track.lastChild);
        while(track.scrollWidth + off < host.clientWidth + 160) track.appendChild(mk(nextTerm()));
        place();
      }
      raf = requestAnimationFrame(tick);
    };
    // after a topic is picked, the cursor goes back to the search box, so Enter runs the search
    // (a focused chip would otherwise treat Enter as a second click and take the topic back out)
    host.addEventListener('click', e => { if(e.target.closest('.pick')){ const t = byId('fTopics'); if(t) t.focus(); } });
    fill();
    if(reducedMotion()) return;
    off = -Math.max(0, track.scrollWidth - host.clientWidth*1.2);
    place();
    host.addEventListener('pointerenter', () => { hold = true; });
    host.addEventListener('pointerleave', () => { hold = false; });
    host.addEventListener('focusin', () => { hold = true; });
    host.addEventListener('focusout', () => { hold = false; });
    const go = vis => { on = vis; if(on && !raf){ last = 0; raf = requestAnimationFrame(tick); } };
    if('IntersectionObserver' in window) new IntersectionObserver(es => go(es[0].isIntersecting)).observe(host);
    else go(true);
  }
  function shortValue(text){
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > 18 ? s.slice(0, 17).trimEnd() + '…' : s;
  }
  function selectedButtonText(sel){
    const btn = root.querySelector(sel);
    return btn ? btn.textContent.replace(/\s+\d[\d,]*\s*$/, '').trim() : '';
  }
  function labValue(){
    if(typeof findLab === 'undefined' || findLab < 0 || typeof LAB === 'undefined') return '';
    return LAB[findLab] ? LAB[findLab].name : 'Selected';
  }
  function ugValue(){
    if(typeof findUg === 'undefined' || !findUg) return '';
    return selectedButtonText('#fUg button[aria-pressed="true"]') || findUg;
  }
  function moreValue(){
    let n = 0;
    if((byId('fNames') && byId('fNames').value.trim())) n++;
    if(typeof gdFilter !== 'undefined' && gdFilter) n++;
    if(byId('fKeepUnc') && !byId('fKeepUnc').checked) n++;
    return n ? String(n) : '';
  }
  function specValue(){
    const spec = byId('fSpec');
    if(!spec || !spec.value) return '';
    return spec.selectedOptions && spec.selectedOptions[0] ? spec.selectedOptions[0].textContent.trim() : spec.value;
  }
  function clearPillSlot(btn){
    if(!btn) return;
    const old = btn.parentNode ? btn.parentNode.querySelector('.fx-pill-clear[data-fx-for="' + btn.id + '"]') : null;
    if(old) old.remove();
  }
  function setPill(btn, value, clearFn, options){
    if(!btn) return;
    const text = btn.querySelector('.fx-pill-text') || btn;
    const hasPanel = !!btn.getAttribute('aria-controls');
    const active = !!value || (options && options.active);
    const label = btn.dataset.fxBase || btn.dataset.fxLabel || btn.textContent.trim();
    btn.dataset.fxActive = String(active);
    if(btn.hasAttribute('aria-pressed')) btn.setAttribute('aria-pressed', String(active));
    const isToggle = !!options && 'active' in options && !hasPanel;
    text.textContent = isToggle ? (active ? '✓ ' : '') + label
      : active && value ? label + ': ' + shortValue(value) + (hasPanel ? ' ▾' : '') : label + (hasPanel ? ' ▾' : '');
    clearPillSlot(btn);
    if(active && clearFn && !isToggle){
      const clear = clearPillButton(label, clearFn);
      clear.dataset.fxFor = btn.id;
      btn.insertAdjacentElement('afterend', clear);
    }
  }
  function syncGradToggle(){
    const wrap = byId('fGdWrap');
    const old = byId('fGd');
    if(!wrap || !old) return;
    wrap.hidden = false;
    old.hidden = true;
    let toggle = byId('fxGradToggle');
    if(!toggle){
      toggle = make('button', 'fx-grad-toggle');
      toggle.type = 'button';
      toggle.id = 'fxGradToggle';
      toggle.textContent = 'Takes grad students';
      toggle.addEventListener('click', () => {
        const next = !(typeof gdFilter !== 'undefined' && gdFilter);
        const target = root.querySelector('#fGd button[data-g="' + (next ? 'any' : '') + '"]');
        if(target) target.click();
        else if(typeof setGdFilter === 'function') setGdFilter(next ? 'any' : '');
        runIfRan();
        updateChrome();
      });
      old.insertAdjacentElement('afterend', toggle);
    }
    toggle.setAttribute('aria-pressed', String(!!(typeof gdFilter !== 'undefined' && gdFilter)));
  }
  function updateButtons(){
    const physOn = !!(byId('fPhys') && byId('fPhys').checked);
    const inclOn = !!(byId('fInclU') && byId('fInclU').checked);
    syncGradToggle();
    setPill(byId('fxDeptButton'), unitCurrent(), () => {
      if(byId('fSettings')) byId('fSettings').dataset[intentUnitAttr] = '';
      ensureInputValue(byId('fSettings'), '');
    });
    setPill(byId('fxLabButton'), labValue(), () => clickIf(root.querySelector('#fLab button[data-l="-1"]')));
    setPill(byId('fxExpButton'), ugValue(), () => {
      if(typeof findUg !== 'undefined') findUg = '';
      root.querySelectorAll('#fUg button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.ug || '') === '')));
    });
    setPill(byId('fxPhysButton'), '', () => clickIf(byId('fPhys')), {active:physOn});
    setPill(byId('fxSpecButton'), specValue(), () => {
      const spec = byId('fSpec');
      if(spec){
        spec.value = '';
        fireInput(spec);
      }
    });
    setPill(byId('fxInclButton'), '', () => clickIf(byId('fInclU')), {active:inclOn});
    setPill(byId('fxMoreButton'), moreValue(), () => {
      ensureInputValue(byId('fNames'), '');
      if(byId('fKeepUnc') && !byId('fKeepUnc').checked) clickIf(byId('fKeepUnc'));
      if(typeof setGdFilter === 'function') setGdFilter('');
    });
    const specBtn = byId('fxSpecButton');
    if(specBtn) specBtn.hidden = !physOn || !byId('fSpec');
    const inclBtn = byId('fxInclButton');
    if(inclBtn) inclBtn.hidden = !physOn;
  }
  function syncTextarea(){
    const topics = byId('fTopics');
    const clear = root.querySelector('.fx-text-clear');
    if(!topics) return;
    topics.style.height = 'auto';
    const next = Math.min(132, Math.max(36, topics.scrollHeight));
    topics.style.height = next + 'px';
    if(clear) clear.dataset.fxShow = String(!!topics.value);
    updateRotatingPlaceholder();
    if(topics.value.trim()) hideSuggestions();
    else if(document.activeElement === topics) showSuggestionsIfEmpty();
  }
  function chip(host, type, label, remove){
    const c = make('span', '');
    c.dataset.fxChip = type;
    c.append(document.createTextNode(label));
    const b = make('button', '');
    b.type = 'button';
    b.textContent = '\u00d7';
    b.setAttribute('aria-label', 'Remove ' + label + ' filter');
    b.addEventListener('click', e => {
      e.preventDefault();
      remove();
      setTimeout(() => {
        const next = host.querySelector('[data-fx-chip] button') || byId('fxClearFilters') || byId('fTopics');
        if(next && next.focus) next.focus();
      }, 0);
    });
    c.appendChild(b);
    host.appendChild(c);
  }
  function activeFilterCount(){
    let n = 0;
    if(typeof findLab !== 'undefined' && findLab >= 0) n++;
    if(byId('fPhys') && byId('fPhys').checked) n++;
    if(byId('fInclU') && byId('fInclU').checked) n++;
    if(byId('fSpec') && byId('fSpec').value) n++;
    if(byId('fKeepUnc') && !byId('fKeepUnc').checked) n++;
    if((byId('fSettings') && byId('fSettings').value.trim())) n++;
    if((byId('fNames') && byId('fNames').value.trim())) n++;
    if(typeof gdFilter !== 'undefined' && gdFilter) n++;
    if(typeof findUg !== 'undefined' && findUg) n++;
    return n;
  }
  function runIfRan(){
    if(findState && findState.ran) runFind();
    else liveBranches();
  }
  function clearAllFilters(){
    if(typeof findLab !== 'undefined' && findLab >= 0) clickIf(root.querySelector('#fLab button[data-l="-1"]'));
    if(byId('fPhys') && byId('fPhys').checked) clickIf(byId('fPhys'));
    if(byId('fInclU') && byId('fInclU').checked) clickIf(byId('fInclU'));
    if(byId('fSpec')){
      byId('fSpec').value = '';
      fireInput(byId('fSpec'));
    }
    if(byId('fKeepUnc') && !byId('fKeepUnc').checked) clickIf(byId('fKeepUnc'));
    if(byId('fSettings')) byId('fSettings').dataset[intentUnitAttr] = '';
    ensureInputValue(byId('fSettings'), '');
    ensureInputValue(byId('fNames'), '');
    if(typeof setGdFilter === 'function') setGdFilter('');
    if(typeof findUg !== 'undefined'){
      findUg = '';
      root.querySelectorAll('#fUg button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.ug || '') === '')));
    }
    runIfRan();
    updateChrome();
  }
  function updateChips(){
    const host = byId('fxChips');
    const clear = byId('fxClearFilters');
    if(!host) return;
    host.textContent = '';
    if(typeof findLab !== 'undefined' && findLab >= 0 && typeof LAB !== 'undefined'){
      const name = LAB[findLab] ? LAB[findLab].name : 'Selected';
      chip(host, 'lab', 'Lab setting: ' + name + (keepUnc ? ' + unclassified' : ''), () => {
        clickIf(root.querySelector('#fLab button[data-l="-1"]'));
        runIfRan();
      });
    }
    if(byId('fPhys') && byId('fPhys').checked){
      chip(host, 'phys', 'Clinical view', () => clickIf(byId('fPhys')));
    }
    if(byId('fInclU') && byId('fInclU').checked){
      chip(host, 'inclU', 'Include unconfirmed clinicians', () => clickIf(byId('fInclU')));
    }
    const unit = byId('fSettings') ? byId('fSettings').value.trim() : '';
    if(unit){
      const intent = byId('fSettings') && byId('fSettings').dataset[intentUnitAttr] === 'true';
      chip(host, 'unit', 'Department / center: ' + unit, () => {
        const settings = byId('fSettings');
        if(settings) settings.dataset[intentUnitAttr] = '';
        ensureInputValue(settings, '');
        runIfRan();
      });
    }
    const name = byId('fNames') ? byId('fNames').value.trim() : '';
    if(name){
      chip(host, 'name', 'Name: ' + name, () => {
        ensureInputValue(byId('fNames'), '');
        runIfRan();
      });
    }
    if(typeof gdFilter !== 'undefined' && gdFilter){
      const label = typeof gdFilterLabel === 'function' ? gdFilterLabel() : 'Graduate training';
      chip(host, 'gd', 'Graduate training: ' + label, () => {
        if(typeof setGdFilter === 'function') setGdFilter('');
        runIfRan();
      });
    }
    if(typeof findUg !== 'undefined' && findUg){
      chip(host, 'ug', 'Experience: ' + findUg, () => {
        findUg = '';
        root.querySelectorAll('#fUg button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.ug || '') === '')));
        runIfRan();
      });
    }
    if(clear) clear.dataset.fxShow = String(activeFilterCount() > 0);
  }
  function scrubNames(){
    root.querySelectorAll('#fOut .row[data-p]').forEach(row => {
      const id = +row.dataset.p;
      const p = PIS[id];
      const kw = row.querySelector('.kw');
      if(!p || !kw) return;
      const toks = fold(p.n).split(/[^a-z]+/).filter(t => t.length >= 3);
      if(!toks.length) return;
      const walker = document.createTreeWalker(kw, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while(walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(node => {
        let text = node.nodeValue || '';
        toks.forEach(t => {
          text = text.replace(new RegExp('\\b' + t.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&') + '\\b', 'ig'), '');
        });
        text = text.replace(/\s{2,}/g, ' ').trim();
        node.nodeValue = text;
      });
    });
  }
  function polishRows(){
    root.querySelectorAll('#fOut .row[data-p]').forEach((row, i) => {
      row.style.setProperty('--i', String(Math.min(i, 12)));
      const rt = row.querySelector('.rt');
      if(rt) rt.setAttribute('aria-label', 'relative match');
      row.querySelectorAll('.why-tag').forEach(tag => {
        if(!tag.textContent.trim()) tag.remove();
      });
      if(!row.querySelector('.fx-view-profile')){
        const v = make('span', 'fx-view-profile');
        v.setAttribute('aria-hidden', 'true');
        v.textContent = 'View profile →';
        row.appendChild(v);
      }
    });
    scrubNames();
  }
  function splitSemStatus(){
    const head = root.querySelector('#fOut .res-head');
    const sem = byId('fSemStatus');
    if(head && sem && sem.parentNode !== head){
      head.appendChild(sem);
    }
  }
  function updatePhysCopy(){
    const on = byId('fPhys') && byId('fPhys').checked;
    const topics = byId('fTopics');
    if(topics){
      if(!topics.dataset.fxResearchPlaceholder) topics.dataset.fxResearchPlaceholder = topics.getAttribute('placeholder') || '';
      topics.setAttribute('placeholder', on ? 'a specialty or condition, e.g. pediatric cardiology' : topics.dataset.fxResearchPlaceholder);
    }
    const pick = byId('pickTopics');
    if(pick){
      pick.setAttribute('aria-label', on ? 'Try a specialty or condition' : 'Try a topic');
    }
  }
  function updateState(){
    root.dataset.fx = findState && findState.ran ? 'results' : 'landing';
  }
  function updateChrome(){
    updateState();
    syncTextarea();
    updatePhysCopy();
    updateChips();
    updateButtons();
    updateUnitStatus();
    splitSemStatus();
    polishRows();
  }

  buildChrome();
  const topics = byId('fTopics');
  if(topics){
    topics.addEventListener('input', updateChrome);
  }
  ['fSettings','fNames','fPhys','fInclU','fKeepUnc','fSpec'].forEach(id => {
    const el = byId(id);
    if(el) el.addEventListener('input', updateChrome);
    if(el) el.addEventListener('change', () => setTimeout(updateChrome, 0));
  });
  const settings = byId('fSettings');
  if(settings){
    settings.addEventListener('input', () => setTimeout(updateUnitStatus, 280));
    settings.addEventListener('change', () => setTimeout(updateUnitStatus, 280));
  }
  if(byId('fPhys')){
    byId('fPhys').addEventListener('change', e => {
      e.stopImmediatePropagation();
      const on = byId('fPhys').checked;
      const filters = byId('fPhysFilters');
      if(filters) filters.hidden = !on;
      if(on && typeof v103R2WarmPhysIndex === 'function') v103R2WarmPhysIndex();
      updateChrome();
    }, true);
  }
  root.addEventListener('click', e => {
    if(e.target.closest('#fLab button,#fUg button,#fGd button,#pickTopics .pick,#fClear')){
      if(e.target.closest('#fLab button,#fUg button')) closePanelAfterChoice(e.target);
      setTimeout(updateChrome, 0);
    }
  });

  const baseRenderFind = renderFind;
  renderFind = function(){
    baseRenderFind.apply(this, arguments);
    updateChrome();
  };
  if(typeof renderPhysicianFind === 'function'){
    const baseRenderPhysicianFind = renderPhysicianFind;
    renderPhysicianFind = function(){
      baseRenderPhysicianFind.apply(this, arguments);
      updateChrome();
    };
  }
  const baseRunFind = runFind;
  runFind = function(){
    const wasPhys = lastRunWasPhys;
    const isPhys = !!(byId('fPhys') && byId('fPhys').checked);
    const key = researchOrderKey();
    baseRunFind.apply(this, arguments);
    const sortMode = byId('fSort') ? byId('fSort').value : (findState && findState.sort ? findState.sort : 'match');
    if(!isPhys && sortMode === 'match'){
      if(wasPhys || (lastResearchOrder && lastResearchOrder.key === key)) restoreResearchOrder(key);
      if(findState && Array.isArray(findState.res)){
        lastResearchOrder = {key, ids: findState.res.map(r => r.id)};
      }
    } else if(sortMode !== 'match'){
      lastResearchOrder = null;
    }
    if(!isPhys && findState && Array.isArray(findState.res) && findState.res._strong) renderFind();   // draw from the final sorted state (no stale row order)
    lastRunWasPhys = isPhys;
    updateChrome();
  };
  const baseGo = go;
  go = function(){
    baseGo.apply(this, arguments);
    if(arguments[0] === 'find'){
      buildChrome();
      updateChrome();
    }
  };
  updateChrome();
})();
/* ==V103-FIND-JS-END== */


//@endregion j42-L18468
//@region find-tail

//@endregion find-tail
