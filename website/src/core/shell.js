//@region j32-L5875
/* ---------- theme ----------
   The stylesheet owns every color. Markup refers to tokens so it re-themes on
   its own; the canvas cannot, so PAL holds the same tokens resolved to values
   and is re-read whenever the theme changes. */
const labVar = l => 'var('+LAB[l].v+')';
let PAL = {};
/* anything that caches a color out of PAL registers here, so a theme change
   repaints it instead of leaving it in the old ink until the next interaction */
const paletteHooks = [];
function readPalette(){
  const cs = getComputedStyle(document.documentElement);
  const v = k => cs.getPropertyValue('--'+k).trim();
  const rgba = (k,a) => 'rgba('+v('rgb-'+k)+','+(Math.round(a*1000)/1000)+')';
  // Thin lines read weaker on a pale ground, so light mode lifts them. The curve
  // lifts faint values hardest and never reaches 1, which keeps the four states
  // - dim, normal, lit, picked - distinguishable instead of collapsing them.
  const k = parseFloat(v('edge-mix')) || 1;
  const boost = a => k===1 ? a : 1 - Math.pow(1-a, k);
  // An unfilled node on a pale ground is a hole in the page. Washing a little of
  // the node's own pigment into its interior keeps it an object, and keeps wet /
  // dry / hybrid legible from the fill alone before you read the outline.
  const washAmt = parseFloat(v('wash')) || 0;
  const hex = c => { const h = c.replace('#','').trim();
    const t = h.length===3 ? h.split('').map(x=>x+x).join('') : h;
    return [parseInt(t.slice(0,2),16), parseInt(t.slice(2,4),16), parseInt(t.slice(4,6),16)]; };
  const mix = (a, b, t) => { const A = hex(a), B = hex(b);
    return 'rgb('+A.map((x,i)=>Math.round(x+(B[i]-x)*t)).join(',')+')'; };
  PAL = {
    ground: v('ground'), panel: v('panel'), ink: v('ink'),
    wash:  (c, base, k) => washAmt ? mix(base||v('ground'), c, washAmt*(k==null?1:k)) : (base||v('ground')),
    solid: (c, base, k) => mix(base||v('ground'), c, 0.5+0.5*(k==null?1:k)),
    lab: LAB.map(x=>x.v==='--none' ? v('none') : v(x.v.slice(2))),
    inst: v('inst-colors').split(',').map(s=>s.trim()),
    prog: v('prog-colors').split(',').map(s=>s.trim()).filter(Boolean),
    amber:      a => rgba('amber', boost(a)),
    edge:       a => rgba('edge',  boost(a)),
    ring:       a => rgba('ring',  boost(a)),
    lit:        a => rgba('lit',   a),
    plate:      a => rgba('panel', a),
    inkA:       a => rgba('ink',   a)
  };
  paletteHooks.forEach(f=>{ try{ f(); }catch(e){} });
}
const nodeColor = n => n.kind==='prog' ? gradColor(n.ref)
  : (n.kind==='dept' && n.grad) ? gradColor(n.code)
  : n.kind==='dept'
  ? PAL.inst[n.inst % PAL.inst.length]
  : n.col || PAL.lab[n.lab||0];
const $ = s => document.querySelector(s);
/* The document holds two <main> elements - the landing's and the atlas's - so
   a bare querySelector('main') answers with the landing's, which is neither the
   thing that scrolls nor an ancestor of anything inside the atlas. Everything
   below wants the atlas's own, so it is resolved once, by name. */
const MAIN = document.querySelector('#atlasPanel main');
const esc = s => fixMoji(String(s==null?'':s)).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));


//@endregion j32-L5875
//@region j32-L11504
/* ---------- rows arrive as they are reached ----------
   Once each, and only the school rows: the Directory is a scanning surface and
   a list that animates every time you scroll it becomes friction, not polish. */
