//@region j02-L2662
try{var t=null;try{t=localStorage.getItem('emory-atlas-theme')}catch(e){}if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.documentElement.setAttribute('data-theme',t)}catch(e){}
//@endregion j02-L2662
//@region j32-L5722

"use strict";
const fixMoji = (() => {
  const W1252 = {0x20AC:0x80,0x201A:0x82,0x0192:0x83,0x201E:0x84,0x2026:0x85,0x2020:0x86,0x2021:0x87,0x02C6:0x88,0x2030:0x89,0x0160:0x8A,0x2039:0x8B,0x0152:0x8C,0x017D:0x8E,0x2018:0x91,0x2019:0x92,0x201C:0x93,0x201D:0x94,0x2022:0x95,0x2013:0x96,0x2014:0x97,0x02DC:0x98,0x2122:0x99,0x0161:0x9A,0x203A:0x9B,0x0153:0x9C,0x017E:0x9E,0x0178:0x9F};
  const dec = new TextDecoder('utf-8', {fatal: true});
  const byteOf = c => c < 256 ? c : W1252[c];
  const tryAt = (s, i) => {
    for(let n = 4; n >= 2; n--){
      if(i + n > s.length) continue;
      const bytes = [];
      let ok = true;
      for(let k = 0; k < n; k++){ const b = byteOf(s.charCodeAt(i + k)); if(b === undefined){ ok = false; break; } bytes.push(b); }
      if(!ok) continue;
      try{ const t = dec.decode(Uint8Array.from(bytes)); if(t.length === 1 && t.charCodeAt(0) > 127) return [t, n]; }catch(e){}
    }
    return null;
  };
  return s => {
    if(typeof s !== 'string') return s;
    let out = '', i = 0, hit = false;
    while(i < s.length){
      const c = s.charCodeAt(i);
      if(c >= 0xc2 && c <= 0xf4){ const r = tryAt(s, i); if(r){ out += r[0]; i += r[1]; hit = true; continue; } }
      out += s[i++];
    }
    return hit ? out : s;
  };
})();
/*==ATLAS-UNPACK-BEGIN==*/
// Rebuilds the exact v97b `atlasdata` object from the packed form written by slim_pack.py.
// Invariant: atlasUnpack(pack(D)) deep-equals D, key order included. Unpacked input passes through unchanged.
// Packed form: D.$pack = {v, pnamesLen, flag, labels}; D.pnames holds the shared title table
// (original pnames first, then every other paper title); each pis[].p entry is
// [titleIdx, labelIdx, tail, pmid, flag?].
function atlasUnpack(D){
  const pack = D && D.$pack;
  if(!pack){
    return D;
  }
  if(pack.v !== 1){
    throw new Error('atlasdata pack version not supported: ' + pack.v);
  }
  const titles = D.pnames;
  const labels = pack.labels;
  // tail: null = label is the whole source string; number = 4-digit year; string = any other suffix.
  const source = (labelIdx, tail) => {
    if(tail === null){
      return labels[labelIdx];
    }
    return labels[labelIdx] + ', ' + String(tail);
  };
  const entry = e => {
    const pmid = typeof e[3] === 'number' ? String(e[3]) : e[3];
    const flag = e.length > 4 ? e[4] : pack.flag;
    return [titles[e[0]], source(e[1], e[2]), pmid, flag];
  };
  D.pis.forEach(p => {
    if(p.p){
      p.p = p.p.map(entry);
    }
  });
  D.pnames = titles.slice(0, pack.pnamesLen);
  delete D.$pack;
  return D;
}
/*==ATLAS-UNPACK-END==*/
const D = atlasUnpack(JSON.parse(document.getElementById('atlasdata').textContent));
const PIS = D.pis, DEPTS = D.depts, INSTS = D.insts;
const ATLAS_LINKS = JSON.parse(document.getElementById('atlaslinks').textContent);
const FACULTY_LINKS = ATLAS_LINKS.people || [];
function facultyMeta(p){ return FACULTY_LINKS[p && p.id] || {}; }
function facultyDesc(p){ const x = facultyMeta(p); return x.fd ? String(x.fd) : ''; }
function facultyLink(p){ const x = facultyMeta(p); return x.fu ? String(x.fu) : ''; }
function facultyFormer(p){ return !!facultyMeta(p).former; }
/* ---------- the wet/dry axis ----------
   Each record's setting comes from the wet/dry model (ml/wetdry.py), run offline
   and stored in the data: l is the state, c is P(wet) as a percentage, cf is the
   confidence that the call is right (a percentage) and ev is the evidence
   behind it. The model was fitted to investigators whose records Claude read
   and labeled under a written rubric, and D.wd carries its bands and the
   accuracy it scored on a held-out test set labeled the same way, so the page
   quotes measured numbers rather than stated ones. The setting says what mix of work the
   record shows (all bench, mostly bench, both, mostly not, none); how sure the
   call is lives separately in the confidence. */
