//@region j42-L15019
/* ==V97C-PHYS-BEGIN== */
const ATLAS_PHYS = JSON.parse(document.getElementById('atlasphys').textContent);
const PHYS = ATLAS_PHYS.people || [];
const PHYS_DEG_RX = /(^|[^A-Za-z])(MD|DO|MBBS|MBChB|M\.D\.)(?![A-Za-z])/;
const PHYS_LABEL = {EHC: 'Emory Healthcare profile', CHOA: "Children's (CHOA) profile"};
var findLens = 'research';
let physIndex = null;
let v97cLastPhys = {clinical: [], research: []};

function physEntry(id){
  return PHYS[id] || null;
}
function physConfirmed(id){
  const e = physEntry(id);
  return !!e && e.c === 'P';
}
function physCredential(id){
  const e = physEntry(id);
  return e && e.c === 'P' ? (e.cr || '') : (PIS[id].g || '');
}
function physText(id){
  const p = PIS[id];
  const e = physEntry(id) || {};
  return [e.cr, ...(e.sp || []), ...(e.ia || []), ...(e.h || []), e.pd, ...(p.units || []).map(u => u.n), ...(p.instKeys || []), p.g, p.n].filter(Boolean).join(' ');
}
function physEnsureIndex(){
  if(physIndex){
    return physIndex;
  }
  const map = new Map();
  const terms = [];
  const add = (term, id, weight) => {
    let row = map.get(term);
    if(!row){
      row = {ids: [], ws: [], set: new Set()};
      map.set(term, row);
      terms.push(term);
    }
    row.ids.push(id);
    row.ws.push(weight);
    row.set.add(id);
  };
  PHYS.forEach((e, id) => {
    if(!e || (e.c !== 'P' && e.c !== 'U')){
      return;
    }
    const local = new Map();
    tokens(physText(id)).forEach(raw => {
      const t = stem(raw);
      local.set(t, (local.get(t) || 0) + 1);
    });
    local.forEach((weight, term) => add(term, id, weight));
  });
  terms.sort();
  physIndex = {map, terms};
  return physIndex;
}
function physPrefixTerms(base, idx){
  if(base.length < V95_CONST.PREFIX_MIN_LEN){
    return [];
  }
  const own = idx.map.get(base);
  const ownDf = own ? own.ids.length : 0;
  const found = [];
  for(const t of idx.terms){
    if(t.startsWith(base) && t !== base && /^[a-z]+$/.test(t)){
      found.push([t, idx.map.get(t).ids.length]);
    }
  }
  found.sort((a, b) => b[1] - a[1]);
  const topDf = found.length ? found[0][1] : 0;
  if(ownDf >= V95_CONST.PREFIX_RARE_DF && topDf < ownDf * V95_CONST.PREFIX_DOMINANCE){
    return [];
  }
  return found.slice(0, V95_CONST.TYPO_MAX_CANDIDATES).map(x => x[0]);
}
function physExpandTerms(forms){
  const idx = physEnsureIndex();
  const out = new Set();
  const bases = [...new Set((Array.isArray(forms) ? forms : [forms]).map(f => stem(fold(f))))];
  bases.forEach(base => {
    if(idx.map.has(base)){
      out.add(base);
    }
    const syns = SYN.get(base);
    if(syns){
      syns.forEach(s => {
        if(idx.map.has(s)){
          out.add(s);
        }
      });
    }
  });
  const single = bases.length === 1 && /^[a-z]+$/.test(bases[0]);
  if(single){
    physPrefixTerms(bases[0], idx).forEach(t => out.add(t));
  }
  return [...out];
}
function physConcepts(plan){
  return (plan.concepts || []).map(c => {
    const copy = Object.assign({}, c);
    copy.terms = physExpandTerms(c.label || c.word || '');
    if(c.wordSets){
      copy.wordSets = c.wordSets.map(set => set.map(w => Object.assign({}, w, {terms: physExpandTerms(w.label || w.word || '')})));
    }
    return copy;
  });
}
function physFallbackConcepts(raw){
  return queryUnits(raw).map(unit => {
    const terms = physExpandTerms(unit.label);
    return {label: unit.label, terms, phrase: unit.parts && unit.parts.length > 1 ? unit.label : null, kind: 'topic'};
  }).filter(c => c.terms.length);
}
function physTermHit(id, terms){
  const idx = physEnsureIndex();
  return terms.some(t => {
    const row = idx.map.get(t);
    return row && row.set.has(id);
  });
}
function physPhraseHit(id, phrases){
  const hay = fold(physText(id));
  return phrases.some(ph => phraseRx(ph).test(hay));
}
function physAnswers(id, concept){
  if(concept.kind === KIND_SH || concept.kind === 'phrase'){
    if(physPhraseHit(id, concept.phrases || [])){
      return true;
    }
    if(physTermHit(id, (concept.acronyms || []).map(stem))){
      return true;
    }
    return (concept.wordSets || []).some(set => set.every(c => physAnswers(id, c)));
  }
  return physTermHit(id, concept.terms || []);
}
function physAllowBase(){
  const base = findAllow();
  const physOnly = !!($('#fPhysOnly') && $('#fPhysOnly').checked);
  const confirmedOnly = !!($('#fConfirmedOnly') && $('#fConfirmedOnly').checked);
  return {base, physOnly, confirmedOnly};
}
function physAllowed(id, opts){
  const e = physEntry(id);
  if(!e || (e.c !== 'P' && e.c !== 'U')){
    return false;
  }
  if(opts.base.allow && !opts.base.allow[id]){
    return false;
  }
  if(opts.confirmedOnly && e.c !== 'P'){
    return false;
  }
  if(opts.physOnly && e.c === 'P' && !PHYS_DEG_RX.test(e.cr || '')){
    return false;
  }
  return true;
}
function physScore(id, concepts, plan){
  let answered = 0;
  let bits = 0;
  let score = 0;
  concepts.forEach((c, ci) => {
    const ok = physAnswers(id, c);
    if(ok){
      answered++;
      score += 1000;
      if(ci < 32){
        bits |= 1 << ci;
      }
    }
    (c.terms || []).forEach(t => {
      const row = physEnsureIndex().map.get(t);
      if(row && row.set.has(id)){
        score += 5 / Math.max(1, row.ids.length);
      }
    });
  });
  if(plan.unitIds && unitMatchLevel(id, plan.unitIds)){
    answered = Math.max(answered, needOf(concepts.length || 1));
    score += 100;
  }
  return {answered, bits, score};
}
function runPhysicianFind(){
  V95.seq++;
  const raw = $('#fTopics').value.trim();
  const opts = physAllowBase();
  const q = parseQuery(raw);
  let concepts = physConcepts(q);
  if(raw && !concepts.length){
    concepts = physFallbackConcepts(raw);
  }
  const typedWords = raw ? rawTokens(raw).filter(w => w.length >= 3 && !STOP.has(w)) : [];
  const visibleTyped = id => !typedWords.length || typedWords.some(w => fold(physText(id)).includes(w.slice(0, 4)));
  const clinical = [];
  const research = [];
  if(opts.base.uf && opts.base.uf.miss){
    findState = {ran: true, page: 0, researchPage: 0, sort: 'match', q, uf: opts.base.uf, nf: opts.base.nf, phys: true};
    v97cLastPhys = {clinical: [], research: []};
    $('#fOut').innerHTML = '<div class="empty"><b>No unit matched "' + esc(opts.base.uf.label || '') + '"</b>Clear the school, department or centre filter, or pick one from the list.</div>';
    return;
  }
  let strongResearch = [];
  if(raw){
    try{
      const searchRes = searchAll(q, opts.base.allow);
      strongResearch = (searchRes._strong || []).map(r => r.id);
    }catch(e){
      strongResearch = [];
    }
  }
  const clinicalIds = new Set();
  for(let id = 0; id < PIS.length; id++){
    if(!physAllowed(id, opts)){
      continue;
    }
    if(!raw){
      clinical.push({id, sc: 0, rel: 1, bits: 0});
      clinicalIds.add(id);
      continue;
    }
    const got = physScore(id, concepts, q);
    const needed = needOf(concepts.length);
    if(concepts.length && got.answered >= needed && visibleTyped(id)){
      clinical.push({id, sc: got.score, rel: Math.min(1, got.answered / Math.max(1, concepts.length)), bits: got.bits});
      clinicalIds.add(id);
    }
  }
  if(raw){
    strongResearch.forEach(id => {
      if(!clinicalIds.has(id) && physAllowed(id, opts) && !research.some(r => r.id === id)){
        research.push({id, sc: 0, rel: 0.5, bits: 0});
      }
    });
  }
  const sortRows = arr => arr.sort((a, b) => {
    const ea = physEntry(a.id);
    const eb = physEntry(b.id);
    const ca = ea && ea.c === 'P' ? 0 : 1;
    const cb = eb && eb.c === 'P' ? 0 : 1;
    if(ca !== cb){
      return ca - cb;
    }
    if((findState.sort || 'match') === 'name'){
      return PIS[a.id].n.localeCompare(PIS[b.id].n);
    }
    return b.sc - a.sc || PIS[a.id].n.localeCompare(PIS[b.id].n);
  });
  sortRows(clinical);
  sortRows(research);
  const res = [...clinical, ...research];
  res._concepts = concepts;
  findState = {ran: true, res, page: 0, researchPage: 0, sort: (findState.sort === 'name' ? 'name' : 'match'), q, uf: opts.base.uf, nf: opts.base.nf, filterOnly: !raw, phys: true, clinical, research};
  v97cLastPhys = {clinical: clinical.map(r => r.id), research: research.map(r => r.id)};
  renderPhysicianFind();
}
function physWhyTags(r){
  const concepts = findState.res._concepts || [];
  const out = [];
  concepts.forEach((c, ci) => {
    if(ci < 32 && (r.bits & (1 << ci))){
      out.push('<span class="why-tag">' + esc(c.label || c.word || '') + '</span>');
    }
  });
  return out.slice(0, 7).join('');
}
function physRowHTML(r, group){
  const id = r.id;
  const p = PIS[id];
  const e = physEntry(id);
  const isP = e && e.c === 'P';
  const cred = isP ? (e.cr || '') : (p.g || '');
  const line = isP ? [((e.sp || []).join(' &middot; ')), ((e.h || [])[0] ? '<span class="phys-h">' + esc((e.h || [])[0]) + '</span>' : '')].filter(Boolean).join(' &middot; ')
    : (p.units || []).slice(0, 2).map(u => esc(u.n)).join(' <span>&middot;</span> ');
  const link = isP ? '<a class="phys-link" href="' + esc(e.pu) + '" target="_blank" rel="noopener">' + esc(PHYS_LABEL[e.org] || 'Clinical profile') + '</a>' : '';
  const badge = isP ? '' : '<span class="phys-unconfirmed">Clinical role not confirmed</span>';
  return '<div class="row phys-row' + (STARRED.has(id) ? ' starred' : '') + '" data-p="' + id + '" data-grp="' + esc(group) + '" data-c="' + esc(e.c) + '" role="button" tabindex="0" aria-label="Open ' + esc(p.n) + ' profile">' +
    '<div class="gc">' + pglyph(p, 13) + '</div>' +
    '<div class="nm">' + starBtn(p) + esc(p.n) + (cred ? '<small>' + esc(cred) + '</small>' : '') + '</div>' +
    '<div class="un phys-sp">' + line + '</div>' +
    '<div class="kw">' + badge + link + '</div>' +
    '<div class="rt"><b>' + Math.max(1, Math.round((r.rel || 0) * 100)) + '</b></div>' +
    (physWhyTags(r) ? '<div class="why-row">' + physWhyTags(r) + '</div>' : '') +
    '</div>';
}

/* v103 R7: Find physician rows use plain research-row content; profile sheet keeps clinical details. */
const v103R7BasePhysRowHTML = physRowHTML;
physRowHTML = function(r, group){
  const id = r && typeof r.id === 'number' ? r.id : -1;
  const p = PIS[id];
  const e = physEntry(id);
  if(group === 'directory' || !p || !e){
    return v103R7BasePhysRowHTML(r, group);
  }
  const right = '<b>' + Math.max(1, Math.round((r.rel || 0) * 100)) + '</b>';
  const why = physWhyTags(r);
  if(e.c === 'U'){
    return rowHTML(p, right, why).replace(
      /<div class="kw">[\s\S]*?<\/div>/,
      '<div class="kw"><span class="phys-unconfirmed">Clinical role not confirmed</span></div>'
    );
  }
  if(e.c === 'P'){
    return rowHTML(p, right, why);
  }
  return v103R7BasePhysRowHTML(r, group);
};

