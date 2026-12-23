//@region j32-L6693
/* ---------- saved investigators ----------
   Anyone can be starred from a list row, a profile or the graph's panel, and
   comes back under Saved, after a refresh, after the browser is closed, and in
   later versions of this file.

   - Each saved person is kept as {email, name}, and found again by either, so
     a rebuilt data block that renumbers the records, or changes someone's
     email, still finds them. People this data does not hold are kept, not
     dropped, so they reappear when a later version holds them again.
   - The list is written to two stores, localStorage and IndexedDB, with the
     time it changed. On load the newer copy wins, so one store being cleared
     or failing does not lose it. The browser is asked to keep this site's
     storage rather than evict it under pressure.
   - Other open tabs follow a change straight away.
   - "Copy a link to this list" carries it to another browser, device or copy
     of the file: opening the link adds those people to that browser's list. */
const STAR_STORE = 'emory-atlas-saved';          // v91-v93: a plain list of keys, still written for older copies
const STAR_STORE2 = 'emory-atlas-saved-v2';      // {v:2, updated, items:[{e, n}]}
const starKey = p => p.e ? 'e:'+String(p.e).toLowerCase() : 'n:'+String(p.n).toLowerCase();
const STARRED = new Set();
const starItems = new Map();                     // key -> {e, n}, including people not in this data
let starUpdated = 0;
const STAR_BY_E = new Map(), STAR_BY_N = new Map();
PIS.forEach(p=>{
  if(p.e) STAR_BY_E.set(String(p.e).toLowerCase(), p.id);
  const n = String(p.n).toLowerCase(); if(!STAR_BY_N.has(n)) STAR_BY_N.set(n, p.id);
});
function starItemOf(p){ return {e: p.e ? String(p.e).toLowerCase() : '', n: String(p.n)}; }
function starItemKey(it){ return it.e ? 'e:'+it.e : 'n:'+String(it.n).toLowerCase(); }
function starIdOf(it){
  if(it.e && STAR_BY_E.has(it.e)) return STAR_BY_E.get(it.e);
  const n = String(it.n||'').toLowerCase();
  return n && STAR_BY_N.has(n) ? STAR_BY_N.get(n) : null;
}
function starItemsFromKeys(keys){
  return (Array.isArray(keys) ? keys : []).filter(k=>typeof k==='string').map(k=>
    k.startsWith('e:') ? {e:k.slice(2), n:''} : {e:'', n:k.slice(2)});
}
function starApply(rec){
  starItems.clear(); STARRED.clear();
  (rec && rec.items || []).forEach(it=>{
    if(!it || (!it.e && !it.n)) return;
    const x = {e: String(it.e||'').toLowerCase(), n: String(it.n||'')};
    const id = starIdOf(x);
    if(id!=null){ STARRED.add(id); if(!x.n) x.n = PIS[id].n; if(!x.e && PIS[id].e) x.e = String(PIS[id].e).toLowerCase(); }
    starItems.set(starItemKey(x), x);
  });
  starUpdated = rec && rec.updated || 0;
}
function starReadLocal(){
  try{
    const r = JSON.parse(localStorage.getItem(STAR_STORE2) || 'null');
    if(r && Array.isArray(r.items)) return r;
  }catch(e){}
  try{
    const keys = JSON.parse(localStorage.getItem(STAR_STORE) || '[]');
    if(Array.isArray(keys) && keys.length) return {v:2, updated:1, items:starItemsFromKeys(keys)};
  }catch(e){}
  return null;
}
/* IndexedDB, as a second copy */
const STAR_IDB = { db:null, opening:null };
function starIdb(){
  if(STAR_IDB.opening) return STAR_IDB.opening;
  STAR_IDB.opening = new Promise(res=>{
    try{
      const q = indexedDB.open('emory-atlas', 1);
      q.onupgradeneeded = ()=>{ try{ q.result.createObjectStore('kv'); }catch(e){} };
      q.onsuccess = ()=>{ STAR_IDB.db = q.result; res(q.result); };
      q.onerror = q.onblocked = ()=>res(null);
    }catch(e){ res(null); }
  });
  return STAR_IDB.opening;
}
async function starIdbGet(){
  const db = await starIdb(); if(!db) return null;
  return new Promise(res=>{
    try{ const g = db.transaction('kv','readonly').objectStore('kv').get(STAR_STORE2); g.onsuccess = ()=>res(g.result||null); g.onerror = ()=>res(null); }
    catch(e){ res(null); }
  });
}
async function starIdbPut(rec){
  const db = await starIdb(); if(!db) return;
  try{ db.transaction('kv','readwrite').objectStore('kv').put(rec, STAR_STORE2); }catch(e){}
}
function starRecord(){ return {v:2, updated:starUpdated, items:[...starItems.values()]}; }
function saveStars(){
  starUpdated = Date.now();
  const rec = starRecord();
  try{ localStorage.setItem(STAR_STORE2, JSON.stringify(rec)); }catch(e){}
  try{ localStorage.setItem(STAR_STORE, JSON.stringify(rec.items.map(starItemKey))); }catch(e){}
  starIdbPut(rec);
}
starApply(starReadLocal());
/* everything on screen that shows a star, brought in line with STARRED */
function starsRefresh(){
  document.querySelectorAll('.star-btn[data-star]').forEach(b=>{
    const id = +b.dataset.star, p = PIS[id]; if(!p) return;
    const on = STARRED.has(id);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', starLabel(p,on));
    b.title = on ? 'Saved. Click to remove' : 'Save this investigator';
    const s = b.querySelector('span'); if(s) s.textContent = on ? 'Saved' : 'Save';
    const row = b.closest('.row'); if(row) row.classList.toggle('starred', on);
  });
  starHooks.forEach(f=>{ try{ f(-1, null); }catch(e){} });
}
// the IndexedDB copy, if newer (the localStorage one was cleared, say), wins
starIdbGet().then(rec=>{
  if(rec && Array.isArray(rec.items) && (rec.updated||0) > starUpdated){
    starApply(rec);
    try{ localStorage.setItem(STAR_STORE2, JSON.stringify(rec)); localStorage.setItem(STAR_STORE, JSON.stringify(rec.items.map(starItemKey))); }catch(e){}
    starsRefresh();
  } else if(starUpdated){ starIdbPut(starRecord()); }
});
// other tabs
addEventListener('storage', e=>{
  if(e.key!==STAR_STORE2 || !e.newValue) return;
  try{ const r = JSON.parse(e.newValue); if(r && (r.updated||0) > starUpdated){ starApply(r); starsRefresh(); } }catch(err){}
});
// ask the browser to keep this storage
try{ if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{}); }catch(e){}
/* a link that carries the list */
function starLink(){
  const list = [...starItems.values()].map(it=>it.e || it.n);
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(list)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  return location.href.split('#')[0] + '#saved=' + b64;
}
function starFromLink(){
  const m = /[#&]saved=([A-Za-z0-9_-]+)/.exec(location.hash||''); if(!m) return 0;
  let list = [];
  try{ list = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g,'+').replace(/_/g,'/'))))); }catch(e){ list = []; }
  let added = 0;
  (Array.isArray(list) ? list : []).forEach(v=>{
    if(typeof v!=='string' || !v) return;
    const it = v.includes('@') ? {e:v.toLowerCase(), n:''} : {e:'', n:v};
    const id = starIdOf(it);
    if(id!=null){ const x = starItemOf(PIS[id]); if(!STARRED.has(id)){ added++; STARRED.add(id); } starItems.set(starItemKey(x), x); }
    else if(!starItems.has(starItemKey(it))){ starItems.set(starItemKey(it), it); added++; }
  });
  try{ history.replaceState(null, '', location.href.split('#')[0]); }catch(e){}
  if(added) saveStars();
  return added;
}
const starLinkAdded = starFromLink();
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.3l2.6 5.5 6 .8-4.4 4.2 1.1 6L12 16.9l-5.3 2.9 1.1-6-4.4-4.2 6-.8z"/></svg>';
function starLabel(p, on){ return (on ? 'Remove '+p.n+' from saved' : 'Save '+p.n); }
function starBtn(p, big){
  const on = STARRED.has(p.id);
  return '<button type="button" class="star-btn'+(big?' big':'')+(on?' on':'')+'" data-star="'+p.id+'" aria-pressed="'+on+'"'+
    ' aria-label="'+esc(starLabel(p,on))+'" title="'+(on?'Saved. Click to remove':'Save this investigator')+'">'+
    STAR_SVG+(big ? '<span>'+(on?'Saved':'Save')+'</span>' : '')+'</button>';
}
const starHooks = [];
function toggleStar(id){
  const p = PIS[id]; if(!p) return;
  const on = !STARRED.has(id);
  if(on){ STARRED.add(id); const x = starItemOf(p); starItems.set(starItemKey(x), x); }
  else {
    STARRED.delete(id);
    [...starItems.entries()].forEach(([k,it])=>{ if(starIdOf(it)===id) starItems.delete(k); });
  }
  saveStars();
  document.querySelectorAll('.star-btn[data-star="'+id+'"]').forEach(b=>{
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', starLabel(p,on));
    b.title = on ? 'Saved. Click to remove' : 'Save this investigator';
    const s = b.querySelector('span'); if(s) s.textContent = on ? 'Saved' : 'Save';
    const row = b.closest('.row'); if(row) row.classList.toggle('starred', on);
    b.classList.remove('pop');
    if(on && !REDUCE){ void b.offsetWidth; b.classList.add('pop'); }
  });
  starHooks.forEach(f=>{ try{ f(id, on); }catch(e){} });
  starToast(p, on);
}
let starToastT = 0;
function starToast(p, on){
  let t = document.getElementById('starToast');
  if(!t){ t = document.createElement('div'); t.id = 'starToast'; t.className = 'star-toast'; t.setAttribute('role','status'); document.body.appendChild(t); }
  t.innerHTML = on
    ? '<b>Saved</b><span>'+esc(p.n)+'</span><button type="button" data-saved-open>View saved</button>'
    : '<b>Removed</b><span>'+esc(p.n)+'</span><button type="button" data-star-undo="'+p.id+'">Undo</button>';
  t.classList.add('on');
  clearTimeout(starToastT); starToastT = setTimeout(()=>t.classList.remove('on'), 3400);
}
// one listener for every star on the page, in the capture phase so that a
// star inside a row never also opens the row's profile
document.addEventListener('click', e=>{
  const t = e.target.closest ? e.target : e.target.parentElement;
  const b = t && t.closest('.star-btn');
  if(b){ e.preventDefault(); e.stopPropagation(); toggleStar(+b.dataset.star); return; }
  const u = t && t.closest('[data-star-undo]');
  if(u){ e.preventDefault(); toggleStar(+u.dataset.starUndo); return; }
  const o = t && t.closest('[data-saved-open]');
  if(o){ e.preventDefault(); openSaved(); document.getElementById('starToast').classList.remove('on'); }
}, true);
document.addEventListener('keydown', e=>{
  if(e.key!=='Enter' && e.key!==' ') return;
  const b = e.target.closest && e.target.closest('.star-btn');
  if(b){ e.preventDefault(); e.stopPropagation(); toggleStar(+b.dataset.star); }
}, true);
function openSaved(){
  dirState.saved = true; dirState.page = 0; dirState.dept = -1; dirState.depts = null; dirState.pick = [];
  if(currentView!=='directory') go('directory');
  renderDirectory(); renderSavedChrome();
  if(MAIN) MAIN.scrollTop = 0;
}
function renderSavedChrome(){
  const c = document.getElementById('savedCount'); if(c) c.textContent = STARRED.size ? fmtN(STARRED.size) : '';
  const r = document.getElementById('railSaved');
  if(r){ r.classList.toggle('has', STARRED.size>0); r.classList.toggle('on', !!(dirState.saved && currentView==='directory')); }
  const g = document.getElementById('gSaved');
  if(g){
    const ids = [...STARRED].sort((a,b)=>PIS[a].n.localeCompare(PIS[b].n));
    g.hidden = !ids.length;
    g.innerHTML = '<option value="">★ Saved ('+ids.length+')</option>'+ids.map(id=>'<option value="'+id+'">'+esc(PIS[id].n)+'</option>').join('');
  }
}
starHooks.push(()=>{ renderSavedChrome(); });
if(starLinkAdded) setTimeout(()=>{
  let n = document.getElementById('starToast');
  if(!n){ n = document.createElement('div'); n.id = 'starToast'; n.className = 'star-toast'; n.setAttribute('role','status'); document.body.appendChild(n); }
  n.innerHTML = '<b>Saved</b><span>'+plural(starLinkAdded,'person','people')+' added from the link</span><button type="button" data-saved-open>View saved</button>';
  n.classList.add('on'); setTimeout(()=>n.classList.remove('on'), 5000);
}, 1200);
starHooks.push(()=>{ if(dirState.saved && currentView==='directory') renderDirectory(); });
starHooks.push(()=>{ if(currentView==='graph' && typeof draw==='function') draw(); });
/* what the graph marks: a starred person, or how many starred people a school
   or department holds */