const WD = D.wd || null;
/* the measured figures the copy quotes; every sentence that states an accuracy
   reads it from here, so the words cannot drift from the test */
const WDT = WD && WD.test ? WD.test : null;
const pct = x => Math.round(100*x)+'%';
const WD_ACC = WDT ? WDT.accuracy_all.new : null;
const WD_ONE_IN = WD_ACC ? Math.max(2, Math.round(1/(1-WD_ACC))) : 10;

const LAB = [
  {k:0,name:'Unclassified',v:'--none',  short:'none'},
  {k:1,name:'Wet',         v:'--wet',   short:'wet'},
  {k:2,name:'Dry',         v:'--dry',   short:'dry'},
  {k:3,name:'Hybrid',      v:'--hyb',   short:'hybrid'},
  {k:4,name:'Leans wet',   v:'--wet2',  short:'leans wet'},
  {k:5,name:'Leans dry',   v:'--dry2',  short:'leans dry'}
];
// display order runs along the axis, not by index
const LAB_ORDER = [1,4,3,5,2,0];
const LAB_FILTER_ORDER = LAB_ORDER.filter(Boolean);
// the model's bands, as percentages of P(wet)
/* P(wet) decides only the side: the wet side from BAND.leanWet, the dry side at
   BAND.leanDry or below, hybrid between. Where on its side a record sits (wet,
   leans wet, hybrid...) comes from the mix of its titles, worked out offline and
   stored as its state, so the page never re-derives a state from P(wet). */
const BAND = WD && WD.bands && WD.bands.wet_side!=null ? {leanWet:WD.bands.wet_side*100, leanDry:WD.bands.dry_side*100}
                : {leanWet:50, leanDry:30};
const WD_MIX = WD && WD.mix ? WD.mix : {hybrid_dry_share:0.30, lean_share:0.10};
// the state a given P(wet) falls in, as the model assigns it
const stateAt = pw => pw >= BAND.leanWet ? 1 : pw <= BAND.leanDry ? 2 : 3;
const SIDE_NAME = {1:'wet side', 2:'dry side', 3:'hybrid'};
// which end of the axis a state sits on: 1 wet side, 2 dry side, 3 middle
const labSide = l => (l===1||l===4) ? 1 : (l===2||l===5) ? 2 : (l===3 ? 3 : 0);

/* How strongly the glyph is stained: how far P(wet) sits from the middle of the
   hybrid band, where the model is least sure which side a record is on, so a
   call made at the edge of a band and one made with a wide margin never look
   like the same claim. */
const BAND_MID = (BAND.leanWet + BAND.leanDry)/2;
const conf01 = P => P==null ? 0.62
  : 0.30 + 0.70*Math.max(0, Math.min(1, 1.3*(P >= BAND_MID ? (P-BAND_MID)/(100-BAND_MID) : (BAND_MID-P)/BAND_MID)));
/* ---------- the confidence ----------
   P(wet) says which way a record leans; the confidence (cf) says how likely the
   call on the page is to be right. It was fitted to calls the model made on
   labeled people it had not been trained on, so it reports how often calls
   like this one turned out right, and D.wd.conf.test shows how it held up on the
   locked test set. Wet- and dry-side calls follow a curve in the distance of
   P(wet) from 0.50; hybrid calls, too few for a curve, carry the share of hybrid
   calls that were right. */
