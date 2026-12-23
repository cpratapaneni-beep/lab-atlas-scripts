//@region j32-L6994
/* ---------- DIRECTORY ---------- */
$('#dInst').innerHTML = '<option value="-1">All</option>' + INSTS.map((x,i)=>'<option value="'+i+'">'+esc(x.k)+'</option>').join('');
// the grouped "side" options only earn their place if a leaning state exists
const hasLeans = LABN[4]>0 || LABN[5]>0;
$('#dLab').innerHTML = '<option value="-1">Any</option>' +
  (hasLeans ? '<option value="-2">Wet side (wet or leans wet)</option>'+
              '<option value="-3">Dry side (dry or leans dry)</option>' : '') +
  LAB_ORDER.filter(l=>LABN[l]>0).map(l=>'<option value="'+l+'">'+LAB[l].name+'</option>').join('');
$('#dUg').innerHTML = '<option value="">Any</option>';
let dirState = {q:'', inst:-1, lab:-1, ug:'', status:'', sort:'name', dept:-1, page:0, pick:[], deg:0};
/* the graduate-training filter only exists where a roster has been loaded */
$('#dGd').addEventListener('change', ()=>{
  dirState.gd = $('#dGd').value; dirState.page = 0; renderDirectory();
});

function openDirectory(opts){
  Object.assign(dirState, {q:'',inst:-1,lab:-1,ug:'',status:'',dept:-1,depts:null,gd:'',page:0}, opts||{});
  dirState.pick = pickFromNav(dirState);
  if(!(opts && 'deg' in opts)) dirState.deg = 0;
  if($('#dGd')) $('#dGd').value = dirState.gd || '';
  $('#dQ').value = dirState.q; $('#dInst').value = dirState.inst; $('#dLab').value = dirState.lab;
  $('#dUg').value = dirState.ug || '';
  go('directory'); renderDirectory();
}
['dQ','dInst','dLab','dUg','dSort'].forEach(id=>{
  const el = $('#'+id);
  el.addEventListener(id==='dQ'?'input':'change', ()=>{
    dirState.q = $('#dQ').value; dirState.inst = +$('#dInst').value;
    dirState.lab = +$('#dLab').value; dirState.ug = $('#dUg').value;
    dirState.status = ''; dirState.sort = $('#dSort').value;
    if(id==='dInst' && dirState.inst>=0) dirState.pick = dirState.pick.filter(it=>it.ii===dirState.inst);
    dirState.page = 0; renderDirectory();
  });
});

//@endregion j32-L6994
//@region j32-L8289
/* Directory helpers own INV-8. Directory is a filter, compatible with v94:
   - the query splits on spaces/commas exactly as v94 did;
   - each token must be a substring of the record's folded search text, the token folded the same
     way (INV-1), so punctuation (st. louis, u.s., a trailing semicolon) is kept and accents match either way;
   - a shorthand (PM&R, rad onc, gi) is satisfied instead by a member of its unit, its spelled-out
     phrase in the record, or the shorthand itself as a whole word. The same rule for every row. */
const DIR_FOLD = new Array(PIS.length)
function dirText(i){
  if(DIR_FOLD[i] === undefined){
    DIR_FOLD[i] = fold(PIS[i]._s || '')
  }
  return DIR_FOLD[i]
}
const DIR_SUBSTR_CACHE = new Map()
function v95DirIdsForTerm(term){
  if(DIR_SUBSTR_CACHE.has(term)){
    return DIR_SUBSTR_CACHE.get(term)
  }
  const ids = new Set()
  for(let i = 0; i < PIS.length; i++){
    if(dirText(i).includes(term)){
      ids.add(i)
    }
  }
  if(DIR_SUBSTR_CACHE.size >= V95_CONST.DIR_CACHE_MAX){
    DIR_SUBSTR_CACHE.delete(DIR_SUBSTR_CACHE.keys().next().value)
  }
  DIR_SUBSTR_CACHE.set(term, ids)
  return ids
}
/* The Directory reading of a query, taken from the same plan as Find (INV-3):
   - shorthand rows;
   - a 2-letter surname the plan reads as a name -> must be a whole word of the record's name;
   - a 1-2 character token the plan ignored as an orphan -> dropped, as in Find (INV-4);
   - every other token -> a folded substring, exactly as v94. */
function v95DirQuery(raw){
  const sh = matchShorthand(fold(raw))
  const plan = parseQuery(raw)
  const ignored = new Set(plan.ignored)
  const names = new Set(plan.concepts.filter(c => c.kind === 'name').map(c => c.label))
  const terms = []
  const nameWords = []
  sh.rest.split(/[,\s]+/).filter(Boolean).forEach(t => {
    if(names.has(t)){
      nameWords.push(t)
    }else if(!(/^[a-z0-9]{1,2}$/.test(t) && ignored.has(t))){
      terms.push(t)
    }
  })
  return {terms, nameWords, rows: sh.hits}
}
/* (record) -> is this word one of the record's name words? */
function v95DirNameTest(word){
  return p => fold(p._n || p.n).split(/[\s.'-]+/).includes(word)
}

//@endregion j32-L8289
//@region j32-L8705
/* ---------- v94: degree filter ----------
   p.g is the degree string as the source wrote it ("MD; PhD; BS", "PhD, MPH").
   Only three degrees matter for finding a lab: MD (or DO/MBBS), PhD (or
   DPhil/ScD) and any master's (MS, MA, MPH, MBA, MSCR...). A bachelor's is
   assumed and post-nominals like FAAP or RN are ignored. degFlags gives a
   bitmask 1=MD 2=PhD 4=master's; with several toggles on, a record passes if
   it holds any of them, so an MD-PhD shows under MD and under PhD. */
const DEG_MD = 1, DEG_PHD = 2, DEG_MA = 4;
const degCache = new Map();
function degFlags(g){
  const raw = String(g||'').trim();
  if(!raw) return 0;
  if(degCache.has(raw)) return degCache.get(raw);
  const u = ' '+raw.toUpperCase().replace(/\./g,'').replace(/[;,\/()]+/g,' ')+' ';
  let f = 0;
  if(/\s(MD|DO|MBBS|MBCHB|MBBCH|MBBCHIR)\s/.test(u)) f |= DEG_MD;
  if(/\s(PHD|DPHIL|SCD|DSC)\s/.test(u)) f |= DEG_PHD;
  if(/\s(MS|MSC|MA|MPH|MBA|MSCR|MSN|MN|MHS|MSPH|MPA|MED|MFA|MSW|MPP|MAT|MMSC|MHA|MPAS|MSPT|MDIV|MTS|LLM|MPHIL|MSE|MENG|MLIS|MSCI|MCR|MSHA|MSHS|MAS)\s/.test(u)) f |= DEG_MA;
  degCache.set(raw, f);
  return f;
}
function renderDegChrome(){
  const m = dirState.deg||0, bs = [...document.querySelectorAll('#dDeg button[data-b]')];
  const allB = document.querySelector('#dDeg button[data-all]'); if(allB) allB.setAttribute('aria-pressed', String(!m));
  bs.forEach(b=>b.setAttribute('aria-pressed', String(!!(m & +b.dataset.b))));
  const on = bs.filter(b=>m & +b.dataset.b).map(b=>b.textContent);
  if(on.length < 2) dirState.degAll = false;
  const hint = $('#dDegH');
  hint.textContent = !on.length ? 'any degree' : on.length===1 ? on[0]+' holders' : (dirState.degAll ? 'holds all of these' : 'holds any of these');
  // with two or more degrees picked, this line is the switch between "any of these" and "all of these"
  if(on.length >= 2){
    hint.dataset.toggle = 'true'; hint.setAttribute('role', 'button'); hint.tabIndex = 0;
    hint.title = 'Click to switch between holding any of these degrees and holding all of them';
  }else{
    delete hint.dataset.toggle; hint.removeAttribute('role'); hint.removeAttribute('tabindex'); hint.removeAttribute('title');
  }
}
$('#dDeg').addEventListener('click', e=>{
  if(e.target.closest('button[data-all]')){ dirState.deg = 0; dirState.page = 0; renderDirectory(); return; }
  const b = e.target.closest('button[data-b]'); if(!b) return;
  dirState.deg = (dirState.deg||0) ^ +b.dataset.b;
  dirState.page = 0; renderDirectory();
});
(function(){
  const hint = $('#dDegH'); if(!hint) return;
  const flip = () => { if(hint.dataset.toggle !== 'true') return; dirState.degAll = !dirState.degAll; dirState.page = 0; renderDirectory(); };
  hint.addEventListener('click', flip);
  hint.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); flip(); } });
})();

