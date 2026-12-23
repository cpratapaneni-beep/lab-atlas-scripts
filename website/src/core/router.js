//@region j32-L6527
/* ---------- navigation ---------- */
let currentView = 'atlas';
$('#rail').addEventListener('click', e=>{
  const b = e.target.closest('button[data-v]'); if(!b) return; go(b.dataset.v);
});
let mapStale = false;
function go(v, fromHash){
  currentView = v;
  if(!fromHash){
    const want = '#'+v;
    if(location.hash !== want){
      try{ history.replaceState(null,'',want); }catch(e){ /* file:// refuses */ }
    }
  }
  document.querySelectorAll('.rail button[data-v]').forEach(b=>b.setAttribute('aria-current', String(b.dataset.v===v)));
  document.querySelectorAll('.view').forEach(s=>s.classList.toggle('on', s.id==='v-'+v));
  if(MAIN) MAIN.scrollTop = 0;
  /* the graduate view re-roots the map, and it can be switched from any view.
     Rebuilding it there would size the canvas against a hidden section, so the
     rebuild is deferred to whenever the graph is next actually on screen. */
  if(v==='graph') {
    sizeCanvas();
    if(mapStale && gMode === 'units'){ mapStale = false; mapPath = []; buildMap([]); fitBox(mapHalf); renderCrumbs(); renderHelp(); }
    else if(mapStale){ mapStale = false; draw(); }
    if(!layoutFitted) refitGraph();
    kick();
  }
  if(v==='atlas') { heroStart(); countStats(); axisStart(); revealRows(); }
  // a short enter on the view you just asked for, cleared as soon as it lands
  // so the class never stacks with the next switch
  const sec = document.querySelector('#v-'+v);
  if(sec && !REDUCE){
    sec.classList.remove('entering');
    void sec.offsetWidth;
    sec.classList.add('entering');
    setTimeout(()=>sec.classList.remove('entering'), 520);
  }
  if(v==='find') setTimeout(()=>$('#fTopics').focus(), 300);
  if(v==='experience') { renderExperiences(); setTimeout(()=>$('#expProfessor').focus(), 300); }
  if(v==='mentors' && window.renderMentors) { window.renderMentors(); setTimeout(()=>$('#mentorQ').focus(), 300); }
}


//@endregion j32-L6527
//@region j32-L11643
/* ---------- deep links ----------
   The atlas is embedded by a landing page that opens it on a named view, so the
   view is readable and writable from the URL fragment. It also means a reload,
   a back button or a pasted link keeps its place, which was not true before. */
/* The rail's own order. A view missing from this list still opens from the
   rail but cannot be linked to or reloaded into, which is the whole point of
   keeping the view in the address bar. */
const VIEWS = ['atlas','find','directory','graph','experience','mentors','notes'];
function viewFromHash(){
  const h = (location.hash||'').replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  return VIEWS.includes(h) ? h : null;
}
function applyHash(){
  const v = viewFromHash();
  if(v && v !== currentView) go(v, true);
}
window.addEventListener('hashchange', applyHash);
// the page is often inside an iframe, where the parent wants to know where it is
window.addEventListener('message', e=>{
  const d = e && e.data;
  if(d && d.type === 'atlas:view' && VIEWS.includes(d.view)) go(d.view, true);
});

/* Embedded, the panel around this page already names the product and carries
   the way out, so the masthead would be a second title bar stacked on the
   first. The counts and the theme switch move nowhere; the wordmark, which is
   a link home, is the only thing that has no meaning inside a panel. */


/* ---------- boot ---------- */
sizeCanvas();
setMode('units');
// a view named in the fragment wins over the default
var V97C_START_HASH = location.hash;
const startView = viewFromHash();
if(startView && startView !== 'atlas') go(startView, true);
heroStart();
countStats();
axisStart();
revealRows();
openingPhoto();

/* ---------- the way in ----------
   One entry point for every door on the landing. It measures whatever was
   pressed and grows the panel out of that rectangle, so the atlas arrives from
   the thing you clicked rather than replacing the page underneath you. */
const panel = $('#atlasPanel'), wayScrim = $('#wayScrim'), landing = $('#landing');
let wayOpen = false, scrollMemo = 0;

function refreshAtlas(){
  // everything here measures, and none of it could measure while the panel was
  // hidden, so it is all re-run once the panel is on screen and at rest
  sizeCanvas();
  if(currentView === 'graph' && !layoutFitted) refitGraph();
  heroStart(); axisStart(); countStats(); revealRows(); openingPhoto();
}

/* The wipe. Two discs open out of whatever was pressed: the accent first and
   the atlas's own ground a beat behind it. Once the ground fills the screen the
   atlas is put in place under it and the ground fades, so the atlas is
   uncovered rather than slid in. Leaving covers the atlas with its ground again
   and runs that disc back down into the point it came from. */