const WDC = WD && WD.conf ? WD.conf : null;
const CONF_LV = WDC ? WDC.levels : {high:0.90, moderate:0.70};
const confLevel = k => k==null ? '' : k >= 100*CONF_LV.high ? 'high' : k >= 100*CONF_LV.moderate ? 'moderate' : 'low';
// the confidence the model gives a call at P(wet) = pw (a percentage), as stored per record
function confAt(pw){
  if(!WDC) return null;
  const state = stateAt(pw);
  let c;
  if(state===3) c = WDC.hybrid;
  else {
    const q = Math.min(Math.max(pw/100, 1e-4), 1-1e-4);
    const m = Math.min(Math.abs(Math.log(q/(1-q))), 8);
    c = 1/(1+Math.exp(-(WDC.curve[0] + WDC.curve[1]*m)));
  }
  return Math.round(100*Math.min(c, WDC.cap));
}
// how calls at this level did on the locked test: "right for 98% (315 of 321)"
function confTested(lv){
  const t = WDC && WDC.test && WDC.test.levels[lv];
  return t && t.n ? 'right for '+pct(t.right/t.n)+' ('+fmtN(t.right)+' of '+fmtN(t.n)+')' : '';
}

//@endregion j32-L5722
//@region j32-L5971
/* The slot. It always renders: with a photograph when one is declared, and with
   the unit's key on a ground taken from that institute's own color when one is
   not. An image that fails to load falls back to the same mark rather than
   leaving a hole. */
function photoHTML(key, cls, alt, instIdx){
  const src = (PHOTOS.unit && PHOTOS.unit[key]) || '';
  const tint = instIdx==null ? '' : ' data-unit-inst="'+instIdx+'"';
  return '<div class="ph '+cls+(src?' has-photo':' empty')+'"'+tint+'>'+
    (src ? '<img src="'+esc(src)+'" alt="'+esc(alt)+'" loading="lazy" decoding="async" '+
           'onerror="this.parentNode.classList.remove(\'has-photo\');this.parentNode.classList.add(\'empty\');this.remove()">' : '')+
    '<span class="mono" aria-hidden="true">'+esc(key)+'</span></div>';
}

/* The mark's color comes from the institute's own swatch, which is a different
   value in each theme, so it is painted from PAL rather than written into the
   markup - and repainted whenever the theme changes. */
function paintPhotoTints(){
  if(!PAL.inst || !PAL.inst.length) return;
  document.querySelectorAll('.ph[data-unit-inst]').forEach(el=>{
    const c = PAL.inst[(+el.dataset.unitInst) % PAL.inst.length];
    el.style.setProperty('--ph-ink', c);
    el.style.setProperty('--ph-bg', 'color-mix(in srgb,'+c+' 11%, transparent)');
  });
}

/* The opening only becomes a two-column composition when there is something to
   put in the second column. With no photograph it stays exactly as it was. */
function openingPhoto(){
  const sec = $('#opening'), slot = $('#openPhoto');
  if(!sec || !slot) return;
  if(!PHOTOS.opening){ slot.remove(); return; }
  sec.classList.add('has-photo');
  slot.innerHTML = '<img src="'+esc(PHOTOS.opening)+'" alt="Emory University" '+
    'decoding="async" onerror="this.closest(\'.opening\').classList.remove(\'has-photo\');'+
    'this.parentNode.remove()">'+
    (PHOTOS.openingCredit ? '<figcaption>'+esc(PHOTOS.openingCredit)+'</figcaption>' : '');
}

/* ---------- lab descriptions ----------
   Full descriptions are freshly collected and stored without a character cap. */
/* A canvas label sits on a fixed plate and cannot wrap, so it is the one place
   a length budget is honest. It still ends on a whole word. */
function cvClip(s, n){
  s = String(s==null ? '' : s);
  if(s.length <= n) return s;
  const cut = s.slice(0, n), sp = cut.lastIndexOf(' ');
  return (sp > n*0.55 ? cut.slice(0,sp) : cut).replace(/[ ,;:–—-]+$/,'') + '…';
}
const facultyStatusKey = p => String(p && p.status || '').toLowerCase().trim();
const isEmeritus = p => facultyStatusKey(p)==='emeritus';
const isInactive = p => facultyStatusKey(p)==='inactive';
const hasFacultyStatus = p => isEmeritus(p) || isInactive(p);
const facultyStatusLabel = p => isEmeritus(p) ? 'Professor Emeritus' : isInactive(p) ? 'Inactive' : '';
const facultyStatusPass = (p, mode) => !mode ||
  (mode==='limited' && hasFacultyStatus(p)) || (mode==='emeritus' && isEmeritus(p)) || (mode==='inactive' && isInactive(p));