function revealRows(){
  const rows = [...document.querySelectorAll('#unitList .unit-row:not(.watched)')];
  if(!rows.length) return;
  if(REDUCE || !('IntersectionObserver' in window)){
    rows.forEach(r=>{ r.classList.add('watched','reveal','seen'); });
    return;
  }
  const io = new IntersectionObserver((es,ob)=>{
    es.forEach(e=>{
      if(!e.isIntersecting) return;
      e.target.classList.add('seen');
      ob.unobserve(e.target);
    });
  }, {threshold:0.18, root:MAIN, rootMargin:'0px 0px -6% 0px'});
  rows.forEach((r,i)=>{
    r.classList.add('watched','reveal');
    // the stagger is small and capped: past the sixth row it is a queue, not a
    // sequence, and the reader is already scrolling past it
    r.style.setProperty('--rd', Math.min(i,5)*0.055 + 's');
    io.observe(r);
  });
  /* A floor under the animation. These rows start at opacity 0 and are only
     brought back by a class the observer adds, so anything that stops the
     observer firing - a wrong root, a panel that was not on screen when they
     were registered, a browser that throttles it - does not delay the school
     list, it deletes it. Nothing on this page is worth showing nobody, so a
     row still unseen shortly after it was registered is simply shown. */
  setTimeout(()=>{
    rows.forEach(r=>{
      if(!r.classList.contains('seen')){ io.unobserve(r); r.classList.add('seen'); }
    });
  }, 1400);
}

/* ---------- theme switching ---------- */
function setTheme(t, redraw){
  // no transition runs across the change: the chrome and the canvases, which
  // are redrawn at once, change on the same frame instead of at a dozen speeds
  const root = document.documentElement;
  root.classList.add('theme-swap');
  root.setAttribute('data-theme', t);
  requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('theme-swap')));
  // the landing carries the same switch as the masthead; both report one state
  document.querySelectorAll('.theme-seg button').forEach(b=>
    b.setAttribute('aria-pressed', String(b.dataset.t===t)));
  readPalette();
  paintPhotoTints();
  if(redraw){ draw(); if(heroSt) heroDraw(performance.now()); if(axisDrawn) axisDraw(1);
    if(landDrawn) landRidgeDraw(1); }
}
let themePinned = false;
function pinTheme(t){
  themePinned = true;
  try{ localStorage.setItem('emory-atlas-theme', t); }catch(e){}
  setTheme(t, true);
}
$('#themeSeg').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  pinTheme(b.dataset.t);
});
// follow the operating system unless the reader has chosen, here or on an
// earlier visit
const prefLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
let savedTheme = null;
try{ savedTheme = localStorage.getItem('emory-atlas-theme'); }catch(e){}
if(savedTheme==='light' || savedTheme==='dark') themePinned = true;
setTheme(themePinned ? savedTheme : (prefLight && prefLight.matches ? 'light' : 'dark'), false);
if(prefLight && prefLight.addEventListener){
  prefLight.addEventListener('change', e=>{ if(!themePinned) setTheme(e.matches?'light':'dark', true); });
}


//@endregion j32-L11504
//@region j36-L13761

/* ================= v94 =================
   Site settings, usage counts, the about / privacy / contact pages, and the
   request form for universities. */

/* ---------- settings ----------
   contactEmail: where "Contact" and "Request a preview" go. Empty hides the
     contact link and the form says requests are not being taken yet.
   analytics: usage counts, off unless an endpoint is set.
     kind 'plausible' (plausible.io or self-hosted): endpoint .../api/event, domain = the site's domain
     kind 'umami' (self-hosted): endpoint .../api/send, website = the site id
     kind 'atlas': POST to /api/events on the Atlas server this page is served from */
const SITE = {
  contactEmail: '__CONTACT_EMAIL__',
  analytics: { kind: '__ANALYTICS_KIND__', endpoint: '__ANALYTICS_ENDPOINT__', domain: '__ANALYTICS_DOMAIN__', website: '__ANALYTICS_WEBSITE__' }
};
Object.keys(SITE.analytics).forEach(k=>{ if(/^__.*__$/.test(SITE.analytics[k])) SITE.analytics[k] = ''; });
if(/^__.*__$/.test(SITE.contactEmail)) SITE.contactEmail = '';

/* ---------- usage counts ----------
   What is counted: a search, a profile opened, an email link clicked, a star,
   an outreach mark set, an experience saved. Never names, search text,
   emails or anything about the person; no cookies; nothing at all when the
   browser sends Do Not Track or Global Privacy Control. */