const irisA = document.createElement('div'), irisB = document.createElement('div');
irisA.className = 'way-iris a'; irisB.className = 'way-iris b';
[irisA, irisB].forEach(el=>{ el.setAttribute('aria-hidden','true'); document.body.appendChild(el); });
let irisAt = null, irisTimers = [];
const irisClear = () => { irisTimers.forEach(clearTimeout); irisTimers = []; };
const irisR = (x,y) => Math.ceil(Math.hypot(Math.max(x, innerWidth-x), Math.max(y, innerHeight-y))) + 8;
const irisSet = (el, r, x, y) => { el.style.clipPath = 'circle('+r+'px at '+x+'px '+y+'px)'; };
const irisColour = () => getComputedStyle(landing).getPropertyValue('--lp-accent').trim() ||
  getComputedStyle(document.documentElement).getPropertyValue('--iodine').trim();

function openAtlas(view, el){
  if(wayOpen) { if(view) go(view); return; }
  wayOpen = true;
  scrollMemo = window.scrollY;
  irisClear();
  const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  document.body.style.overflow = 'hidden';
  if(view) go(view);
  const reveal = () => {
    panel.classList.add('instant','live','open');
    wayScrim.classList.add('on');
    refreshAtlas();
  };
  if(REDUCE || !r || !r.width){
    reveal();
    requestAnimationFrame(()=>panel.classList.remove('instant'));
    setTimeout(showDiscOnce, 0);
    return;
  }
  const x = Math.round(r.left + r.width/2), y = Math.round(r.top + r.height/2), R = irisR(x, y);
  irisAt = {x, y};
  irisA.style.background = irisColour();
  [irisA, irisB].forEach(d=>{ d.classList.remove('go','out'); d.style.transition = ''; d.style.opacity = ''; irisSet(d, 0, x, y); d.classList.add('on'); });
  void irisA.offsetWidth;
  requestAnimationFrame(()=>{ [irisA, irisB].forEach(d=>{ d.classList.add('go'); irisSet(d, R, x, y); }); });
  irisTimers.push(setTimeout(()=>{
    reveal();
    irisA.classList.remove('on','go');
    irisB.classList.add('out');
  }, 820));
  irisTimers.push(setTimeout(()=>{
    irisB.classList.remove('on','go','out');
    panel.classList.remove('instant');
    showDiscOnce();
  }, 1300));
}

function closeAtlas(){
  if(!wayOpen) return;
  wayOpen = false;
  irisClear();
  try{ history.replaceState(null,'',location.pathname+location.search); }catch(e){}
  const drop = () => {
    panel.classList.add('instant');
    panel.classList.remove('open','live');
    wayScrim.classList.remove('on');
    document.body.style.overflow = '';
    window.scrollTo(0, scrollMemo);
    requestAnimationFrame(()=>panel.classList.remove('instant'));
  };
  irisA.classList.remove('on','go');
  if(REDUCE || !irisAt){ irisB.classList.remove('on','go','out'); drop(); return; }
  const {x, y} = irisAt, R = irisR(x, y);
  irisB.classList.remove('go','out');
  irisB.style.transition = 'opacity .3s ease'; irisB.style.opacity = '0';
  irisSet(irisB, R, x, y); irisB.classList.add('on');
  void irisB.offsetWidth;
  irisB.style.opacity = '1';
  irisTimers.push(setTimeout(()=>{
    drop();
    irisB.style.transition = 'clip-path .62s cubic-bezier(.76,0,.24,1)';
    requestAnimationFrame(()=>irisSet(irisB, 0, x, y));
  }, 320));
  irisTimers.push(setTimeout(()=>{
    irisB.classList.remove('on'); irisB.style.transition = ''; irisB.style.opacity = '';
  }, 1050));
}


document.addEventListener('click', e=>{
  const b = e.target.closest('[data-open]');
  if(!b) return;
  e.preventDefault();
  openAtlas(b.getAttribute('data-open'), b);
});
$('#wayOut').onclick = closeAtlas;
document.addEventListener('keydown', e=>{
  if(e.key !== 'Escape' || !wayOpen) return;
  // R34: panels and controls that consumed Escape keep the Atlas open.
  if(e.defaultPrevented || (typeof v103R34PanelOpen === 'function' && v103R34PanelOpen())) return;
  if($('#sheet').classList.contains('on') || $('#disc').classList.contains('on') ||
     $('#jump').classList.contains('on')) return;
  closeAtlas();
});
wayScrim.onclick = closeAtlas;


//@endregion j32-L11643
//@region j32-L13051
/* a fragment on arrival opens the atlas straight away, so a shared link still
   lands where it pointed */
if(viewFromHash()) openAtlas(viewFromHash(), null);


//@endregion j32-L13051
//@region router-tail

//@endregion router-tail