/* ---------- v94: unit picker ----------
   dirState.pick holds the chosen units, each {key, label, ii, refs}; the
   filter reads their refs as dirState.depts (any of them matches). A unit
   opened from the map or a profile arrives as one picked item, so it shows
   up ticked and can be widened to more units. */
const unitKey = (ii, label) => ii+'|'+label.toLowerCase();
function pickFromNav(st){
  const refs = st.depts && st.depts.length ? st.depts.slice() : (st.dept>=0 ? [st.dept] : []);
  if(!refs.length) return [];
  const d = DEPTS[refs[0]], label = cleanUnit(d.n);
  return [{key:unitKey(d.i, label), label, ii:d.i, refs}];
}
function syncPick(){
  const pk = dirState.pick || [];
  dirState.dept = -1;
  dirState.depts = pk.length ? [...new Set(pk.flatMap(it=>it.refs))] : null;
}
let dirUnitOpts = null;               // built on first open: deptGroups needs deptMembers
function dirUnitOptions(){
  if(dirUnitOpts) return dirUnitOpts;
  dirUnitOpts = INSTS.map((x,ii)=>({ii, items: deptGroups(ii)
    .filter(g=>g.agg.n >= UNIT_MIN)
    .map(g=>({key:unitKey(ii,g.label), label:g.label, ii, refs:g.refs.slice(), n:g.agg.n}))
    .sort((a,b)=>a.label.localeCompare(b.label))}));
  return dirUnitOpts;
}
function renderDirUnitList(){
  const q = $('#dUnitQ').value.trim().toLowerCase();
  const picked = new Set(dirState.pick.map(it=>it.key));
  const html = dirUnitOptions()
    .filter(b=>dirState.inst<0 || b.ii===dirState.inst)
    .map(b=>{
      const items = b.items.filter(it=>!q || it.label.toLowerCase().includes(q));
      if(!items.length) return '';
      return '<div class="dunit-h">'+esc(INSTS[b.ii].label)+'</div>'+items.map(it=>
        '<label class="dunit-opt"><input type="checkbox" data-k="'+esc(it.key)+'"'+(picked.has(it.key)?' checked':'')+'>'+
        '<span>'+esc(it.label)+'</span><small>'+fmtN(it.n)+'</small></label>').join('');
    }).join('');
  $('#dUnitList').innerHTML = html || '<div class="dunit-none">No unit by that name'+(dirState.inst>=0?' in this school':'')+'.</div>';
}
function renderUnitChrome(){
  const pk = dirState.pick || [], btn = $('#dUnit');
  btn.textContent = !pk.length ? 'Any unit' : pk.length===1 ? pk[0].label : pk.length+' units';
  btn.title = pk.map(it=>it.label).join(', ');
  const ch = $('#dUnitChips');
  ch.hidden = !pk.length;
  ch.innerHTML = pk.map((it,k)=>'<button type="button" class="dunit-chip" data-i="'+k+'" aria-label="Remove '+esc(it.label)+'">'+
    esc(it.label)+' <b aria-hidden="true">×</b></button>').join('');
}
function setUnitPop(open){
  const pop = $('#dUnitPop'), btn = $('#dUnit');
  if(open === !pop.hidden) return;
  pop.hidden = !open; btn.setAttribute('aria-expanded', String(open));
  if(open){ $('#dUnitQ').value = ''; renderDirUnitList(); $('#dUnitQ').focus(); }
}
function pickChanged(){ dirState.page = 0; renderDirectory(); }
$('#dUnit').addEventListener('click', ()=>setUnitPop($('#dUnitPop').hidden));
$('#dUnitQ').addEventListener('input', renderDirUnitList);
$('#dUnitList').addEventListener('change', e=>{
  const cb = e.target.closest('input[type=checkbox]'); if(!cb) return;
  const k = cb.dataset.k;
  if(cb.checked){
    const it = dirUnitOptions().flatMap(b=>b.items).find(x=>x.key===k);
    if(it && !dirState.pick.some(x=>x.key===k)) dirState.pick = dirState.pick.concat({key:it.key,label:it.label,ii:it.ii,refs:it.refs});
  } else dirState.pick = dirState.pick.filter(x=>x.key!==k);
  pickChanged();
});
$('#dUnitClear').addEventListener('click', ()=>{ dirState.pick = []; renderDirUnitList(); pickChanged(); });
$('#dUnitDone').addEventListener('click', ()=>{ setUnitPop(false); $('#dUnit').focus(); });
$('#dUnitChips').addEventListener('click', e=>{
  const b = e.target.closest('.dunit-chip'); if(!b) return;
  dirState.pick = dirState.pick.filter((x,k)=>k!==+b.dataset.i);
  pickChanged();
  const next = $('#dUnitChips .dunit-chip'); (next || $('#dUnit')).focus();
});
document.addEventListener('mousedown', e=>{
  if(!$('#dUnitPop').hidden && !e.target.closest('.dunit')) setUnitPop(false);
});
document.addEventListener('keydown', e=>{
  if(e.key==='Escape' && !$('#dUnitPop').hidden){ setUnitPop(false); $('#dUnit').focus(); }
});
function dirFilter(){
  /* INV-8 (see the Directory helpers in the V95 block): every plain token is a folded substring of
     the record; every shorthand row is satisfied by unit membership, its phrase or the key as a word;
     the structural filters are AND-ed as in v94. */
  const dq = v95DirQuery(String(dirState.q || '').trim());
  const termSets = dq.terms.map(t => v95DirIdsForTerm(t));
  const rowTests = dq.rows.map(v95DirShorthandTest);
  const nameTests = dq.nameWords.map(v95DirNameTest);
  return PIS.filter((p, i) => {
    if(dirState.depts && dirState.depts.length){
      if(!dirState.depts.some(d=>(p.d||[]).includes(d))) return false;
    } else if(dirState.dept>=0 && !(p.d||[]).includes(dirState.dept)) return false;
    if(dirState.inst>=0 && !(p.i||[]).includes(dirState.inst)) return false;
    if(dirState.lab>=0 && p.l!==dirState.lab) return false;
    if(dirState.lab===-2 && labSide(p.l)!==1) return false;
    if(dirState.lab===-3 && labSide(p.l)!==2) return false;
    if(dirState.ug && !ugPass(p, dirState.ug)) return false;
    if(dirState.status && !facultyStatusPass(p, dirState.status)) return false;
    if(dirState.gd && !gdPass(p, dirState.gd)) return false;
    if(dirState.saved && !STARRED.has(p.id)) return false;
    if(dirState.deg){ const f = degFlags(p.g), both = dirState.degAll && (dirState.deg & (dirState.deg - 1)); if(both ? (f & dirState.deg) !== dirState.deg : !(f & dirState.deg)) return false; }
    return termSets.every(set => set.has(i)) && rowTests.every(test => test(p, i)) && nameTests.every(test => test(p));
  });
}
function renderDirectory(){
  if(!dirState.pick) dirState.pick = [];
  syncPick(); renderUnitChrome(); renderDegChrome();
  const pk = dirState.pick;
  const inUnits = () => { const set = new Set(dirState.depts);
    return PIS.reduce((n,p)=>n+((p.d||[]).some(d=>set.has(d))?1:0), 0); };
  if(pk.length===1){
    $('#dirHead').textContent = pk[0].label;
    $('#dirLede').innerHTML = esc(INSTS[pk[0].ii].label)+' &nbsp;·&nbsp; '+plural(inUnits(),'investigator')+' listed in this unit. '+
      '<a href="#" id="clearDept">Back to all units</a>';
  } else if(pk.length>1){
    $('#dirHead').textContent = 'Directory';
    $('#dirLede').innerHTML = plural(pk.length,'unit')+' together &nbsp;·&nbsp; '+plural(inUnits(),'investigator')+
      ' listed in any of them. <a href="#" id="clearDept">Back to all units</a>';
  } else if(dirState.saved){
    $('#dirHead').textContent = 'Saved';
    const away = starItems.size - STARRED.size;
    $('#dirLede').innerHTML = (STARRED.size
        ? plural(STARRED.size,'investigator')+' saved. Your list stays in this browser when you refresh, close it or come back later. '+
          (away>0 ? plural(away,'saved person','saved people')+' not in this version of the data '+(away===1?'is':'are')+' kept for later. ' : '')+
          '<a href="#" id="copySavedLink">Copy a link to this list</a> to open it on another device or browser. '
        : 'Nobody saved yet. ')+'<a href="#" id="clearSaved">Show everyone</a>';
  } else {
    $('#dirHead').textContent = 'Directory';
    $('#dirLede').textContent = 'Search every investigator by name, unit, topic, or anything written in their lab description.';
  }
  let rows = dirFilter();
  const s = dirState.sort;
  rows.sort((a,b)=>
    s==='money' ? (b.m||0)-(a.m||0) :
    s==='pubs'  ? ((b.p||[]).length-(a.p||[]).length) || a.n.localeCompare(b.n) :
    s==='dept'  ? ((a.units[0]||{n:'zz'}).n).localeCompare((b.units[0]||{n:'zz'}).n) || a.n.localeCompare(b.n) :
    a.n.localeCompare(b.n));
  const per = 60, pages = Math.max(1, Math.ceil(rows.length/per));
  dirState.page = Math.min(dirState.page, pages-1);
  const slice = rows.slice(dirState.page*per, dirState.page*per+per);
  const right = p => s==='pubs' ? plural((p.p||[]).length,'paper')
                   : (p.m ? fmtM(p.m) : (p.a ? plural(p.a,'grant') : '<span class="nil">none</span>'));
  $('#dOut').innerHTML = rows.length
    ? '<div class="rows">'+slice.map(p=>rowHTML(p,right(p))).join('')+'</div>'+
      '<div class="pager"><button id="pPrev"'+(dirState.page?'':' disabled')+'>← previous</button>'+
      '<button id="pNext"'+(dirState.page<pages-1?'':' disabled')+'>next →</button>'+
      '<span class="sp">'+plural(rows.length,'result')+' · page '+(dirState.page+1)+' of '+pages+'</span></div>'
    : dirState.saved && !STARRED.size
      ? '<div class="empty"><b>No saved investigators yet</b>Use the star beside any name, in a list, on a profile or in the graph\u2019s panel, and they are kept here.</div>'
      : '<div class="empty"><b>Nobody matches that</b>Every word has to appear somewhere in the record. Try fewer of them, or clear the school and setting filters.</div>';
  const pv=$('#pPrev'), nx=$('#pNext');
  if(pv) pv.onclick=()=>{dirState.page--;renderDirectory();MAIN && (MAIN.scrollTop=0);};
  if(nx) nx.onclick=()=>{dirState.page++;renderDirectory();MAIN && (MAIN.scrollTop=0);};
  const cd=$('#clearDept');
  if(cd) cd.onclick=e=>{e.preventDefault();dirState.pick=[];dirState.dept=-1;dirState.depts=null;renderDirectory();};
  const cs=$('#clearSaved');
  if(cs) cs.onclick=e=>{e.preventDefault();dirState.saved=false;renderDirectory();renderSavedChrome();};
  const cl=$('#copySavedLink');
  if(cl) cl.onclick=async e=>{
    e.preventDefault();
    const link = starLink(); let ok = false;
    try{ await navigator.clipboard.writeText(link); ok = true; }catch(err){}
    if(!ok){ window.prompt('Copy this link to open your saved list elsewhere:', link); return; }
    cl.textContent = 'Link copied'; setTimeout(()=>{ if(cl.isConnected) cl.textContent = 'Copy a link to this list'; }, 2200);
  };
}
renderDirectory();