function facultyStatusBadge(p){
  const label = facultyStatusLabel(p);
  return label ? '<span class="status-badge '+facultyStatusKey(p)+'" title="Faculty status; separate from lab setting">'+esc(label)+'</span>' : '';
}
function storedJSON(key){
  try{ const raw=localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
  catch(e){ return null; }
}
function storeJSON(key, value){
  try{ value==null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch(e){ return false; }
}
const UG_KEY = 'emoryLabAtlas.undergraduate.v1';
let UG_STATE = storedJSON(UG_KEY) || {};
let UG_PERSISTED = true;
function ugKey(p){ return String((p && (p.e||p.em)) || (p && p.n) || '').toLowerCase().trim(); }
function ugInfo(p){ const v = UG_STATE[ugKey(p)]; return v && v.y==='yes' ? v : null; }
function ugAny(p){ const v = UG_STATE[ugKey(p)]; return v || null; }
function ugRecent(v){ return v && (v.recency==='current' || v.recency==='recent'); }
function ugMany(v){ return v && (+v.qty || 0) >= 3; }
function ugPass(p, mode){ const v = ugInfo(p); return !mode || (mode==='yes' && !!v) || (mode==='recent' && ugRecent(v)) || (mode==='many' && ugMany(v)); }
function ugStats(){
  const out={yes:0,recent:0,many:0};
  PIS.forEach(p=>{ const v=ugInfo(p); if(!v) return; out.yes++; if(ugRecent(v)) out.recent++; if(ugMany(v)) out.many++; });
  return out;
}
function ugBadge(){ return ''; }
function ugSave(p, y, recency, qty){
  const k=ugKey(p); if(!k) return false;
  UG_STATE[k]={y,recency:y==='yes'?(recency||''):'',qty:y==='yes'?(+qty||0):0,updated:new Date().toISOString().slice(0,10)};
  UG_PERSISTED=storeJSON(UG_KEY, UG_STATE); return UG_PERSISTED;
}
function ugClear(p){ const k=ugKey(p); if(!k) return false; delete UG_STATE[k]; UG_PERSISTED=storeJSON(UG_KEY, UG_STATE); return UG_PERSISTED; }
function ugText(v){
  if(!v) return 'No answer recorded yet.';
  if(v.y!=='yes') return 'Your answer on this device is no.';
  const bits = ['Your answer on this device is yes'];
  if(v.recency==='current') bits.push('current or this year');
  else if(v.recency==='recent') bits.push('within the last 1-2 years');
  else if(v.recency==='past') bits.push('more than 2 years ago');
  if(+v.qty) bits.push((+v.qty)+' undergraduates observed');
  return bits.join(' · ')+'.';
}
function bioHTML(p, cls){
  const t = facultyDesc(p).trim();
  if(!t) return '';
  const c = 'bio' + (cls ? ' ' + cls : '');
  return t.split(/\n{2,}/).filter(Boolean).map(x=>'<p class="'+c+'">'+esc(x)+'</p>').join('\n');
}
const fmtN = n => n.toLocaleString('en-US');
/* Money is written at the scale it is read at: a billion-dollar total should not
   arrive as a four-digit count of millions. */
const fmtM = n => !n ? '<span class="nil">none</span>'
  : n>=1e9 ? '$'+(n/1e9).toFixed(n>=1e10?1:2)+'B'
  : n>=1e6 ? '$'+(n/1e6).toFixed(n>=1e7?0:1)+'M'
  : n>=1e3 ? '$'+Math.round(n/1e3)+'K' : '$'+n;
const plural = (n, one, many) => fmtN(n)+' '+(n===1?one:(many||one+'s'));

/* ---------- indexing ---------- */
PIS.forEach((p,i)=>{
  p.id = i;
  p.n = String(p.n).replace(/^\(no\s*first\s*name\)\s*/i,'').trim() || 'Name not recorded';
  p.l0 = p.l0 == null ? p.l : p.l0;
  p.c0 = p.c0 == null ? p.c : p.c0;
  // the stain follows the confidence: 50% (a coin toss) or less is faint, 99% is full
  p.cs = p.cf!=null ? 0.30 + 0.70*Math.max(0, Math.min(1, (p.cf-50)/49)) : conf01(p.c);
  if(p.g) p.g = String(p.g).replace(/\s*;\s*/g, ', ');
  p.units = (p.d||[]).map(j=>DEPTS[j]);
  p.instKeys = (p.i||[]).map(j=>INSTS[j].k);
  p._s = [p.n, p.g||'', p.instKeys.join(' '), p.units.map(u=>u.n).join(' '),
          (p.k||[]).join(' '), (p.t||[]).join(' '), facultyDesc(p),
          isEmeritus(p)?'faculty status inactive emeritus professor emeritus':isInactive(p)?'faculty status inactive':''].join(' ').toLowerCase();
  p._n = p.n.toLowerCase();
});
const FACULTY_STATUS_COUNTS = PIS.reduce((out,p)=>{
  if(hasFacultyStatus(p)) out.limited++;
  if(isEmeritus(p)) out.emeritus++;
  if(isInactive(p)) out.inactive++;
  return out;
},{limited:0,emeritus:0,inactive:0});
const GNAMES = D.gnames||[], PNAMES = D.pnames||[], VOCAB = D.vocab||[];

/* ================= GRADUATE TRAINING (GDBBS) =================
   Emory's Graduate Division of Biological and Biomedical Sciences runs its PhD
   admissions through ten programs, and a faculty member who can take a graduate
   student appears on that program's own faculty directory. Which program, and
   whether the roster says they are currently accepting students, are facts
   about a person that nothing in this file could infer - they are read from the
   program directories by scripts/gdbbs_scrape.py and written into the data
   block below as `gdbbs`.

   Until that has been run the whole layer is inert: no badge, no filter, and in
   particular no claim that anybody is or is not taking students. A marking that
   is guessed at is worse than no marking at all on a page people use to decide
   who to write to. */
const GD_PROGRAMS = {
  BCDB:'Biochemistry, Cell and Developmental Biology',
  BME: 'Biomedical Engineering',
  BP:  'Biological and Biomedical Physics',
  CB:  'Cancer Biology',
  GMB: 'Genetics and Molecular Biology',
  IMP: 'Immunology and Molecular Pathogenesis',
  MMG: 'Microbiology and Molecular Genetics',
  MSP: 'Molecular and Systems Pharmacology',
  NS:  'Neuroscience',
  PBEE:'Population Biology, Ecology and Evolution'
};
/* The roster is written into the data block by scripts/gdbbs_scrape.py and
   arrives with the page; nothing is loaded into it afterwards. A copy an
   earlier version kept in this browser is dropped, so it cannot outlive the
   file's own. */
let GD = null;
try{ localStorage.removeItem('emory-atlas-gdbbs'); }catch(e){}

/* Names arrive from the directories in a different hand from the one the atlas
   holds - "Doe, Jane M., MD" against "Jane Doe" - so each side is reduced
   to the same few forms and matched on those rather than on the string. */
const gdNorm = s => String(s||'').toLowerCase().normalize('NFKD')
  .replace(/[\u0300-\u036f]/g,'')
  .replace(/[^a-z]+/g,' ')
  .replace(/\b(jr|sr|ii|iii|iv|md|phd|dvm|dds|mph|msc|ms|ba|bs|dr|prof|professor|emeritus)\b/g,' ')
  .replace(/\s+/g,' ').trim();
function gdVariants(name){
  let raw = String(name||'');
  if(raw.includes(',')) raw = raw.split(',').reverse().join(' ');   // "Aaron, Maria M."
  let w = gdNorm(raw).split(' ').filter(Boolean);
  if(w.length < 2) return w.length ? [w[0]] : [];
  const out = new Set();
  const add = ws => {
    if(ws.length < 2) return;
    out.add(ws.join(' '));
    out.add(ws[0]+' '+ws[ws.length-1]);
    out.add(ws[0][0]+' '+ws[ws.length-1]);
  };
  add(w);
  /* A leading initial is not part of the name anybody is known by. The atlas
     holds "Y. Hin Ling" where the roster says "Hin Ling", and without this the
     two never meet. Dropping it can only make two forms of one name agree;
     where it would make two different people agree, the ambiguity rule above
     strikes the form out instead. */
  if(w[0].length === 1 && w.length >= 3) add(w.slice(1));
  return [...out];
}
let GD_COUNT = 0, GD_ACCEPTING = 0, GD_BY_PROGRAM = {}, GD_UNMATCHED = 0,
    GD_FULL = 0, GD_BY_EMAIL = 0;
/* Full Graduate Faculty is the membership that carries the right to act as a
   dissertation advisor, which is the nearest thing the program rosters state
   to "takes graduate students". Affiliate and adjunct members do not, and none
   of it is a statement that somebody is recruiting this year. */
const gdFull = rec => !!rec && Object.keys(rec.m||{}).some(k=>rec.m[k]==='full');
const gdMemb = (rec, code) => (rec && rec.m && rec.m[code]) || '';
function attachRoster(roster){
  PIS.forEach(p=>{ if(p.gd) delete p.gd; });
  GD_COUNT = 0; GD_ACCEPTING = 0; GD_BY_PROGRAM = {}; GD_UNMATCHED = 0; GD_FULL = 0; GD_BY_EMAIL = 0;
  PIS.forEach(p=>{ if(p.gdBy) delete p.gdBy; });
  GD = (roster && roster.people && Object.keys(roster.people).length) ? roster : null;
  if(!GD) return;
  /* The three forms run from strict to loose, and the loosest of them - an
     initial and a surname - is exactly the one that can collide: M. Aaron is
     both Maria and Michael. So a form that more than one roster entry produces,
     or that more than one record in the atlas produces, is struck out rather
     than resolved by whichever was read first. A missed mark is a gap; a wrong
     one is a person told to write to the wrong lab. */
  const table = new Map(), ambiguous = new Set();
  Object.keys(GD.people).forEach(k=>{
    const rec = GD.people[k];
    gdVariants(k).forEach(v=>{
      if(table.has(v)){ if(table.get(v) !== rec) ambiguous.add(v); }
      else table.set(v, rec);
    });
  });
  /* An email is an identifier; a name is a description of one. Where the
     roster carries an address it is matched on that alone - no ambiguity to
     resolve, no initial to guess at - and the name forms are only the fallback
     for entries that have none. */
  const byMail = new Map();
  Object.keys(GD.people).forEach(k=>{
    const em = String(GD.people[k].em||'').toLowerCase().trim();
    if(em) byMail.set(em, GD.people[k]);
  });
  const mine = new Map(), vs = [];
  PIS.forEach((p,i)=>{ vs[i] = gdVariants(p.n); vs[i].forEach(v=>mine.set(v, (mine.get(v)||0)+1)); });
  PIS.forEach((p,i)=>{
    const mails = [p.e].concat(p.email_aliases||[])
      .filter(Boolean).map(x=>String(x).toLowerCase().trim());
    for(const em of mails){
      const rec = byMail.get(em);
      if(rec){ p.gd = rec; p.gdBy = 'email'; break; }
    }
    if(!p.gd) for(const v of vs[i]){
      if(ambiguous.has(v) || (mine.get(v)||0) > 1) continue;
      const rec = table.get(v);
      if(rec){ p.gd = rec; p.gdBy = 'name'; break; }
    }
    if(!p.gd) return;
    GD_COUNT++;
    if(p.gd.a) GD_ACCEPTING++;
    if(gdFull(p.gd)) GD_FULL++;
    if(p.gdBy === 'email') GD_BY_EMAIL++;
    (p.gd.p||[]).forEach(k=>{ GD_BY_PROGRAM[k] = (GD_BY_PROGRAM[k]||0)+1; });
  });
  const claimed = new Set(PIS.filter(p=>p.gd).map(p=>p.gd));
  GD_UNMATCHED = Object.keys(GD.people).length - claimed.size;
}
attachRoster(D.gdbbs);

const gdName = k => GD_PROGRAMS[k] || k;
function gdBadge(p){
  if(!p || !p.gd) return '';
  const progs = (p.gd.p||[]);
  const full = gdFull(p.gd);
  const title = 'GDBBS graduate faculty' +
    (progs.length ? ': '+progs.map(c=>gdName(c)+(gdMemb(p.gd,c)?' ('+gdMemb(p.gd,c)+' member)':'')).join(', ') : '') +
    (full ? ' \u00b7 full graduate faculty, so able to act as a dissertation advisor' : '') +
    (p.gd.a ? ' \u00b7 listed as accepting graduate students' : '');
  return '<span class="gd-badge'+(full||p.gd.a?' taking':'')+'" title="'+esc(title)+'">'+
    (progs.length ? esc(progs.join(' \u00b7 ')) : 'GDBBS')+(full||p.gd.a ? '<i>&#9679;</i>' : '')+'</span>';
}

//@endregion j32-L5971
//@region j32-L6398
/* ---------- fill glyph: the one visual device for lab setting ---------- */
/* How much of the circle is filled says which state it is; how strongly it is
   stained says how sure the classifier was. A 61% lean is a faint mark, a 99%
   call is fully saturated, and the two are never mistaken for each other. */
function glyph(l, size, cs){
  const s = size||13, c = labVar(l), r = s/2 - 1.1, cx = s/2;
  const k = cs==null ? 1 : cs;
  const wash = l===0 ? '' :
    '<circle cx="'+cx+'" cy="'+cx+'" r="'+r+'" style="fill:'+c+';opacity:calc(var(--gl-wash) * '+k.toFixed(2)+')"/>';
  const solid = ' style="fill:'+c+';opacity:'+(0.5+0.5*k).toFixed(2)+'"';
  let inner = '';
  if(l===1)      inner = '<circle cx="'+cx+'" cy="'+cx+'" r="'+(r-0.6)+'"'+solid+'/>';
  else if(l===3) inner = '<path d="M '+cx+' '+(cx-r+0.6)+' A '+(r-0.6)+' '+(r-0.6)+' 0 0 0 '+cx+' '+(cx+r-0.6)+' Z"'+solid+'/>';
  else if(l===4 || l===5) inner = '<circle cx="'+cx+'" cy="'+cx+'" r="'+(r*0.58)+'"'+solid+'/>';
  const dash = l===0 ? ' stroke-dasharray="1.6 1.8"' : '';
  return '<svg class="gl" width="'+s+'" height="'+s+'" viewBox="0 0 '+s+' '+s+'" aria-hidden="true">'+
    wash+'<circle cx="'+cx+'" cy="'+cx+'" r="'+r+'" style="fill:none;stroke:'+c+'" stroke-width="1.4"'+dash+'/>'+inner+'</svg>';
}
const pglyph = (p, size) => glyph(p.l, size, p.cs);
function labText(p){
  if(!p.l) return 'Unclassified';
  return LAB[p.l].name + (p.cf!=null ? ' · '+p.cf+'% confidence ('+confLevel(p.cf)+')' : p.fx ? ' · corrected by someone who knows the lab' : '') +
    (p.c!=null ? ' · bench score '+(p.c/100).toFixed(2) : '');
}
$('#legendHead').insertAdjacentHTML('beforeend',
  '<button class="why" data-why="lab" title="How the setting is worked out">&#105;</button>');
$('#legend').innerHTML = LAB_ORDER.filter(l=>LABN[l]>0).map(l=>
  '<div>'+glyph(l,13)+LAB[l].name+'<small>'+fmtN(LABN[l])+'</small></div>').join('');
/* a rail count describes whatever the page is currently showing, so this one
   is written by a function the graduate view can call again */
function statusLegend(n){}
// the rail keeps one line; the full warning lives in Notes
$('.rail-foot').innerHTML = 'Lab settings are predictions. '+
  (WDT ? 'The algorithm was tested on 400 randomly chosen investigators whose records had been read and labeled beforehand. It matched '+pct(WD_ACC)+' of those labels, so about 1 in '+WD_ONE_IN+' predictions is wrong. ' : 'Roughly 1 in 10 predictions is wrong. ')+
  'A person also checked 150 of those labels by hand and agreed with 94% of them.'+
  (UNLABELLED ? ' '+fmtN(UNLABELLED)+' names on file had too little data to build a prediction from.' : '');
// name only the states the model actually produces
$('#atlasLede').innerHTML = 'Every investigator in the source data, grouped by school or institute. The bar runs along the wet/dry axis, from '+
  LAB_ORDER.filter(l=>l && LABN[l]>0).map(l=>'<b>'+LAB[l].name.toLowerCase()+'</b>').join(' through ')+
  (UNLABELLED ? ', with unclassified rows hatched' : '')+
  '. Open a unit to see its departments and centers; click any of them to browse those investigators.';



//@endregion j32-L6398
//@region j32-L6572
/* ---------- NIH money for a group of people ----------
   A person's figure is the full award of every active NIH project they are a
   named PI on, which is how RePORTER itself shows it. Adding those up for a
   group is only right once each award is counted once: two PIs on one R01 are
   one award, not two. That needs to know which awards are the same, which the
   verified RePORTER layer (D.nih, written by nih_reporter_verify.py) records
   per grant. Without it the file holds only per-person totals, a shared award
   cannot be told apart, and the page says it is showing a per-PI sum rather
   than presenting that as a total. */
const NIH = (D.nih && D.nih.verified) ? D.nih : null;
function moneyOf(ids){
  if(!NIH){ let t = 0; for(const i of ids) t += PIS[i].m||0; return t; }
  const whole = new Map(), parts = new Map();
  for(const i of ids) for(const g of PIS[i].gx||[]){
    if(g[4] === 'PI') whole.set(g[1], g[2]);
    else {
      let m = parts.get(g[1]);
      if(!m){ m = new Map(); parts.set(g[1], m); }
      for(const [cid, amt] of g[6]||[]) m.set(cid, amt);
    }
  }
  let t = 0;
  whole.forEach(v=>{ t += v; });
  parts.forEach((m, core)=>{ if(!whole.has(core)) m.forEach(v=>{ t += v; }); });
  return t;
}
const MONEY_LABEL  = NIH ? 'Active NIH funding' : 'NIH funding, summed per PI';
const MONEY_SHORT  = NIH ? 'NIH active' : 'NIH, per-PI sum';
const MONEY_PHRASE = NIH ? ' in active NIH funding' : ' in NIH funding summed per PI';


//@endregion j32-L6572
//@region j32-L6957
/* ---------- shared row renderer ---------- */
function rowHTML(p, right, why){
  const units = p.units.length ? p.units.slice(0,2).map(u=>esc(u.n)).join(' <span>·</span> ') : '<span>No unit listed</span>';
  const kws = (p.k||[]).slice(0,3).join(' · ') || topicLine(p);
  return '<div class="row'+(hasFacultyStatus(p)?' status-row':'')+(ugInfo(p)?' ug-row':'')+(p.gd&&p.gd.a?' gd-row':'')+(sureHist(p)?' sure-row':'')+(STARRED.has(p.id)?' starred':'')+'" data-p="'+p.id+'" role="group" tabindex="0" aria-label="'+esc(p.n)+', press Enter to open the profile" title="'+esc(labText(p))+'">'+
    '<div class="gc">'+pglyph(p,13)+(p.cf!=null ? '<i class="cf cf-'+confLevel(p.cf)+'" title="'+p.cf+'% confidence ('+confLevel(p.cf)+'), '+wdBasis(p)+'">'+p.cf+'%</i>'
      : p.fx ? '<i class="cf cf-fix" title="Corrected by someone who knows the lab">\u2713</i>' : '')+'</div>'+
    '<div class="nm">'+starBtn(p)+esc(p.n)+facultyStatusBadge(p)+ugBadge(p)+gdBadge(p)+(p.g?'<small>'+esc(p.g)+'</small>':'')+'</div>'+
    '<div class="un">'+units+'</div>'+
    '<div class="kw">'+esc(kws)+'</div>'+
    '<div class="rt">'+right+'</div>'+
    // why a row is in a result list, said in the row rather than left to be guessed
    (why ? '<div class="why-row">'+why+'</div>' : '')+
    '</div>';
}

//@endregion j32-L6957
//@region j34-L13382


//@endregion j34-L13382
//@region j35-L13619


//@endregion j35-L13619
//@region j37-L13923


//@endregion j37-L13923
//@region j38-L13943


//@endregion j38-L13943
//@region j39-L13955


//@endregion j39-L13955
//@region j40-L14023


//@endregion j40-L14023
//@region state-tail

//@endregion state-tail