function starCountOf(n){
  if(!STARRED.size || !n) return 0;
  if(n.kind==='pi') return STARRED.has(n.ref) ? 1 : 0;
  let c = 0;
  if(n.kind==='inst'){ STARRED.forEach(id=>{ if((PIS[id].i||[]).includes(n.ref)) c++; }); return c; }
  if(n.kind==='dept'){
    if(Array.isArray(n.members)){ for(const m of n.members){ if(STARRED.has(typeof m==='number' ? m : (m && m.id))) c++; } return c; }
    const ds = Array.isArray(n.refs) ? n.refs : [n.ref];
    STARRED.forEach(id=>{ const d = PIS[id].d||[]; if(ds.some(x=>d.includes(x))) c++; });
    return c;
  }
  return 0;
}
function drawStarMark(n, count, dim){
  const k = view.k, col = PAL.amber(dim ? 0.3 : 1);
  ctx.save();
  if(n.kind==='pi'){
    ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 4.5/k, 0, 6.2832);
    ctx.strokeStyle = col; ctx.lineWidth = 2/k; ctx.stroke();
  }
  const s = 6/k, cx = n.x + n.r*0.72 + 3/k, cy = n.y - n.r*0.72 - 3/k;
  ctx.beginPath();
  for(let i=0;i<10;i++){
    const r = i%2 ? s*0.45 : s, a = -Math.PI/2 + i*Math.PI/5;
    ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a)*r, cy + Math.sin(a)*r);
  }
  ctx.closePath(); ctx.fillStyle = col; ctx.fill();
  if(n.kind!=='pi' && count>0){
    ctx.font = '600 '+(10/k)+'px "Atlas Text", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(String(count), cx + s + 2/k, cy);
  }
  ctx.restore();
}


//@endregion j32-L6693
//@region j35-L13675
  /* ---------- Saved ---------- */
  const rail = $1('#railSaved');
  if(rail) rail.addEventListener('click', ()=>openSaved());
  // the plain Directory entry always shows everyone
  const dirBtn = $1('.rail button[data-v="directory"]');
  if(dirBtn) dirBtn.addEventListener('click', ()=>{ if(dirState.saved){ dirState.saved = false; renderDirectory(); } renderSavedChrome(); });
  const dirView = $1('#v-directory');
  if(dirView) new MutationObserver(renderSavedChrome).observe(dirView, {attributes:true, attributeFilter:['class']});
  const gs = $1('#gSaved');
  if(gs) gs.addEventListener('change', ()=>{
    const id = +gs.value; gs.value = '';
    if(!gs.selectedIndex && isNaN(id)) return;
    if(!isNaN(id) && PIS[id]){
      if(gMode!=='people') setMode('people');
      focusPI(id, egoDepth);
    }
  });
  renderSavedChrome();


//@endregion j35-L13675
//@region saved-tail

//@endregion saved-tail