//@endregion j32-L8705
//@region j42-L18164
/* v103 R4: display-only topic terms and Directory filter ergonomics. */
const ATLAS_KW = (() => {
  const el = document.getElementById('atlaskw');
  if(!el) return {people:{}};
  try{ return JSON.parse(el.textContent || '{"people":{}}'); }catch(e){ return {people:{}}; }
})();
function kwDisplay(p){
  const id = p && typeof p.id === 'number' ? p.id : PIS.indexOf(p);
  const tids = (ATLAS_KW.people && ATLAS_KW.people[String(id)]) || [];
  return tids.map(t => VOCAB[t]).filter(Boolean).slice(0, 3);
}
const v103R4BaseTopicLine = topicLine;
topicLine = function(p){
  return kwDisplay(p).join(' · ');
};
function v103R4DirPhysOn(){
  const el = document.getElementById('dPhys');
  return !!(el && el.checked);
}
const v103R4BaseRowHTML = rowHTML;
rowHTML = function(p, right, why){
  const physicianRow = v103R4DirPhysOn() && !!physEntry(p.id);
  const emptyGrants = /^(\s*|\s*<span class="nil">none<\/span>\s*|\s*none\s*)$/i.test(String(right || ''));
  const displayRight = emptyGrants ? '' : right;
  let h = v103R4BaseRowHTML(p, physicianRow ? displayRight : right, why);
  if(emptyGrants){
    h = h.replace('<div class="rt">', '<div class="rt" data-empty-grants="true">');
  }
  const kws = esc(kwDisplay(p).join(' · '));
  h = h.replace(/<div class="kw">[\s\S]*?<\/div>/, '<div class="kw">'+kws+'</div>');
  if(physicianRow){
    h = h.replace(/<div class="why-row l8-tellrow">[\s\S]*?Know this lab\?[\s\S]*?<\/div>(?=<\/div>$)/, '');
  }
  return h;
};
function v103R4ActiveDirFilters(){
  const chips = [];
  const add = (key, label, clear) => chips.push({key, label, clear});
  if(String(dirState.q || '').trim()) add('q', 'Search: ' + String(dirState.q).trim(), () => { dirState.q = ''; const el = $('#dQ'); if(el) el.value = ''; });
  if(+dirState.inst >= 0) add('inst', INSTS[+dirState.inst].k, () => { dirState.inst = -1; $('#dInst').value = '-1'; });
  if(dirState.pick && dirState.pick.length) add('unit', plural(dirState.pick.length, 'unit'), () => { dirState.pick = []; });
  if(+dirState.lab !== -1) add('lab', $('#dLab').selectedOptions[0].textContent, () => { dirState.lab = -1; $('#dLab').value = '-1'; });
  if(v103R4DirPhysOn()) add('phys', 'Clinical view', () => { $('#dPhys').checked = false; });
  if($('#dInclU') && $('#dInclU').checked) add('inclu', 'Include unconfirmed', () => { $('#dInclU').checked = false; });
  if($('#dSpec') && $('#dSpec').value) add('spec', $('#dSpec').selectedOptions[0].textContent.replace(/\s+\d[\d,]*$/, ''), () => { $('#dSpec').value = ''; dirState.spec = ''; });
  if(dirState.deg) add('deg', $('#dDegH').textContent || 'Degree', () => { dirState.deg = 0; });
  if(dirState.ug) add('ug', $('#dUg').selectedOptions[0].textContent, () => { dirState.ug = ''; $('#dUg').value = ''; });
  if(dirState.gd) add('gd', $('#dGd').selectedOptions[0].textContent, () => { dirState.gd = ''; $('#dGd').value = ''; });
  return chips;
}
function v103R4ClearDirectory(){
  dirState.q = '';
  dirState.inst = -1;
  dirState.lab = -1;
  dirState.ug = '';
  dirState.gd = '';
  dirState.status = '';
  dirState.dept = -1;
  dirState.depts = null;
  dirState.pick = [];
  dirState.deg = 0;
  dirState.spec = '';
  dirState.page = 0;
  ['dQ','dInst','dLab','dUg','dGd','dSort'].forEach(id => {
    const el = $('#' + id);
    if(!el) return;
    if(id === 'dQ') el.value = '';
    else if(id === 'dInst' || id === 'dLab') el.value = '-1';
    else if(id === 'dSort') el.value = dirState.sort || 'name';
    else el.value = '';
  });
  ['dPhys','dInclU'].forEach(id => { const el = $('#' + id); if(el) el.checked = false; });
  const spec = $('#dSpec');
  if(spec) spec.value = '';
}
function v103R4SyncDirectoryTools(){
  const searchrow = document.querySelector('#v-directory .searchrow');
  const toggle = $('#dFiltersToggle');
  const chipsBox = $('#dChips');
  if(!searchrow || !toggle || !chipsBox) return;
  const chips = v103R4ActiveDirFilters();
  toggle.textContent = chips.length ? 'Filters · ' + chips.length : 'Filters';
  if(!searchrow.dataset.collapsed) searchrow.dataset.collapsed = window.matchMedia('(max-width: 600px)').matches ? 'true' : 'false';
  if(!chips.length){
    chipsBox.hidden = true;
    chipsBox.innerHTML = '';
    return;
  }
  chipsBox.hidden = false;
  chipsBox.innerHTML = chips.map((c, i) => '<button type="button" class="chip" data-chip="'+i+'"><span>'+esc(c.label)+'</span><b>×</b></button>').join('')+
    '<button type="button" id="dClearAll">Clear all</button>';
}
const v103R4BaseRenderDirectory = renderDirectory;
renderDirectory = function(){
  v103R4BaseRenderDirectory();
  const rows = dirFilter();
  if(!rows.length && !dirState.saved){
    $('#dOut').innerHTML = '<div class="empty"><b>No one matches these filters.</b><button type="button" id="dEmptyClear">Clear all</button></div>';
    const b = $('#dEmptyClear');
    if(b) b.onclick = () => { v103R4ClearDirectory(); renderDirectory(); };
  }
  v103R4SyncDirectoryTools();
};
if($('#dFiltersToggle')){
  $('#dFiltersToggle').addEventListener('click', () => {
    const row = document.querySelector('#v-directory .searchrow');
    row.dataset.collapsed = row.dataset.collapsed === 'true' ? 'false' : 'true';
  });
}
if($('#dChips')){
  $('#dChips').addEventListener('click', e => {
    const clearAll = e.target.closest('#dClearAll');
    if(clearAll){ v103R4ClearDirectory(); renderDirectory(); return; }
    const chip = e.target.closest('[data-chip]');
    if(!chip) return;
    const entry = v103R4ActiveDirFilters()[+chip.dataset.chip];
    if(entry && entry.clear) entry.clear();
    dirState.page = 0;
    renderDirectory();
  });
}
window.addEventListener('resize', () => {
  const row = document.querySelector('#v-directory .searchrow');
  if(row && !window.matchMedia('(max-width: 600px)').matches) row.dataset.collapsed = 'false';
  v103R4SyncDirectoryTools();
});
v103R4SyncDirectoryTools();
renderDirectory();