function renderPhysicianFind(){
  const clinical = findState.clinical || [];
  const research = findState.research || [];
  if(!clinical.length && !research.length){
    $('#fOut').innerHTML = findState.filterOnly
      ? '<div class="empty"><b>No clinicians matched those filters</b>Clear one condition on the right or pick a broader unit.</div>'
      : '<div class="empty"><b>Nothing matched that</b>Try one fewer clinical term or a broader specialty.</div>';
    return;
  }
  const cond = [];
  if(findState.uf && !findState.uf.miss){
    cond.push(esc(findState.uf.label));
  }
  if($('#fPhysOnly') && $('#fPhysOnly').checked){
    cond.push('physician degree');
  }
  if($('#fConfirmedOnly') && $('#fConfirmedOnly').checked){
    cond.push('confirmed profile');
  }
  const countLine = fmtN(clinical.length) + ' clinical matches' + (research.length ? ' &middot; ' + fmtN(research.length) + ' related through research' : '');
  const head = '<div class="res-head"><div class="eyebrow">' + countLine + '</div>' +
    (cond.length ? '<div class="hint">' + cond.join(' &nbsp;&middot;&nbsp; ') + '</div>' : '') +
    '<div class="sortsel">Sort<select id="fSort">' + [['match', 'Match'], ['name', 'Name']].map(([v, l]) => '<option value="' + v + '"' + ((findState.sort || 'match') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></div></div>';
  const tier = (arr, pageName, title, name) => {
    const pages = Math.max(1, Math.ceil(arr.length / FIND_PER));
    findState[pageName] = Math.max(0, Math.min(findState[pageName] || 0, pages - 1));
    const from = findState[pageName] * FIND_PER;
    const slice = arr.slice(from, from + FIND_PER);
    const heading = name === 'research' ? '<div class="sec">Related through research only</div>' : '';
    return '<div data-tier="' + name + '">' + heading + '<div class="rows">' + slice.map(r => physRowHTML(r, name)).join('') + '</div><div class="pager"><button data-page="' + pageName + '" data-d="-1"' + (findState[pageName] ? '' : ' disabled') + '>previous</button>' +
      '<button data-page="' + pageName + '" data-d="1"' + (findState[pageName] < pages - 1 ? '' : ' disabled') + '>next</button><span class="sp">' + title + ' ' + fmtN(from + 1) + '-' + fmtN(from + slice.length) + ' of ' + fmtN(arr.length) + ' &middot; page ' + (findState[pageName] + 1) + ' of ' + fmtN(pages) + '</span></div></div>';
  };
  $('#fOut').innerHTML = head + (clinical.length ? tier(clinical, 'page', 'clinical', 'clinical') : '') + (research.length ? tier(research, 'researchPage', 'research', 'research') : '');
  $('#fOut').querySelectorAll('button[data-page]').forEach(b => b.onclick = () => { findState[b.dataset.page] += +b.dataset.d; renderPhysicianFind(); });
  const ss = $('#fSort');
  if(ss){
    ss.onchange = () => { findState.sort = ss.value; renderPhysicianFind(); };
  }
}
function clinicalProfileHTML(id){
  const e = physEntry(id);
  if(!e || (e.c !== 'P' && e.c !== 'U')){
    return '';
  }
  if(e.c === 'U'){
    return '<div class="sec">Clinical</div><div class="clinical-sec"><span class="phys-unconfirmed">Clinical role not confirmed</span><p>No Emory Healthcare or Children\'s profile was found for this person.</p></div>';
  }
  const parts = [];
  if((e.sp || []).length){
    parts.push('<p><b>Specialty</b><br>' + esc(e.sp.join(' · ')) + '</p>');
  }
  if((e.ia || []).length){
    parts.push('<p><b>Interests</b><br>' + esc(e.ia.join(' · ')) + '</p>');
  }
  if((e.h || []).length){
    parts.push('<p><b>Hospitals</b><br>' + esc(e.h.join(' · ')) + '</p>');
  }
  if(e.pd){
    parts.push(String(e.pd).split(/\n{2,}/).filter(Boolean).map(x => '<p>' + esc(x) + '</p>').join(''));
  }
  const links = ['<a href="' + esc(e.pu) + '" target="_blank" rel="noopener">' + esc(PHYS_LABEL[e.org] || 'Clinical profile') + '</a>'];
  if(e.pa){
    links.push('<a href="' + esc(e.pa) + '" target="_blank" rel="noopener">' + (e.org === 'EHC' ? "Children's (CHOA) profile" : 'Emory Healthcare profile') + '</a>');
  }
  parts.push('<p>' + links.join(' &middot; ') + '</p>');
  return '<div class="sec">Clinical</div><div class="clinical-sec">' + parts.join('') + '</div>';
}
function setFindLens(next, fromHash){
  findLens = next === 'physician' ? 'physician' : 'research';
  const lens = $('#fLens');
  if(lens){
    lens.querySelectorAll('button[data-lens]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lens === findLens)));
  }
  const phys = findLens === 'physician';
  if($('#fPhysFilters')){
    $('#fPhysFilters').hidden = !phys;
  }
  if($('#fLabWrap')){
    $('#fLabWrap').hidden = phys;
  }
  syncPhysToggle();
  findState.sort = findState.sort === 'name' ? 'name' : 'match';
  if(!fromHash){
    history.replaceState(null, '', phys ? '#find?lens=physician' : '#find');
  }
  if(findState.ran){
    runFind();
  }
}
const v97cResearchRunFind = runFind;
runFind = function(){
  if(findLens === 'physician'){
    runPhysicianFind();
    return;
  }
  v97cResearchRunFind();
};
const v97cResearchOpenProfile = openProfile;
openProfile = function(id){
  if(findLens !== 'physician'){
    v97cResearchOpenProfile(id);
    return;
  }
  v97cResearchOpenProfile(id);
  const sh = $('#sheet');
  const sec = clinicalProfileHTML(id);
  if(!sec){
    return;
  }
  const anchor = sh.querySelector('.sec');
  if(anchor){
    anchor.insertAdjacentHTML('beforebegin', sec);
  }else{
    sh.querySelector('h2').insertAdjacentHTML('afterend', sec);
  }
};
function v97cSyncLensFromHash(){
  const sourceHash = (location.hash === '#find' && typeof V97C_START_HASH === 'string' && V97C_START_HASH.toLowerCase().includes('lens=physician')) ? V97C_START_HASH : location.hash;
  const raw = (sourceHash || '').replace(/^#\/?/, '');
  if(raw.toLowerCase().startsWith('find') && raw.toLowerCase().includes('lens=physician')){
    if(currentView !== 'find'){
      go('find', true);
    }
    setFindLens('physician', true);
  }else if(raw.toLowerCase().startsWith('find')){
    setFindLens('research', true);
  }
}
if($('#fLens')){
  $('#fLens').addEventListener('click', e => {
    const b = e.target.closest('button[data-lens]');
    if(b){
      setFindLens(b.dataset.lens, false);
    }
  });
}
['fPhysOnly', 'fConfirmedOnly'].forEach(id => {
  const el = $('#' + id);
  if(el){
    el.addEventListener('change', () => { if(findState.ran) runFind(); });
  }
});
document.addEventListener('click', e => {
  if(e.target.closest && e.target.closest('a.phys-link')){
    e.stopPropagation();
  }
}, true);
/* Legacy Physician-view rail toggle code; R2 removes the visible rail toggle. */
function syncPhysToggle(){
  const btn = $('#physToggle');
  if(btn){
    btn.setAttribute('aria-pressed', String(findLens === 'physician'));
  }
}
if($('#physToggle')){
  const shown = PHYS.filter(e => e && (e.c === 'P' || e.c === 'U')).length;
  $('#physCount').textContent = fmtN(shown);
  $('#physToggle').addEventListener('click', () => {
    const turnOn = findLens !== 'physician';
    if(turnOn && currentView !== 'find'){
      go('find');
    }
    setFindLens(turnOn ? 'physician' : 'research', false);
  });
}
window.addEventListener('hashchange', v97cSyncLensFromHash);
v97cSyncLensFromHash();
syncPhysToggle();
window.V97C_physResults = function(){
  return {clinical: v97cLastPhys.clinical.slice(), research: v97cLastPhys.research.slice()};
};

/* Legacy R4 page-wide Physician view code; R2 leaves only simple Physicians filters. */
let physMode = false;
let physInclU = false;
const PHYS_GROUP_COLORS = ['#2563eb','#0f766e','#b45309','#7c3aed','#be123c','#15803d','#0369a1','#a16207','#c2410c','#4338ca','#047857','#9d174d'];
let physSubGroups = [];
const v97cBaseRenderUnitList = renderUnitList;
const v97cBaseDirFilter = dirFilter;
const v97cBaseRenderDirectory = renderDirectory;
const v97cBaseBuildMap = buildMap;
const v97cBaseRenderCrumbs = renderCrumbs;
const v97cBaseRenderHelp = renderHelp;
const v97cBaseFlyInto = flyInto;
const v97cBaseFlyUpTo = flyUpTo;

function physPopIds(){
  const ids = [];
  PHYS.forEach((e, id) => {
    if(!e) return;
    if(e.c === 'P' || (physInclU && e.c === 'U')) ids.push(id);
  });
  return ids;
}
function physPopSet(){
  return new Set(physPopIds());
}
function physGroupRows(ids){
  const map = new Map();
  ids.forEach(id => {
    const e = physEntry(id);
    if(!e) return;
    physTagLabels(id).forEach(g => {
      if(!map.has(g)) map.set(g, []);
      map.get(g).push(id);
    });
  });
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}
function physGroupColor(label){
  const rows = physGroupRows(physPopIds());
  const i = Math.max(0, rows.findIndex(([g]) => g === label));
  return PHYS_GROUP_COLORS[i % PHYS_GROUP_COLORS.length];
}
function physLabCounts(ids){
  const l = emptyLabCounts();
  ids.forEach(id => { const p = PIS[id]; l[p.l || 0]++; });
  return l;
}
function physClinicalHay(id){
  const e = physEntry(id) || {};
  return fold([e.cr, ...(e.sp || []), ...(e.ia || []), ...(e.h || []), e.pd].filter(Boolean).join(' '));
}
function physStructuralRows(){
  const old = dirState.q;
  dirState.q = '';
  let rows = v97cBaseDirFilter();
  dirState.q = old;
  const pop = physPopSet();
  rows = rows.filter(p => pop.has(p.id));
  if(dirState.mdOnly){
    rows = rows.filter(p => {
      const e = physEntry(p.id);
      return e && (e.c === 'U' || PHYS_DEG_RX.test(e.cr || ''));
    });
  }
  if(dirState.spec){
    rows = rows.filter(p => {
      const e = physEntry(p.id);
      return e && physTags(p.id).some(([t, s]) => t === dirState.spec && (!dirState.ss || s === dirState.ss));
    });
  }
  const raw = String(dirState.q || '').trim();
  if(raw){
    const dq = v95DirQuery(raw);
    const termSets = dq.terms.map(t => v95DirIdsForTerm(t));
    const rowTests = dq.rows.map(v95DirShorthandTest);
    const nameTests = dq.nameWords.map(v95DirNameTest);
    rows = rows.filter(p => {
      const base = termSets.every(set => set.has(p.id)) && rowTests.every(test => test(p, p.id)) && nameTests.every(test => test(p));
      if(base) return true;
      const hay = physClinicalHay(p.id);
      return dq.terms.every(t => hay.includes(fold(t)));
    });
  }
  return rows;
}
function physSyncInclude(on){
  physInclU = !!on;
  ['fInclU','dInclU'].forEach(id => {
    const el = $('#' + id);
    if(el) el.checked = physInclU;
  });
}
function physBandText(){
  const p = ATLAS_PHYS.counts.P;
  const u = ATLAS_PHYS.counts.U;
  return physInclU
    ? 'Physicians only: <b>'+fmtN(p + u)+'</b> clinicians (<b>'+fmtN(p)+'</b> confirmed, <b>'+fmtN(u)+'</b> not confirmed).'
    : 'Physicians only: <b>'+fmtN(p)+'</b> confirmed clinicians (Emory Healthcare or Children\'s profile).';
}
function physCounts(){
  const ids = physPopIds();
  const rows = physGroupRows(ids);
  const n = ids.length;
  const l = physLabCounts(ids);
  const rc = $('#railCount');
  if(rc) rc.textContent = fmtN(n);
  const lg = $('#legend');
  if(lg) lg.innerHTML = LAB_ORDER.filter(k => l[k] > 0).map(k =>
    '<div>'+glyph(k,13)+LAB[k].name+'<small>'+fmtN(l[k])+'</small></div>').join('');
  const lh = $('#legendHead');
  if(lh && lh.firstChild && lh.firstChild.nodeType === 3) lh.firstChild.textContent = 'Clinician setting ';
  statusLegend(null);
  const mn = $('#mastNote');
  if(mn) mn.innerHTML = physInclU
    ? '<em>'+fmtN(n)+'</em> clinicians &nbsp;&middot;&nbsp; <em>'+fmtN(rows.length)+'</em> specialty groups &nbsp;&middot;&nbsp; <em>'+fmtN(ATLAS_PHYS.counts.P)+'</em> confirmed'
    : '<em>'+fmtN(ATLAS_PHYS.counts.P)+'</em> confirmed clinicians &nbsp;&middot;&nbsp; <em>'+fmtN(rows.length)+'</em> specialty groups';
  if(typeof axisCopy === 'function') axisCopy();
  const lede = $('#atlasLede');
  if(lede) lede.innerHTML = physInclU
    ? 'Clinicians grouped by listed specialty, with Children\'s clinicians under Pediatrics and unconfirmed clinicians grouped by department.'
    : 'Confirmed Emory Healthcare and Children\'s clinicians grouped by listed specialty. Open a specialty to see sub-groups, and any of those to browse the people.';
  STATS[0].v = n; STATS[0].label = 'Clinicians';
  STATS[1].v = rows.length; STATS[1].label = 'Specialty groups';
  STATS[2].v = moneyOf(ids);
  document.querySelectorAll('.stat b[data-k]').forEach(b => {
    const s = STATS[+b.dataset.k];
    if(!s) return;
    b.textContent = s.f(s.v);
    const sp = b.nextElementSibling;
    if(sp && sp.firstChild && sp.firstChild.nodeType === 3) sp.firstChild.textContent = unesc(s.label);
  });
}
function physRender(){
  const btn = $('#physToggle');
  if(btn){
    btn.setAttribute('aria-pressed', String(physMode));
    const c = $('#physCount');
    if(c) c.textContent = fmtN(ATLAS_PHYS.counts.P);
  }
  const text = physBandText();
  ['#findPhysBand','#dirPhysBand'].forEach(id => {
    const el = $(id);
    if(!el) return;
    el.hidden = !physMode;
    if(physMode) el.innerHTML = text + ' <button data-phys-off>Leave physician view</button>';
  });
  if(!physMode){
    v103ResearchCounts();
    return;
  }
  physCounts();
}
function setPhys(on, quiet){
  physMode = !!on;
  if(!physMode){
    physSyncInclude(false);
    dirState.mdOnly = false;
    dirState.spec = '';
    dirState.ss = '';
    if($('#dPhysOnly')) $('#dPhysOnly').checked = false;
    if($('#dSpec')) $('#dSpec').value = '';
  }
  findLens = physMode ? 'physician' : 'research';
  const lens = $('#fLens');
  if(lens) lens.querySelectorAll('button[data-lens]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lens === findLens)));
  if($('#fPhysFilters')) $('#fPhysFilters').hidden = !physMode;
  if($('#fLabWrap')) $('#fLabWrap').hidden = physMode;
  physRender();
  readPalette();
  renderUnitList();
  if(!physMode){
    if(typeof paintPhotoTints === 'function') paintPhotoTints();
    if(typeof revealRows === 'function') revealRows();
    document.querySelectorAll('#unitList .unit-row').forEach(row => row.classList.add('seen'));
  }
  renderDirectory();
  if(findState.ran) runFind();
  if(typeof renderHelp === 'function') renderHelp();
  mapStale = true;
  if(currentView === 'graph'){
    mapStale = false;
    mapPath = [];
    if(gMode === 'units') buildMap([]);
    else draw();
    kick();
  }
  if(currentView === 'atlas'){ countStats(); revealRows(); axisStart(); }
  if(!quiet && currentView !== 'graph' && currentView !== 'atlas') draw();
}
setFindLens = function(next, fromHash){
  const phys = next === 'physician';
  if(!fromHash) history.replaceState(null, '', phys ? '#find?lens=physician' : '#find');
  setPhys(phys, false);
};
syncPhysToggle = function(){ physRender(); };
physAllowBase = function(){
  const base = findAllow();
  const physOnly = !!($('#fPhysOnly') && $('#fPhysOnly').checked);
  return {base, physOnly, confirmedOnly: !physInclU};
};
renderUnitList = function(){
  if(!physMode){
    v97cBaseRenderUnitList();
    return;
  }
  const rows = physGroupRows(physPopIds());
  $('#unitList').innerHTML = rows.map(([label, ids], idx) => {
    const l = physLabCounts(ids);
    const conf = ids.filter(id => physEntry(id).c === 'P').length;
    const subs = new Map();
    ids.forEach(id => {
      const ss = physSubOf(id, label);
      if(!subs.has(ss)) subs.set(ss, []);
      subs.get(ss).push(id);
    });
    const mono = label.split(/[^A-Za-z]+/).filter(Boolean).slice(0,2).map(x => x[0]).join('').toUpperCase() || 'CL';
    return '<div class="unit" data-spec="'+esc(label)+'">'+
      '<div class="unit-row"><span class="caret">\u25b6</span>'+
      '<div class="ph unit-thumb empty" style="--ph-ink:'+physGroupColor(label)+';--ph-bg:color-mix(in srgb,'+physGroupColor(label)+' 12%, transparent)"><span class="mono" aria-hidden="true">'+esc(mono)+'</span></div>'+
      '<div class="unit-name">'+esc(label)+'<small>Physicians</small></div>'+
      '<div class="bar-cell">'+barHTML(l, ids.length || 1)+miniHTML(l)+'</div>'+
      '<div class="num-r">'+fmtN(ids.length)+'<small>clinicians</small></div>'+
      '<div class="num-r">'+fmtN(conf)+'<small>confirmed</small></div></div>'+
      '<div class="subunits"><div class="sub-in">'+[...subs.entries()].sort((a,b)=>b[1].length-a[1].length || a[0].localeCompare(b[0])).slice(0,40).map(([ss, mem]) =>
        '<div class="sub" data-spec="'+esc(label)+'" data-ss="'+esc(ss)+'"><div class="sub-name">'+esc(ss)+'</div><div>'+barHTML(physLabCounts(mem), mem.length || 1)+'</div><div class="num-r">'+fmtN(mem.length)+'</div></div>').join('')+
      '</div></div></div>';
  }).join('');
};
dirFilter = function(){
  return physMode ? physStructuralRows() : v97cBaseDirFilter();
};
function physDirControls(rows){
  const controls = $('#dPhysControls');
  const sw = $('#dSpecWrap');
  if(controls) controls.hidden = !physMode;
  if(sw) sw.hidden = !physMode;
  const lab = $('#dLab');
  if(lab && lab.closest('.f')) lab.closest('.f').hidden = physMode;
  const sort = $('#dSort');
  if(sort){
    const want = physMode
      ? '<option value="name">Name</option><option value="dept">Department</option>'
      : '<option value="name">Name</option><option value="money">Active NIH funding</option><option value="pubs">Publications listed</option><option value="dept">Unit</option>';
    if(sort.innerHTML !== want) sort.innerHTML = want;
    if(physMode && !['name','dept'].includes(dirState.sort)) dirState.sort = 'name';
    sort.value = dirState.sort || 'name';
  }
  const sel = $('#dSpec');
  if(sel && physMode){
    const cur = dirState.spec || '';
    const opts = physGroupRows(physPopIds()).map(([g, ids]) => '<option value="'+esc(g)+'">'+esc(g)+' '+fmtN(ids.length)+'</option>').join('');
    sel.innerHTML = '<option value="">Any</option>' + opts;
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
    if(sel.value !== cur){ dirState.spec = ''; dirState.ss = ''; }
  }
}
renderDirectory = function(){
  if(!physMode){
    physDirControls([]);
    v97cBaseRenderDirectory();
    return;
  }
  if(!dirState.pick) dirState.pick = [];
  syncPick(); renderUnitChrome(); renderDegChrome();
  physDirControls();
  $('#dirHead').textContent = 'Directory';
  $('#dirLede').textContent = physInclU ? 'Physicians only, including unconfirmed clinicians.' : 'Physicians only: confirmed clinicians.';
  let rows = dirFilter();
  const s = dirState.sort || 'name';
  rows.sort((a,b) => {
    const ca = physEntry(a.id).c === 'P' ? 0 : 1;
    const cb = physEntry(b.id).c === 'P' ? 0 : 1;
    if(ca !== cb) return ca - cb;
    if(s === 'dept') return ((a.units[0]||{n:'zz'}).n).localeCompare((b.units[0]||{n:'zz'}).n) || a.n.localeCompare(b.n);
    return a.n.localeCompare(b.n);
  });
  const per = 60, pages = Math.max(1, Math.ceil(rows.length / per));
  dirState.page = Math.min(dirState.page || 0, pages - 1);
  const slice = rows.slice(dirState.page * per, dirState.page * per + per);
  $('#dOut').innerHTML = rows.length
    ? '<div class="rows">'+slice.map(p => physRowHTML({id:p.id, rel:1, bits:0}, 'directory').replace('<div class="rt"><b>100</b></div>', '<div class="rt"><b>'+esc(physTagLabels(p.id).join(' \u00b7 '))+'</b></div>')).join('')+'</div>'+
      '<div class="pager"><button id="pPrev"'+(dirState.page?'':' disabled')+'>\u2190 previous</button>'+
      '<button id="pNext"'+(dirState.page<pages-1?'':' disabled')+'>next \u2192</button>'+
      '<span class="sp">'+plural(rows.length,'result')+' &middot; page '+(dirState.page+1)+' of '+pages+'</span></div>'
    : '<div class="empty"><b>Nobody matches that</b>Try fewer words or clear a specialty filter.</div>';
  const pv = $('#pPrev'), nx = $('#pNext');
  if(pv) pv.onclick = () => { dirState.page--; renderDirectory(); MAIN && (MAIN.scrollTop = 0); };
  if(nx) nx.onclick = () => { dirState.page++; renderDirectory(); MAIN && (MAIN.scrollTop = 0); };
};
function setPhysInclude(on){
  physSyncInclude(on);
  dirState.page = 0;
  physRender();
  renderUnitList();
  renderDirectory();
  if(findState.ran) runFind();
  mapStale = true;
  if(currentView === 'graph' && gMode === 'units') buildMap([]);
}
['fInclU','dInclU'].forEach(id => {
  const el = $('#' + id);
  if(el) el.addEventListener('change', () => setPhysInclude(el.checked));
});
['dPhysOnly','dSpec'].forEach(id => {
  const el = $('#' + id);
  if(el) el.addEventListener('change', () => {
    if(id === 'dPhysOnly') dirState.mdOnly = el.checked;
    if(id === 'dSpec'){ dirState.spec = el.value; dirState.ss = ''; }
    dirState.page = 0;
    renderDirectory();
  });
});
document.addEventListener('click', e => {
  const off = e.target.closest('[data-phys-off]');
  if(off){ e.preventDefault(); setPhys(false); return; }
  const sub = e.target.closest('#unitList .sub[data-spec][data-ss]');
  if(sub && physMode){
    e.stopImmediatePropagation();
    dirState.spec = sub.dataset.spec;
    dirState.ss = sub.dataset.ss;
    openDirectory({spec:dirState.spec, ss:dirState.ss});
    return;
  }
}, true);
const v97cBaseOpenDirectory = openDirectory;
openDirectory = function(opts){
  v97cBaseOpenDirectory(opts);
  if(physMode && opts){
    if('spec' in opts) dirState.spec = opts.spec || '';
    if('ss' in opts) dirState.ss = opts.ss || '';
    renderDirectory();
  }
};
function physPairs(ids, groupOf){
  const pos = new Set(ids);
  const rolled = new Map();
  ids.forEach(id => {
    (PIS[id].s || []).slice(0,3).forEach(e => {
      if(!Array.isArray(e) || !pos.has(e[0])) return;
      // groupOf may return one key or a list (tags); every cross pair counts
      const as = [].concat(groupOf(id)), bs = [].concat(groupOf(e[0]));
      for(const a of as){
        for(const b of bs){
          if(a == null || b == null || a === b) continue;
          const k = String(a) < String(b) ? a+'::'+b : b+'::'+a;
          rolled.set(k, (rolled.get(k) || 0) + (e[1] || 1));
        }
      }
    });
  });
  return rolled;
}
function physRolledLinks(keys, rolled, cap){
  const pos = new Map(keys.map((k, i) => [String(k), i]));
  const cand = [...rolled.entries()].map(([k, raw]) => {
    const [a, b] = k.split('::');
    return {s:pos.get(a), t:pos.get(b), raw};
  }).filter(e => e.s != null && e.t != null).sort((a,b) => b.raw - a.raw);
  const top = cand.length ? cand[0].raw : 1;
  const deg = new Array(keys.length).fill(0);
  links = [];
  for(const e of cand){
    if(deg[e.s] >= cap && deg[e.t] >= cap) continue;
    deg[e.s]++; deg[e.t]++;
    links.push({s:e.s, t:e.t, w:Math.sqrt(e.raw / top), kind:'sim', n:e.raw});
  }
}
function buildSpecs(){
  mapPath = []; mapNote = '';
  const rows = physGroupRows(physPopIds());
  if(!rows.length){ nodes = []; links = []; mapHalf = 200; anchors = []; return; }
  const maxN = rows[0][1].length || 1;
  nodes = rows.map(([label, ids]) => ({kind:'spec', ref:label, label, n:ids.length, ids,
    r:22 + 54 * Math.sqrt(ids.length / maxN), lab:1, x:0, y:0, vx:0, vy:0}));
  physRolledLinks(rows.map(x => x[0]), physPairs(physPopIds(), id => physTagLabels(id)), 3);
  nodes[0].x = nodes[0].y = 0; nodes[0].pin = true; nodes[0].ring = null;
  const rest = nodes.length - 1, R = 290;
  nodes.slice(1).forEach((n,k) => {
    const a = (k / Math.max(1, rest)) * Math.PI * 2 - Math.PI / 2;
    n.ring = R; n.x = Math.cos(a) * R; n.y = Math.sin(a) * R; n.vx = n.vy = 0;
  });
  mapHalf = R + 90; anchors = [];
}
function buildSpecSubs(label){
  mapPath = [label]; mapNote = '';
  const ids = physPopIds().filter(id => physTagLabels(id).includes(label));
  const subMap = new Map();
  ids.forEach(id => {
    const ss = physSubOf(id, label);
    if(!subMap.has(ss)) subMap.set(ss, []);
    subMap.get(ss).push(id);
  });
  physSubGroups = [...subMap.entries()].sort((a,b)=>b[1].length-a[1].length || a[0].localeCompare(b[0]));
  nodes = physSubGroups.map(([ss, mem], k) => ({kind:'ssub', ref:k, label:ss, n:mem.length, members:mem,
    r:7 + Math.sqrt(mem.length) * 1.6, lab:1, x:0, y:0, vx:0, vy:0}));
  physRolledLinks(physSubGroups.map((_, i) => i), physPairs(ids, id => physSubGroups.findIndex(([, mem]) => mem.includes(id))), 3);
  const n = nodes.length;
  if(n <= 10) seedRings([[n, 210]]);
  else if(n <= 26) seedRings([[Math.ceil(n * 0.35), 190], [n, 350]]);
  else seedRings([[8, 170], [Math.ceil(n * 0.4), 330], [n, 480]]);
  anchors = [];
}
function buildSpecPeople(gi){
  const g = physSubGroups[gi];
  mapPath = [mapPath[0], gi]; mapNote = '';
  const everyone = g ? g[1] : [];
  const all = gLabF < 0 ? everyone : everyone.filter(passLab);
  const tie = id => (grantAdj.get(id)||[]).length + (pubAdj.get(id)||[]).length;
  let show = all;
  if(gLabF >= 0) mapNote = fmtN(all.length)+' of '+fmtN(everyone.length)+' on the '+labFName();
  if(all.length > PEOPLE_CAP){
    show = all.slice().sort((a,b) => tie(b)-tie(a) || PIS[a].n.localeCompare(PIS[b].n)).slice(0, PEOPLE_CAP);
    mapNote = fmtN(PEOPLE_CAP)+' of '+fmtN(all.length)+' shown, most connected first';
  }
  show = show.slice().sort((a,b) => tie(b)-tie(a));
  const pos = new Map(show.map((id,k) => [id,k]));
  nodes = show.map(id => ({ref:id, kind:'pi', mapNode:true, label:PIS[id].n, sub:physSubOf(id, mapPath[0]), r:6 + Math.min(4, tie(id)*0.7), lab:PIS[id].l||0, cs:PIS[id].cs, x:0, y:0, vx:0, vy:0}));
  links = []; const added = new Set();
  const add = (a,b,w,kind) => {
    if(!pos.has(a) || !pos.has(b)) return;
    const key = Math.min(a,b)+'-'+Math.max(a,b);
    if(added.has(key)) return;
    added.add(key); links.push({s:pos.get(a), t:pos.get(b), w, kind});
  };
  show.forEach(id => {
    if(useGrant) (grantAdj.get(id)||[]).forEach(([j,w]) => add(id,j,Math.min(1,.5+w*.15),'grant'));
    if(usePub) (pubAdj.get(id)||[]).forEach(([j,w]) => add(id,j,Math.min(1,.45+w*.15),'pub'));
    if(useSim) (PIS[id].s||[]).slice(0,3).forEach(e => add(id,e[0],e[1],'sim'));
  });
  const n = nodes.length;
  if(n <= 12) seedRings([[n, 175]]);
  else if(n <= 34) seedRings([[Math.ceil(n*.32), 165], [n, 320]]);
  else seedRings([[10, 150], [Math.ceil(n*.42), 300], [n, 445]]);
  anchors = [];
}
buildMap = function(level){
  if(physMode){
    if(!level || !level.length) buildSpecs();
    else if(level.length === 1) buildSpecSubs(level[0]);
    else buildSpecPeople(level[1]);
    alpha = 0; selNode = null; selEdge = null; hoverEdge = null; fitted = true;
    fitBox(mapHalf); renderCrumbs(); renderHelp();
    return;
  }
  v97cBaseBuildMap(level);
};
renderCrumbs = function(){
  if(!physMode || gMode !== 'units'){ v97cBaseRenderCrumbs(); return; }
  const el = $('#gCrumb');
  const parts = [['All specialty groups', 0]];
  if(mapPath.length >= 1) parts.push([mapPath[0], 1]);
  if(mapPath.length >= 2){
    const g = physSubGroups[mapPath[1]];
    parts.push([g ? g[0] : 'Sub-group', 2]);
  }
  el.innerHTML = parts.map(([label, d], i) => (i?'<i>\u203a</i>':'')+
    '<button '+(i===parts.length-1?'aria-current="true"':'data-up="'+d+'"')+'>'+esc(label)+'</button>').join('')+
    (mapNote ? '<span class="cap">'+esc(mapNote)+'</span>' : '');
  el.querySelectorAll('button[data-up]').forEach(b => b.onclick = () => { const d = +b.dataset.up; mapPath = d ? mapPath.slice(0, d) : []; buildMap(mapPath); draw(); });
};
renderHelp = function(){
  v97cBaseRenderHelp();
};
flyInto = function(i, after){
  if(!physMode){ v97cBaseFlyInto(i, after); return; }
  if(mapAnim) return;
  const n = nodes[i];
  const k = Math.max(view.k*2, Math.min(4, (Math.min(cv._w,cv._h)*0.46)/Math.max(9,n.r)));
  mapFade = {kind:'out', keep:i, p:1};
  tweenView({k, x:cv._w/2 - n.x*k, y:cv._h/2 - n.y*k}, 360, () => {
    if(n.kind === 'spec') buildSpecSubs(n.ref);
    else if(n.kind === 'ssub') buildSpecPeople(n.ref);
    arriveAtLevel(after);
  });
};
flyUpTo = function(depth){
  if(!physMode){ v97cBaseFlyUpTo(depth); return; }
  if(mapAnim) return;
  mapFade = {kind:'out', keep:-1, p:1};
  tweenView({k:Math.max(0.18, view.k*0.45), x:cv._w/2, y:cv._h/2}, 300, () => {
    if(depth === 0) buildSpecs();
    else buildSpecSubs(mapPath[0]);
    arriveAtLevel();
    $('#gSide').classList.remove('on');
  });
};
if($('#physToggle')){
  $('#physToggle').addEventListener('click', e => {
    e.preventDefault();
    e.stopImmediatePropagation();
    setPhys(!physMode);
  }, true);
}
physRender();
/* ==V97C-PHYS-END== */
/* ==V98-POLISH-BEGIN== */
/* UB5 specialty tags (#atlastags, rule in specialty_tags.json). Function declarations with a
   function-property cache: the v97c block above renders at boot and calls these before any
   const/let in this block would be initialised. */
function v98TagData(){
  if(!v98TagData.d){
    const el = document.getElementById('atlastags');
    v98TagData.d = el ? JSON.parse(el.textContent) : {t: [], p: []};
  }
  return v98TagData.d;
}
function v98InstData(){
  if(!v98InstData.d){
    const el = document.getElementById('atlasinst');
    v98InstData.d = el ? JSON.parse(el.textContent) : {i: [], a: [], p: []};
  }
  return v98InstData.d;
}
// physTags(id) = [[tag, subspecialty], ...], at most one pair per tag
function physTags(id){
  const d = v98TagData();
  const rows = d.p[id];
  if(rows){
    return rows.map(r => [d.t[r[0]], r[1]]);
  }
  const e = physEntry(id);
  return e ? [[e.sg || 'Other clinical', e.ss || 'Not listed']] : [];
}
function physTagLabels(id){
  return physTags(id).map(r => r[0]);
}
function physSubOf(id, tag){
  const hit = physTags(id).find(r => r[0] === tag);
  return hit ? hit[1] : 'Not listed';
}
function physInstitutions(id){
  const d = v98InstData();
  const row = d.p[id];
  return row ? (row[0] || []).map(i => d.i[i]) : [];
}
function physAreas(id){
  const d = v98InstData();
  const row = d.p[id];
  return row ? (row[1] || []).map(i => d.a[i]) : [];
}
function physFamilyOfTag(tag){
  const d = v98TagData();
  const ti = d.t.indexOf(tag);
  return ti >= 0 && d.tf ? d.f[d.tf[ti]] : '';
}
function physFamilies(id){
  const out = [];
  physTagLabels(id).forEach(tag => {
    const family = physFamilyOfTag(tag);
    if(family && !out.includes(family)){
      out.push(family);
    }
  });
  return out;
}
const V98_RESEARCH_ONLY_VIEWS = new Set(['experience', 'mentors']);
const V98_RESEARCH_ONLY_FLOW = new Set(['experience']);
const V98_PANE_NAMES = ['atlas', 'find', 'directory', 'graph'];
let v98LoaderTimer = null;
let v98PhysIndexWarm = false;
let v98DirCacheKey = '';
let v98DirCacheRows = null;
let v98DirRenderKey = '';
const v98Stale = new Set();

function v98HiddenByPhys(el){
  return false;   /* v103: the toggle filters people; it no longer hides views */
}
function v98SyncViewScope(){
  document.querySelectorAll('#rail button[data-v]').forEach(el => {
    el.hidden = v98HiddenByPhys(el);
  });
  document.querySelectorAll('.lp-flow-link[data-open]').forEach(el => {
    const row = el.closest('.lp-flow-row') || el;
    row.hidden = v98HiddenByPhys(el);
  });
  if(physMode && V98_RESEARCH_ONLY_VIEWS.has(currentView)){
    go('atlas');
  }
}
function v98EnsureLoader(){
  let el = document.getElementById('viewSwitchLoader');
  if(el){
    return el;
  }
  el = document.createElement('div');
  el.id = 'viewSwitchLoader';
  el.hidden = true;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<div class="v98-loader-card"><div class="v98-loader-mark"></div><div><b>Switching view</b><span>Rebuilding the atlas</span></div></div>';
  document.body.appendChild(el);
  return el;
}
function v98ShowLoader(){
  const el = v98EnsureLoader();
  if(MAIN){
    MAIN.classList.add('v98-switching');
  }
  if(v98LoaderTimer){
    clearTimeout(v98LoaderTimer);
    v98LoaderTimer = null;
  }
  el.hidden = false;
  el.dataset.t0 = String(performance.now());
  el.classList.add('on');
}
function v98HideLoader(){
  const el = v98EnsureLoader();
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const elapsed = performance.now() - Number(el.dataset.t0 || 0);
  const wait = reduce ? 0 : Math.min(220, Math.max(0, 150 - elapsed));
  if(v98LoaderTimer){
    clearTimeout(v98LoaderTimer);
  }
  v98LoaderTimer = setTimeout(() => {
    el.classList.remove('on');
    el.hidden = true;
    if(MAIN){
      MAIN.classList.remove('v98-switching');
    }
    v98LoaderTimer = null;
  }, wait);
}
function v98HideLoaderNow(){
  const el = v98EnsureLoader();
  if(v98LoaderTimer){
    clearTimeout(v98LoaderTimer);
    v98LoaderTimer = null;
  }
  el.classList.remove('on');
  el.hidden = true;
  if(MAIN){
    MAIN.classList.remove('v98-switching');
  }
}
function v98AfterPaint(fn){
  if(document.hidden){ setTimeout(fn, 0); return; }
  requestAnimationFrame(() => requestAnimationFrame(fn));
}
function v98WakeGraph(ms){
  if(typeof graphWake === 'function'){
    graphWake(ms || 360);
  }else if(typeof kick === 'function'){
    kick();
  }
}
function v98SchedulePhysIndex(){
  if(v98PhysIndexWarm || !physMode){
    return;
  }
  v98PhysIndexWarm = true;
  const warm = () => {
    try{ physEnsureIndex(); }catch(e){ v98PhysIndexWarm = false; throw e; }
  };
  if('requestIdleCallback' in window){
    requestIdleCallback(warm, {timeout: 900});
  }else{
    setTimeout(warm, 0);
  }
}
function v98InvalidateDirectory(){
  v98DirCacheKey = '';
  v98DirCacheRows = null;
  v98DirRenderKey = '';
}
function v98MarkPanesStale(){
  V98_PANE_NAMES.forEach(v => {
    if(v !== currentView){
      v98Stale.add(v);
    }
  });
}
function v98RenderPane(v){
  if(v === 'atlas'){
    physRender();
    readPalette();
    renderUnitList();
    if(!physMode && typeof paintPhotoTints === 'function') paintPhotoTints();
    if(typeof revealRows === 'function') revealRows();
    if(!physMode){
      document.querySelectorAll('#unitList .unit-row').forEach(row => row.classList.add('seen'));
    }
    countStats();
    axisStart();
    return;
  }
  if(v === 'directory'){
    renderDirectory();
    return;
  }
  if(v === 'find'){
    if(findState.ran) runFind();
    return;
  }
  if(v === 'graph'){
    mapStale = false;
    mapPath = [];
    if(gMode === 'units') buildMap([]);
    else draw();
    v98WakeGraph(500);
  }
}
function v98RenderCurrentPane(){
  v98RenderPane(currentView);
  v98Stale.delete(currentView);
}

const v98BaseGo = go;
go = function(v, fromHash){
  v98BaseGo(v, fromHash);
  if(v98Stale.has(v)){
    v98RenderPane(v);
    v98Stale.delete(v);
  }
  if(v === 'graph'){
    v98WakeGraph(500);
  }
};

setPhys = function(on, quiet){
  const changed = !!on !== !!physMode;
  let deferCurrent = false;
  if(changed){
    v98ShowLoader();
  }
  try{
    physMode = !!on;
    if(!physMode){
      physSyncInclude(false);
      dirState.mdOnly = false;
      dirState.spec = '';
      dirState.ss = '';
      if($('#dPhysOnly')) $('#dPhysOnly').checked = false;
      if($('#dSpec')) $('#dSpec').value = '';
    }
    findLens = physMode ? 'physician' : 'research';
    const lens = $('#fLens');
    if(lens) lens.querySelectorAll('button[data-lens]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lens === findLens)));
    if($('#fPhysFilters')) $('#fPhysFilters').hidden = !physMode;
    if($('#fLabWrap')) $('#fLabWrap').hidden = physMode;
    v98InvalidateDirectory();
    v98MarkPanesStale();
    if(typeof renderHelp === 'function') renderHelp();
    mapStale = true;
    if(physMode){
      v98SchedulePhysIndex();
    }
    v98SyncViewScope();
    // UB10: the rail toggle's pressed state and the "Leave physician view" bands live in physRender;
    // running it only with the Atlas pane left the button looking off in every other view
    physRender();
    deferCurrent = changed && currentView === 'atlas';
    if(deferCurrent){
      v98Stale.add(currentView);
    }else{
      v98RenderCurrentPane();
    }
  }finally{
    if(changed){
      if(deferCurrent){
        v98AfterPaint(() => {
          v98HideLoaderNow();
          v98RenderCurrentPane();
        });
      }else{
        v98AfterPaint(v98HideLoader);
      }
    }
  }
};

const v98BasePhysDirControls = physDirControls;
physDirControls = function(rows){
  v98BasePhysDirControls(rows);
  const hideClosest = (sel, hide) => {
    const el = $(sel);
    const box = el && el.closest('.f');
    if(box){
      box.hidden = !!hide;
    }
  };
  hideClosest('#dStatus', physMode);
  hideClosest('#dUg', physMode);
  hideClosest('#dGd', physMode);
  hideClosest('#dUnit', physMode);
  const unitPop = $('#dUnitPop');
  if(unitPop && physMode){
    unitPop.hidden = true;
  }
  const specLabel = document.querySelector('label[for="dSpec"]');
  if(specLabel){
    specLabel.textContent = physMode ? 'Specialty group' : 'Specialty';
  }
  ['dFamWrap'].forEach(id => {
    const box = $('#' + id);
    if(box){
      box.hidden = !physMode;
    }
  });
  const instLabel = document.querySelector('label[for="dInst"]');
  if(instLabel){
    if(!instLabel.dataset.v98ResearchText){
      instLabel.dataset.v98ResearchText = instLabel.textContent;
    }
    instLabel.textContent = physMode ? 'Institution' : instLabel.dataset.v98ResearchText;
  }
  const instSel = $('#dInst');
  if(instSel && physMode){
    const cur = dirState.inst || '';
    const rows = v98PhysInstRows(physPopIds());
    instSel.innerHTML = '<option value="">Any</option>' +
      rows.map(([label, ids]) => '<option value="' + esc(label) + '">' + esc(label) + ' ' + fmtN(ids.length) + '</option>').join('');
    instSel.value = rows.some(([label]) => label === cur) ? cur : '';
    if(instSel.value !== cur) dirState.inst = '';
  }
  const famSel = $('#dFam');
  if(famSel && physMode){
    const cur = dirState.fam || '';
    const rows = v98PhysFamilyRows(physPopIds());
    famSel.innerHTML = '<option value="">Any</option>' +
      rows.map(([label, ids]) => '<option value="' + esc(label) + '">' + esc(label) + ' ' + fmtN(ids.length) + '</option>').join('');
    famSel.value = rows.some(([label]) => label === cur) ? cur : '';
    if(famSel.value !== cur) dirState.fam = '';
  }
  v98RenderSubspecialtyFilter();
};

const V98_CLINICAL_ALIASES = {
  surgeon: ['surgery', 'surgical', 'surgeon'],
  surgeons: ['surgery', 'surgical', 'surgeon'],
  surgical: ['surgery', 'surgical', 'surgeon'],
  pediatric: ['pediatric', 'pediatrics', 'child', 'children'],
  pediatrics: ['pediatric', 'pediatrics', 'child', 'children'],
  knee: ['knee', 'joint', 'orthopaedic', 'orthopaedics', 'orthopedic', 'orthopedics'],
  replacement: ['replacement', 'arthroplasty', 'joint', 'orthopaedic', 'orthopaedics', 'orthopedic', 'orthopedics'],
  orthopaedic: ['orthopaedic', 'orthopaedics', 'orthopedic', 'orthopedics'],
  orthopedic: ['orthopaedic', 'orthopaedics', 'orthopedic', 'orthopedics']
};
function v98ClinicalNeedles(raw){
  const out = [];
  const seen = new Set();
  rawTokens(raw || '').forEach(w => {
    if(w.length < 3 || STOP.has(w)){
      return;
    }
    const vals = V98_CLINICAL_ALIASES[w] || [w];
    vals.forEach(v => {
      const f = fold(v);
      if(f && !seen.has(f)){
        seen.add(f);
        out.push(f);
      }
    });
  });
  return out;
}
function v98PrimaryClinicalNeedles(raw){
  const first = rawTokens(raw || '').find(w => w.length >= 3 && !STOP.has(w));
  if(!first){
    return [];
  }
  return (V98_CLINICAL_ALIASES[first] || [first]).map(fold).filter(Boolean);
}
function v98ClinicalNeedleDf(needle, field){
  const cache = v98ClinicalNeedleDf.cache || (v98ClinicalNeedleDf.cache = new Map());
  const key = field + ':' + needle;
  if(cache.has(key)){
    return cache.get(key);
  }
  let n = 0;
  for(let id = 0; id < PHYS.length; id++){
    if(!PHYS[id]){
      continue;
    }
    const e = physEntry(id) || {};
    const hay = field === 'tag'
      ? physTags(id).flatMap(([t, s]) => [t, s]).map(fold).join(' ')
      : fold([...(e.sp || []), ...(e.ia || [])].join(' '));
    if(hay.includes(needle)){
      n++;
    }
  }
  cache.set(key, n || 1);
  return n || 1;
}
function v98ClinicalRankScore(id, raw){
  const needles = v98ClinicalNeedles(raw);
  const primary = v98PrimaryClinicalNeedles(raw);
  const tags = physTags(id).flatMap(([t, s]) => [t, s]).map(fold).join(' ');
  const e = physEntry(id) || {};
  const listed = fold([...(e.sp || []), ...(e.ia || [])].join(' '));
  let score = 0;
  needles.forEach(n => {
    if(tags.includes(n)){
      score += 1000000;
      score += 400000 / Math.sqrt(v98ClinicalNeedleDf(n, 'tag'));
    }
    if(listed.includes(n)){
      score += 800000;
      score += 250000 / Math.sqrt(v98ClinicalNeedleDf(n, 'listed'));
    }
  });
  if(primary.some(n => tags.includes(n))){
    score += 500000;
  }
  if(primary.some(n => listed.includes(n))){
    score += 500000;
  }
  return score;
}
runPhysicianFind = function(){
  V95.seq++;
  const raw = $('#fTopics').value.trim();
  const opts = physAllowBase();
  const q = parseQuery(raw);
  let concepts = physConcepts(q);
  if(raw && !concepts.length){
    concepts = physFallbackConcepts(raw);
  }
  const typedWords = raw ? rawTokens(raw).filter(w => w.length >= 3 && !STOP.has(w)) : [];
  const visibleTyped = id => !typedWords.length || typedWords.some(w => fold(physText(id)).includes(w.slice(0, 4)));
  const clinical = [];
  const research = [];
  if(opts.base.uf && opts.base.uf.miss){
    findState = {ran: true, page: 0, researchPage: 0, sort: 'match', q, uf: opts.base.uf, nf: opts.base.nf, phys: true};
    v97cLastPhys = {clinical: [], research: []};
    $('#fOut').innerHTML = '<div class="empty"><b>No unit matched "' + esc(opts.base.uf.label || '') + '"</b>Clear the school, department or centre filter, or pick one from the list.</div>';
    return;
  }
  let strongResearch = [];
  if(raw){
    try{
      const searchRes = searchAll(q, opts.base.allow);
      strongResearch = (searchRes._strong || []).map(r => r.id);
    }catch(e){
      strongResearch = [];
    }
  }
  const clinicalIds = new Set();
  for(let id = 0; id < PIS.length; id++){
    if(!physAllowed(id, opts)){
      continue;
    }
    if(!raw){
      clinical.push({id, sc: 0, rel: 1, bits: 0});
      clinicalIds.add(id);
      continue;
    }
    const got = physScore(id, concepts, q);
    const needed = needOf(concepts.length);
    if(concepts.length && got.answered >= needed && visibleTyped(id)){
      const clinicalRank = v98ClinicalRankScore(id, raw);
      if(clinicalRank <= 0 && concepts.length > 1){
        continue;
      }
      clinical.push({id, sc: got.answered * 1e9 + got.score + clinicalRank, rel: Math.min(1, got.answered / Math.max(1, concepts.length)), bits: got.bits});
      clinicalIds.add(id);
    }
  }
  if(raw){
    strongResearch.forEach(id => {
      if(!clinicalIds.has(id) && physAllowed(id, opts) && !research.some(r => r.id === id)){
        research.push({id, sc: v98ClinicalRankScore(id, raw), rel: 0.5, bits: 0});
      }
    });
  }
  const sortRows = arr => arr.sort((a, b) => {
    const ea = physEntry(a.id);
    const eb = physEntry(b.id);
    const ca = ea && ea.c === 'P' ? 0 : 1;
    const cb = eb && eb.c === 'P' ? 0 : 1;
    if(ca !== cb){
      return ca - cb;
    }
    if((findState.sort || 'match') === 'name'){
      return PIS[a.id].n.localeCompare(PIS[b.id].n);
    }
    return b.sc - a.sc || PIS[a.id].n.localeCompare(PIS[b.id].n);
  });
  sortRows(clinical);
  sortRows(research);
  const res = [...clinical, ...research];
  res._concepts = concepts;
  findState = {ran: true, res, page: 0, researchPage: 0, sort: (findState.sort === 'name' ? 'name' : 'match'), q, uf: opts.base.uf, nf: opts.base.nf, filterOnly: !raw, phys: true, clinical, research};
  v97cLastPhys = {clinical: clinical.map(r => r.id), research: research.map(r => r.id)};
  renderPhysicianFind();
};

/* ==R35-SEARCH-BEGIN== Physician lens: names, role words, patient words -> specialty, answered-first ordering */
/* Everything up to the S6 comment is the Clinical/Physician part. It is skipped when those functions are gone
   (the Clinical view is being removed), so removing the view cannot make this block throw at load. */
if(['v98ClinicalRankScore', 'v98ClinicalNeedles', 'v98PrimaryClinicalNeedles', 'physConcepts', 'physScore', 'physExpandTerms', 'physAnswers'].every(n => typeof globalThis[n] === 'function')){
const R35_PHYS_FILL = new Set(['doctor', 'doctors', 'physician', 'physicians', 'clinician', 'clinicians', 'provider', 'providers', 'specialist', 'specialists', 'treat', 'treats', 'treating', 'find', 'finding', 'best']);
/* patient word -> specialty words. A concept in this table is an anchor: a clinical match must answer it. */
const R35_PHYS_LEX = {
  pediatrician: ['pediatric', 'pediatrics'],
  pediatricians: ['pediatric', 'pediatrics'],
  kid: ['pediatric', 'pediatrics', 'children'],
  kids: ['pediatric', 'pediatrics', 'children'],
  child: ['pediatric', 'pediatrics', 'children'],
  children: ['pediatric', 'pediatrics', 'child'],
  childhood: ['pediatric', 'pediatrics', 'children'],
  infant: ['pediatric', 'neonatology', 'neonatal'],
  baby: ['pediatric', 'neonatology', 'neonatal'],
  heart: ['cardiology', 'cardiac', 'cardiovascular'],
  skin: ['dermatology', 'dermatologic'],
  pregnancy: ['obstetrics', 'maternal', 'gynecology'],
  pregnant: ['obstetrics', 'maternal', 'gynecology'],
  prenatal: ['obstetrics', 'maternal', 'gynecology'],
  diabetes: ['endocrinology', 'endocrine'],
  psychiatrist: ['psychiatry'],
  obstetrician: ['obstetrics', 'gynecology'],
  gynecologist: ['gynecology', 'obstetrics'],
  surgeon: ['surgery', 'surgical']
};
function r35LexKey(label){
  return fold(label || '');
}
function r35NameBonus(id, raw){
  const typed = rawTokens(raw || '').filter(w => w.length >= 2 && !STOP.has(w) && !QSTOP.has(w));
  if(!typed.length || (typed.length === 1 && typed[0].length < 3)){
    return 0;
  }
  const nameWords = fold(PIS[id].n).split(/[^a-z0-9]+/).filter(Boolean);
  if(!typed.every(w => nameWords.includes(w))){
    return 0;
  }
  // a full name outranks a surname alone; both outrank any specialty-tag score (< 1e7 per needle)
  return typed.length >= 2 ? 4e7 : 2e7;
}
const r35BaseRankScore = v98ClinicalRankScore;
v98ClinicalRankScore = function(id, raw){
  return r35BaseRankScore(id, raw) + r35NameBonus(id, raw);
};
const r35BaseNeedles = v98ClinicalNeedles;
v98ClinicalNeedles = function(raw){
  const out = r35BaseNeedles(raw).filter(n => !R35_PHYS_FILL.has(n));
  const seen = new Set(out);
  const add = w => {
    const f = fold(w);
    if(f && !seen.has(f)){
      seen.add(f);
      out.push(f);
    }
  };
  rawTokens(raw || '').forEach(w => {
    if(R35_PHYS_LEX[w]){
      R35_PHYS_LEX[w].forEach(add);
    }
    if(/ologists?$/.test(w)){
      add(w.replace(/ologists?$/, 'ology'));
    }
  });
  return out;
};
const r35BasePrimary = v98PrimaryClinicalNeedles;
v98PrimaryClinicalNeedles = function(raw){
  const kept = rawTokens(raw || '').filter(w => !R35_PHYS_FILL.has(w)).join(' ');
  return r35BasePrimary(kept || raw);
};
const r35BasePhysConcepts = physConcepts;
physConcepts = function(plan){
  const all = r35BasePhysConcepts(plan);
  const kept = all.filter(c => !R35_PHYS_FILL.has(r35LexKey(c.label)));
  // a query made only of role words ("doctor") keeps them
  return (kept.length ? kept : all).map(c => {
    const extra = R35_PHYS_LEX[r35LexKey(c.label)];
    if(!extra){
      return c;
    }
    const copy = Object.assign({}, c);
    copy.terms = [...new Set([...(c.terms || []), ...physExpandTerms(extra)])];
    copy.r35Anchor = true;
    return copy;
  });
};
const r35BasePhysScore = physScore;
physScore = function(id, concepts, plan){
  const got = r35BasePhysScore(id, concepts, plan);
  const anchors = concepts.filter(c => c.r35Anchor);
  if(anchors.length && !anchors.some(c => physAnswers(id, c))){
    // a patient-word concept (heart, kids, pregnancy) is the point of the query: without it the row is at most "weak"
    got.answered = Math.min(got.answered, Math.max(0, needOf(concepts.length) - 1));
  }
  return got;
};
}

//@endregion j42-L15019
//@region j42-L16612
/* ==R35-SEARCH-END== */
function v98SubspecialtiesForGroup(group){
  if(!physMode || !group){
    return [];
  }
  const vals = new Set();
  physPopIds().forEach(id => {
    physTags(id).forEach(([t, s]) => {
      if(t === group){
        vals.add(s);
      }
    });
  });
  return [...vals].sort((a, b) => a.localeCompare(b));
}
function v98RenderSubspecialtyFilter(){
  const wrap = $('#dSsWrap');
  const sel = $('#dSs');
  if(!wrap || !sel){
    return;
  }
  wrap.hidden = !physMode;
  if(!physMode){
    sel.innerHTML = '<option value="">Any</option>';
    sel.value = '';
    return;
  }
  const cur = dirState.ss || '';
  const group = dirState.spec || '';
  const vals = v98SubspecialtiesForGroup(group);
  sel.disabled = !group || !vals.length;
  sel.innerHTML = '<option value="">Any</option>' + vals.map(v => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
  sel.value = vals.includes(cur) ? cur : '';
  if(sel.value !== cur){
    dirState.ss = '';
  }
};

const V98_PHYS_COPY = {
  atlasTitle: 'Physician overview',
  openLede: 'Emory physicians grouped by institution and clinical specialty.',
  atlasLedeConfirmed: 'Every confirmed physician at Emory, by where they work and what they treat.',
  atlasLedeAll: 'Physicians and unconfirmed clinicians grouped by institution and specialty family.',
  atlasEyebrow: 'Physician institutions and specialties',
  findButton: 'Find physicians',
  findTitle: 'Find a physician',
  findLede: 'Search clinical specialty, institution, physician name, or research terms.',
  directoryLede: 'Search physicians by name, institution, specialty, clinical interest, or research terms.',
  railFoot: 'Clinical grouping is inferred from physician profile fields and institution locations.',
  railTitle: 'Show physician institutions and specialties',
  savedTitle: 'Physicians you have starred, kept in this browser',
  mapButton: 'Physicians',
  networkButton: 'Clinical network'
};

function v98PhysCopyActive(){
  return !!physMode || findLens === 'physician';
}

function v98SyncPhysOverview(){
  const physicianActive = v98PhysCopyActive();
  const h1 = document.querySelector('#v-atlas h1');
  if(h1){
    if(!h1.dataset.v98ResearchText){
      h1.dataset.v98ResearchText = h1.textContent;
    }
    h1.textContent = physicianActive ? V98_PHYS_COPY.atlasTitle : h1.dataset.v98ResearchText;
  }
  const lede = $('#atlasLede');
  if(lede){
    if(!lede.dataset.v98ResearchText){
      lede.dataset.v98ResearchText = lede.textContent;
    }
    lede.textContent = physicianActive
      ? (physInclU ? V98_PHYS_COPY.atlasLedeAll : V98_PHYS_COPY.atlasLedeConfirmed)
      : lede.dataset.v98ResearchText;
  }
  const openLede = $('#openLede');
  if(openLede){
    if(!openLede.dataset.v98ResearchText){
      openLede.dataset.v98ResearchText = openLede.textContent;
    }
    openLede.textContent = physicianActive ? V98_PHYS_COPY.openLede : openLede.dataset.v98ResearchText;
  }
  const railFoot = document.querySelector('nav .rail-foot');
  if(railFoot){
    if(!railFoot.dataset.v98ResearchText){
      railFoot.dataset.v98ResearchText = railFoot.textContent;
    }
    railFoot.textContent = physicianActive ? V98_PHYS_COPY.railFoot : railFoot.dataset.v98ResearchText;
  }
  const axis = $('#axisCanvas');
  if(axis){
    axis.hidden = !!physicianActive;
    axis.style.display = physicianActive ? 'none' : '';
  }
  const openFind = $('#openFind');
  if(openFind){
    if(!openFind.dataset.v98ResearchText) openFind.dataset.v98ResearchText = openFind.textContent;
    openFind.textContent = physicianActive ? V98_PHYS_COPY.findButton : openFind.dataset.v98ResearchText;
  }
  document.querySelectorAll('button[data-v="find"]').forEach(findRail => {
    if(!findRail.dataset.v98ResearchText) findRail.dataset.v98ResearchText = findRail.textContent;
    findRail.textContent = physicianActive ? V98_PHYS_COPY.findButton : findRail.dataset.v98ResearchText;
  });
  const findHead = document.querySelector('#v-find h2');
  if(findHead){
    if(!findHead.dataset.v98ResearchText) findHead.dataset.v98ResearchText = findHead.textContent;
    findHead.textContent = physicianActive ? V98_PHYS_COPY.findTitle : findHead.dataset.v98ResearchText;
  }
  const findLede = $('#findLede');
  if(findLede){
    if(!findLede.dataset.v98ResearchText) findLede.dataset.v98ResearchText = findLede.textContent;
    findLede.textContent = physicianActive
      ? V98_PHYS_COPY.findLede
      : findLede.dataset.v98ResearchText;
  }
  const dirLede = $('#dirLede');
  if(dirLede){
    if(!dirLede.dataset.v98ResearchText) dirLede.dataset.v98ResearchText = dirLede.textContent;
    dirLede.textContent = physicianActive
      ? V98_PHYS_COPY.directoryLede
      : dirLede.dataset.v98ResearchText;
  }
  const mast = $('#mastNote');
  if(mast && physicianActive){
    const ids = physPopIds();
    mast.innerHTML = '<em>' + fmtN(ids.length) + '</em> physicians &nbsp;&middot;&nbsp; <em>' +
      fmtN(v98PhysInstRows(ids).length) + '</em> institutions &nbsp;&middot;&nbsp; <em>' +
      fmtN(v98PhysFamilyRows(ids).length) + '</em> specialty families';
  }
}
const v98BasePhysCounts = physCounts;
physCounts = function(){
  v98BasePhysCounts();
  v98SyncPhysOverview();
  const ids = physPopIds();
  const instRows = v98PhysInstRows(ids);
  const famRows = v98PhysFamilyRows(ids);
  const lede = $('#atlasLede');
  if(lede){
    lede.innerHTML = physInclU ? V98_PHYS_COPY.atlasLedeAll : V98_PHYS_COPY.atlasLedeConfirmed;
  }
  const mn = $('#mastNote');
  if(mn){
    mn.innerHTML = '<em>' + fmtN(ids.length) + '</em> physicians &nbsp;&middot;&nbsp; <em>' +
      fmtN(instRows.length) + '</em> institutions &nbsp;&middot;&nbsp; <em>' +
      fmtN(famRows.length) + '</em> specialty families';
  }
};
const v98R5cBaseRenderUnitList = renderUnitList;
renderUnitList = function(){
  if(!physMode){
    v98SyncPhysOverview();
    v98R5cBaseRenderUnitList();
    return;
  }
  v98SyncPhysOverview();
  const rows = v98PhysInstRows(physPopIds());
  $('#unitList').innerHTML = rows.map(([label, ids]) => {
    const families = v98PhysFamilyRows(ids).slice(0, 12);
    const conf = ids.filter(id => physEntry(id).c === 'P').length;
    const mono = label.split(/[^A-Za-z]+/).filter(Boolean).slice(0,2).map(x => x[0]).join('').toUpperCase() || 'PH';
    return '<div class="unit" data-inst="' + esc(label) + '">' +
      '<div class="unit-row"><span class="caret">&#9656;</span>' +
      '<div class="ph unit-thumb empty" style="--ph-ink:' + physInstColor(label) + ';--ph-bg:color-mix(in srgb,' + physInstColor(label) + ' 12%, transparent)"><span class="mono" aria-hidden="true">' + esc(mono) + '</span></div>' +
      '<div class="unit-name">' + esc(label) + '<small>Physician institution</small></div>' +
      '<div class="bar-cell">' + families.map(([f, mem]) => '<span class="mini" title="' + esc(f) + '" style="display:inline-block;width:' + Math.max(8, Math.min(48, mem.length / Math.max(1, ids.length) * 80)) + 'px;height:8px;border-radius:999px;background:' + physFamilyColor(f) + ';margin-right:3px"></span>').join('') + '</div>' +
      '<div class="num-r">' + fmtN(ids.length) + '<small>clinicians</small></div>' +
      '<div class="num-r">' + fmtN(conf) + '<small>confirmed</small></div></div>' +
      '<div class="subunits"><div class="sub-in">' + families.map(([f, mem]) =>
        '<div class="sub" data-inst="' + esc(label) + '" data-fam="' + esc(f) + '"><div class="sub-name">' + esc(f) + '</div><div></div><div class="num-r">' + fmtN(mem.length) + '</div></div>'
      ).join('') + '</div></div></div>';
  }).join('');
};

const v98BasePhysStructuralRows = physStructuralRows;
physStructuralRows = function(){
  const raw = String(dirState.q || '').trim();
  const key = [physInclU ? 'u' : 'p', dirState.mdOnly ? 'md' : 'all', dirState.saved ? 'saved' : '', dirState.inst || '', dirState.fam || '', dirState.spec || '', dirState.ss || ''].join('|');
  if(key !== v98DirCacheKey || !v98DirCacheRows){
    v98DirCacheRows = physPopIds().map(id => PIS[id]).filter(Boolean);
    v98DirCacheKey = key;
  }
  let rows = v98DirCacheRows;
  if(dirState.saved){
    rows = rows.filter(p => STARRED.has(p.id));
  }
  if(dirState.mdOnly){
    rows = rows.filter(p => {
      const e = physEntry(p.id);
      return e && (e.c === 'U' || PHYS_DEG_RX.test(e.cr || ''));
    });
  }
  if(dirState.inst){
    rows = rows.filter(p => physInstitutions(p.id).includes(dirState.inst));
  }
  if(dirState.fam){
    rows = rows.filter(p => physFamilies(p.id).includes(dirState.fam));
  }
  if(dirState.spec){
    rows = rows.filter(p => physTagLabels(p.id).includes(dirState.spec));
  }
  if(dirState.ss){
    rows = rows.filter(p => physTags(p.id).some(([t, s]) => {
      if(s !== dirState.ss) return false;
      if(dirState.spec) return t === dirState.spec;
      if(dirState.fam) return physFamilyOfTag(t) === dirState.fam;
      return true;
    }));
  }
  if(raw){
    const dq = v95DirQuery(raw);
    const termSets = dq.terms.map(t => v95DirIdsForTerm(t));
    const rowTests = dq.rows.map(v95DirShorthandTest);
    const nameTests = dq.nameWords.map(v95DirNameTest);
    rows = rows.filter(p => {
      const base = termSets.every(set => set.has(p.id)) && rowTests.every(test => test(p, p.id)) && nameTests.every(test => test(p));
      if(base) return true;
      const hay = physClinicalHay(p.id);
      return dq.terms.every(t => hay.includes(fold(t)));
    });
  }
  return rows.slice();
};

const v98BaseRenderDirectory = renderDirectory;
renderDirectory = function(){
  if(physMode){
    const key = [
      dirState.q || '',
      dirState.sort || '',
      dirState.page || 0,
      dirState.mdOnly ? 'md' : 'all',
      physInclU ? 'u' : 'p',
      dirState.inst || '',
      dirState.fam || '',
      dirState.spec || '',
      dirState.ss || '',
      dirState.saved ? 'saved' : ''
    ].join('|');
    const out = $('#dOut');
    if(key === v98DirRenderKey && out && out.dataset.v98Ready === '1'){
      physDirControls();
      v98RenderSubspecialtyFilter();
      return;
    }
    v98BaseRenderDirectory();
    v98DirRenderKey = key;
    if(out){
      out.dataset.v98Ready = '1';
    }
    v98RenderSubspecialtyFilter();
    return;
  }
  v98DirRenderKey = '';
  v98BaseRenderDirectory();
  v98RenderSubspecialtyFilter();
};

const v98Ss = $('#dSs');
if(v98Ss){
  v98Ss.addEventListener('change', () => {
    dirState.ss = v98Ss.value;
    dirState.page = 0;
    v98InvalidateDirectory();
    renderDirectory();
  });
}

const v98BaseOpenDirectory = openDirectory;
openDirectory = function(opts){
  v98BaseOpenDirectory(opts);
  if(physMode && opts && ('inst' in opts || 'fam' in opts || 'spec' in opts || 'ss' in opts)){
    if('inst' in opts){
      dirState.inst = opts.inst || '';
    }
    if('fam' in opts){
      dirState.fam = opts.fam || '';
    }
    if('spec' in opts){
      dirState.spec = opts.spec || '';
    }
    if('ss' in opts){
      dirState.ss = opts.ss || '';
    }
    v98InvalidateDirectory();
    renderDirectory();
  }
};

const v98BaseSetFindLens = setFindLens;
setFindLens = function(next, fromHash){
  v98BaseSetFindLens(next, fromHash);
  const physicianLens = findLens === 'physician';
  ['#fUg', '#fGd'].forEach(sel => {
    const el = $(sel);
    const box = el && el.closest('.f');
    if(box){
      box.hidden = physicianLens;
    }
  });
};

const v98BaseSetPhysInclude = setPhysInclude;
setPhysInclude = function(on){
  v98InvalidateDirectory();
  v98BaseSetPhysInclude(on);
  v98MarkPanesStale();
};

['dPhysOnly','dInst','dFam','dSpec'].forEach(id => {
  const el = $('#' + id);
  if(el){
    el.addEventListener('change', () => {
      if(id === 'dInst') dirState.inst = el.value;
      if(id === 'dFam') dirState.fam = el.value;
      if(id === 'dSpec') dirState.spec = el.value;
      dirState.page = 0;
      v98InvalidateDirectory();
    }, true);
  }
});

const v98BaseBuildMap = buildMap;
buildMap = function(level){
  v98BaseBuildMap(level);
  v98WakeGraph(650);
};

const v98BaseSizeCanvas = sizeCanvas;
sizeCanvas = function(){
  const out = v98BaseSizeCanvas();
  v98WakeGraph(220);
  return out;
};

if(cv){
  ['mousedown','mousemove','wheel','dblclick'].forEach(type => {
    cv.addEventListener(type, () => v98WakeGraph(type === 'mousemove' ? 140 : 420), {passive:type !== 'wheel'});
  });
}

// The graph canvas was sized only on window resize; toolbar rows that hide or show (Physician view hides the
// wet/dry row) change its box without one, which stretched every circle into an oval. Follow the box itself.
if(cv && typeof ResizeObserver === 'function'){
  new ResizeObserver(() => {
    if(currentView === 'graph') sizeCanvas();
  }).observe(cv.parentElement);
}

if($('#physToggle')){
  $('#physToggle').addEventListener('click', e => {
    e.preventDefault();
    e.stopImmediatePropagation();
    setPhys(!physMode);
  }, true);
}

v98EnsureLoader();
v98SyncViewScope();
v98RenderSubspecialtyFilter();

const V98_PHYS_SPEC_PALETTE = [
  '#2f7f73', '#8f5a2a', '#6f6bb1', '#b94b63', '#4d78a8', '#6f7d2d',
  '#b44f9a', '#367a9a', '#a65f42', '#2d9958', '#7856b8', '#8a7130',
  '#3f7c91', '#b34c62', '#657a3a', '#7b46c4', '#2f8a63', '#a14f86',
  '#7d6b20', '#2c7798', '#a75555', '#5e7d2f', '#8b5d3f', '#4f6fb0'
];
const V98_PHYS_FAMILY_PALETTE = {
  "Children's Health": '#2f7f73',
  "Medical Specialties": '#4d78a8',
  "Cancer Care": '#b94b63',
  "Surgery": '#8f5a2a',
  "Acute & Hospital Care": '#6f6bb1',
  "Brain & Mental Health": '#367a9a',
  "Primary & Long-term Care": '#6f7d2d',
  "Imaging & Diagnostics": '#7856b8',
  "Women's Health": '#b44f9a',
  "Other": '#6f6f78'
};
const V98_PHYS_INST_PALETTE = ['#52616f','#6b6358','#5d6d62','#665f76','#6f5d68','#587078','#74705a','#5f6f88','#7a6356','#676f5c','#716071','#5e7370','#737373'];
let v98PhysSpecRank = null;
let v98UseSpec = true;
let v98UseInt = true;
let v98GraphSpec = '';
let v98PhysLegendHTML = null;
let v98PhysLegendHeadHTML = null;

function v98PhysSpecRanks(){
  if(v98PhysSpecRank){
    return v98PhysSpecRank;
  }
  const counts = new Map();
  physPopIds().forEach(id => {
    physTagLabels(id).forEach(t => counts.set(t, (counts.get(t) || 0) + 1));
  });
  v98PhysSpecRank = new Map([...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label], i) => [label, i]));
  return v98PhysSpecRank;
}
function physSpecColor(label){
  if(label === 'Other clinical' || label === 'Specialty not listed' || label === 'Clinical role not confirmed'){
    return '#6f6f78';
  }
  const rank = v98PhysSpecRanks().get(label);
  if(rank != null && rank < V98_PHYS_SPEC_PALETTE.length){
    return V98_PHYS_SPEC_PALETTE[rank];
  }
  let h = 0;
  String(label || '').split('').forEach(ch => { h = (h * 31 + ch.charCodeAt(0)) >>> 0; });
  return 'hsl(' + ((h % 300) + 20) + ' 54% 42%)';
}
function physFamilyColor(label){
  return V98_PHYS_FAMILY_PALETTE[label] || '#6f6f78';
}
function physInstColor(label){
  const rows = v98PhysInstRows(physPopIds());
  const i = Math.max(0, rows.findIndex(([name]) => name === label));
  return V98_PHYS_INST_PALETTE[i % V98_PHYS_INST_PALETTE.length];
}
function v98GroupRows(ids, keyFn){
  const map = new Map();
  ids.forEach(id => {
    const vals = [].concat(keyFn(id) || []);
    vals.forEach(v => {
      if(!v) return;
      if(!map.has(v)) map.set(v, []);
      map.get(v).push(id);
    });
  });
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}
function v98PhysInstRows(ids){
  return v98GroupRows(ids, id => physInstitutions(id));
}
function v98PhysAreaRows(ids){
  return v98GroupRows(ids, id => physAreas(id));
}
function v98PhysFamilyRows(ids){
  return v98GroupRows(ids, id => physFamilies(id));
}
function v98PhysBaseIds(inst, area, family){
  return physPopIds().filter(id => {
    if(inst && !physInstitutions(id).includes(inst)) return false;
    if(area && !physAreas(id).includes(area)) return false;
    if(family && !physFamilies(id).includes(family)) return false;
    return true;
  });
}
function v98PhysPathParts(path){
  const inst = path[0] || '';
  const isOther = inst === 'Other locations';
  const area = isOther && path.length > 1 ? path[1] : '';
  const famIndex = isOther ? 2 : 1;
  const family = path[famIndex] || '';
  const familyTags = family ? physTagsForFamily(family) : [];
  const singleFamilyTag = familyTags.length === 1 ? familyTags[0] : '';
  let tag = '';
  let sub = '';
  let subProvided = false;
  if(family && singleFamilyTag){
    tag = singleFamilyTag;
    subProvided = path.length > famIndex + 1;
    const rawSub = path[famIndex + 1];
    if(typeof rawSub === 'number'){
      const rows = v98GroupRows(v98PhysBaseIds(inst, area, family), id => physSubOf(id, tag));
      sub = rows[rawSub] ? rows[rawSub][0] : '';
    }else{
      sub = rawSub || '';
    }
  }else{
    tag = path[famIndex + 1] || '';
    sub = path[famIndex + 2] || '';
    subProvided = !!sub;
  }
  return {inst, isOther, area, famIndex, family, familyTags, singleFamilyTag, tag, sub, subProvided};
}
function v98PhysIdsForPath(path){
  const p = v98PhysPathParts(path || []);
  return v98PhysBaseIds(p.inst, p.area, p.family).filter(id => {
    const tag = p.tag;
    const sub = p.sub;
    if(tag && !physTagLabels(id).includes(tag)) return false;
    if(sub && !physTags(id).some(([t, s]) => physFamilyOfTag(t) === p.family && s === sub)) return false;
    return true;
  });
}
function v98NodeRadius(n, scale){
  return Math.max(9, Math.min(44, 7 + Math.sqrt(Math.max(1, n)) * scale));
}
function v98SetMapNodes(rows, kind, colorFn, scale){
  nodes = rows.map(([label, ids], i) => ({
    ref:label, kind, label, n:ids.length, r:v98NodeRadius(ids.length, scale || 1.15),
    lab:1, cs:0.9, col:colorFn(label), x:0, y:0, vx:0, vy:0,
    pin:i === 0, ring:null
  }));
  links = [];
  mapHalf = 360;
}
function v98BuildPhysMap(level){
  const path = level || [];
  const parts = v98PhysPathParts(path);
  const inst = parts.inst;
  const isOther = parts.isOther;
  const area = parts.area;
  const family = parts.family;
  const tag = parts.tag;
  const sub = parts.sub;
  mapPath = path.slice();
  if(parts.singleFamilyTag && parts.subProvided && typeof path[parts.famIndex + 1] === 'number'){
    mapPath[parts.famIndex + 1] = sub;
  }
  mapNote = '';
  if(!inst){
    v98SetMapNodes(v98PhysInstRows(physPopIds()), 'inst', physInstColor, 1.08);
  }else if(isOther && !area){
    v98SetMapNodes(v98PhysAreaRows(v98PhysIdsForPath([inst])), 'area', physInstColor, 1.15);
  }else if(!family){
    v98SetMapNodes(v98PhysFamilyRows(v98PhysIdsForPath(path)), 'fam', physFamilyColor, 1.18);
  }else if(parts.singleFamilyTag && !parts.subProvided){
      const rows = v98GroupRows(v98PhysIdsForPath(path), id => physSubOf(id, parts.singleFamilyTag));
      v98SetMapNodes(rows, 'ssub', () => physSpecColor(parts.singleFamilyTag), 1.05);
  }else if(!tag){
    if(parts.familyTags.length === 1){
      const only = parts.familyTags[0];
      const rows = v98GroupRows(v98PhysIdsForPath(path), id => physSubOf(id, only));
      v98SetMapNodes(rows, 'ssub', () => physSpecColor(only), 1.05);
    }else{
      const rows = v98GroupRows(v98PhysIdsForPath(path), id => physTagLabels(id).filter(t => physFamilyOfTag(t) === family));
      v98SetMapNodes(rows, 'spec', physSpecColor, 1.08);
    }
  }else{
    const ids = v98PhysIdsForPath(path);
    nodes = ids.map(id => {
      const e = physEntry(id) || {};
      return {ref:id, kind:'pi', label:PIS[id].n, sub:sub || physSubOf(id, tag), n:1,
        r:6.5, lab:1, cs:0.86, col:physSpecColor(tag), x:0, y:0, vx:0, vy:0, mapNode:true};
    });
    links = [];
    mapHalf = 360;
    seedRing();
    alpha = 0;
  }
  if(nodes.length && nodes[0].kind !== 'pi'){
    v98LayoutPhysRoots();
  }
  alpha = 0;
  selNode = null;
  selEdge = null;
  hoverEdge = null;
  fitted = true;
  fitBox(mapHalf);
  if(nodes.length && nodes[0].kind !== 'pi'){
    v98FitPhysRootView();
  }
  renderCrumbs();
  renderHelp();
}
function physTagsForFamily(family){
  const d = v98TagData();
  const out = [];
  (d.t || []).forEach((tag, i) => {
    if(d.f[d.tf[i]] === family){
      out.push(tag);
    }
  });
  return out;
}
function v98ColorPhysMap(){
  if(!physMode || gMode !== 'units'){
    return;
  }
  nodes.forEach(n => {
    if(!n.col) n.col = n.kind === 'fam' ? physFamilyColor(n.label) : n.kind === 'spec' ? physSpecColor(n.label) : n.col;
    n.lab = 1;
    n.cs = n.cs || 0.9;
  });
  fitBox(mapHalf);
  if(nodes.length && nodes[0].kind !== 'pi'){
    v98FitPhysRootView();
  }
  renderHelp();
}
function v98LayoutPhysRoots(){
  if(!nodes.length){
    return;
  }
  const screenW = cv && cv._w ? cv._w : 1000;
  const screenH = cv && cv._h ? cv._h : 700;
  const cx = screenW / 2;
  const cy = screenH / 2;
  const placed = [];
  const gap = 4;
  const boxFor = n => {
    const len = String(n.label || '').length;
    return [n.x + cx - len * 3.1, n.y + cy + n.r + 2, n.x + cx + len * 3.1, n.y + cy + n.r + 16];
  };
  const boxesTouch = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const okAt = (n, x, y) => {
    const cand = Object.assign({}, n, {x, y});
    if(x + cx - n.r < 8 || x + cx + n.r > screenW - 8 || y + cy - n.r < 8 || y + cy + n.r + 18 > screenH - 8){
      return false;
    }
    if(placed.some(p => Math.hypot(x - p.x, y - p.y) < n.r + p.r + gap)){
      return false;
    }
    const cbox = boxFor(cand);
    return placed.every(p => !boxesTouch(cbox, boxFor(p)));
  };
  nodes[0].x = 0;
  nodes[0].y = 0;
  nodes[0].pin = true;
  nodes[0].ring = null;
  placed.push(nodes[0]);
  const maxR = Math.min(screenW, screenH) * 0.47;
  const rings = [0.23, 0.35, 0.46, 0.57, 0.68].map(f => Math.min(maxR, Math.min(screenW, screenH) * f));
  const candidates = [];
  for(const r of rings){
    const slots = Math.max(12, Math.ceil(2 * Math.PI * r / 92));
    for(let s = 0; s < slots; s++){
      const a = -Math.PI / 2 + (s / slots) * Math.PI * 2;
      candidates.push([Math.cos(a) * r, Math.sin(a) * r * 0.74]);
    }
  }
  const cols = 6;
  const rows = 6;
  for(let row = 0; row < rows; row++){
    for(let col = 0; col < cols; col++){
      candidates.push([
        ((col + 0.5) / cols - 0.5) * (screenW - 150),
        ((row + 0.5) / rows - 0.5) * (screenH - 130)
      ]);
    }
  }
  for(let i = 1; i < nodes.length; i++){
    const n = nodes[i];
    let best = null;
    for(const [x, y] of candidates){
      if(okAt(n, x, y)){
        best = {x, y};
        break;
      }
    }
    if(!best){
      const a = (i * 2.399963229728653) - Math.PI / 2;
      const r = Math.min(maxR, 80 + i * 7);
      best = {x:Math.cos(a) * r, y:Math.sin(a) * r * 0.74};
    }
    n.x = best.x;
    n.y = best.y;
    n.ring = null;
    n.pin = false;
    n.vx = 0;
    n.vy = 0;
    placed.push(n);
  }
  mapHalf = Math.max(screenW, screenH) / 2;
}
function v98FitPhysRootView(){
  if(!cv || !cv._w){
    return;
  }
  view.k = 1;
  view.x = cv._w / 2;
  view.y = cv._h / 2;
  layoutFitted = true;
}
function v98LayoutPhysRootsOld(){
  if(!nodes.length){
    return;
  }
  const placed = [];
  nodes[0].x = 0;
  nodes[0].y = 0;
  nodes[0].pin = true;
  nodes[0].ring = null;
  placed.push(nodes[0]);
  const gap = 4;
  const screenW = cv && cv._w ? cv._w : 1000;
  const screenH = cv && cv._h ? cv._h : 700;
  const fitK = half => Math.max(0.22, Math.min(1.5, Math.min(screenW / (half * 2 + 90), screenH / (half * 2 + 90))));
  const labelBox = (n, k) => {
    const x = n.x * k + screenW / 2;
    const y = n.y * k + screenH / 2;
    const r = n.r * k;
    const w = String(n.label || '').length * 3.1;
    return [x - w, y + r + 2, x + w, y + r + 16];
  };
  const boxesTouch = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const halfFor = list => list.reduce((m, n) => Math.max(m, Math.hypot(n.x, n.y) + n.r + 46), 240);
  const rings = [155, 260, 365, 470, 575];
  for(let i = 1; i < nodes.length; i++){
    const n = nodes[i];
    let best = null;
    for(const r of rings){
      const slots = Math.max(10, Math.ceil((2 * Math.PI * r) / 120));
      for(let s = 0; s < slots && !best; s++){
        const a = -Math.PI / 2 + ((s + (i % 2 ? 0.5 : 0)) / slots) * Math.PI * 2;
        const cand = Object.assign({}, n, {x:Math.cos(a) * r, y:Math.sin(a) * r * 0.76});
        if(placed.some(p => Math.hypot(cand.x - p.x, cand.y - p.y) < n.r + p.r + gap)){
          continue;
        }
        const trial = placed.concat([cand]);
        const k = fitK(halfFor(trial));
        const cbox = labelBox(cand, k);
        if(placed.every(p => !boxesTouch(cbox, labelBox(p, k)))){
          best = {x:cand.x, y:cand.y, r};
        }
      }
    }
    if(!best){
      const row = Math.floor((i - 1) / 5);
      const col = (i - 1) % 5;
      best = {x:(col - 2) * 190, y:(row - 1.5) * 135, r:520};
    }
    n.x = best.x;
    n.y = best.y;
    n.ring = best.r;
    n.pin = false;
    n.vx = 0;
    n.vy = 0;
    placed.push(n);
  }
  mapHalf = halfFor(placed);
}

const V98_INT_MIN_WORD_LEN = 5;
const V98_INT_MIN_SCORE = 0.16;
const V98_PHYS_NEIGHBOR_CAP = 28;
const V98_INT_EDGE_CAP = 8;
const V98_INTEREST_STOP = new Set([
  'clinical','medicine','medical','patient','patients','health','healthcare',
  'care','research','program','programs','center','centers','emory','disease',
  'diseases','treatment','treatments','management','services','service',
  'general','specialty','clinic','clinics','hospital','hospitals'
]);
function v98InterestWords(id){
  const cache = v98InterestWords.cache || (v98InterestWords.cache = new Map());
  if(cache.has(id)){
    return cache.get(id);
  }
  const e = physEntry(id) || {};
  const words = new Set(fold((e.ia || []).join(' '))
    .split(/[^a-z]+/)
    .filter(w => w.length >= V98_INT_MIN_WORD_LEN && !V98_INTEREST_STOP.has(w)));
  cache.set(id, words);
  return words;
}
function v98InterestIndex(){
  if(v98InterestIndex.idx){
    return v98InterestIndex.idx;
  }
  const pop = physPopIds();
  const df = new Map();
  pop.forEach(id => v98InterestWords(id).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
  const weight = new Map();
  pop.forEach(id => {
    const m = new Map();
    v98InterestWords(id).forEach(w => m.set(w, Math.log(1 + pop.length / (df.get(w) || 1))));
    weight.set(id, m);
  });
  v98InterestIndex.idx = {pop, df, weight};
  return v98InterestIndex.idx;
}
function v98InterestScore(a, b){
  const idx = v98InterestIndex();
  const A = idx.weight.get(a) || new Map();
  const B = idx.weight.get(b) || new Map();
  let dot = 0, na = 0, nb = 0, shared = 0;
  A.forEach((wa, w) => {
    na += wa * wa;
    const wb = B.get(w);
    if(wb){
      dot += wa * wb;
      shared++;
    }
  });
  B.forEach(wb => { nb += wb * wb; });
  if(!shared || !na || !nb){
    return 0;
  }
  return dot / Math.sqrt(na * nb);
}
function physNeighbors(id){
  const pop = physPopIds();
  const tags = physTagLabels(id);
  const tagSet = new Set(tags);
  const primary = tags[0] || '';
  const primarySub = primary ? physSubOf(id, primary) : '';
  const out = [];
  for(const j of pop){
    if(j === id){
      continue;
    }
    const jt = physTagLabels(j);
    const shared = jt.filter(t => tagSet.has(t));
    if(shared.length){
      let score = 0.62;
      if(primary && jt.includes(primary)){
        score = physSubOf(j, primary) === primarySub ? 0.98 : 0.82;
      }else if(shared.some(t => physSubOf(j, t) === physSubOf(id, t))){
        score = 0.68;
      }
      out.push([j, Math.min(1, score + Math.min(0.015, shared.length * 0.004)), 'spec']);
    }
    const intScore = v98InterestScore(id, j);
    if(intScore >= V98_INT_MIN_SCORE){
      out.push([j, Math.min(0.79, 0.32 + intScore * 0.72), 'int']);
    }
  }
  out.sort((a, b) => b[1] - a[1] || a[0] - b[0] || a[2].localeCompare(b[2]));
  let intN = 0;
  return out.filter(e => {
    if(e[2] !== 'int'){
      return true;
    }
    intN++;
    return intN <= V98_INT_EDGE_CAP;
  }).slice(0, V98_PHYS_NEIGHBOR_CAP);
}

function v98GraphAllowed(id){
  return !v98GraphSpec || physTagLabels(id).includes(v98GraphSpec);
}
function v98ClinicalLineLabel(kind){
  return kind === 'spec' ? 'same specialty' : 'similar clinical interests';
}
const v98R5BaseBuildEgo = buildEgo;
buildEgo = function(id, depth){
  if(!physMode){
    return v98R5BaseBuildEgo(id, depth);
  }
  depth = Math.max(1, Math.min(3, depth || egoDepth));
  egoDepth = depth;
  const seen = new Map([[id, 0]]);
  let frontier = [id];
  const perDeg = [1, 20, 34, 40];
  const cap = 96;
  for(let d = 0; d < depth && seen.size < cap; d++){
    const next = [];
    let addedThisRing = 0;
    for(const cur of frontier){
      const nb = physNeighbors(cur).filter(([j, , kind]) =>
        !seen.has(j) &&
        (kind === 'spec' ? v98UseSpec : v98UseInt) &&
        v98GraphAllowed(j)
      );
      for(const [j] of nb.slice(0, d === 0 ? 24 : 8)){
        if(seen.size >= cap || addedThisRing >= perDeg[d + 1]){
          break;
        }
        seen.set(j, d + 1);
        next.push(j);
        addedThisRing++;
      }
    }
    frontier = next;
    if(!next.length){
      break;
    }
  }
  const ids = [...seen.keys()];
  const pos = new Map(ids.map((x, i) => [x, i]));
  nodes = ids.map(x => {
    const dep = seen.get(x);
    const tags = physTagLabels(x);
    const colorTag = (v98GraphSpec && tags.includes(v98GraphSpec)) ? v98GraphSpec : tags[0];
    const e = physEntry(x) || {};
    return {ref:x, kind:'pi', label:PIS[x].n, sub:(e.sp || []).join(' / ') || physTagLabels(x).join(' / '),
      n:1, deg:dep, r:dep === 0 ? 12 : dep === 1 ? 7.5 : dep === 2 ? 6 : 5,
      lab:1, cs:0.86, col:physSpecColor(colorTag || 'Other clinical'),
      ring:RING[dep], pin:dep === 0, x:0, y:0, vx:0, vy:0};
  });
  links = [];
  const added = new Set();
  ids.forEach(x => {
    physNeighbors(x).forEach(([j, w, kind]) => {
      if(!pos.has(j) || !(kind === 'spec' ? v98UseSpec : v98UseInt)){
        return;
      }
      const key = Math.min(x, j) + '-' + Math.max(x, j) + '-' + kind;
      if(added.has(key)){
        return;
      }
      added.add(key);
      links.push({s:pos.get(x), t:pos.get(j), w, kind});
    });
  });
  v98PlacePhysEgoNodes();
  alpha = 0;
  selNode = null;
  selEdge = null;
  hoverEdge = null;
  fitted = true;
  fitBox(RING[nodes.reduce((m, n) => Math.max(m, n.deg), 0)] + 46);
  draw();
};

function v98PlacePhysEgoNodes(){
  anchors = [];
  const perRing = [0, 0, 0, 0];
  nodes.forEach(n => { perRing[n.deg]++; });
  const cursor = [0, 0, 0, 0];
  nodes.forEach(n => {
    if(n.deg === 0){
      n.x = 0;
      n.y = 0;
      return;
    }
    const a = -Math.PI / 2 + (cursor[n.deg]++ / Math.max(1, perRing[n.deg])) * Math.PI * 2 + n.deg * 0.31;
    n.x = Math.cos(a) * n.ring;
    n.y = Math.sin(a) * n.ring;
    n.vx = 0;
    n.vy = 0;
  });
}

const v98R5BaseBuildMap = buildMap;
buildMap = function(level){
  if(physMode && gMode === 'units'){
    v98BuildPhysMap(level || []);
    v98WakeGraph(650);
    return;
  }
  v98R5BaseBuildMap(level);
  if(!physMode && gMode === 'units' && !gradMode && (!level || !level.length)){
    nodes.forEach(n => { if(n.kind === 'inst') n.kind = 'school'; });
  }
  v98ColorPhysMap();
};

const v98PhysBaseFlyInto = flyInto;
flyInto = function(i, after){
  if(!physMode || gMode !== 'units'){
    const n = nodes[i];
    if(!physMode && gMode === 'units' && n && n.kind === 'school'){
      buildDepts(n.ref);
      arriveAtLevel(after);
      return;
    }
    v98PhysBaseFlyInto(i, after);
    return;
  }
  const n = nodes[i];
  if(!n){
    return;
  }
  if(n.kind === 'pi'){
    showSideFor(n, i);
    if(after) after();
    return;
  }
  buildMap(mapPath.concat([n.ref]));
  $('#gSide').classList.remove('on');
  if(after) after();
};
const v98PhysBaseFlyUpTo = flyUpTo;
flyUpTo = function(depth){
  if(!physMode || gMode !== 'units'){
    v98PhysBaseFlyUpTo(depth);
    return;
  }
  mapPath = depth ? mapPath.slice(0, depth) : [];
  buildMap(mapPath);
  $('#gSide').classList.remove('on');
};
const v98PhysBaseRenderCrumbs = renderCrumbs;
renderCrumbs = function(){
  if(!physMode || gMode !== 'units'){
    v98PhysBaseRenderCrumbs();
    return;
  }
  const el = $('#gCrumb');
  const parts = [['Physicians', 0]].concat(mapPath.map((label, i) => [label, i + 1]));
  el.innerHTML = parts.map(([label, up], i) =>
    '<button data-up="' + up + '"' + (i === parts.length - 1 ? ' aria-current="true"' : '') + '>' + esc(label) + '</button>'
  ).join('<i>/</i>');
  el.querySelectorAll('button[data-up]').forEach(b => {
    b.onclick = () => {
      const d = +b.dataset.up;
      mapPath = d ? mapPath.slice(0, d) : [];
      buildMap(mapPath);
      draw();
    };
  });
};

function v98SyncGraphControls(){
  const edges = $('#gEdges');
  const lab = $('#gLab');
  const spec = $('#gSpec');
  if(!edges || !lab || !spec){
    return;
  }
  if(physMode){
    lab.hidden = true;
    lab.style.display = 'none';
    spec.hidden = false;
    spec.style.display = '';
    edges.title = 'Choose which clinical links are drawn.';
    edges.innerHTML =
      '<button data-e="spec" aria-pressed="' + String(v98UseSpec) + '">Same specialty</button>' +
      '<button data-e="int" aria-pressed="' + String(v98UseInt) + '">Similar interests</button>';
    const opts = [...v98PhysSpecRanks().keys()];
    spec.innerHTML = '<option value="">All specialties</option>' +
      opts.map(v => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
    spec.value = opts.includes(v98GraphSpec) ? v98GraphSpec : '';
  }else{
    lab.hidden = false;
    lab.style.display = '';
    spec.hidden = true;
    spec.style.display = 'none';
    spec.value = '';
    v98GraphSpec = '';
    edges.title = 'Choose which kinds of connection are drawn. Click any line in the graph to see the evidence behind it.';
    edges.innerHTML =
      '<button data-e="sim" aria-pressed="' + String(useSim) + '">Shared topics</button>' +
      '<button data-e="grant" aria-pressed="' + String(useGrant) + '">Shared grants</button>' +
      '<button data-e="pub" aria-pressed="' + String(usePub) + '">Co-authored</button>';
  }
  v98SyncGraphModeLabels();
}
function v98SyncGraphModeLabels(){
  const mapBtn = document.querySelector('#gMode button[data-m="units"]');
  if(mapBtn){
    mapBtn.textContent = physMode ? V98_PHYS_COPY.mapButton : 'Map';
  }
  const peopleBtn = document.querySelector('#gMode button[data-m="people"]');
  if(peopleBtn){
    peopleBtn.textContent = physMode ? V98_PHYS_COPY.networkButton : 'Investigators';
  }
}
const v98R5BaseSetPhys = setPhys;
setPhys = function(on, quiet){
  v98R5BaseSetPhys(on, quiet);
  v98SyncPhysOverview();
  v98AfterPaint(v98SyncPhysOverview);
  v98SyncGraphControls();
  v98RenderPhysLegend();
};
const v98R5cBaseGo = go;
go = function(v, fromHash){
  v98R5cBaseGo(v, fromHash);
  if(physMode){
    v98SyncPhysOverview();
    v98AfterPaint(v98SyncPhysOverview);
  }
};
const v98R5BaseSetMode = setMode;
setMode = function(m){
  v98SyncGraphControls();
  v98R5BaseSetMode(m);
  v98SyncGraphControls();
};
const v98R5BaseFocusPI = focusPI;
focusPI = function(id, depth){
  v98SyncGraphControls();
  v98R5BaseFocusPI(id, depth);
  v98SyncGraphControls();
};
const v98Edges = $('#gEdges');
if(v98Edges){
  v98Edges.addEventListener('click', e => {
    if(!physMode){
      return;
    }
    const b = e.target.closest('button');
    if(!b){
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    const on = b.getAttribute('aria-pressed') !== 'true';
    if(b.dataset.e === 'spec'){
      v98UseSpec = on;
    }else if(b.dataset.e === 'int'){
      v98UseInt = on;
    }
    v98SyncGraphControls();
    if(gMode === 'people' && seedId >= 0){
      buildEgo(seedId, egoDepth);
    }else{
      buildMap(mapPath);
    }
    renderCrumbs();
    renderHelp();
    kick();
  }, true);
}
const v98GSpec = $('#gSpec');
if(v98GSpec){
  v98GSpec.addEventListener('change', () => {
    v98GraphSpec = v98GSpec.value || '';
    if(physMode && gMode === 'people' && seedId >= 0){
      buildEgo(seedId, egoDepth);
      renderCrumbs();
      renderHelp();
      kick();
    }
  });
}
if(cv){
  cv.addEventListener('dblclick', e => {
    if(!physMode || gMode !== 'units'){
      return;
    }
    const r = cv.getBoundingClientRect();
    const h = hitTest(e.clientX - r.left, e.clientY - r.top);
    if(h == null){
      return;
    }
    const n = nodes[h];
    if(!n || n.kind === 'pi'){
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if(n.kind === 'inst') openDirectory({inst:n.ref});
    else if(n.kind === 'fam') openDirectory({fam:n.ref});
    else if(n.kind === 'spec') openDirectory({spec:n.ref, ss:''});
    else if(n.kind === 'ssub') openDirectory({inst:mapPath[0] || '', fam:mapPath[1] || '', ss:n.ref});
  }, true);
}
function v98RenderPhysLegend(){
  const lg = $('#legend');
  const lh = $('#legendHead');
  if(!lg){
    return;
  }
  if(v98PhysLegendHTML == null){
    v98PhysLegendHTML = lg.innerHTML;
    v98PhysLegendHeadHTML = lh ? lh.innerHTML : null;
  }
  if(!physMode){
    lg.innerHTML = v98PhysLegendHTML;
    if(lh && v98PhysLegendHeadHTML != null){
      lh.innerHTML = v98PhysLegendHeadHTML;
    }
    return;
  }
  const rows = [...v98PhysSpecRanks().entries()].sort((a, b) => a[1] - b[1]);
  if(lh){
    lh.textContent = 'Physician specialties';
  }
  lg.innerHTML = rows.map(([label]) =>
    '<div><span class="gl" style="width:13px;height:13px;border-radius:50%;background:' +
    physSpecColor(label) + ';display:inline-block"></span>' + esc(label) + '</div>'
  ).join('');
}

const v98R5BaseRenderHelp = renderHelp;
renderHelp = function(){
  if(!physMode){
    v98R5BaseRenderHelp();
    return;
  }
  if(gMode === 'units'){
    const sec = (h, body) => '<div class="key-sec"><div class="key-h">' + h + '</div>' + body + '</div>';
    const eq = (mark, name) => '<div class="key-eq"><span class="mk">' + mark + '</span><span class="is">=</span><span class="nm">' + name + '</span></div>';
    const line = lineSample('rgba(var(--rgb-edge),.58)', false, false);
    const wide = lineSample('rgba(var(--rgb-edge),.74)', false, true);
    const acts = mapPath.length === 0
      ? [['click', 'open an institution'], ['dbl', 'browse that institution'], ['trail', 'step back out, top left']]
      : mapPath.length === 1 && mapPath[0] === 'Other locations'
        ? [['click', 'open an area'], ['dbl', 'browse that area'], ['trail', 'step back out, top left']]
        : nodes.length && nodes[0].kind === 'fam'
          ? [['click', 'open a specialty family'], ['dbl', 'browse that family'], ['trail', 'step back out, top left']]
          : nodes.length && nodes[0].kind !== 'pi'
            ? [['click', 'open the next group'], ['dbl', 'browse that group'], ['trail', 'step back out, top left']]
            : [['click', 'inspect a physician'], ['dbl', 'build their clinical network'], ['trail', 'step back out, top left']];
    $('#gHelp').className = 'ghelp' + (keyShut ? ' shut' : '');
    $('#gHelp').innerHTML =
      '<button class="key-toggle" id="keyToggle">Key <span class="caret">v</span></button>' +
      '<div class="key-body"><div class="key-in">' +
        sec(mapPath.length ? 'Lines between clinical groups' : 'Lines between institutions',
          eq(line, 'some shared physicians or specialties') + eq(wide, 'many shared physicians or specialties')) +
        sec('Try', '<ul class="key-do">' + acts.map(([k, v]) => '<li><b>' + k + '</b>' + v + '</li>').join('') + '</ul>') +
      '</div></div>';
    $('#keyToggle').addEventListener('click', () => {
      keyShut = !keyShut;
      $('#gHelp').classList.toggle('shut', keyShut);
    });
    return;
  }
  const line = kind => lineSample(kind === 'spec' ? 'rgba(var(--rgb-edge),.68)' : 'rgba(var(--rgb-lit),.72)', false, kind === 'spec');
  const sec = (h, body) => '<div class="key-sec"><div class="key-h">' + h + '</div>' + body + '</div>';
  const eq = (mark, name) => '<div class="key-eq"><span class="mk">' + mark + '</span><span class="is">=</span><span class="nm">' + name + '</span></div>';
  const filter = v98GraphSpec
    ? '<div class="key-filter"><span class="dot"></span><span>' + esc(v98GraphSpec) + ' only, center always kept</span></div>'
    : '';
  $('#gHelp').className = 'ghelp' + (keyShut ? ' shut' : '');
  $('#gHelp').innerHTML =
    '<button class="key-toggle" id="keyToggle">Key <span class="caret">v</span></button>' +
    '<div class="key-body"><div class="key-in">' +
      sec('Clinical links', eq(line('spec'), 'same specialty or subspecialty') + eq(line('int'), 'similar clinical interests')) +
      sec('Try', '<ul class="key-do"><li><b>click</b>a line, to see the clinical reason</li><li><b>dbl</b>anyone, to re-center the rings</li><li><b>filter</b>by specialty above</li></ul>') +
      filter +
    '</div></div>';
  $('#keyToggle').addEventListener('click', () => {
    keyShut = !keyShut;
    $('#gHelp').classList.toggle('shut', keyShut);
  });
};
const v98R5BaseShowSideFor = showSideFor;
showSideFor = function(n, i){
  if(!physMode || !n || n.kind !== 'pi'){
    v98R5BaseShowSideFor(n, i);
    return;
  }
  const p = PIS[n.ref];
  const e = physEntry(n.ref) || {};
  const tags = physTags(n.ref);
  const tagText = tags.length
    ? tags.map(([t, s]) => esc(t) + (s && s !== 'Not listed' ? '<small>' + esc(s) + '</small>' : '')).join('')
    : '<span class="ev-term">Specialty not listed</span>';
  const org = e.org || e.o || e.h || '';
  const ints = (e.ia || []).slice(0, 5);
  const box = $('#gSide');
  box.innerHTML = '<h3>' + esc(p.n) + '</h3>' +
    '<div class="meta">' + esc((e.sp || []).join(' / ') || 'Physician') + '</div>' +
    '<div class="ev"><div class="ev-src">Specialty tags</div><div class="ev-terms">' + tagText + '</div></div>' +
    (org ? '<p>' + esc(org) + '</p>' : '') +
    (ints.length ? '<div class="ev"><div class="ev-src">Clinical interests</div><div class="ev-terms">' +
      ints.map(x => '<span class="ev-term">' + esc(x) + '</span>').join('') + '</div></div>' : '') +
    '<div class="lk">Actions</div>' +
    '<button class="mini-act" id="sideProf">Full profile</button>' +
    (n.pin ? '' : '<button class="mini-act" id="sideGrow">Center here</button>');
  box.classList.add('on');
  $('#sideProf').onclick = () => openProfile(n.ref);
  const grow = $('#sideGrow');
  if(grow){
    grow.onclick = () => focusPI(n.ref, egoDepth);
  }
};
const v98R5BaseShowPair = showPair;
showPair = function(a, b, kind){
  if(!physMode){
    v98R5BaseShowPair(a, b, kind);
    return;
  }
  const A = physEntry(a) || {};
  const B = physEntry(b) || {};
  const sharedTags = physTagLabels(a).filter(t => physTagLabels(b).includes(t));
  const sharedWords = [...v98InterestWords(a)].filter(w => v98InterestWords(b).has(w)).slice(0, 8);
  const bits = [];
  if(sharedTags.length){
    bits.push('<div class="ev"><div class="ev-src">Shared specialty</div>' +
      sharedTags.map(t => '<div class="ev-item unit">' + esc(t) + '<small>' +
        esc(physSubOf(a, t)) + ' / ' + esc(physSubOf(b, t)) + '</small></div>').join('') + '</div>');
  }
  if(sharedWords.length){
    bits.push('<div class="ev"><div class="ev-src">Shared clinical-interest words</div><div class="ev-terms">' +
      sharedWords.map(w => '<span class="ev-term">' + esc(w) + '</span>').join('') + '</div></div>');
  }
  const box = $('#gSide');
  box.innerHTML = '<div class="pair">' + esc(PIS[a].n) + '<i>and</i>' + esc(PIS[b].n) + '</div>' +
    '<div class="meta">' + esc(v98ClinicalLineLabel(kind || 'spec')) + '</div>' +
    (bits.join('') || '<div class="ev-none">No clinical link details available for this pair.</div>') +
    '<div class="lk">Actions</div>' +
    '<button class="mini-act" id="evA">Center on ' + esc(PIS[a].n.split(' ').pop()) + '</button>' +
    '<button class="mini-act" id="evB">Center on ' + esc(PIS[b].n.split(' ').pop()) + '</button>';
  box.classList.add('on');
  $('#evA').onclick = () => focusPI(a, egoDepth);
  $('#evB').onclick = () => focusPI(b, egoDepth);
};
v98SyncGraphControls();
v98RenderPhysLegend();
/* ==V98-POLISH-END== */

/* v103 R2: simple Physicians filters. Atlas and Graph stay research-only. */
physMode = false;
physInclU = false;
findLens = 'research';
function v103R2PhysOn(){
  const el = $('#dPhys');
  return !!(el && el.checked);
}
function v103R2FindPhysOn(){
  const el = $('#fPhys');
  return !!(el && el.checked);
}
function v103R2WarmPhysIndex(){
  try{ physEnsureIndex(); }catch(e){ setTimeout(() => { throw e; }, 0); }
}
function v103R2IncludeU(){
  const el = $('#dInclU');
  return !!(el && el.checked);
}
function v103R2FindIncludeU(){
  const el = $('#fInclU');
  return !!(el && el.checked);
}
function v103R2PhysFamilyRows(includeU){
  const map = new Map();
  PHYS.forEach((e, id) => {
    if(!e || (e.c !== 'P' && !(includeU && e.c === 'U'))) return;
    const fams = (typeof physFamilies === 'function' ? physFamilies(id) : physTagLabels(id).map(physFamilyOfTag)).filter(Boolean);
    const uniq = fams.length ? [...new Set(fams)] : ['Specialty not listed'];
    uniq.forEach(f => {
      if(!map.has(f)) map.set(f, []);
      map.get(f).push(id);
    });
  });
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}
function v103R2RowPassesPhys(p){
  const e = physEntry(p.id);
  if(!e || (e.c !== 'P' && !(v103R2IncludeU() && e.c === 'U'))) return false;
  const family = $('#dSpec') ? $('#dSpec').value : '';
  if(family){
    const fams = typeof physFamilies === 'function' ? physFamilies(p.id) : physTagLabels(p.id).map(physFamilyOfTag);
    if(!fams.includes(family)) return false;
  }
  return true;
}
function v103R2SyncPhysControls(){
  const on = v103R2PhysOn();
  const controls = $('#dPhysControls');
  const specWrap = $('#dSpecWrap');
  const incl = $('#dInclU');
  const spec = $('#dSpec');
  if(controls) controls.hidden = !on;
  if(specWrap) specWrap.hidden = !on;
  if(!on){
    if(incl) incl.checked = false;
    if(spec) spec.value = '';
    dirState.spec = '';
    return;
  }
  if(spec){
    const cur = dirState.spec || spec.value || '';
    const opts = v103R2PhysFamilyRows(v103R2IncludeU()).map(([label, ids]) =>
      '<option value="'+esc(label)+'">'+esc(label)+' '+fmtN(ids.length)+'</option>').join('');
    spec.innerHTML = '<option value="">Any</option>' + opts;
    spec.value = [...spec.options].some(o => o.value === cur) ? cur : '';
    dirState.spec = spec.value;
  }
}
const v103R2BaseDirFilter = dirFilter;
dirFilter = function(){
  let rows = v103R2BaseDirFilter();
  if(v103R2PhysOn()){
    rows = rows.filter(v103R2RowPassesPhys);
  }
  return rows;
};
const v103R2BaseRenderDirectory = renderDirectory;
renderDirectory = function(){
  v103R2SyncPhysControls();
  v103R2BaseRenderDirectory();
  v103R2SyncPhysControls();
};
function v103R2SyncFindPhys(){
  const on = v103R2FindPhysOn();
  const box = $('#fPhysFilters');
  const incl = $('#fInclU');
  if(box) box.hidden = !on;
  if(!on && incl) incl.checked = false;
}
const v103R2ResearchRunFind = typeof v97cResearchRunFind !== 'undefined' ? v97cResearchRunFind : runFind;
physAllowBase = function(){
  const base = findAllow();
  return {base, physOnly:false, confirmedOnly:!v103R2FindIncludeU()};
};
runFind = function(){
  v103R2SyncFindPhys();
  if(v103R2FindPhysOn()){
    runPhysicianFind();
    const rows = [...document.querySelectorAll('#fOut .row')];
    rows.slice(0, 12).forEach((row, i) => row.style.setProperty('--i', String(i)));
    rows.slice(12).forEach(row => row.style.setProperty('--i', '12'));
    return;
  }
  v103R2ResearchRunFind();
  const rows = [...document.querySelectorAll('#fOut .row')];
  rows.slice(0, 12).forEach((row, i) => row.style.setProperty('--i', String(i)));
  rows.slice(12).forEach(row => row.style.setProperty('--i', '12'));
};
setFindLens = function(next){
  const phys = next === 'physician';
  const box = $('#fPhys');
  if(box) box.checked = phys;
  findLens = phys ? 'physician' : 'research';
  v103R2SyncFindPhys();
  if(phys) v103R2WarmPhysIndex();
};
setPhys = function(on){
  const box = $('#fPhys');
  if(box) box.checked = !!on;
  findLens = on ? 'physician' : 'research';
  physMode = false;
  physInclU = false;
  v103R2SyncFindPhys();
  if(on) v103R2WarmPhysIndex();
  v103R2ResetAtlasCopy();
};
function v103R2ResetAtlasCopy(){
  const h1 = document.querySelector('#v-atlas h1');
  if(h1 && h1.dataset.v98ResearchText) h1.textContent = h1.dataset.v98ResearchText;
  const lede = $('#atlasLede');
  if(lede && lede.dataset.v98ResearchText) lede.textContent = lede.dataset.v98ResearchText;
  const openLede = $('#openLede');
  if(openLede && openLede.dataset.v98ResearchText) openLede.textContent = openLede.dataset.v98ResearchText;
  const railFoot = document.querySelector('nav .rail-foot');
  if(railFoot && railFoot.dataset.v98ResearchText) railFoot.textContent = railFoot.dataset.v98ResearchText;
  const axis = $('#axisCanvas');
  if(axis){ axis.hidden = false; axis.style.display = ''; }
}
const v103R2BaseGo = go;
go = function(v, fromHash){
  v103R2BaseGo(v, fromHash);
  physMode = false;
  findLens = 'research';
  v103R2SyncFindPhys();
  v103R2SyncPhysControls();
  v103R2ResetAtlasCopy();
};
const v103R2BaseBuildMap = buildMap;
buildMap = function(level){
  physMode = false;
  return v103R2BaseBuildMap(level);
};
if($('#dPhys')){
  $('#dPhys').addEventListener('change', () => {
    dirState.page = 0;
    dirState.spec = '';
    v103R2SyncPhysControls();
    renderDirectory();
  });
}
['dInclU','dSpec'].forEach(id => {
  const el = $('#' + id);
  if(el) el.addEventListener('change', () => {
    if(id === 'dSpec') dirState.spec = el.value || '';
    dirState.page = 0;
    v103R2SyncPhysControls();
    renderDirectory();
  });
});
if($('#fPhys')){
  $('#fPhys').addEventListener('change', () => {
    v103R2SyncFindPhys();
    if(v103R2FindPhysOn()) v103R2WarmPhysIndex();
    if(findState.ran) runFind();
  });
}
if($('#fInclU')){
  $('#fInclU').addEventListener('change', () => {
    if(findState.ran) runFind();
  });
}
if($('#fRun')){
  $('#fRun').addEventListener('click', e => {
    if(!v103R2FindPhysOn()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    runFind();
  }, true);
}
v103R2SyncFindPhys();
v103R2SyncPhysControls();
v103R2ResetAtlasCopy();
document.addEventListener('visibilitychange', () => {
  if(!document.hidden && typeof v98RenderCurrentPane === 'function') v98RenderCurrentPane();
});


/* v103 Q2/Q3B: link health and physician details in the profile sheet only. */
const ATLAS_LINK_HEALTH = (() => {
  const el = document.getElementById('atlaslinkhealth');
  if(!el) return {dead:{}, nursing_rewrite:{}};
  try{ return JSON.parse(el.textContent || '{}'); }catch(e){ return {dead:{}, nursing_rewrite:{}}; }
})();
function deadLink(url){
  return !!(url && ATLAS_LINK_HEALTH.dead && ATLAS_LINK_HEALTH.dead[String(url)]);
}
function linkFix(url){
  if(!url) return url;
  const s = String(url);
  return ATLAS_LINK_HEALTH.nursing_rewrite && ATLAS_LINK_HEALTH.nursing_rewrite[s] ? ATLAS_LINK_HEALTH.nursing_rewrite[s] : s;
}
const v103QRawFacultyLink = facultyLink;
function v103QDisplayedProfileUrl(p){
  return p && p.u ? String(p.u) : v103QRawFacultyLink(p);
}
facultyLink = function(p){
  const raw = v103QDisplayedProfileUrl(p);
  return raw && !deadLink(raw) ? linkFix(raw) : '';
};
function profileLinkHTML(p){
  const raw = v103QDisplayedProfileUrl(p);
  if(!raw) return '';
  if(deadLink(raw)){
    return '<dt>Profile</dt><dd><span class="phys-link-unavailable">Profile link unavailable</span></dd>';
  }
  const url = linkFix(raw);
  return '<dt>Profile</dt><dd><a href="'+esc(url)+'" target="_blank" rel="noopener">Faculty page</a>'+(facultyFormer(p)?'<p class="field-note">This profile may no longer be at Emory.</p>':'')+'</dd>';
}
function v103QOrgLabel(org){
  return org === 'EHC' ? 'Emory Healthcare' : (org === 'CHOA' ? "Children's Healthcare of Atlanta" : 'clinical profile');
}
function v103QHttpUrl(url){
  return /^https?:\/\//i.test(String(url || ''));
}
function v103QProfilePhysOn(){
  const d = document.getElementById('dPhys');
  const f = document.getElementById('fPhys');
  // clinical details follow the Clinical view switch of the view the profile was opened from
  const v = typeof currentView === 'string' ? currentView : '';
  if(v === 'directory') return !!(d && d.checked);
  if(v === 'find') return !!(f && f.checked);
  return false;
}
function v103QClinicalProfileRows(id){
  if(!v103QProfilePhysOn()) return '';
  const e = physEntry(id);
  if(!e) return '';
  if(e.c === 'U'){
    return '<dt>Clinical role</dt><dd><span class="phys-unconfirmed">Clinical role not confirmed</span></dd>';
  }
  if(e.c !== 'P') return '';
  let rows = '';
  if(v103QHttpUrl(e.pu)){
    if(deadLink(e.pu)){
      rows += '<dt>Clinical profile</dt><dd><span class="phys-link-unavailable">Profile link unavailable</span></dd>';
    }else{
      rows += '<dt>Clinical profile</dt><dd><a class="phys-link" href="'+esc(linkFix(e.pu))+'" target="_blank" rel="noopener">'+esc(v103QOrgLabel(e.org))+' profile</a></dd>';
    }
  }
  const sp = Array.isArray(e.sp) ? e.sp.filter(Boolean) : [];
  if(sp.length){
    rows += '<dt>Specialty</dt><dd>'+esc(sp.join(' · '))+'</dd>';
  }
  const h = Array.isArray(e.h) ? e.h.filter(Boolean) : [];
  if(h.length){
    rows += '<dt>Locations</dt><dd>'+h.map(esc).join('<br>')+'</dd>';
  }
  return rows;
}
const v103QBaseProfileLinkHTML = profileLinkHTML;
profileLinkHTML = function(p){
  const id = PIS.indexOf(p);
  return (id >= 0 ? v103QClinicalProfileRows(id) : '') + v103QBaseProfileLinkHTML(p);
};
clinicalProfileHTML = function(id){ return ''; };
document.addEventListener('click', e => {
  if(e.target.closest && e.target.closest('a.phys-link')) e.stopPropagation();
}, true);



//@endregion j42-L16612
//@region j42-L19472
/* v103 R12: Clinical view label and physician-first profile sheet. */
function v103R12ClinicalViewOn(){
  return v103QProfilePhysOn();
}
function v103R12ConfirmedClinicalEntry(id){
  const e = physEntry(id);
  return v103R12ClinicalViewOn() && e && e.c === 'P' ? e : null;
}
function v103R12ProfileLinkOnlyHTML(p){
  const raw = v103QDisplayedProfileUrl(p);
  if(!raw) return '';
  if(deadLink(raw)){
    return '<dt>Profile</dt><dd><span class="phys-link-unavailable">Profile link unavailable</span></dd>';
  }
  const url = linkFix(raw);
  return '<dt>Profile</dt><dd><a href="'+esc(url)+'" target="_blank" rel="noopener">Faculty page</a>'+(facultyFormer(p)?'<p class="field-note">This profile may no longer be at Emory.</p>':'')+'</dd>';
}
function v103R12ClinicalCard(p, e){
  const degree = p.g || e.cr || '';
  const rows = [
    ['Name', esc(p.n)],
    degree ? ['Degree', esc(degree)] : null
  ];
  const sp = Array.isArray(e.sp) ? e.sp.filter(Boolean) : [];
  if(sp.length) rows.push(['Specialty', esc(sp.join(' · '))]);
  const h = Array.isArray(e.h) ? e.h.filter(Boolean) : [];
  if(h.length) rows.push(['Locations', h.map(esc).join('<br>')]);
  if(v103QHttpUrl(e.pu)){
    if(deadLink(e.pu)) rows.push(['Clinical profile', '<span class="phys-link-unavailable">Profile link unavailable</span>']);
    else rows.push(['Clinical profile', '<a class="phys-link" href="'+esc(linkFix(e.pu))+'" target="_blank" rel="noopener">'+esc(v103QOrgLabel(e.org))+' profile</a>']);
  }
  const inst = (p.i || []).map(i => INSTS[i] && INSTS[i].label).filter(Boolean);
  if(inst.length) rows.push(['Institution', inst.map(esc).join('<br>')]);
  return '<div class="labtag wdcard clinical-card" style="--lab:'+labVar(p.l || 0)+'">'+
    '<div class="wd-eye">Clinical profile<span>details from Emory Healthcare / CHOA records</span></div>'+
    '<div class="wd-top">'+pglyph(p,26)+'<div class="wd-v"><div class="wd-name">'+esc(p.n)+'</div>'+
    '<p class="clinical-note">Clinical role confirmed.</p></div></div>'+
    '<dl class="kvs">'+rows.filter(Boolean).map(r => '<dt>'+r[0]+'</dt><dd>'+r[1]+'</dd>').join('')+'</dl></div>';
}
const v103R12BaseOpenProfile = openProfile;
openProfile = function(id){
  if(!$('#sheet').classList.contains('on')) profileReturnFocus = document.activeElement;
  const p = PIS[id], e = v103R12ConfirmedClinicalEntry(id);
  if(!p || !e) return v103R12BaseOpenProfile(id);
  const units = (p.d||[]).map(k=>{ const u = DEPTS[k], ty = deptType(k);
    return esc(u.n)+' <span style="color:var(--ink4)">'+esc(INSTS[u.i].k)+(ty ? ' &middot; '+esc(ty.toLowerCase()) : '')+'</span>'; }).join('<br>') || 'No department or center listed';
  let h = '<button class="x" id="sheetX" aria-label="Close">&times;</button>'+
    '<div class="eyebrow">'+esc(p.instKeys.join(' · '))+'</div>'+
    '<h2>'+esc(p.n)+'</h2>'+starBtn(p,true)+facultyStatusBadge(p)+ugBadge(p)+
    (p.g?'<div class="degs">'+esc(p.g)+'</div>':'')+
    v103R12ClinicalCard(p, e);
  if(hasFacultyStatus(p)) h += '<div class="sec">Faculty status</div><div class="faculty-status-sec">'+
    '<b>'+esc(facultyStatusLabel(p))+'</b>'+
    '<p>'+esc(p.cr||'Legacy imported faculty-status designation')+'. Recorded separately from wet, dry or hybrid; not independently verified as current and not evidence of recruiting availability.</p></div>';
  if(p.gd){
    const progs = (p.gd.p||[]);
    const full = gdFull(p.gd);
    h += '<div class="sec">Graduate training</div><div class="gd-sec">'+
      '<b>'+(p.gd.a ? 'Listed as accepting graduate students'
            : full ? 'Full GDBBS graduate faculty' : 'GDBBS graduate faculty')+'</b>'+
      (progs.length ? '<ul class="gd-list">'+progs.map(function(k){
        const m = gdMemb(p.gd,k);
        return '<li>'+esc(k)+' &middot; '+esc(gdName(k))+
          (m ? '<span class="gd-m'+(m==='full'?' full':'')+'">'+esc(m)+' member</span>' : '')+'</li>';
      }).join('')+'</ul>' : '')+
      (full ? '<p class="gd-note">Full members are the ones who may act as dissertation advisors. That is not the same as recruiting this year - ask before relying on it.</p>' : '')+
      '<span class="gd-src">read from the program faculty directory'+
      (GD && GD.generated ? ' &middot; '+esc(GD.generated) : '')+
      (p.gdBy==='email' ? ' &middot; matched on email' : '')+'</span></div>';
  }
  if(facultyDesc(p)) h += '<div class="sec">Lab description</div>'+bioHTML(p,'body');
  h += sureProfileHTML(p);
  h += '<details class="research-profile"><summary>Research profile (lab setting prediction)</summary>'+wdCard(p)+'</details>';
  h += '<div class="sec">Appointments</div><dl class="kvs">'+
    '<dt>Department / center</dt><dd>'+units+'</dd>'+
    (p.e?'<dt>Email</dt><dd><a href="mailto:'+esc(p.e)+'">'+esc(p.e)+'</a></dd>':'')+
    v103R12ProfileLinkOnlyHTML(p)+
    '<dt>NIH active<button class="why" data-why="money" title="What this figure leaves out">&#105;</button></dt><dd>'+(p.m ? fmtM(p.m)+(p.a?' across '+plural(p.a, NIH ? 'award' : 'grant'):'')
        : (p.a ? plural(p.a,'grant')+', no total on file' : 'No NIH figure on file'))+'</dd></dl>';
  const tags = [].concat(p.t||[], p.k||[]);
  if(tags.length) h += '<div class="sec">Topics</div><div class="chips">'+tags.slice(0,9).map(t=>'<span class="chip">'+esc(t)+'</span>').join('')+'</div>';
  if(p.gn && p.gn.length) h += '<div class="sec">Active grants</div>'+grantsHTML(p);
  h += v116PubsHTML(p);
  h += '<div class="acts"><button class="act ghost" id="sheetGraph">Center in graph</button></div>';
  const sh = $('#sheet');
  sh.innerHTML = h; sh.classList.toggle('status-profile', hasFacultyStatus(p)); sh.classList.add('on'); sh.setAttribute('aria-hidden','false');
  $('#scrim').classList.add('on');
  $('#sheetX').onclick = closeSheet;
  $('#sheetX').focus({preventScroll:true});
  $('#sheetGraph').onclick = ()=>{ closeSheet(); go('graph'); focusPI(id, egoDepth); };
};
const v103R12BaseActiveDirFilters = v103R4ActiveDirFilters;
v103R4ActiveDirFilters = function(){
  const chips = v103R12BaseActiveDirFilters();
  chips.forEach(c => { if(c.key === 'phys') c.label = 'Clinical view'; });
  return chips;
};



//@endregion j42-L19472
//@region j42-L20069
/* v103 R36: Clinical view mode removed; confirmed clinicians get a second profile card. */
(function v103R36ClinicalMerge(){
  const LEGACY_BOXES = ['dPhys', 'dInclU', 'fPhys', 'fInclU'];
  const LEGACY_WRAPS = ['dPhysWrap', 'dPhysControls', 'dSpecWrap', 'fPhysWrap', 'fPhysFilters'];
  const LEGACY_PILLS = ['fxPhysButton', 'fxSpecButton', 'fxInclButton'];
  // Old ids stay in the DOM for legacy handlers, but are hidden, disabled and never checked.
  function retire(){
    LEGACY_BOXES.forEach(id => {
      const el = document.getElementById(id);
      if(el){ el.checked = false; el.disabled = true; }
    });
    LEGACY_WRAPS.forEach(id => {
      const el = document.getElementById(id);
      if(el){ el.hidden = true; el.setAttribute('aria-hidden', 'true'); }
    });
    LEGACY_PILLS.forEach(id => {
      document.querySelectorAll('[data-fx-for="' + id + '"]').forEach(n => n.remove());
      const el = document.getElementById(id);
      if(el) el.remove();
    });
    const spec = document.getElementById('dSpec');
    if(spec) spec.value = '';
    if(typeof dirState === 'object' && dirState) dirState.spec = '';
  }
  retire();
  // No path (hash, saved state, legacy buttons) may switch the clinical lens back on.
  const baseSetFindLens = setFindLens;
  setFindLens = function(next, fromHash){
    retire();
    return baseSetFindLens.call(this, 'research', fromHash);
  };
  const baseSetPhys = setPhys;
  setPhys = function(on, quiet){
    retire();
    return baseSetPhys.call(this, false, quiet);
  };
  // The old profile gating followed the Clinical view switch; the new card does not.
  v103QProfilePhysOn = function(){ return false; };
  const baseGo = go;
  go = function(){
    const out = baseGo.apply(this, arguments);
    retire();
    return out;
  };

  function clinicalCardHTML(p, e){
    const rows = [];
    const degree = p.g || e.cr || '';
    if(degree) rows.push(['Degree', esc(degree)]);
    const sp = Array.isArray(e.sp) ? e.sp.filter(Boolean) : [];
    if(sp.length) rows.push(['Specialty', sp.map(esc).join(' · ')]);
    const loc = Array.isArray(e.h) ? e.h.filter(Boolean) : [];
    if(loc.length) rows.push(['Locations', loc.map(esc).join('<br>')]);
    if(v103QHttpUrl(e.pu)){
      if(deadLink(e.pu)) rows.push(['Clinical profile', '<span class="phys-link-unavailable">Profile link unavailable</span>']);
      else rows.push(['Clinical profile', '<a class="phys-link" href="' + esc(linkFix(e.pu)) + '" target="_blank" rel="noopener">' + esc(v103QOrgLabel(e.org)) + ' profile</a>']);
    }
    const inst = (p.i || []).map(i => INSTS[i] && INSTS[i].label).filter(Boolean);
    if(inst.length) rows.push(['Institution', inst.map(esc).join('<br>')]);
    const source = e.org === 'CHOA' ? "from Children's Healthcare of Atlanta" : 'from Emory Healthcare';
    return '<div class="labtag wdcard clinical-card r36-card" style="--lab:var(--ink3)">' +
      '<div class="wd-eye">Clinical profile<span>' + esc(source) + '</span></div>' +
      '<dl class="kvs">' + rows.map(r => '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>').join('') + '</dl></div>';
  }
  // Directly under the Lab setting card (and the "Know this lab?" note that belongs to it, if shown).
  function addClinicalCard(id){
    const p = PIS[id];
    const e = physEntry(id);
    if(!p || !e || e.c !== 'P') return;
    if(typeof v103R12ClinicalCard === 'function') return;   // v115: keep the approved card
    const sheet = document.getElementById('sheet');
    if(!sheet || !sheet.classList.contains('on') || sheet.querySelector('.clinical-card')) return;
    const html = clinicalCardHTML(p, e);
    let anchor = sheet.querySelector('.labtag.wdcard');
    if(anchor){
      const wrap = anchor.closest('details.research-profile');
      if(wrap) anchor = wrap;
      const next = anchor.nextElementSibling;
      if(next && next.classList.contains('l8-tell')) anchor = next;
      anchor.insertAdjacentHTML('afterend', html);
      return;
    }
    const head = sheet.querySelector('h2');
    if(head) head.insertAdjacentHTML('afterend', html);
  }
  const baseOpenProfile = openProfile;
  openProfile = function(id){
    const out = baseOpenProfile.apply(this, arguments);
    addClinicalCard(id);
    return out;
  };
})();


//@endregion j42-L20069