const track = (function(){
  const A = SITE.analytics;
  const off = () => !A.endpoint && A.kind!=='atlas' ||
    navigator.doNotTrack==='1' || window.doNotTrack==='1' || navigator.globalPrivacyControl===true ||
    !/^https?:$/.test(location.protocol);
  const page = () => location.origin + location.pathname;
  function send(url, body){
    try{
      const blob = new Blob([JSON.stringify(body)], {type:'text/plain'});
      if(navigator.sendBeacon && navigator.sendBeacon(url, blob)) return;
      fetch(url, {method:'POST', body:JSON.stringify(body), headers:{'Content-Type':'application/json'}, keepalive:true, credentials:'omit'}).catch(()=>{});
    }catch(e){}
  }
  return function(name, props){
    if(off()) return;
    props = props || {};
    if(A.kind==='plausible') send(A.endpoint, {name, url:page(), domain:A.domain || location.hostname, props});
    else if(A.kind==='umami') send(A.endpoint, {type:'event', payload:{website:A.website, url:location.pathname, hostname:location.hostname, name, data:props}});
    else if(A.kind==='atlas') send('/api/events', {name, props});
  };
})();
window.atlasTrack = track;
// where each event comes from
(function trackHooks(){
  const wrap = (obj, key, after) => {
    const f = obj && obj[key]; if(typeof f!=='function') return;
    obj[key] = function(){ const r = f.apply(this, arguments); try{ after.apply(this, arguments); }catch(e){} return r; };
  };
  wrap(window, 'openProfile', ()=>track('Profile opened'));
  wrap(window, 'runFind', ()=>track('Search', {from: currentView==='find' ? 'find' : 'landing'}));
  if(window.AtlasStore){
    wrap(window.AtlasStore, 'setMark', ()=>track('Outreach mark set'));
    wrap(window.AtlasStore, 'saveExperience', ()=>track('Experience saved'));
  }
  if(typeof starHooks!=='undefined') starHooks.push((id, on)=>{ if(id>=0) track(on ? 'Saved' : 'Unsaved'); });
  document.addEventListener('click', e=>{
    const a = e.target.closest && e.target.closest('a[href^="mailto:"]');
    if(a && !a.closest('.v94-doc')) track('Email clicked');
  }, true);
})();


//@endregion j36-L13761
//@region j37-L13924
(function v94Notice(){
  const KEY = 'emory-atlas-note-hidden', SEEN = 'emory-atlas-disc-seen';
  const get = k => { try{ return localStorage.getItem(k); }catch(e){ return null; } };
  const put = (k,v) => { try{ localStorage.setItem(k, v); }catch(e){} };
  const bar = document.getElementById('v94Note'); if(!bar) return;
  const txt = document.getElementById('v94NoteText');
  if(txt && typeof WD_ONE_IN!=='undefined') txt.textContent = 'Lab settings are predicted from papers and grants, not recorded, and about 1 in '+WD_ONE_IN+' is wrong.';
  if(get(KEY)) bar.hidden = true;
  document.getElementById('v94NoteGo').addEventListener('click', ()=>{ put(SEEN,'1'); openDisc(); });
  document.getElementById('v94NoteX').addEventListener('click', ()=>{ bar.hidden = true; put(KEY,'1'); });
  // the first time someone filters by a setting, the full note says what a setting is
  document.addEventListener('click', e=>{
    if(get(SEEN)) return;
    const b = e.target.closest && e.target.closest('#legend button, #fSetting button, .seg[data-lab] button, [data-lab-filter]');
    if(!b) return;
    put(SEEN,'1'); setTimeout(()=>openDisc(), 250);
  }, true);
})();

//@endregion j37-L13924
//@region j38-L13944
(function v94Landmarks(){
  const panel = document.getElementById('atlasPanel'), land = document.getElementById('landing');
  if(!panel || !land) return;
  const sync = () => {
    const open = panel.classList.contains('live');
    land.inert = open; if(open) land.setAttribute('aria-hidden','true'); else land.removeAttribute('aria-hidden');
  };
  new MutationObserver(sync).observe(panel, {attributes:true, attributeFilter:['class']});
  sync();
})();

//@endregion j38-L13944
//@region j39-L13956
/* ---------- v94: the atlas on a phone ---------- */

//@endregion j39-L13956
//@region j42-L18452
/* v104: Tab stays inside the open profile sheet (aria-modal), Shift+Tab wraps the other way */
document.addEventListener('keydown', e => {
  if(e.key !== 'Tab') return;
  const sh = document.getElementById('sheet');
  if(!sh || sh.getAttribute('aria-hidden') === 'true') return;
  const f = [...sh.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
  if(!f.length){ e.preventDefault(); sh.focus && sh.focus(); return; }
  const first = f[0], last = f[f.length - 1], at = document.activeElement;
  if(!sh.contains(at)){ e.preventDefault(); first.focus(); }
  else if(e.shiftKey && (at === first || at === sh)){ e.preventDefault(); last.focus(); }
  else if(!e.shiftKey && at === last){ e.preventDefault(); first.focus(); }
});


//@endregion j42-L18452
//@region shelljs-tail

//@endregion shelljs-tail