/* v103 R6: keep the mobile Directory filter disclosure state accessible. */
function v103R6SyncDirFilterToggle(){
  const row = document.getElementById('dFilterGrid');
  const toggle = document.getElementById('dFiltersToggle');
  if(!row || !toggle) return;
  toggle.setAttribute('aria-expanded', String(row.dataset.collapsed !== 'true'));
}
const v103R6BaseSyncDirectoryTools = v103R4SyncDirectoryTools;
v103R4SyncDirectoryTools = function(){
  v103R6BaseSyncDirectoryTools();
  v103R6SyncDirFilterToggle();
};
const v103R6FiltersToggle = document.getElementById('dFiltersToggle');
if(v103R6FiltersToggle){
  v103R6FiltersToggle.addEventListener('click', v103R6SyncDirFilterToggle);
}
v103R6SyncDirFilterToggle();


/* v103 R8: Faculty page = faculty-sourced link, and reader copy says Department / center. */
function v103R8IsProviderUrl(url){
  return /(?:emoryhealthcare\.org|choa\.org)/i.test(String(url || ''));
}
v103QDisplayedProfileUrl = function(p){
  const legacy = p && p.u ? String(p.u) : '';
  if(legacy && !v103R8IsProviderUrl(legacy)) return legacy;
  const rawFaculty = v103QRawFacultyLink(p);
  return rawFaculty && !v103R8IsProviderUrl(rawFaculty) ? rawFaculty : '';
};
facultyLink = function(p){
  const raw = v103QDisplayedProfileUrl(p);
  return raw && !deadLink(raw) ? linkFix(raw) : '';
};
profileLinkHTML = function(p){
  const id = PIS.indexOf(p);
  const clinical = id >= 0 ? v103QClinicalProfileRows(id) : '';
  const raw = v103QDisplayedProfileUrl(p);
  if(!raw) return clinical;
  if(deadLink(raw)){
    return clinical + '<dt>Profile</dt><dd><span class="phys-link-unavailable">Profile link unavailable</span></dd>';
  }
  const url = linkFix(raw);
  return clinical + '<dt>Profile</dt><dd><a href="'+esc(url)+'" target="_blank" rel="noopener">Faculty page</a>'+(facultyFormer(p)?'<p class="field-note">This profile may no longer be at Emory.</p>':'')+'</dd>';
};
const v103R8TextMap = [
  [/\bUnits\b/g, 'Department / center'],
  [/\bAny unit\b/g, 'Any department or center'],
  [/\bChoose units\b/g, 'Choose departments or centers'],
  [/\bFilter units\b/g, 'Filter departments or centers'],
  [/\bSelected units\b/g, 'Selected departments or centers'],
  [/\bBack to all units\b/g, 'Back to all departments and centers'],
  [/\bOpen a unit\b/g, 'Open a department or center'],
  [/\bUnit\b/g, 'Department'],
  [/\bunit's\b/g, 'department or center\'s'],
  [/\bunits\b/g, 'departments or centers'],
  [/\bunit\b/g, 'department or center']
];
function v103R8Copy(s){
  let out = String(s || '');
  v103R8TextMap.forEach(([re, to]) => { out = out.replace(re, to); });
  return out;
}
function v103R8ApplyCopy(root){
  const host = root || document;
  host.querySelectorAll('#dUnitL,#dUnit,#dUnitPop,#dUnitQ,#dUnitChips,#dirLede,#dSort option[value="dept"],#findLede,#v-atlas,#v-graph').forEach(el => {
    if(el.childNodes.length === 1 && el.firstChild && el.firstChild.nodeType === Node.TEXT_NODE){
      el.textContent = v103R8Copy(el.textContent);
    }
    ['aria-label','placeholder','title'].forEach(a => {
      if(el.hasAttribute && el.hasAttribute(a)) el.setAttribute(a, v103R8Copy(el.getAttribute(a)));
    });
  });
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
    acceptNode(node){
      const p = node.parentElement;
      if(!p || p.closest('script,style,.pubs,.ev-item,.bio,.desc,.sheet')) return NodeFilter.FILTER_REJECT;
      if(!p.closest('#v-atlas,#v-find,#v-directory,#v-graph')) return NodeFilter.FILTER_REJECT;
      return /\bunits?\b/i.test(node.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  const nodes = [];
  while(walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(n => { n.nodeValue = v103R8Copy(n.nodeValue); });
}
function v103R8UnitLabel(count, one){
  if(!count) return 'Any department or center';
  if(count === 1) return one;
  return count + ' selected';
}
function v103R8RenderDirUnitList(){
  const q = $('#dUnitQ').value.trim().toLowerCase();
  const picked = new Set(dirState.pick.map(it=>it.key));
  const blocks = [];
  const optionHtml = it => '<label class="dunit-opt" tabindex="-1" role="option" data-selected="'+String(picked.has(it.key))+'"><input type="checkbox" data-k="'+esc(it.key)+'"'+(picked.has(it.key)?' checked':'')+'>'+
    '<span>'+esc(it.label)+'</span><small>'+fmtN(it.n)+'</small></label>';
  const selected = dirUnitOptions().flatMap(b=>b.items).filter(it=>picked.has(it.key) && (!q || it.label.toLowerCase().includes(q)));
  if(selected.length) blocks.push('<div class="dunit-h">Selected</div>'+selected.sort((a,b)=>a.label.localeCompare(b.label)).map(optionHtml).join(''));
  dirUnitOptions()
    .filter(b=>dirState.inst<0 || b.ii===dirState.inst)
    .forEach(b=>{
      const items = b.items.filter(it=>!picked.has(it.key) && (!q || it.label.toLowerCase().includes(q)));
      if(items.length) blocks.push('<div class="dunit-h">'+esc(INSTS[b.ii].label)+'</div>'+items.map(optionHtml).join(''));
    });
  $('#dUnitList').innerHTML = blocks.join('') || '<div class="dunit-none">No department or center by that name'+(dirState.inst>=0?' in this school':'')+'.</div>';
}
renderDirUnitList = v103R8RenderDirUnitList;
renderUnitChrome = function(){
  const pk = dirState.pick || [], btn = $('#dUnit');
  btn.textContent = v103R8UnitLabel(pk.length, pk[0] && pk[0].label);
  btn.title = pk.map(it=>it.label).join(', ');
  const ch = $('#dUnitChips');
  ch.hidden = !pk.length;
  ch.innerHTML = pk.map((it,k)=>'<button type="button" class="dunit-chip" data-i="'+k+'" aria-label="Remove '+esc(it.label)+'">'+
    esc(it.label)+' <b aria-hidden="true">×</b></button>').join('');
};
const v103R8BaseRenderDirectory = renderDirectory;
renderDirectory = function(){
  v103R8BaseRenderDirectory();
  if(dirState.pick && dirState.pick.length === 1){
    $('#dirLede').innerHTML = $('#dirLede').innerHTML.replace(/listed in this unit/i, 'listed in this department or center').replace(/Back to all units/g, 'Back to all departments and centers');
  }else if(dirState.pick && dirState.pick.length > 1){
    $('#dirLede').innerHTML = $('#dirLede').innerHTML.replace(/units/g, 'departments or centers').replace(/unit/g, 'department or center');
  }else if(!dirState.saved){
    $('#dirLede').textContent = 'Search every investigator by name, department, center, topic, or anything written in their lab description.';
  }
  v103R8ApplyCopy(document.getElementById('v-directory'));
};
document.addEventListener('keydown', e => {
  const pop = $('#dUnitPop');
  if(e.target === $('#dUnit') && (e.key === 'Enter' || e.key === ' ')){
    e.preventDefault();
    setUnitPop(true);
    return;
  }
  if(!pop || pop.hidden || !e.target.closest('#dUnitPop')) return;
  const opts = [...document.querySelectorAll('#dUnitList .dunit-opt')];
  const activeOpt = document.activeElement.closest && document.activeElement.closest('#dUnitList .dunit-opt');
  const i = opts.indexOf(activeOpt || document.activeElement);
  if(e.key === 'Escape'){ e.preventDefault(); setUnitPop(false); $('#dUnit').focus(); return; }
  if(e.key === 'ArrowDown'){ e.preventDefault(); (opts[Math.min(opts.length - 1, i + 1)] || opts[0] || $('#dUnitQ')).focus(); }
  if(e.key === 'ArrowUp'){ e.preventDefault(); (i <= 0 ? $('#dUnitQ') : opts[i - 1]).focus(); }
  if(e.key === 'Enter' && i >= 0){ e.preventDefault(); const cb = opts[i].querySelector('input'); if(cb) cb.click(); opts[i].focus(); }
});
['#dUnit','#dUnitPop','#dUnitQ','#dUnitChips'].forEach(sel => {
  const el = document.querySelector(sel);
  if(el) ['aria-label','placeholder','title'].forEach(a => { if(el.hasAttribute(a)) el.setAttribute(a, v103R8Copy(el.getAttribute(a))); });
});
if($('#dUnitL')) $('#dUnitL').textContent = 'Department / center';
if($('#dUnit')) $('#dUnit').textContent = 'Any department or center';
if($('#dUnitPop')) $('#dUnitPop').setAttribute('aria-label', 'Choose departments or centers');
if($('#dUnitQ')){ $('#dUnitQ').placeholder = 'Filter departments or centers'; $('#dUnitQ').setAttribute('aria-label', 'Filter departments or centers'); }
if($('#dUnitChips')) $('#dUnitChips').setAttribute('aria-label', 'Selected departments or centers');
if($('#gSearch')) $('#gSearch').setAttribute('aria-label', 'Center the graph on someone by name');
if($('#fKeepUnc')) $('#fKeepUnc').setAttribute('aria-label', 'Include unclassified lab-setting predictions');
renderDirectory();
v103R8ApplyCopy(document);



//@endregion j42-L18164
//@region j42-L19571
/* v103 R13: clamp Directory department / center picker to the viewport. */
function v103R13ClampUnitPop(){
  const pop = $('#dUnitPop');
  const btn = $('#dUnit');
  const wrap = $('#dUnitWrap');
  if(!pop || !btn || !wrap || pop.hidden) return;
  if(window.matchMedia('(max-width:600px)').matches){
    pop.style.left = '';
    pop.style.right = '';
    return;
  }
  pop.style.right = 'auto';
  pop.style.left = '0px';
  const margin = 12;
  const popRect = pop.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const minLeft = margin;
  const maxLeft = Math.max(margin, window.innerWidth - popRect.width - margin);
  const targetLeft = Math.min(Math.max(btn.getBoundingClientRect().left, minLeft), maxLeft);
  pop.style.left = Math.round(targetLeft - wrapRect.left) + 'px';
}
const v103R13BaseSetUnitPop = setUnitPop;
setUnitPop = function(open){
  v103R13BaseSetUnitPop(open);
  v103R13ClampUnitPop();
};
window.addEventListener('resize', v103R13ClampUnitPop);
v103R13ClampUnitPop();


/* v103 R25: compact Directory layout without changing data, filters or ranking. */
function v103R25MakeGroup(title, nodes, open){
  const d = document.createElement('details');
  d.className = 'd-r25-group';
  if(open) d.open = true;
  const s = document.createElement('summary');
  s.textContent = title;
  const body = document.createElement('div');
  body.className = 'd-r25-body';
  nodes.filter(Boolean).forEach(n => body.appendChild(n));
  // a field label that only repeats the group title is kept for screen readers but not shown twice
  const norm = x => String(x || '').trim().toLowerCase();
  body.querySelectorAll('.f label').forEach(l => { if(norm(l.textContent) === norm(title)) l.classList.add('d-r25-dup'); });
  d.appendChild(s);
  d.appendChild(body);
  return d;
}
function v103R25VisibleControl(id){
  const n = v103R25Control(id);
  if(n) n.hidden = false;
  return n;
}
function v103R25Control(id){
  const el = document.getElementById(id);
  return el ? el.closest('.f') : null;
}
function v103R25ActiveCount(){
  return typeof v103R4ActiveDirFilters === 'function' ? v103R4ActiveDirFilters().length : 0;
}
function v103R25StudentToggles(){
  const wrap = document.createElement('div');
  wrap.id = 'dR25Students';
  wrap.className = 'd-r25-toggles';
  [['ug', 'yes', 'Takes undergrads'], ['ug', 'many', 'Takes 3+ undergrads (my notes)'], ['gd', 'any', 'Takes grad students']].forEach(([k, v, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'd-r25-toggle';
    b.dataset.k = k;
    b.dataset.v = v;
    b.setAttribute('aria-pressed', 'false');
    b.textContent = label;
    wrap.appendChild(b);
  });
  wrap.addEventListener('click', e => {
    const b = e.target.closest('button[data-k]');
    if(!b) return;
    const sel = document.getElementById(b.dataset.k === 'gd' ? 'dGd' : 'dUg');
    if(!sel) return;
    sel.value = b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.v;
    sel.dispatchEvent(new Event('change', {bubbles: true}));
    v103R25SyncStudentToggles();
  });
  return wrap;
}
function v103R25SyncStudentToggles(){
  const ug = (document.getElementById('dUg') || {}).value || '', gd = (document.getElementById('dGd') || {}).value || '';
  document.querySelectorAll('#dR25Students button[data-k]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.k === 'gd' ? gd : ug) === b.dataset.v)));
}
function v103R25Placed(node){
  if(node && node.style) node.style.gridArea = 'auto';
  return node;
}
function v103R25SyncUndergradOptions(){
  const d = document.getElementById('dUg');
  if(!d) return;
  if(!d.querySelector('option[value="sure"]')){
    d.insertAdjacentHTML('beforeend', '<option value="sure">Mentored undergrads (symposium or honors thesis)</option>');
  }
  const wanted = [
    ['', 'Any'],
    ['yes', 'Takes undergrads (symposium, honors thesis or my notes)'],
    ['many', 'Reported by 3+ students (my notes)']
  ];
  const current = d.value;
  d.innerHTML = wanted.map(([value, label]) => '<option value="'+value+'">'+label+'</option>').join('');
  d.value = wanted.some(([value]) => value === current) ? current : '';
  const f = d.closest('.f');
  if(f) f.hidden = false;
}
const v103R25BaseUgPass = ugPass;
ugPass = function(p, mode){
  if(mode === 'sure') return !!sureHist(p);
  if(mode === 'yes') return !!sureHist(p) || v103R25BaseUgPass(p, mode);
  return v103R25BaseUgPass(p, mode);
};
function v103R25InitDirectory(){
  const host = document.getElementById('v-directory');
  const grid = document.getElementById('dFilterGrid');
  const out = document.getElementById('dOut');
  if(!host || !grid || !out || document.getElementById('dR25Layout')) return;
  v103R25SyncUndergradOptions();
  const toggle = document.getElementById('dFiltersToggle');
  const insertBefore = toggle ? toggle.nextSibling : out;
  const layout = document.createElement('div');
  layout.id = 'dR25Layout';
  const aside = document.createElement('aside');
  aside.id = 'dR25Filters';
  aside.setAttribute('aria-label', 'Directory filters');
  const main = document.createElement('div');
  main.id = 'dR25Main';
  const toolbar = document.createElement('div');
  toolbar.id = 'dR25Toolbar';
  const summary = document.createElement('div');
  summary.id = 'dR25Summary';
  summary.innerHTML = '<span><span id="dResultCount"></span><span id="dR25FilteredCount"></span></span><button type="button" id="dR25Reset">Reset all</button>';
  const link = document.createElement('p');
  link.id = 'dR25FindLink';
  link.innerHTML = 'Looking for a topic? <a href="#find" data-open="find">Try Find.</a>';
  const q = document.getElementById('dQWrap');
  const sort = document.getElementById('dSortWrap');
  if(q) toolbar.appendChild(v103R25Placed(q));
  if(sort) toolbar.appendChild(v103R25Placed(sort));
  toolbar.appendChild(summary);
  const chips = document.getElementById('dChips');
  const unitChips = document.getElementById('dUnitChips');
  const deg = document.querySelector('#v-directory .ddeg');
  const ugHint = document.createElement('div');
  ugHint.className = 'd-r25-hint';
  ugHint.textContent = 'my notes = answers you saved in My experience';
  grid.appendChild(v103R25MakeGroup('Where', [v103R25Placed(v103R25VisibleControl('dInst')), v103R25Placed(document.getElementById('dUnitWrap'))], true));
  grid.appendChild(v103R25MakeGroup('Lab setting', [v103R25Placed(v103R25VisibleControl('dLab'))], true));
  grid.appendChild(v103R25MakeGroup('Training', [v103R25Placed(deg)], true));
  [v103R25Control('dGd'), v103R25Control('dUg')].forEach(f => { if(f) f.classList.add('d-r25-hidectl'); });
  ugHint.textContent = '3+ and my notes = answers you saved in My experience';
  grid.appendChild(v103R25MakeGroup('Takes students', [v103R25StudentToggles(), v103R25Control('dGd'), v103R25Control('dUg'), ugHint], true));
  aside.appendChild(grid);
  main.appendChild(toolbar);
  if(unitChips) main.appendChild(unitChips);
  if(chips) main.appendChild(chips);
  main.appendChild(link);
  main.appendChild(out);
  layout.appendChild(aside);
  layout.appendChild(main);
  host.insertBefore(layout, insertBefore);
  const reset = document.getElementById('dR25Reset');
  if(reset) reset.addEventListener('click', () => { v103R4ClearDirectory(); renderDirectory(); });
  v103R33BindFit(layout);
}
// R33: size the two-pane layout to the space left below the Directory header, so filters and names
// each scroll on their own from the first view (no page scroll needed to reach the bottom of either)
function v103R33Scroller(el){
  for(let e = el.parentElement; e; e = e.parentElement){ const o = getComputedStyle(e).overflowY; if(o === 'auto' || o === 'scroll') return e; }
  return document.scrollingElement;
}
function v103R33Fit(){
  const layout = document.getElementById('dR25Layout');
  if(!layout) return;
  if(window.innerWidth < 901 || !layout.offsetParent){ layout.style.removeProperty('--dir-fit'); return; }
  const sc = v103R33Scroller(layout);
  const vh = sc === document.scrollingElement ? window.innerHeight : sc.clientHeight;
  const scTop = sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top;
  const top = layout.getBoundingClientRect().top - scTop + sc.scrollTop;
  const left = vh - top - 12;
  layout.style.setProperty('--dir-fit', Math.round(left >= 420 ? left : vh - 24) + 'px');
}
function v103R33BindFit(layout){
  let raf = 0;
  const queue = () => { if(raf) return; raf = requestAnimationFrame(() => { raf = 0; v103R33Fit(); }); };
  window.addEventListener('resize', queue);
  window.addEventListener('hashchange', () => setTimeout(queue, 60));
  document.addEventListener('click', () => setTimeout(queue, 60), true);
  if(window.ResizeObserver){ const ro = new ResizeObserver(queue); ro.observe(document.getElementById('v-directory')); const sc = v103R33Scroller(layout); if(sc && sc.nodeType === 1) ro.observe(sc); }
  queue();
}
function v103R25FilterBreakpoint(){
  return window.matchMedia('(max-width: 900px)').matches;
}
function v103R25RestoreFindNativePhysFilters(){
  const bar = document.querySelector('#v-find .fx-pillbar');
  const phys = document.getElementById('fPhysWrap');
  const incl = document.getElementById('fPhysFilters');
  const physAlias = document.getElementById('fxPhysButton');
  const inclAlias = document.getElementById('fxInclButton');
  if(bar && phys && phys.parentNode !== bar) bar.insertBefore(phys, physAlias || bar.firstChild);
  if(bar && incl && incl.parentNode !== bar) bar.insertBefore(incl, inclAlias || null);
  // the Clinical-view / Include-unconfirmed pills are shown by the Find layer (the native checkboxes stay visually hidden)
  const physBox = document.getElementById('fPhys');
  if(physBox && !physBox.dataset.r25ResetBound){
    physBox.dataset.r25ResetBound = '1';
    physBox.addEventListener('change', () => {
      if(!physBox.checked && typeof findState === 'object' && findState) findState.ran = false;
      setTimeout(v103R25StabilizeResearchOrder, 180);
    });
  }
  const run = document.getElementById('fRun');
  if(run && !run.dataset.r25OrderBound){
    run.dataset.r25OrderBound = '1';
    run.addEventListener('click', () => {
      setTimeout(v103R25StabilizeResearchOrder, 0);
      setTimeout(v103R25StabilizeResearchOrder, 180);
    }, true);
  }
  if(!document.documentElement.dataset.r25FindOrderBound){
    document.documentElement.dataset.r25FindOrderBound = '1';
    document.addEventListener('click', e => {
      if(!e.target || !e.target.closest || !e.target.closest('#fRun')) return;
      setTimeout(v103R25StabilizeResearchOrder, 0);
      setTimeout(v103R25StabilizeResearchOrder, 180);
    }, true);
  }
}
const v103R25ResearchOrderCache = new Map();
const v103R25BaseRunFind = runFind;
function v103R25StabilizeResearchOrder(){
  const physBox = document.getElementById('fPhys');
  if(physBox && physBox.checked) return;
  const q = (document.getElementById('fTopics') && document.getElementById('fTopics').value || '').trim();
  if(!q) return;
  const rows = [...document.querySelectorAll('#fOut .row[data-p]')];
  if(!rows.length) return;
  const g = id => { const el = document.getElementById(id); return el ? (el.type === 'checkbox' ? String(el.checked) : el.value) : ''; };
  const key = fold(q) + '|' + [findLab, findUg, findStatus, gdFilter, g('fSettings'), g('fNames'), g('fKeepUnc')].join('|');   // the order is only remembered for the same filters
  const ids = rows.map(r => r.dataset.p);
  const cached = v103R25ResearchOrderCache.get(key);
  if(!cached){
    v103R25ResearchOrderCache.set(key, ids);
    return;
  }
  const rank = new Map(cached.map((id, i) => [id, i]));
  const parent = rows[0].parentNode;
  rows.sort((a, b) => (rank.get(a.dataset.p) ?? 1e9) - (rank.get(b.dataset.p) ?? 1e9));
  rows.forEach(r => parent.appendChild(r));
}
runFind = function(){
  v103R25BaseRunFind();
  v103R25StabilizeResearchOrder();
  setTimeout(v103R25StabilizeResearchOrder, 0);
  setTimeout(v103R25StabilizeResearchOrder, 180);
};
function v103R25SyncDirectory(){
  v103R25InitDirectory();
  v103R25SyncUndergradOptions();
  v103R25RestoreFindNativePhysFilters();
  const row = document.getElementById('dFilterGrid');
  const toggle = document.getElementById('dFiltersToggle');
  if(row && toggle){
    if(!row.dataset.r25Touched){
      row.dataset.collapsed = v103R25FilterBreakpoint() ? 'true' : 'false';
      row.dataset.r25Touched = '1';
    }
    if(!v103R25FilterBreakpoint()) row.dataset.collapsed = 'false';
    toggle.setAttribute('aria-expanded', String(row.dataset.collapsed !== 'true'));
    const active = v103R25ActiveCount();
    toggle.textContent = active ? 'Filters (' + active + ')' : 'Filters';
  }
  v103R25SyncStudentToggles();
  const count = document.getElementById('dResultCount');
  if(count){
    const n = dirFilter().length;
    count.textContent = plural(n, 'investigator');
  }
  const filtered = document.getElementById('dR25FilteredCount');
  if(filtered){
    const n = dirFilter().length, total = PIS.length;
    filtered.textContent = v103R25ActiveCount() ? ' of ' + fmtN(total) : '';
  }
  const reset = document.getElementById('dR25Reset');
  if(reset) reset.hidden = !v103R25ActiveCount();
  const out = document.getElementById('dOut');
  if(out){
    out.querySelectorAll('.pager .sp').forEach(el => { el.textContent = el.textContent.replace(/\bresult(s)?\b/i, 'investigator$1'); });
  }
}
const v103R25BaseRowHTML = rowHTML;
const v103R25BaseRenderUnitChrome = renderUnitChrome;
renderUnitChrome = function(){
  const btn = document.getElementById('dUnit');
  const chips = document.getElementById('dUnitChips');
  if(!btn || !chips) return;
  v103R25BaseRenderUnitChrome();
};
rowHTML = function(p, right, why){
  if(why) return v103R25BaseRowHTML(p, right, why);
  const units = p.units.length ? p.units.slice(0,2).map(u => esc(u.n)).join(' <span>·</span> ') : '<span>No department listed</span>';
  const degree = p.g ? '<small>'+esc(p.g)+'</small>' : '';
  const emptyRight = /^(\s*|\s*<span class="nil">none<\/span>\s*|\s*none\s*)$/i.test(String(right || ''));
  const displayRight = emptyRight ? '' : right;
  const kws = (typeof kwDisplay === 'function' ? kwDisplay(p) : []).join(' · ');
  const cf = p.cf != null
    ? '<i class="cf cf-'+confLevel(p.cf)+'" title="Lab-setting classification confidence: '+p.cf+'%. '+wdBasis(p)+'"><span>'+p.cf+'%</span><span class="cf-kind">lab</span></i>'
    : (p.fx ? '<i class="cf cf-fix" title="Lab-setting classification corrected by someone who knows the lab">✓<span class="cf-kind">lab</span></i>' : '');
  const specs = (typeof v103R4DirPhysOn === 'function' && v103R4DirPhysOn() && typeof physTagLabels === 'function')
    ? physTagLabels(p.id).slice(0,3)
    : [];
  return '<div class="row'+(hasFacultyStatus(p)?' status-row':'')+(ugInfo(p)?' ug-row':'')+(p.gd&&p.gd.a?' gd-row':'')+(sureHist(p)?' sure-row':'')+(STARRED.has(p.id)?' starred':'')+'" data-p="'+p.id+'" role="group" tabindex="0" aria-label="'+esc(p.n)+', press Enter to open the profile" title="'+esc(labText(p))+'">'+
    '<div class="gc">'+pglyph(p,13)+cf+'</div>'+
    '<div class="nm">'+starBtn(p)+'<span class="d-r25-name">'+esc(p.n)+'</span>'+degree+facultyStatusBadge(p)+ugBadge(p)+gdBadge(p)+'</div>'+
    '<div class="un">'+units+'</div>'+
    '<div class="kw" aria-hidden="true">'+esc(kws)+'</div>'+
    '<div class="rt"'+(emptyRight ? ' data-empty-grants="true"' : '')+'>'+displayRight+'</div>'+
    (specs.length ? '<div class="d-r25-spec">'+esc(specs.join(' · '))+'</div>' : '')+
    (why ? '<div class="why-row">'+why+'</div>' : '')+
    '</div>';
};
const v103R25BaseRenderDirectory = renderDirectory;
renderDirectory = function(){
  v103R25BaseRenderDirectory();
  const out = document.getElementById('dOut');
  if(out && !dirFilter().length && !dirState.saved){
    out.innerHTML = '<div class="empty"><b>No one matches these filters.</b><p>Clear a filter or reset the Directory to browse the full roster.</p><button type="button" id="dEmptyClear">Clear all</button></div>';
    const b = document.getElementById('dEmptyClear');
    if(b) b.onclick = () => { v103R4ClearDirectory(); renderDirectory(); };
  }
  v103R25SyncDirectory();
};
const v103R25Toggle = document.getElementById('dFiltersToggle');
if(v103R25Toggle){
  v103R25Toggle.addEventListener('click', () => {
    const row = document.getElementById('dFilterGrid');
    if(row){
      row.dataset.collapsed = row.dataset.collapsed === 'true' ? 'false' : 'true';
      row.dataset.r25Touched = '1';
      v103R25SyncDirectory();
    }
  });
}
window.addEventListener('resize', v103R25SyncDirectory);
v103R25InitDirectory();
v103R25RestoreFindNativePhysFilters();
renderDirectory();


/* R34: cloud-audit fixes for Directory, landing, profile and Escape behavior. */
function v103R34PanelOpen(){
  const open = sel => { const el = document.querySelector(sel); return !!(el && !el.hidden && !el.classList.contains('off')); };
  return open('#sheet.on') || open('#disc.on') || open('#jump.on') ||
    (document.getElementById('dUnitPop') && !document.getElementById('dUnitPop').hidden) ||
    !!document.querySelector('#v-find .fx-popover:not([hidden]),#fxSuggestions:not([hidden])');
}
document.addEventListener('keydown', e => {
  if(e.key !== 'Escape') return;
  const unitPop = document.getElementById('dUnitPop');
  if(unitPop && !unitPop.hidden){
    e.preventDefault();
    e.stopPropagation();
    unitPop.hidden = true;
    const unit = document.getElementById('dUnit');
    if(unit){
      unit.setAttribute('aria-expanded', 'false');
      unit.focus();
    }
    return;
  }
  if(v103R34PanelOpen()) e.preventDefault();
}, true);
function v103R34ScrollDirTop(){
  const out = document.getElementById('dOut');
  if(out) out.scrollTop = 0;
  const main = document.getElementById('dR25Main') || document.scrollingElement;
  if(main && main.scrollTo) main.scrollTo({top:0, behavior:REDUCE ? 'auto' : 'smooth'});
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#dFiltersToggle');
  if(!b || !window.matchMedia('(max-width: 900px)').matches) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const row = document.getElementById('dFilterGrid');
  if(!row) return;
  row.dataset.collapsed = row.dataset.collapsed === 'true' ? 'false' : 'true';
  row.dataset.r25Touched = '1';
  b.setAttribute('aria-expanded', String(row.dataset.collapsed !== 'true'));
  if(typeof v103R25SyncDirectory === 'function') v103R25SyncDirectory();
}, true);
document.addEventListener('click', e => {
  if(e.target.closest && e.target.closest('#dOut .pager button')) setTimeout(v103R34ScrollDirTop, 0);
}, true);
if(document.getElementById('dSort')){
  document.getElementById('dSort').addEventListener('change', () => setTimeout(v103R34ScrollDirTop, 0));
}
function v103R34SyncUgEffective(){
  const sel = document.getElementById('dUg');
  if(!sel) return;
  const many = !!dirState.ugMany, any = !!dirState.ugAny;
  sel.value = many ? 'many' : (any ? 'yes' : '');
  dirState.ug = sel.value;
}
function v103R34SavedManyNotes(){
  try{ return PIS.some(p => v103R25BaseUgPass(p, 'many')); }catch(e){ return false; }
}
const v103R34BaseClearDirectory = v103R4ClearDirectory;
v103R4ClearDirectory = function(){
  dirState.ugAny = false;
  dirState.ugMany = false;
  v103R34BaseClearDirectory();
};
v103R25SyncStudentToggles = function(){
  if(dirState.ug === 'many') dirState.ugMany = true;
  else if(dirState.ug === 'yes') dirState.ugAny = true;
  document.querySelectorAll('#dR25Students button[data-k]').forEach(b => {
    const on = b.dataset.k === 'gd' ? !!dirState.gd : (b.dataset.v === 'many' ? !!dirState.ugMany : !!dirState.ugAny);
    b.setAttribute('aria-pressed', String(on));
  });
  const group = document.getElementById('dR25Students');
  if(group){ group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Takes students'); }
  const hint = group && group.parentElement ? group.parentElement.querySelector('.d-r25-hint') : null;
  if(hint) hint.textContent = '3+ and my notes = answers you saved in My experience';
};
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#dR25Students button[data-k]');
  if(!b) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if(b.dataset.k === 'gd'){
    const sel = document.getElementById('dGd');
    dirState.gd = dirState.gd ? '' : 'any';
    if(sel) sel.value = dirState.gd;
  }else if(b.dataset.v === 'many'){
    dirState.ugMany = !dirState.ugMany;
  }else{
    dirState.ugAny = !dirState.ugAny;
  }
  v103R34SyncUgEffective();
  dirState.page = 0;
  renderDirectory();
}, true);
function v103R34DegNames(){
  const names = [];
  document.querySelectorAll('#v-directory .ddeg button[aria-pressed="true"]').forEach(b => names.push(b.textContent.trim()));
  return names;
}
const v103R34BaseActiveDirFilters = v103R4ActiveDirFilters;
v103R4ActiveDirFilters = function(){
  const chips = v103R34BaseActiveDirFilters();
  chips.forEach(c => {
    if(c.key === 'deg'){
      const names = v103R34DegNames();
      if(names.length > 1) c.label = names.join(dirState.degAll ? ' and ' : ' or ');
    }
  });
  return chips;
};
let v103R34OpenProfileId = null;
const v103R34BaseOpenProfile = openProfile;
openProfile = function(id){
  v103R34OpenProfileId = id;
  return v103R34BaseOpenProfile(id);
};
function v103R34RefreshOpenProfile(){
  const sh = document.getElementById('sheet');
  if(!sh || !sh.classList.contains('on') || v103R34OpenProfileId == null) return;
  openProfile(v103R34OpenProfileId);
}
['dPhys','fPhys'].forEach(id => { const el = document.getElementById(id); if(el) el.addEventListener('change', () => setTimeout(v103R34RefreshOpenProfile, 0)); });
const v103R34BaseGo = go;
go = function(){
  v103R34BaseGo.apply(this, arguments);
  setTimeout(v103R34RefreshOpenProfile, 0);
};
function v103R34AfterDirectory(){
  const out = document.getElementById('dOut');
  if(out){ out.tabIndex = 0; out.setAttribute('aria-label', 'Investigators'); }
  const q = document.getElementById('dQ');
  const hint = document.getElementById('dDegH');
  if(hint && hint.dataset.toggle === 'true') hint.setAttribute('aria-pressed', String(!!dirState.degAll));
  document.querySelectorAll('#dOut .un').forEach(el => {
    const text = el.textContent.trim();
    const m = text.match(/^(.+?)\s*\/\s*\1$/);
    if(m) el.textContent = m[1];
  });
}
const v103R34BaseRenderDirectory = renderDirectory;
renderDirectory = function(){
  v103R34BaseRenderDirectory();
  v103R34AfterDirectory();
};
v103R34AfterDirectory();



//@endregion j42-L19571
//@region directory-tail

//@endregion directory-tail
