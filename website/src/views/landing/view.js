//@region j15-L4895
/* v113: the institutions strip scrolls on its own, smoothly (sub-pixel transforms), slows under the
   pointer instead of stopping, and still follows a drag, the arrow buttons and the arrow keys. */
window.v113Marquee = function(track, row, base){
  const REDUCE = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  track.classList.add('v113-marquee'); track.scrollLeft = 0;
  const setW = () => { const cs = row.children; return base.length && cs.length > base.length ? cs[base.length].offsetLeft - cs[0].offsetLeft : 0; };
  const cardW = () => { const c = row.querySelector('.v95-shot'); return c ? c.getBoundingClientRect().width + (parseFloat(getComputedStyle(row).columnGap) || 16) : 300; };
  const SPEED = .058;                       // px per ms at full speed
  const CRUISE = REDUCE ? SPEED*.5 : SPEED;  // with reduced motion it still moves, slowly and evenly
  let off = 0, speed = CRUISE, want = speed, hover = false, drag = null, glide = 0, tween = null, on = false, last = 0, justDragged = 0;
  const place = () => { const W = setW(); if(!W) return; off = ((off % W) + W) % W; row.style.setProperty('--v116x', (-(W + off)).toFixed(2) + 'px'); };
  const tick = now => {
    if(!on) return;
    const dt = Math.min(48, now - last); last = now;
    want = drag || glide || tween ? 0 : hover ? CRUISE*.4 : CRUISE;
    speed = REDUCE ? want : speed + (want - speed) * Math.min(1, dt/260);
    if(tween){ const t = Math.min(1, (now - tween.t0)/tween.dur), e = 1 - Math.pow(1 - t, 3); off = tween.a + (tween.b - tween.a)*e; if(t >= 1) tween = null; }
    else if(glide){ off += glide*dt; glide *= Math.pow(.94, dt/16); if(Math.abs(glide) < .02) glide = 0; }
    else if(!drag && !document.hidden) off += speed*dt;
    place();
    requestAnimationFrame(tick);
  };
  const start = () => { if(on) return; on = true; last = performance.now(); requestAnimationFrame(tick); };
  if('IntersectionObserver' in window) new IntersectionObserver(es => { if(es[0].isIntersecting) start(); else on = false; }).observe(track); else start();
  track.addEventListener('pointerenter', e => { if(e.pointerType === 'mouse') hover = true; });
  track.addEventListener('pointerleave', () => { hover = false; });
  track.addEventListener('pointerdown', e => {
    if(e.button !== 0) return;
    glide = 0; tween = null; drag = {x: e.clientX, y: e.clientY, off, moved: 0, t: performance.now(), lx: e.clientX, v: 0, id: e.pointerId};
  });
  addEventListener('pointermove', e => {
    if(!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if(drag.moved < 6 && Math.abs(e.clientY - drag.y) > Math.abs(dx) + 4 && e.pointerType !== 'mouse'){ drag = null; return; }   // a vertical swipe scrolls the page
    drag.moved = Math.max(drag.moved, Math.abs(dx));
    if(drag.moved > 4){ track.classList.add('dragging'); if(track.setPointerCapture && !track.hasPointerCapture(e.pointerId)) try{ track.setPointerCapture(e.pointerId); }catch(err){} }
    off = drag.off - dx;
    const now = performance.now(), dt = Math.max(1, now - drag.t); drag.v = (drag.lx - e.clientX)/dt; drag.t = now; drag.lx = e.clientX;
  });
  const end = () => { if(!drag) return; const d = drag; drag = null; track.classList.remove('dragging');
    if(d.moved > 4){ justDragged = performance.now(); if(!REDUCE && Math.abs(d.v) > .05) glide = d.v; } };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
  const step = dir => { glide = 0; const a = off; tween = {a, b: a + dir*cardW(), t0: performance.now(), dur: REDUCE ? 1 : 520}; start(); };
  const head = track.parentElement && track.parentElement.querySelector('.v95-strip-head');
  if(head && !head.querySelector('.v95-strip-nav')){
    head.insertAdjacentHTML('beforeend', '<div class="v95-strip-nav"><button type="button" data-dir="-1" aria-label="Previous school">←</button><button type="button" data-dir="1" aria-label="Next school">→</button></div>');
    head.querySelector('.v95-strip-nav').addEventListener('click', e => { const b = e.target.closest('[data-dir]'); if(b) step(+b.dataset.dir); });
  }
  track.addEventListener('keydown', e => { if(e.key === 'ArrowRight' || e.key === 'ArrowLeft'){ e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); } });
  track.addEventListener('focusin', () => { hover = true; }); track.addEventListener('focusout', () => { hover = false; });
  track.addEventListener('click', e => {
    if(performance.now() - justDragged < 250){ e.preventDefault(); e.stopPropagation(); return; }
    const s = e.target.closest('.v95-shot-img'); if(!s) return;
    openAtlas('directory', s); openDirectory({inst: +s.dataset.inst});
  }, true);
  requestAnimationFrame(place);
};

//@endregion j15-L4895
//@region j32-L11305
/* In the graduate view the ridge is the distribution of the program faculty,
   not of the atlas, so there is one cache per mode rather than one overall.
   Passing a key asks for that mode's histogram whatever mode the page is in,
   without making it the current one: the landing's ridge is always the whole
   atlas, because the sentence under it always counts the whole atlas. */
function axisBuild(want){
  const key = want || ((gradMode && GD) ? 'grad' : 'all');
  if(_axisHists[key]){ if(!want) axisHist = _axisHists[key]; return _axisHists[key]; }
  const BINS = 128, h = new Float64Array(BINS);
  let n = 0;
  for(const p of PIS){
    if(key === 'grad' && !p.gd) continue;
    if(!p.l || p.c==null) continue;          // unclassified rows have no position
    const b = Math.max(0, Math.min(BINS-1, Math.round((1 - p.c/100)*(BINS-1))));
    h[b]++; n++;
  }
  // a three-tap smooth, so the ridge reads as a distribution rather than as the
  // binning artifacts of whatever bin count happened to be chosen
  const sm = new Float64Array(BINS);
  for(let i=0;i<BINS;i++){
    const a = h[Math.max(0,i-1)], c = h[i], d = h[Math.min(BINS-1,i+1)];
    sm[i] = (a + c*2 + d)/4;
  }
  let max = 0; for(const v of sm) max = Math.max(max, v);
  const built = _axisHists[key] = {bins:BINS, v:sm, max:max||1, n};
  if(!want) axisHist = built;
  return built;
}

function axisSize(){
  if(!axisCv) return false;
  const r = axisCv.getBoundingClientRect();
  if(r.width < 2) return false;
  const dpr = Math.min(2, window.devicePixelRatio||1);
  axisCv.width = Math.round(r.width*dpr); axisCv.height = Math.round(r.height*dpr);
  axisCv._w = r.width; axisCv._h = r.height; axisCv._dpr = dpr;
  return true;
}

function axisDraw(prog){
  if(!axisCv || !axisCv._w) return;
  const H = axisHist || axisBuild();
  const c = axisCv.getContext('2d'), W = axisCv._w, Ht = axisCv._h;
  c.setTransform(axisCv._dpr,0,0,axisCv._dpr,0,0);
  c.clearRect(0,0,W,Ht);
  const padX = 2, cy = Ht*0.56, top = 8, amp = cy - top;
  const xAt = t => padX + t*(W-padX*2);
  // the reveal reads left to right, one whole ridge, no per-element stagger
  const cut = xAt(0) + (xAt(1)-xAt(0))*prog;
  c.save();
  c.beginPath(); c.rect(0,0,cut,Ht); c.clip();

  const path = () => {
    c.beginPath();
    c.moveTo(xAt(0), cy);
    for(let i=0;i<H.bins;i++){
      const t = i/(H.bins-1);
      c.lineTo(xAt(t), cy - (H.v[i]/H.max)*amp);
    }
    for(let i=H.bins-1;i>=0;i--){
      const t = i/(H.bins-1);
      // the underside is a quarter of the height, so the ridge has a keel and
      // does not read as a bar chart sitting on a rule
      c.lineTo(xAt(t), cy + (H.v[i]/H.max)*amp*0.26);
    }
    c.closePath();
  };
  const g = c.createLinearGradient(xAt(0),0,xAt(1),0);
  g.addColorStop(0,    PAL.lab[1]);
  g.addColorStop(0.34, PAL.lab[4]);
  g.addColorStop(0.5,  PAL.lab[3]);
  g.addColorStop(0.68, PAL.lab[5]);
  g.addColorStop(1,    PAL.lab[2]);
  path(); c.globalAlpha = 0.40; c.fillStyle = g; c.fill();
  path(); c.globalAlpha = 0.95; c.lineWidth = 1.6; c.strokeStyle = g; c.stroke();
  c.globalAlpha = 1;
  c.restore();

  // the axis line, and the two thresholds where each side of the axis begins
  c.globalAlpha = Math.max(0, (prog-0.35)/0.65);
  c.strokeStyle = PAL.edge(.36); c.lineWidth = 1;
  c.beginPath(); c.moveTo(xAt(0), cy+0.5); c.lineTo(cut, cy+0.5); c.stroke();

  c.font = '9.5px "Atlas Text", sans-serif';
  c.textBaseline = 'top';
  // where each side of the axis begins; they sit close together, so on a narrow
  // canvas the lines are drawn and the words are dropped rather than collide
  const wide = W > 560;
  [[1-BAND.leanWet/100, wide ? 'wet side from '+BAND.leanWet.toFixed(0)+'%' : '', 'left'],
   [1-BAND.leanDry/100, wide ? 'dry side below '+BAND.leanDry.toFixed(0)+'%' : '', 'right']].forEach(([t,lab,side])=>{
    const x = xAt(t);
    if(x > cut) return;
    c.setLineDash([2,3]); c.strokeStyle = PAL.edge(.42);
    c.beginPath(); c.moveTo(x, top-4); c.lineTo(x, cy + amp*0.26); c.stroke();
    c.setLineDash([]);
    if(!lab) return;
    c.fillStyle = PAL.inkA(.62);
    c.textAlign = side === 'left' ? 'left' : 'right';
    c.fillText(lab, x + (side==='left' ? 5 : -5), cy + amp*0.26 + 4);
  });
  c.globalAlpha = 1;

  /* Reading off the ridge. The picture is worth little if you cannot ask it
     what a given position actually means, so pointing at it names the
     probability, the state it falls in, and how many records sit there. */
  if(axisHover != null && prog >= 1){
    const t = Math.max(0, Math.min(1, axisHover));
    const bin = Math.round(t*(H.bins-1));
    const x = xAt(t), pw = (1-t)*100;
    const state = stateAt(pw);
    c.strokeStyle = PAL.inkA(.34); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, top-4); c.lineTo(x, cy + amp*0.26); c.stroke();
    const yTop = cy - (H.v[bin]/H.max)*amp;
    c.beginPath(); c.arc(x, yTop, 3.2, 0, 6.2832);
    c.fillStyle = PAL.lab[state]; c.fill();
    c.strokeStyle = PAL.ink; c.lineWidth = 1.4; c.stroke();
    const ck = confAt(pw);
    const label = 'P(wet) ' + (pw/100).toFixed(2) + '  ·  ' + SIDE_NAME[state] +
      (ck!=null ? ', ' + ck + '% confident' : '') +
      '  ·  ' + fmtN(Math.round(H.v[bin])) + (Math.round(H.v[bin])===1?' record':' records');
    c.font = '11px "Atlas Text", sans-serif';
    c.textAlign = 'left'; c.textBaseline = 'top';
    const w = c.measureText(label).width + 16;
    const bx = Math.max(0, Math.min(W - w, x - w/2));
    c.fillStyle = PAL.plate(.95); c.fillRect(bx, top-6, w, 21);
    c.strokeStyle = PAL.edge(.34); c.lineWidth = 1;
    c.strokeRect(bx+0.5, top-5.5, w-1, 20);
    c.fillStyle = PAL.inkA(.88); c.fillText(label, bx+8, top);
  }
  axisDrawn = true;
}

function axisStart(){
  if(!axisCv) return;
  if(!axisSize()){ setTimeout(axisStart, 120); return; }
  axisBuild();
  /* Arriving from a press on the landing's ridge, this is the same histogram
     the reader was already pointing at, so replaying its reveal would read as a
     cut. It is drawn whole, standing at the position that was pressed. */
  if(axisCarry != null){
    axisHover = axisCarry; axisCarry = null;
    if(axisRaf){ cancelAnimationFrame(axisRaf); axisRaf = null; }
    axisDraw(1);
    return;
  }
  if(REDUCE){ axisDraw(1); return; }
  if(axisRaf) cancelAnimationFrame(axisRaf);
  axisT0 = performance.now() + 340;         // let the type land first
  const DUR = 1050;
  const step = now => {
    const t = Math.max(0, Math.min(1, (now-axisT0)/DUR));
    // the same curve the CSS uses, so the ridge and the words share a hand
    const e = 1 - Math.pow(1-t, 3);
    axisDraw(e);
    axisRaf = t<1 ? requestAnimationFrame(step) : null;
  };
  axisRaf = requestAnimationFrame(step);
}
// the ridge is a still picture after it lands, so a resize or a theme change
// just redraws it whole rather than replaying the reveal
window.addEventListener('resize', ()=>{ if(axisDrawn && axisSize()) axisDraw(1); });
if(axisCv){
  // pointer only: this is a reading aid on a wide picture, and on a phone the
  // caption already carries the same figures
  axisCv.addEventListener('mousemove', e=>{
    if(!axisDrawn || !axisCv._w) return;
    const r = axisCv.getBoundingClientRect();
    const t = (e.clientX - r.left - 2) / Math.max(1, axisCv._w - 4);
    axisHover = Math.max(0, Math.min(1, t));
    axisCv.style.cursor = 'crosshair';
    axisDraw(1);
  });
  axisCv.addEventListener('mouseleave', ()=>{ axisHover = null; axisDraw(1); });
}


//@endregion j32-L11305
//@region j32-L11801
/* ---------- the landing, drawn from the atlas's own data ----------
   Every figure here is counted off the file the atlas loads, and the picture in
   the hero is the atlas's wet/dry ridge rather than a drawing of one, so the
   guide cannot say something the atlas would contradict. */

/* the mark is carried once, in the masthead, and cloned up to the landing */
(function landingMark(){
  const host = $('#landMark'), mark = document.querySelector('#homeLink .mark');
  if(host && mark){ const c = mark.cloneNode(true); c.removeAttribute('id'); host.appendChild(c); }
})();

/* one theme, two switches: whichever is pressed, both report the same state */
$('#landThemeSeg').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  pinTheme(b.dataset.t);
});

/* the hero ridge: the same histogram the Atlas view draws, at landing scale */
// var, not let: setTheme() runs during boot, before this line is reached, and
// a let binding would still be in its dead zone when it looks at landDrawn
var landRaf = null, landT0 = 0, landDrawn = false;
// set by the ridge door below; a function so the draw can ask for the live
// position without the two of them sharing a variable to get out of step over
var landRidgeHover = null;
function landRidgeSize(){
  const cv = $('#landRidge'); if(!cv) return null;
  // the layout size, not the painted one: the hero screen is drawn scaled down
  // and then grown to full size, and it must be sharp when it gets there
  const r = {width: cv.offsetWidth, height: cv.offsetHeight};
  if(r.width < 2) return null;
  const dpr = Math.min(2, window.devicePixelRatio||1);
  cv.width = Math.round(r.width*dpr); cv.height = Math.round(r.height*dpr);
  cv._w = r.width; cv._h = r.height; cv._dpr = dpr;
  return cv;
}
function landRidgeDraw(prog){
  const cv = $('#landRidge'); if(!cv || !cv._w) return;
  if(prog == null) prog = landDrawn ? 1 : 0;
  const H = axisBuild('all');
  const c = cv.getContext('2d'), W = cv._w, Ht = cv._h;
  c.setTransform(cv._dpr,0,0,cv._dpr,0,0);
  c.clearRect(0,0,W,Ht);
  const padX = 2, cy = Ht*0.62, top = 10, amp = cy - top;
  const xAt = t => padX + t*(W-padX*2);
  c.save();
  c.beginPath(); c.rect(0, 0, xAt(0)+(xAt(1)-xAt(0))*prog, Ht); c.clip();
  c.beginPath();
  c.moveTo(xAt(0), cy);
  for(let i=0;i<H.bins;i++) c.lineTo(xAt(i/(H.bins-1)), cy - (H.v[i]/H.max)*amp);
  for(let i=H.bins-1;i>=0;i--) c.lineTo(xAt(i/(H.bins-1)), cy + (H.v[i]/H.max)*amp*0.24);
  c.closePath();
  const g = c.createLinearGradient(xAt(0),0,xAt(1),0);
  g.addColorStop(0,   PAL.wash(PAL.lab[1], PAL.panel, 5.4));
  g.addColorStop(0.5, PAL.wash(PAL.lab[3], PAL.panel, 4.6));
  g.addColorStop(1,   PAL.wash(PAL.lab[2], PAL.panel, 5.4));
  c.fillStyle = g; c.fill();
  const gs = c.createLinearGradient(xAt(0),0,xAt(1),0);
  gs.addColorStop(0, PAL.lab[1]); gs.addColorStop(0.5, PAL.lab[3]); gs.addColorStop(1, PAL.lab[2]);
  c.strokeStyle = gs; c.lineWidth = 1.4; c.lineJoin = 'round';
  c.beginPath();
  for(let i=0;i<H.bins;i++){
    const x = xAt(i/(H.bins-1)), y = cy - (H.v[i]/H.max)*amp;
    i ? c.lineTo(x,y) : c.moveTo(x,y);
  }
  c.stroke();
  c.restore();
  // the baseline and the three quartile ticks, in the atlas's hairline weight
  c.strokeStyle = PAL.edge(.3); c.lineWidth = 1;
  c.beginPath(); c.moveTo(xAt(0), cy+.5); c.lineTo(xAt(1), cy+.5); c.stroke();
  c.strokeStyle = PAL.edge(.22);
  [0.25,0.5,0.75].forEach(t=>{
    c.beginPath(); c.moveTo(xAt(t), top); c.lineTo(xAt(t), cy+6); c.stroke();
  });
  /* Pointing at the ridge reads a position off it, exactly as the Atlas view's
     own ridge does, so the picture is something you can ask a question of
     before you have entered anything. */
  const hv = landRidgeHover && landRidgeHover();
  if(hv != null && prog >= 1){
    const t = Math.max(0, Math.min(1, hv)), x = xAt(t);
    const bin = Math.round(t*(H.bins-1));
    c.strokeStyle = PAL.inkA(.36); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, top-2); c.lineTo(x, cy + amp*0.24); c.stroke();
    const yTop = cy - (H.v[bin]/H.max)*amp;
    c.fillStyle = PAL.panel; c.strokeStyle = PAL.amber(1); c.lineWidth = 1.6;
    c.beginPath(); c.arc(x, yTop, 3.4, 0, 6.2832); c.fill(); c.stroke();
  }
  landDrawn = prog >= 1;
}
function landRidgeStart(){
  if(!landRidgeSize()){ setTimeout(landRidgeStart, 140); return; }
  axisBuild('all');
  if(REDUCE){ landRidgeDraw(1); return; }
  if(landRaf) cancelAnimationFrame(landRaf);
  landT0 = performance.now() + 220;
  const DUR = 1000;
  const step = now => {
    const t = Math.max(0, Math.min(1, (now-landT0)/DUR));
    landRidgeDraw(1 - Math.pow(1-t, 3));
    landRaf = t<1 ? requestAnimationFrame(step) : null;
  };
  landRaf = requestAnimationFrame(step);
}
window.addEventListener('resize', ()=>{ if(landDrawn && landRidgeSize()) landRidgeDraw(1); });

/* the landing's sections arrive as they are reached, once each */
(function landingReveals(){
  const items = [...landing.querySelectorAll('.reveal')];
  if(REDUCE || !('IntersectionObserver' in window)){ items.forEach(i=>i.classList.add('seen')); return; }
  const io = new IntersectionObserver((es,ob)=>es.forEach(en=>{
    if(!en.isIntersecting) return;
    en.target.classList.add('seen'); ob.unobserve(en.target);
  }), {threshold:.12, rootMargin:'0px 0px -6% 0px'});
  items.forEach(i=>io.observe(i));
  /* The same floor the school rows have, for the same reason: a section here
     starts invisible and only a class brings it back, so anything that stops
     the observer firing does not delay the page, it empties it. The sweep
     reveals what is already on screen, which is what the observer would have
     done anyway, and takes itself off once there is nothing left to wait for. */
  let queued = false;
  const sweep = ()=>{
    let left = 0;
    const line = innerHeight * 0.94;
    for(const el of items){
      if(el.classList.contains('seen')) continue;
      const r = el.getBoundingClientRect();
      if(r.bottom > 0 && r.top + Math.min(r.height*0.12, line) < line){
        io.unobserve(el); el.classList.add('seen');
      } else left++;
    }
    if(!left){
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onScroll);
    }
  };
  const onScroll = ()=>{
    if(queued) return;
    queued = true;
    requestAnimationFrame(()=>{ queued = false; sweep(); });
  };
  addEventListener('scroll', onScroll, {passive:true});
  addEventListener('resize', onScroll);
  setTimeout(sweep, 2500);
})();

/* ================= LANDING MOTION =================
   Ports of reactbits.dev components, rebuilt for a page with no React in it.
   Each block names the component it came from and what was changed. Every one
   of them checks REDUCE first: on this page motion is a way of explaining the
   material, never a condition of reading it. */

/* ---------- CountUp ----------
   React Bits drives the number with a motion spring rather than a tween, which
   is why their figures ease in and then settle instead of stopping dead. The
   spring is kept and integrated here at a fixed step; the damping is not.
   Theirs - 20 + 40/duration against a stiffness of 100/duration - is heavily
   overdamped, which on the two-digit figures in their demo lands quickly and
   on a five-figure one like this page's takes close to six seconds. By then
   the reader has scrolled past it. Critical damping is the same curve without
   the long tail: this lands in about 1.2s. */
function countUp(el, to, fmt, duration, delay){
  duration = duration || 1.6;
  if(REDUCE){ el.textContent = fmt(to); return; }
  const stiffness = 100/duration, damping = 2*Math.sqrt(stiffness);
  let x = 0, v = 0, started = 0, raf = null;
  el.textContent = fmt(0);
  const step = now => {
    if(!started) started = now;
    if(now - started < (delay||0)*1000){ raf = requestAnimationFrame(step); return; }
    for(let i=0;i<4;i++){                       // 4 substeps at ~240Hz, so the
      const dt = 1/240;                         // spring is stable on any frame
      v += (-stiffness*(x - to) - damping*v)*dt;
      x += v*dt;
    }
    if(Math.abs(to - x) < Math.max(0.5, to*5e-4) && Math.abs(v) < to*0.01){
      el.textContent = fmt(to); raf = null; return;
    }
    el.textContent = fmt(Math.max(0, Math.round(x)));
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
/* they start when they are first scrolled into view, once each */
function countWhenSeen(el, to, fmt, duration, delay){
  // v94: the real figure, always. A link preview, a screenshot, a slow phone or a
  // reader who scrolls fast never sees a number that is not the answer.
  el.textContent = fmt(to); return;
  const io = new IntersectionObserver((es,ob)=>es.forEach(en=>{
    if(!en.isIntersecting) return;
    ob.unobserve(en.target);
    countUp(el, to, fmt, duration, delay);
  }), {threshold:.4});
  io.observe(el);
}

/* ---------- BlurText ----------
   The original splits the string and animates each piece from blur(10px) with
   a y offset, staggered by index. Here the split is done on the element that
   is already in the markup, so the heading stays one readable string for a
   screen reader and the pieces are only a paint detail. */
function blurText(el, per){
  if(!el || el.dataset.bw) return;
  el.dataset.bw = '1';
  const frag = document.createDocumentFragment();
  let i = 0;
  const walk = node => {
    [...node.childNodes].forEach(n=>{
      if(n.nodeType === 3){
        n.nodeValue.split(/(\s+)/).forEach(w=>{
          if(!w) return;
          if(/^\s+$/.test(w)){ node.insertBefore(document.createTextNode(w), n); return; }
          const s = document.createElement('span');
          s.className = 'bw'; s.style.setProperty('--d', (i++*(per||0.055)).toFixed(3)+'s');
          s.textContent = w;
          node.insertBefore(s, n);
        });
        node.removeChild(n);
      } else if(n.nodeType === 1) walk(n);
    });
  };
  walk(el);
  void frag;
}
function blurTextPlay(el){
  if(!el) return;
  el.querySelectorAll('.bw').forEach(s=>s.classList.add('on'));
}

/* ---------- ShinyText ----------
   A sweep of light across small uppercase type. The original replaces the text
   color with a clipped gradient; that would leave the real text transparent,
   so here the gradient is a second copy laid over type that keeps its color. */
function shinyText(el, delay){
  if(!el || el.dataset.shiny) return;
  const t = el.textContent.trim();
  if(!t) return;
  el.dataset.shiny = '1';
  const s = document.createElement('span');
  s.className = 'shiny'; s.setAttribute('data-t', t); s.textContent = t;
  if(delay) s.style.setProperty('--sd', delay+'s');
  // the kicker's dot is a ::before on the parent, so only the text is replaced
  [...el.childNodes].forEach(n=>{ if(n.nodeType===3) el.removeChild(n); });
  el.appendChild(s);
}

/* ---------- SpotlightCard ----------
   Two custom properties updated on pointer move; the gradient itself is CSS.
   One delegated listener for the whole page rather than one per card. */
document.addEventListener('pointermove', e=>{
  if(REDUCE) return;
  const c = e.target.closest && e.target.closest('.spot');
  if(!c) return;
  const r = c.getBoundingClientRect();
  c.style.setProperty('--mx', (e.clientX-r.left)+'px');
  c.style.setProperty('--my', (e.clientY-r.top)+'px');
}, {passive:true});

/* ---------- Magnet ----------
   A control leans toward the pointer while the pointer is within a padding
   ring of it. The original divides the offset by a strength of 2; this page
   uses 5, which is a lean rather than a lunge on type this size. */
(function magnets(){
  if(REDUCE) return;
  const PAD = 70, STRENGTH = 5;
  let items = [];
  const collect = ()=>{ items = [...document.querySelectorAll('.mag')]; };
  collect();
  let queued = false;
  addEventListener('pointermove', e=>{
    if(queued || wayOpen) return;
    queued = true;
    requestAnimationFrame(()=>{
      queued = false;
      for(const el of items){
        const r = el.getBoundingClientRect();
        if(!r.width) continue;
        const cx = r.left + r.width/2, cy = r.top + r.height/2;
        if(Math.abs(cx-e.clientX) < r.width/2 + PAD && Math.abs(cy-e.clientY) < r.height/2 + PAD){
          el.classList.add('pulled');
          el.style.transform = 'translate3d('+((e.clientX-cx)/STRENGTH).toFixed(1)+'px,'+
            ((e.clientY-cy)/STRENGTH).toFixed(1)+'px,0)';
        } else if(el.style.transform){
          el.classList.remove('pulled'); el.style.transform = '';
        }
      }
    });
  }, {passive:true});
})();

/* ---------- ClickSpark ----------
   The original wraps its children in a canvas and bursts at the click point.
   Here one fixed canvas covers the viewport, because the thing being marked is
   the moment of entering the atlas rather than any one card. */
const sparkCv = document.createElement('canvas');
sparkCv.id = 'clickSpark'; sparkCv.setAttribute('aria-hidden','true');
document.body.appendChild(sparkCv);
let sparks = [], sparkRaf = null;
function sparkSize(){
  const dpr = Math.min(2, devicePixelRatio||1);
  sparkCv.width = innerWidth*dpr; sparkCv.height = innerHeight*dpr;
  sparkCv._dpr = dpr;
}
addEventListener('resize', sparkSize);
function sparkDraw(now){
  const c = sparkCv.getContext('2d');
  c.setTransform(sparkCv._dpr,0,0,sparkCv._dpr,0,0);
  c.clearRect(0,0,innerWidth,innerHeight);
  const DUR = 520, RADIUS = 26, SIZE = 13;
  sparks = sparks.filter(s=>{
    const t = (now - s.t0)/DUR;
    if(t >= 1) return false;
    const e = t*(2-t);                     // the original's default ease-out
    const d = e*RADIUS, len = SIZE*(1-e);
    c.strokeStyle = s.color; c.globalAlpha = 1-e; c.lineWidth = 1.6; c.lineCap = 'round';
    c.beginPath();
    c.moveTo(s.x + d*Math.cos(s.a),       s.y + d*Math.sin(s.a));
    c.lineTo(s.x + (d+len)*Math.cos(s.a), s.y + (d+len)*Math.sin(s.a));
    c.stroke();
    return true;
  });
  c.globalAlpha = 1;
  sparkRaf = sparks.length ? requestAnimationFrame(sparkDraw) : null;
}
function clickSpark(x, y){
  if(REDUCE) return;
  if(!sparkCv._dpr) sparkSize();
  const color = PAL.amber(1);
  const now = performance.now(), N = 10;
  for(let i=0;i<N;i++) sparks.push({x, y, a:(2*Math.PI*i)/N, t0:now, color});
  if(!sparkRaf) sparkRaf = requestAnimationFrame(sparkDraw);
}

/* ---------- DotGrid ----------
   The original animates each dot with a GSAP inertia tween off the pointer's
   speed. There is no GSAP here, so the dots carry their own velocity and are
   pulled home by a spring - the same behavior, integrated in the draw loop.
   The color is the page's hairline, lifting toward the accent near the
   pointer, so at rest the field reads as paper texture rather than as decor. */
(function dotGrid(){
  const cv = $('#landDots');
  if(!cv || REDUCE) return;
  /* the whole point of this field is that it answers a pointer. Where there is
     no pointer to answer there is nothing to see, only a canvas and a frame
     loop, so on a touch screen it does not run at all. */
  if(!matchMedia('(pointer: fine)').matches){ cv.remove(); return; }
  const GAP = 34, DOT = 1.6, PROX = 130, SHOCK = 170, SHOCK_F = 6;
  let dots = [], w = 0, h = 0, dpr = 1, raf = null;
  const ptr = {x:-9e3, y:-9e3, lx:0, ly:0, lt:0, sp:0};
  function build(){
    const r = cv.getBoundingClientRect();
    if(r.width < 2 || r.height < 2) return false;
    dpr = Math.min(2, devicePixelRatio||1);
    w = r.width; h = r.height;
    cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr);
    const cols = Math.max(1, Math.floor(w/GAP)), rows = Math.max(1, Math.floor(h/GAP));
    const ox = (w - (cols-1)*GAP)/2, oy = (h - (rows-1)*GAP)/2;
    dots = [];
    for(let y=0;y<rows;y++) for(let x=0;x<cols;x++)
      dots.push({cx:ox+x*GAP, cy:oy+y*GAP, dx:0, dy:0, vx:0, vy:0});
    return true;
  }
  function draw(){
    const c = cv.getContext('2d');
    c.setTransform(dpr,0,0,dpr,0,0);
    c.clearRect(0,0,w,h);
    const base = 'rgba(3,27,54,.2)', lit = 'rgba(3,27,54,.85)';
    let moving = false;
    for(const d of dots){
      // spring home: the dot is displaced by a fast pointer and returns on its own
      d.vx += (-d.dx*26 - d.vx*9)/60; d.vy += (-d.dy*26 - d.vy*9)/60;
      d.dx += d.vx/60; d.dy += d.vy/60;
      if(Math.abs(d.dx)>0.05 || Math.abs(d.dy)>0.05) moving = true;
      const ddx = d.cx - ptr.x, ddy = d.cy - ptr.y;
      const dist = Math.hypot(ddx, ddy);
      let r = DOT, col = base;
      if(dist < PROX){
        const t = 1 - dist/PROX;
        col = lit; r = DOT + t*1.5;
        c.globalAlpha = 0.18 + t*0.5;
      } else c.globalAlpha = 1;
      c.fillStyle = col;
      c.beginPath(); c.arc(d.cx+d.dx, d.cy+d.dy, r, 0, 6.2832); c.fill();
    }
    c.globalAlpha = 1;
    raf = (moving || ptr.x > -8e3) ? requestAnimationFrame(draw) : null;
  }
  const wake = ()=>{ if(!raf) raf = requestAnimationFrame(draw); };
  addEventListener('pointermove', e=>{
    if(wayOpen) return;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const now = performance.now(), dt = Math.max(1, now - ptr.lt);
    const sp = Math.hypot(x-ptr.lx, y-ptr.ly)/dt*1000;
    ptr.lx = x; ptr.ly = y; ptr.lt = now;
    ptr.x = (x < -PROX || y < -PROX || x > w+PROX || y > h+PROX) ? -9e3 : x;
    ptr.y = ptr.x < -8e3 ? -9e3 : y;
    // a fast pass shoves the dots it goes through, the way the original's
    // inertia plugin does, and the spring above brings them back
    if(sp > 900 && ptr.x > -8e3){
      for(const d of dots){
        const ddx = d.cx - x, ddy = d.cy - y, dist = Math.hypot(ddx, ddy);
        if(dist > SHOCK || dist < 0.01) continue;
        const f = (1 - dist/SHOCK)*SHOCK_F;
        d.vx += (ddx/dist)*f*8; d.vy += (ddy/dist)*f*8;
      }
    }
    wake();
  }, {passive:true});
  addEventListener('resize', ()=>{ if(build()) wake(); });
  if(!build()) setTimeout(()=>{ if(build()) wake(); }, 400);
  else wake();
  // a theme change repaints the field in the new ink
  paletteHooks.push(wake);
})();

/* ================= THE LANDING, WIRED =================
   Which elements get which effect, and what happens when one of the pictures
   is pressed. Kept apart from the ports above so the effects stay reusable and
   this file stays a description of the page. */

/* ---------- headings and kickers ---------- */
(function landingType(){
  if(REDUCE) return;
  document.querySelectorAll('#landing .lp-blur').forEach(h=>blurText(h, 0.06));
  /* a heading plays when its own section is revealed, so the words arrive with
     the rule and the copy rather than before them */
  const io = new IntersectionObserver((es,ob)=>es.forEach(en=>{
    if(!en.isIntersecting) return;
    ob.unobserve(en.target); blurTextPlay(en.target);
  }), {threshold:.25, rootMargin:'0px 0px -4% 0px'});
  document.querySelectorAll('#landing h2[data-bw]').forEach(h=>io.observe(h));
  // the same floor the reveals have: anything still unplayed after the page has
  // settled is played outright rather than left as a blank heading
  setTimeout(()=>document.querySelectorAll('#landing h2[data-bw]').forEach(blurTextPlay), 2600);
})();

/* ---------- every figure on the page counts itself up ---------- */
function landingCounters(){
  document.querySelectorAll('#landing [data-cu]').forEach(el=>{
    const to = +el.dataset.cu;
    if(!isFinite(to)) return;
    countWhenSeen(el, to, fmtN, 1.7, 0.1);
  });
}

/* ---------- the way in, from a picture ----------
   Pressing one of the pictures on this page should not feel like following a
   link to a different thing. The panel already grows out of the rectangle that
   was pressed; these two additions finish the idea. The element is left behind
   as a ghost that grows with the panel, so the eye has something to follow, and
   a press on the ridge carries its reading position into the atlas's own ridge,
   which is the same histogram drawn at a different size. */
// var, not let: axisStart() runs at boot, long before this line is reached
var axisCarry = null;            // a position on the axis, handed to the Atlas view

function wayGhost(el){
  if(REDUCE || !el) return;
  const r = el.getBoundingClientRect();
  if(!r.width || !r.height) return;
  const g = document.createElement('div');
  g.className = 'way-ghost';
  g.style.left = r.left+'px'; g.style.top = r.top+'px';
  g.style.width = r.width+'px'; g.style.height = r.height+'px';
  document.body.appendChild(g);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    g.classList.add('go');
    g.style.transform = 'translate('+(-r.left)+'px,'+(-r.top)+'px) scale('+
      (innerWidth/r.width)+','+(innerHeight/r.height)+')';
  }));
  setTimeout(()=>g.remove(), 760);
}

/* the ridge: point at it to read a position off it, press it to open the Atlas
   already standing at that position */
(function ridgeDoor(){
  const btn = $('#landRidgeBtn'), hint = $('#landRidgeHint'), cv = $('#landRidge');
  if(!btn || !cv) return;
  let at = null;
  /* word for word what the Atlas view's own ridge says when you point at it,
     because in a moment it is going to be the thing you are pointing at */
  const read = t => {
    const H = axisBuild('all');
    const pw = (1-t)*100;
    const state = stateAt(pw);
    const n = Math.round(H.v[Math.round(t*(H.bins-1))]);
    const ck = confAt(pw);
    return 'Bench score '+(pw/100).toFixed(2)+'  ·  '+SIDE_NAME[state]+
      (ck!=null ? ', '+ck+'% confident' : '')+
      '  ·  '+fmtN(n)+(n===1?' record':' records');
  };
  btn.addEventListener('pointermove', e=>{
    const r = cv.getBoundingClientRect();
    at = Math.max(0, Math.min(1, (e.clientX - r.left)/Math.max(1, r.width)));
    if(hint){
      hint.textContent = read(at);
      hint.style.left = Math.max(58, Math.min(r.width-58, at*r.width))+'px';
    }
    landRidgeDraw(1);
  }, {passive:true});
  btn.addEventListener('pointerleave', ()=>{ at = null; landRidgeDraw(1); });
  btn.addEventListener('click', e=>{
    const r = cv.getBoundingClientRect();
    if(e.clientX) at = Math.max(0, Math.min(1, (e.clientX - r.left)/Math.max(1, r.width)));
    axisCarry = at;
    clickSpark(e.clientX || r.left+r.width/2, e.clientY || r.top+r.height/2);
    wayGhost(btn.closest('figure') || btn);
    openAtlas('atlas', btn.closest('figure') || btn);
  });
  // the landing ridge reads off the same marker the atlas ridge does
  landRidgeHover = () => at;
})();

/* every door on the page sparks where it was pressed and leaves a ghost */
document.addEventListener('click', e=>{
  const b = e.target.closest('#landing [data-open]');
  if(!b || wayOpen) return;
  clickSpark(e.clientX, e.clientY);
}, true);

/* ---------- pictures drawn from the records ----------
   Every graphic on the landing is computed from the file the atlas loads, so
   none of them is decoration: each is a small, true picture of something the
   atlas shows at full size. They are SVG, colored by the same stains the
   atlas uses, and draw themselves in once they are on screen. */
const LPG = (function(){
  const STATE_CLS = {0:'g-none', 1:'g-wet', 2:'g-dry', 3:'g-hyb', 4:'g-wet2', 5:'g-dry2'};
  const n1 = x => Math.round(x*10)/10;
  const topInsts = k => INSTS.map((x,i)=>({i, k:x.k, label:x.label, n:instAgg[i] ? instAgg[i].n : 0}))
    .sort((a,b)=>b.n-a.n).slice(0,k);

  // who is tied to whom, weighted by the papers and grants they share
  let ties = null;
  const tieMap = () => {
    if(ties) return ties;
    ties = new Map();
    const add = (a,b,w) => {
      if(a==null || b==null || a===b) return;
      if(!ties.has(a)) ties.set(a, new Map());
      if(!ties.has(b)) ties.set(b, new Map());
      ties.get(a).set(b, (ties.get(a).get(b)||0) + w);
      ties.get(b).set(a, (ties.get(b).get(a)||0) + w);
    };
    (D.pubs||[]).forEach(e=>add(e[0], e[1], (e[2]||[]).length || 1));
    (D.grants||[]).forEach(e=>add(e[0], e[1], (e[2]||[]).length || 1));
    return ties;
  };

  /* the largest schools, each its own spread along the axis */
  function spectra(){
    const rows = topInsts(6), BINS = 44, W = 600, RH = 52, LW = 92;
    const H = rows.length*RH;
    const gid = 'lpSpec' + Math.random().toString(36).slice(2,7);
    const out = rows.map((r,ri)=>{
      const v = new Array(BINS).fill(0);
      // each record is spread over its neighboring bins, because the scores
      // come in coarse steps and a raw count would draw spikes, not a ridge
      PIS.forEach(p=>{
        if(p.c==null || !p.i || p.i[0]!==r.i) return;
        const at = (1-p.c)*(BINS-1);
        for(let b=Math.max(0,Math.floor(at-5)); b<=Math.min(BINS-1,Math.ceil(at+5)); b++) v[b] += Math.exp(-((b-at)*(b-at))/(2*2.2*2.2));
      });
      const mx = Math.max(1, ...v), y0 = ri*RH + RH*0.72, amp = RH*0.62;
      const x = b => LW + (b/(BINS-1))*(W-LW);
      let d = 'M'+x(0)+' '+y0;
      v.forEach((c,b)=>{ d += ' L'+n1(x(b))+' '+n1(y0 - Math.sqrt(c/mx)*amp); });
      d += ' L'+x(BINS-1)+' '+y0+' Z';
      return '<text x="0" y="'+n1(y0-4)+'">'+esc(r.k)+'</text>'+
        '<line class="g-base" x1="'+LW+'" x2="'+W+'" y1="'+y0+'" y2="'+y0+'"/>'+
        '<path class="g-grow" style="--i:'+ri+'" d="'+d+'" fill="url(#'+gid+')"/>';
    }).join('');
    return '<svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="xMidYMid meet">'+
      '<defs><linearGradient id="'+gid+'" x1="0" x2="1"><stop offset="0" style="stop-color:var(--wet)"/>'+
      '<stop offset=".5" style="stop-color:var(--hyb)"/><stop offset="1" style="stop-color:var(--dry)"/></linearGradient></defs>'+
      out+'</svg>';
  }

  /* topics, sized by how many investigators' paper titles name them */
  const TOPICS = ['cancer','immunology','neuroscience','genetics','HIV','vaccine','imaging','microbiome',
    'machine learning','cardiovascular','diabetes','Alzheimer','stem cell','infectious disease','aging',
    'drug discovery','mental health','health disparities','clinical trial','gene therapy'];
  function topics(){
    const texts = PIS.map(p=>(p.p||[]).map(t=>t[0]).join(' \u2022 '));
    const counts = TOPICS.map(t=>{
      const re = new RegExp('\\b'+t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'), 'i');
      let c = 0; texts.forEach(s=>{ if(re.test(s)) c++; });
      return {t, c};
    }).filter(x=>x.c > 0).sort((a,b)=>b.c-a.c);
    const mx = counts.length ? counts[0].c : 1;
    // largest in the middle, the rest falling away to either side
    const order = [];
    counts.forEach((x,i)=>{ if(i % 2) order.push(x); else order.unshift(x); });
    return '<div class="lp-cloud">'+order.map((x,i)=>
      '<span class="g-rise'+(x.c===mx ? ' hot' : '')+'" style="--i:'+i+';--fs:'+n1(13 + 17*Math.sqrt(x.c/mx))+'px">'+
      esc(x.t)+'<b>'+fmtN(x.c)+'</b></span>').join('')+'</div>';
  }

  /* one investigator's closest collaborators, and the ties among them */
  function network(){
    const T = tieMap();
    let center = null, best = -1;
    T.forEach((m,k)=>{ if(PIS[k] && PIS[k].l && m.size > best){ best = m.size; center = k; } });
    if(center == null) return '';
    const nb = [...T.get(center).entries()].sort((a,b)=>b[1]-a[1]).slice(0,22).map(e=>e[0]);
    const W = 600, Hh = 400, cx = W/2, cy = Hh/2;
    const pos = new Map([[center, [cx, cy]]]);
    nb.forEach((k,i)=>{
      const inner = i < 8, ring = inner ? 0 : 1, idx = inner ? i : i - 8, cnt = inner ? Math.min(8, nb.length) : nb.length - 8;
      const a = (idx/cnt)*Math.PI*2 + (inner ? 0.35 : 0);
      const rx = inner ? 150 : 270, ry = inner ? 105 : 175;
      pos.set(k, [cx + Math.cos(a)*rx, cy + Math.sin(a)*ry]);
      void ring;
    });
    const edges = [];
    nb.forEach(k=>edges.push([center, k, T.get(center).get(k)]));
    nb.forEach((a,i)=>nb.slice(i+1).forEach(b=>{ const w = T.get(a).get(b); if(w) edges.push([a, b, w]); }));
    const lines = edges.map((e,i)=>{
      const [x1,y1] = pos.get(e[0]), [x2,y2] = pos.get(e[1]);
      return '<line class="g-line g-draw" style="--i:'+i+';stroke-width:'+n1(0.6 + Math.min(2.4, Math.sqrt(e[2])*0.35))+'" x1="'+n1(x1)+'" y1="'+n1(y1)+'" x2="'+n1(x2)+'" y2="'+n1(y2)+'"/>';
    }).join('');
    const nodes = [center, ...nb].map((k,i)=>{
      const [x,y] = pos.get(k), deg = T.get(k).size;
      const r = k === center ? 15 : n1(4 + Math.min(8, Math.log2(1 + deg)));
      return '<circle class="'+STATE_CLS[PIS[k].l||0]+' g-pop" style="--i:'+(i*3)+'" cx="'+n1(x)+'" cy="'+n1(y)+'" r="'+r+'"/>';
    }).join('');
    return '<svg viewBox="0 0 '+W+' '+Hh+'" preserveAspectRatio="xMidYMid meet">'+lines+
      '<circle cx="'+cx+'" cy="'+cy+'" r="24" fill="none" class="g-line g-pop"/>'+nodes+'</svg>';
  }

  /* a hundred squares, one for every hundredth of the investigators */
  function waffle(){
    const order = [1,4,3,5,2,0], c = order.map(()=>0);
    PIS.forEach(p=>{ const j = order.indexOf(p.l||0); if(j >= 0) c[j]++; });
    const tot = c.reduce((a,b)=>a+b,0) || 1;
    const raw = c.map(x=>x*100/tot), fl = raw.map(Math.floor);
    let left = 100 - fl.reduce((a,b)=>a+b,0);
    raw.map((x,i)=>[x - fl[i], i]).sort((a,b)=>b[0]-a[0]).forEach(([,i])=>{ if(left > 0){ fl[i]++; left--; } });
    const cells = [];
    fl.forEach((k,j)=>{ for(let q=0;q<k;q++) cells.push(order[j]); });
    const S = 22, G = 5;
    const sq = cells.map((s,i)=>{
      const col = i % 10, row = Math.floor(i/10);
      return '<rect class="'+STATE_CLS[s]+' g-pop" style="--i:'+i+'" x="'+(col*(S+G))+'" y="'+(row*(S+G))+'" width="'+S+'" height="'+S+'" rx="4"/>';
    }).join('');
    const span = 10*(S+G) - G;
    const leg = [[1,'wet'],[3,'hybrid'],[2,'dry'],[0,'unread']].map(([s,l],i)=>
      '<rect class="'+STATE_CLS[s]+'" x="'+(i*68)+'" y="'+(span+18)+'" width="10" height="10" rx="2"/>'+
      '<text x="'+(i*68+15)+'" y="'+(span+27)+'">'+l+'</text>').join('');
    return '<svg viewBox="0 0 '+span+' '+(span+34)+'" preserveAspectRatio="xMidYMid meet">'+sq+leg+'</svg>';
  }

  /* the schools by size */
  function bars(){
    const rows = topInsts(6), mx = rows.length ? rows[0].n : 1, W = 300, RH = 34;
    return '<svg viewBox="0 0 '+W+' '+(rows.length*RH)+'" preserveAspectRatio="xMidYMid meet">'+rows.map((r,i)=>{
      const y = i*RH, w = Math.max(4, (r.n/mx)*(W-120));
      return '<text x="0" y="'+(y+17)+'">'+esc(r.k)+'</text>'+
        '<rect class="g-grow" style="--i:'+i+';fill:var(--lp-accent)" x="70" y="'+(y+6)+'" width="'+n1(w)+'" height="16" rx="3"/>'+
        '<text x="'+n1(78+w)+'" y="'+(y+18)+'">'+fmtN(r.n)+'</text>';
    }).join('')+'</svg>';
  }

  /* the axis itself: the same histogram as the hero's ridge */
  function ridge(){
    const H = axisBuild('all'), W = 300, Ht = 150, cy = 108, amp = 96;
    const x = i => (i/(H.bins-1))*W;
    let d = 'M0 '+cy;
    for(let i=0;i<H.bins;i++) d += ' L'+n1(x(i))+' '+n1(cy - Math.sqrt(H.v[i]/H.max)*amp);
    for(let i=H.bins-1;i>=0;i--) d += ' L'+n1(x(i))+' '+n1(cy + Math.sqrt(H.v[i]/H.max)*amp*0.22);
    return '<svg viewBox="0 0 '+W+' '+Ht+'" preserveAspectRatio="xMidYMid meet">'+
      '<path class="g-ridge g-grow" d="'+d+' Z"/>'+
      '<text x="0" y="'+(Ht-4)+'">wet</text><text x="'+W+'" y="'+(Ht-4)+'" text-anchor="end">dry</text></svg>';
  }

  /* ties between schools: an arc for every pair, as thick as their ties */
  function arcs(){
    const rows = topInsts(7), at = new Map(rows.map((r,i)=>[r.i, i])), T = tieMap();
    const m = new Map();
    T.forEach((nbrs,a)=>nbrs.forEach((w,b)=>{
      if(a >= b) return;
      const ia = PIS[a] && PIS[a].i ? at.get(PIS[a].i[0]) : undefined, ib = PIS[b] && PIS[b].i ? at.get(PIS[b].i[0]) : undefined;
      if(ia === undefined || ib === undefined || ia === ib) return;
      const key = Math.min(ia,ib)+'-'+Math.max(ia,ib);
      m.set(key, (m.get(key)||0) + w);
    }));
    const W = 300, base = 150, X = i => 14 + i*((W-28)/(rows.length-1));
    const mx = Math.max(1, ...m.values());
    let k = 0;
    const paths = [...m.entries()].sort((a,b)=>a[1]-b[1]).map(([key,w])=>{
      const [a,b] = key.split('-').map(Number), x1 = X(a), x2 = X(b), h = Math.abs(x2-x1)*0.62;
      return '<path class="g-line g-draw" style="--i:'+(k++)+';stroke-width:'+n1(0.6 + 4*Math.sqrt(w/mx))+'" d="M'+n1(x1)+' '+base+
        ' C'+n1(x1)+' '+n1(base-h)+' '+n1(x2)+' '+n1(base-h)+' '+n1(x2)+' '+base+'"/>';
    }).join('');
    const dots = rows.map((r,i)=>'<circle class="g-pop" style="--i:'+(i*6)+';fill:var(--lp-ink)" cx="'+n1(X(i))+'" cy="'+base+'" r="4"/>'+
      '<text x="'+n1(X(i))+'" y="'+(base+18)+'" text-anchor="middle">'+esc(r.k)+'</text>').join('');
    return '<svg viewBox="0 -10 '+W+' 185" preserveAspectRatio="xMidYMid meet">'+paths+dots+'</svg>';
  }

  /* each picture draws itself once it is reached */
  function arm(root){
    root.querySelectorAll('.lp-gfx .g-draw').forEach(p=>{
      try{ p.style.setProperty('--len', Math.ceil(p.getTotalLength ? p.getTotalLength() : 600)); }catch(e){}
    });
    const all = [...root.querySelectorAll('.lp-gfx')];
    if(REDUCE || !('IntersectionObserver' in window)){ all.forEach(g=>g.classList.add('drawn')); return; }
    const io = new IntersectionObserver(es=>es.forEach(en=>{
      if(!en.isIntersecting) return;
      en.target.classList.add('drawn'); io.unobserve(en.target);
    }), {threshold:.25});
    all.forEach(g=>io.observe(g));
    /* the same floor the section reveals have: a jump straight past a picture
       never makes it intersect, so anything already reached is drawn outright */
    let queued = false;
    const sweep = () => {
      queued = false;
      let left = 0;
      all.forEach(g=>{
        if(g.classList.contains('drawn')) return;
        if(g.getBoundingClientRect().top < innerHeight*0.9){ g.classList.add('drawn'); io.unobserve(g); } else left++;
      });
      if(!left) removeEventListener('scroll', onScroll);
    };
    const onScroll = () => { if(!queued){ queued = true; requestAnimationFrame(sweep); } };
    addEventListener('scroll', onScroll, {passive:true});
  }
  return {spectra, topics, network, waffle, bars, ridge, arcs, arm};
})();

/* every figure below is computed, never typed */
(function landingCopy(){
  const placed = PIS.reduce((k,p)=>k + (p.l && p.c!=null ? 1 : 0), 0);
  const ties = (D.grants||[]).length + (D.pubs||[]).length;
  // DEPTS holds the same unit more than once where the source repeated it;
  // the landing counts what the map would actually show you
  const units = new Set(DEPTS.map(d=>cleanUnit(d.n).toLowerCase()+'@'+d.i)).size;
  const set = (id,t)=>{ const e=$(id); if(e) e.textContent = t; };
  set('#landLede', fmtN(TOTAL)+' investigators across '+fmtN(INSTS.length)+' schools and institutes. '+fmtN(placed)+' are placed between bench and computer work from their papers, grants and profiles; the rest have too little on record to place. Free for Emory students.');
  /* every figure that is a number is emitted as its own element carrying the
     target, so it can roll up when it is reached rather than being written in */
  const num = (n, tail) => '<b data-cu="'+n+'">'+fmtN(n)+'</b>'+(tail ? ' '+tail : '');
  const setH = (id,h)=>{ const e=$(id); if(e) e.innerHTML = h; };
  setH('#landCountPis', num(TOTAL, 'investigators'));
  setH('#landCountDepts', num(units, 'departments and centers'));
  setH('#landCountLinks', num(ties, 'stated connections'));
  setH('#landFigN', num(placed, 'placed'));
  setH('#landFigMid', num(TOTAL-placed, 'too little text to read'));
  setH('#landStatPlaced', num(INSTS.length, 'schools and institutes'));
  setH('#landStatSearch', num(VOCAB.length, 'terms in the topic vocabulary'));
  setH('#landStatGraph', num(ties, 'ties, evidence attached'));

  /* The records section is laid out as a mixtape: cards
     of different kinds in two staggered columns. Four are figures, and each
     figure is a door into the view it lives in; two are notes on how to read
     them. */
  const ARROW = '<svg class="i" viewBox="0 0 24 24"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>';
  const PH = (key, what, alt) => '<div class="lp-ph" data-ph="'+key+'" data-alt="'+esc(alt)+'">'+
    '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>'+
    '<b>'+esc(what)+'</b><small>1:1 · 1200 × 1200</small></div>';
  const fig = (n, lab, tag, tone, e, view, go, gfx) =>
    '<button type="button" class="fig-cell lp-mcard" data-tone="'+tone+'" data-open="'+view+'">'+
      '<span class="lp-mtags"><span class="lp-mtag">'+tag+'</span></span>'+
      '<span class="lp-mgfx"><span class="lp-gfx">'+gfx+'</span></span>'+
      '<span class="lp-mbody"><b data-cu="'+n+'">'+fmtN(n)+'</b><span class="lp-mtitle">'+lab+'</span>'+
      '<span class="lp-mreveal"><span><em class="lp-mblurb">'+e+'</em></span></span>'+
      '<span class="fig-go lp-mgo">'+go+' '+ARROW+'</span></span></button>';
  const note = (key, what, alt, tag, tone, title, e, go) =>
    '<article class="lp-mcard has-media" data-tone="'+tone+'">'+
      '<div class="lp-mmedia">'+PH(key, what, alt)+'</div>'+
      '<div class="lp-mtags"><span class="lp-mtag">'+tag+'</span></div>'+
      '<div class="lp-mbody"><h3 class="lp-mtitle">'+title+'</h3>'+
      '<div class="lp-mreveal"><div><p class="lp-mblurb">'+e+'</p></div></div>'+
      '<button type="button" class="lp-mgo lp-mlink" data-open="notes">'+go+' '+ARROW+'</button></div></article>';
  const cards = [
    fig(TOTAL, 'Investigators', 'Directory', 'paper',
      'Every person in the source data, one square for each hundredth of them, colored by the setting their record reads as.', 'directory', 'Open the directory', LPG.waffle()),
    fig(units, 'Departments &amp; centers', 'Atlas', 'navy',
      'Units across '+fmtN(INSTS.length)+' schools and institutes; the bars are the largest schools by investigators.', 'atlas', 'See them by school', LPG.bars()),
    note('note-warning', 'A lab notebook or bench detail', 'A lab notebook open on a bench', 'A note on the map', 'paper',
      'Useful, not definitive.',
      'The atlas reads what labs say about themselves. Settings are predictions rather than records, and roughly one label in ten is expected to be wrong.',
      'Read the notes'),
    fig(placed, 'Placed on the axis', 'Atlas', 'accent',
      'Read from their paper titles and profiles by a model checked against records another model read and labeled. The rest are marked unclassified rather than guessed at.', 'atlas', 'Read the axis', LPG.ridge()),
    fig(ties, 'Stated connections', 'Graph', 'paper',
      'Shared grants and co-authored papers; the arcs join the schools whose people share them.', 'graph', 'Open the graph', LPG.arcs()),
    note('note-method', 'A paper, a figure or a dataset', 'A printed paper with figures', 'How it reads a lab', 'navy',
      'Titles in, a setting out.',
      'Each paper title is read twice, once for bench work and once for method. A record whose titles show both kinds of work sits in the middle, as hybrid.',
      'How settings are made')
  ];
  const host = $('#landFigures');
  if(host) host.innerHTML = cards.map(c=>'<div class="lp-mrow">'+c+'</div>').join('');
  document.querySelectorAll('#landing .lp-gfx-host').forEach(h=>{
    const make = LPG[h.dataset.gfx];
    if(make) h.innerHTML = '<div class="lp-gfx">'+make()+'</div>';
  });
  LPG.arm(landing);

  /* the marquee carries the schools, largest first, and the axis itself */
  const dot = '<i aria-hidden="true"></i>';
  const schools = INSTS.map((x,i)=>({l:x.label, n:instAgg[i] ? instAgg[i].n : 0}))
    .filter(x=>x.l).sort((a,b)=>b.n-a.n).map(x=>'<span>'+esc(x.l)+'</span>').join(dot)+dot;
  const axis = ['Wet bench','Hybrid','Dry computation', fmtN(TOTAL)+' investigators', fmtN(units)+' departments']
    .map(t=>'<span>'+esc(t)+'</span>').join(dot)+dot;
  const fill = (sel, html) => { const t = $(sel); if(t) t.innerHTML = Array.from({length:4}, (_,i)=>
    '<span class="lp-mq-part"'+(i ? ' aria-hidden="true"' : '')+'>'+html+'</span>').join(''); };
  fill('#lpMq1', schools); void axis;
  landingCounters();
})();

/* ---------- the landing's photographs ----------
   Each slot on the landing is named by data-ph and filled from PHOTOS.landing.
   An empty slot keeps its label and size, which is what a designer hands over. */
(function landingPhotos(){
  const map = (PHOTOS && PHOTOS.landing) || {};
  document.querySelectorAll('#landing .lp-ph[data-ph]').forEach(ph=>{
    const src = map[ph.dataset.ph];
    if(!src) return;
    const img = new Image();
    img.alt = ph.dataset.alt || ''; img.decoding = 'async';
    img.onerror = ()=>{ ph.classList.remove('has-photo'); img.remove(); };
    img.src = src;
    ph.appendChild(img); ph.classList.add('has-photo');
  });
})();

/* ================= LANDING FLOW =================
   The motion follows thinkcompany.com; the pieces are React Bits components
   (ScrollExpand, ScrollStack, ScrollReveal, ScrollVelocity, FlowingMenu)
   rebuilt without React or GSAP. One requestAnimationFrame per scroll drives
   every scrubbed effect, and all of it stands down under reduced motion. */
const lpDesk = window.matchMedia('(min-width: 980px) and (prefers-reduced-motion: no-preference)');
const lpClamp = (v,a,b) => v < a ? a : v > b ? b : v;
const lpFx = [];
let lpQueued = false;
function lpKick(){
  if(lpQueued) return;
  lpQueued = true;
  requestAnimationFrame(()=>{ lpQueued = false; const y = window.scrollY; lpFx.forEach(f=>{ try{ f(y); }catch(e){} }); });
}
addEventListener('scroll', lpKick, {passive:true});
addEventListener('resize', lpKick);
if(lpDesk.addEventListener) lpDesk.addEventListener('change', lpKick);

/* ---------- smooth scroll (Lenis) ----------
   The page scrolls through Lenis at its default lerp of 0.1: the wheel sets a
   target and the page eases toward it, which is what makes the scrubbed
   effects below glide instead of stepping. Only the wheel is smoothed; keys,
   the scrollbar and touch keep the browser's own scrolling. */
const lpSmooth = (function(){
  const s = {cur: scrollY, target: scrollY, raf: 0};
  const on = !REDUCE && matchMedia('(pointer: fine)').matches;
  const max = () => Math.max(0, document.documentElement.scrollHeight - innerHeight);
  let last = 0;
  const stop = () => { if(s.raf){ cancelAnimationFrame(s.raf); s.raf = 0; } last = 0; s.cur = s.target = scrollY; };
  function frame(now){
    if(wayOpen){ s.raf = 0; last = 0; return; }
    const dt = last ? Math.min(64, now - last) : 16.67; last = now;
    s.cur += (s.target - s.cur) * (1 - Math.pow(0.9, dt/16.67));
    if(Math.abs(s.target - s.cur) < 0.5) s.cur = s.target;
    window.scrollTo(0, s.cur);
    if(s.cur !== s.target) s.raf = requestAnimationFrame(frame); else { s.raf = 0; last = 0; }
  }
  s.to = (y) => {
    y = lpClamp(y, 0, max());
    if(!on){ window.scrollTo(0, y); return; }
    if(!s.raf) s.cur = scrollY;
    s.target = y;
    if(!s.raf) s.raf = requestAnimationFrame(frame);
  };
  s.busy = () => !!s.raf;
  if(on){
    addEventListener('wheel', e=>{
      if(wayOpen || e.ctrlKey || e.defaultPrevented) return;
      if(Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if(e.target.closest && e.target.closest('textarea, select, .atlas-panel')) return;
      e.preventDefault();
      let d = e.deltaY;
      if(e.deltaMode === 1) d *= 16; else if(e.deltaMode === 2) d *= innerHeight;
      if(!s.raf) s.cur = s.target = scrollY;
      s.target = lpClamp(s.target + d, 0, max());
      if(!s.raf) s.raf = requestAnimationFrame(frame);
    }, {passive:false});
    addEventListener('scroll', ()=>{ if(!s.raf) s.cur = s.target = scrollY; }, {passive:true});
    addEventListener('keydown', e=>{ if(!e.target.closest || !e.target.closest('input, textarea, select')) stop(); });
    addEventListener('pointerdown', stop);
  }
  return s;
})();

/* the in-page links travel rather than jump */
document.addEventListener('click', e=>{
  const a = e.target.closest && e.target.closest('#landing a[href^="#lp-"], #landing a[href="#top"]');
  if(!a) return;
  e.preventDefault();
  const id = a.getAttribute('href').slice(1), el = id === 'top' ? null : document.getElementById(id);
  lpSmooth.to(el ? el.getBoundingClientRect().top + scrollY - 72 : 0);
});

/* ---------- nav: clear over the stage, frosted once the page moves, out of
   the way while reading down and back as soon as the reader turns round ---------- */
(function lpNav(){
  const nav = $('#lpNav');
  if(!nav) return;
  let lastY = scrollY;
  lpFx.push(y=>{
    nav.classList.toggle('scrolled', y > 24);
    if(!REDUCE){
      if(y > lastY + 2 && y > innerHeight*0.9) nav.classList.add('away');
      else if(y < lastY - 2 || y < innerHeight*0.5) nav.classList.remove('away');
    }
    lastY = y;
  });
  nav.addEventListener('focusin', ()=>nav.classList.remove('away'));
})();

/* ---------- ScrollExpand: the hero ----------
   The timeline: the cards arrive from the
   edges out of a 20px blur (CSS, on load), then over 140% of a viewport of
   scroll they blur back out toward the edges while the copy lifts away and the
   screen grows from 30.6% to full width and rises to the middle. */
var lpHeroP = 0;
(function lpHero(){
  const hero = $('#lpHero');
  if(!hero) return;
  const stage = hero.closest('.lp-feature') || hero, copy = $('#lpHeroCopyIn'), screen = $('#lpScreen');
  const cards = [...hero.querySelectorAll('.lp-card')];
  const D = [{x:-.6,y:-1.2},{x:-1.4,y:-.7},{x:1.4,y:-1.1},{x:1.4,y:1.1}];
  const REST = .306, LIFT = .07;
  let was = false;
  function clear(){
    cards.forEach(c=>{ c.style.transform = c.style.filter = c.style.opacity = ''; });
    copy.style.opacity = copy.style.transform = copy.style.visibility = '';
    screen.style.transform = ''; stage.style.removeProperty('--p'); lpHeroP = 0;
  }
  lpFx.push(y=>{
    if(!lpDesk.matches){ if(was){ clear(); was = false; } return; }
    was = true;
    const p = lpClamp((y - hero.offsetTop)/(innerHeight*1.4), 0, 1);
    stage.style.setProperty('--p', p.toFixed(4)); lpHeroP = p;
    const fade = 1 - lpClamp((p - .35)/.6, 0, 1);
    cards.forEach((c,i)=>{
      const d = D[i] || D[0];
      c.style.transform = p ? 'translate3d('+(d.x*innerWidth*.4*p).toFixed(1)+'px,'+(d.y*innerHeight*.4*p).toFixed(1)+'px,0)' : '';
      c.style.filter = p > .002 ? 'blur('+(20*p).toFixed(2)+'px)' : '';
      c.style.opacity = p ? fade.toFixed(3) : '';
    });
    const cp = lpClamp(p/.5, 0, 1);
    copy.style.opacity = cp ? (1 - cp).toFixed(3) : '';
    copy.style.transform = cp ? 'translate3d(0,'+(-40*cp).toFixed(1)+'px,0)' : '';
    copy.style.visibility = cp >= 1 ? 'hidden' : '';
    const h = screen.offsetHeight, rise = 1 - Math.pow(1 - lpClamp(p/.6, 0, 1), 2);
    const ty = -LIFT*h*(1 - p) - Math.max(0, (innerHeight - h)/2)*rise;
    screen.style.transform = 'translate3d(0,'+ty.toFixed(1)+'px,0) scale('+(REST + (1 - REST)*p).toFixed(4)+')';
  });
  // the pill travels down to the question rather than skipping past the screen
  const input = $('#lpAskInput');
  hero.querySelectorAll('[data-go-ask]').forEach(b=>b.addEventListener('click', ()=>{
    const y = $('#lp-ask').getBoundingClientRect().top + scrollY - Math.round(innerHeight*.18);
    lpSmooth.to(y);
    const wait = () => { if(!lpSmooth.busy()) input.focus({preventScroll:true}); else requestAnimationFrame(wait); };
    requestAnimationFrame(wait);
  }));
})();

/* ---------- ask: a question in plain words goes straight to Find a lab ---------- */
(function lpAsk(){
  const form = $('#lpAskForm'), input = $('#lpAskInput');
  if(!form) return;
  const ask = (q, el) => {
    q = (q || '').trim();
    if(!q){ input.focus(); return; }
    $('#fTopics').value = q;
    const r = el.getBoundingClientRect();
    clickSpark(r.left + r.width/2, r.top + r.height/2);
    openAtlas('find', el);
    setTimeout(()=>{ try{ runFind(); }catch(e){} }, REDUCE ? 30 : 900);
  };
  form.addEventListener('submit', e=>{ e.preventDefault(); ask(input.value, form); });
  $('#lpAskTopics').addEventListener('click', e=>{
    const b = e.target.closest('[data-q]');
    if(b) ask(b.dataset.q, b);
  });
})();

/* ---------- ScrollStack: the three featured views ----------
   Each card is pinned a little lower than the one before it, and as the next
   one slides over it the covered card shrinks back and dims, so the three read
   as a pile being dealt rather than a list. */
(function lpStack(){
  const items = [...document.querySelectorAll('#landing .lp-item')];
  if(items.length < 2) return;
  let was = false;
  lpFx.push(()=>{
    if(!lpDesk.matches){
      if(was){ items.forEach(it=>{ const c = it.firstElementChild; c.style.transform = ''; c.style.removeProperty('--q'); }); was = false; }
      return;
    }
    was = true;
    items.forEach((it,i)=>{
      const c = it.firstElementChild, nx = items[i+1];
      let q = 0;
      if(nx){
        const a = it.getBoundingClientRect(), b = nx.getBoundingClientRect();
        q = lpClamp(1 - (b.top - a.top - 26)/Math.max(1, a.height), 0, 1);
      }
      const s = 1 - q*(1 - (.9 + i*.025));
      c.style.transform = q ? 'scale('+s.toFixed(4)+')' : '';
      c.style.setProperty('--q', q.toFixed(3));
    });
  });
})();

/* ---------- ScrollReveal: the lead under a heading comes into focus a word at
   a time as it is scrolled through, from 12% opacity and a 4px blur ---------- */
(function lpScrub(){
  const els = [...document.querySelectorAll('#landing .lp-scrub')];
  els.forEach(el=>{
    const words = [];
    [...el.childNodes].forEach(n=>{
      if(n.nodeType !== 3) return;
      n.nodeValue.split(/(\s+)/).forEach(w=>{
        if(!w) return;
        if(/^\s+$/.test(w)){ el.insertBefore(document.createTextNode(w), n); return; }
        const s = document.createElement('span'); s.className = 'lp-srw'; s.textContent = w;
        el.insertBefore(s, n); words.push(s);
      });
      el.removeChild(n);
    });
    el._w = words;
  });
  if(REDUCE) return;
  lpFx.push(()=>{
    els.forEach(el=>{
      const r = el.getBoundingClientRect(), vh = innerHeight, n = el._w.length, W = .22;
      if(r.bottom < -vh || r.top > vh*2) return;
      const start = vh*.92, end = vh*.5;
      const t = lpClamp((start - r.top)/((start - end) + r.height), 0, 1);
      el._w.forEach((w,i)=>{
        const k = Math.round(lpClamp((t - (i/n)*(1 - W))/W, 0, 1)*100)/100;
        if(w._k === k) return;
        w._k = k;
        w.style.opacity = (.12 + .88*k).toFixed(2);
        w.style.filter = k < 1 ? 'blur('+(4*(1 - k)).toFixed(2)+'px)' : '';
      });
    });
  });
})();

/* ---------- ScrollVelocity: the marquee between the views and the questions ----------
   Two rows run opposite ways at a base speed, and scrolling adds to it: the
   faster the page moves the faster they run, and scrolling back up turns them
   round. The velocity is smoothed the way the original's spring smooths it. */
(function lpMarquee(){
  const rows = [...document.querySelectorAll('#landing .lp-mq-row')];
  if(!rows.length || REDUCE) return;
  const BASE = 70;
  const st = rows.map((row,i)=>({track: row.querySelector('.lp-mq-track'), x: 0, sign: i % 2 ? -1 : 1, w: 0}));
  let raf = 0, lastT = 0, lastY = scrollY, sv = 0, dir = 1;
  const measure = () => st.forEach(s=>{
    const p = s.track.firstElementChild;
    s.w = p ? p.offsetWidth : 0;
    // enough copies to cover the widest screen twice over
    while(s.w && s.track.children.length*s.w < innerWidth*2 + s.w){
      const c = p.cloneNode(true); c.setAttribute('aria-hidden','true'); s.track.appendChild(c);
    }
  });
  function frame(now){
    const dt = lastT ? Math.min(.05, (now - lastT)/1000) : 1/60; lastT = now;
    const y = scrollY, v = (y - lastY)/dt; lastY = y;
    sv += (v - sv)*Math.min(1, dt*9);
    const f = sv/1000*5;
    if(f < -.02) dir = -1; else if(f > .02) dir = 1;
    st.forEach(s=>{
      if(!s.w) return;
      s.x -= dir*s.sign*BASE*dt*(1 + Math.abs(f));
      s.x = ((s.x % s.w) - s.w) % s.w;
      s.track.style.transform = 'translate3d('+s.x.toFixed(2)+'px,0,0)';
    });
    raf = requestAnimationFrame(frame);
  }
  const io = new IntersectionObserver(es=>es.forEach(en=>{
    if(en.isIntersecting && !raf){ measure(); lastT = 0; lastY = scrollY; raf = requestAnimationFrame(frame); }
    else if(!en.isIntersecting && raf){ cancelAnimationFrame(raf); raf = 0; }
  }));
  io.observe(rows[0].parentNode);
  addEventListener('resize', measure);
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
})();

/* ---------- FlowingMenu: every view ----------
   Hovering a row slides a band of the accent in from whichever edge the
   pointer crossed, carrying a marquee of that view's name; leaving slides it
   out the way it came. The band and its contents move in opposite directions,
   so the text appears to stay put while the band wipes over it. */
(function lpFlowMenu(){
  const items = [...document.querySelectorAll('#landing .lp-flow-item')];
  items.forEach(it=>{
    const track = it.querySelector('.lp-flow-track');
    const [name, line] = (track.dataset.mq || '').split('|');
    const part = '<span class="lp-flow-part"><span>'+esc(name)+'</span><em>'+esc(line||'')+'</em><i></i></span>';
    track.innerHTML = part.repeat(4) + part.repeat(4);
    track.style.setProperty('--dur', Math.max(14, (name.length + (line||'').length)*0.9).toFixed(1)+'s');
    const mq = it.querySelector('.lp-flow-mq'), inn = it.querySelector('.lp-flow-mq-in');
    const edge = e => { const r = it.getBoundingClientRect(); return (e.clientY - r.top) < r.height/2 ? 'top' : 'bottom'; };
    const place = (a, b, anim) => {
      mq.classList.toggle('lp-anim', anim); inn.classList.toggle('lp-anim', anim);
      mq.style.transform = 'translate3d(0,'+a+',0)'; inn.style.transform = 'translate3d(0,'+b+',0)';
    };
    let out = 0;
    const enter = ed => {
      clearTimeout(out);
      it.classList.add('on');
      if(REDUCE){ place('0%','0%',false); return; }
      place(ed === 'top' ? '-101%' : '101%', ed === 'top' ? '101%' : '-101%', false);
      void mq.offsetWidth;
      place('0%','0%',true);
    };
    const leave = ed => {
      place(ed === 'top' ? '-101%' : '101%', ed === 'top' ? '101%' : '-101%', !REDUCE);
      out = setTimeout(()=>it.classList.remove('on'), REDUCE ? 0 : 600);
    };
    if(matchMedia('(hover: hover)').matches){
      it.addEventListener('mouseenter', e=>enter(edge(e)));
      it.addEventListener('mouseleave', e=>leave(edge(e)));
    }
    it.addEventListener('focusin', ()=>enter('bottom'));
    it.addEventListener('focusout', ()=>leave('bottom'));
  });
})();

/* ---------- the records: each card drifts at its own rate past the pinned
   title, by fixed offsets, so the two columns shear against it ---------- */
(function lpNotesDrift(){
  // v94: the cards no longer drift over the pinned heading; they sit in a grid below it
  const sec = null;
  if(!sec) return;
  const OFF = [240,-420,240,-520,420,-340];
  let was = false;
  lpFx.push(()=>{
    const cards = sec.querySelectorAll('.lp-mcard');
    if(!lpDesk.matches){ if(was){ cards.forEach(c=>{ c.style.transform = ''; }); was = false; } return; }
    was = true;
    const r = sec.getBoundingClientRect();
    if(r.bottom < -200 || r.top > innerHeight + 200) return;
    const t = lpClamp((innerHeight - r.top)/(innerHeight + r.height), 0, 1);
    cards.forEach((c,i)=>{ c.style.transform = 'translate3d(0,'+(OFF[i % 6]*t).toFixed(1)+'px,0)'; });
  });
})();

/* ---------- the texture behind the stage ----------
   The page's hero stands on a Unicorn Studio scene: a navy gradient, a nebula
   light leak, a slow noise field, diffusion and film grain. That scene is
   theirs under a commercial license, so this is a shader of our own built to
   the same recipe: domain-warped fbm shapes a leak from the upper left, the
   ground darkens and the leak warms toward the accent as the screen grows,
   and a fresh grain is laid over every frame. It renders at a fraction of the
   screen's resolution and about 30 frames a second, and only while the stage
   is on screen and the atlas is closed; with reduced motion it draws once. */
(function lpTexture(){
  const host = document.querySelector('#landing .lp-texture'), cv = $('#lpTexture');
  if(!host || !cv) return;
  let gl = null;
  try{ gl = cv.getContext('webgl', {antialias:false, alpha:false, depth:false, powerPreference:'low-power'}); }catch(e){}
  if(!gl) return;
  const VS = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  const FS = [
    'precision mediump float;',
    'uniform vec2 uR;uniform float uT;uniform float uP;uniform vec3 uBase;uniform vec3 uDeep;uniform vec3 uLeakA;uniform vec3 uLeakB;',
    'float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);',
    '  return mix(mix(h(i),h(i+vec2(1.,0.)),u.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),u.x),u.y);}',
    'float fbm(vec2 p){float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<5;i++){v+=a*n(p);p=m*p;a*=.5;}return v;}',
    'void main(){',
    '  vec2 uv=gl_FragCoord.xy/uR;vec2 p=(gl_FragCoord.xy-.5*uR)/uR.y;float t=uT*.045;',
    '  vec2 q=vec2(fbm(p*1.3+vec2(t,-t*.7)),fbm(p*1.3+vec2(5.2-t*.6,1.3+t)));',
    '  vec2 r=vec2(fbm(p*1.7+2.2*q+vec2(1.7,9.2)+t*.5),fbm(p*1.7+2.2*q+vec2(8.3,2.8)-t*.4));',
    '  float f=fbm(p*1.1+2.4*r);',
    '  vec2 c1=p-vec2(-.5,.3);vec2 c2=p-vec2(.62,-.34);',
    '  float leak=exp(-dot(c1,c1)*1.6)*(.35+.65*smoothstep(.2,.85,f));',
    '  float leak2=exp(-dot(c2,c2)*2.4)*(.25+.75*smoothstep(.3,.95,f))*.6;',
    '  vec3 col=mix(uBase,uDeep,uP)+mix(uLeakA,uLeakB,uP*.8)*(leak*.34+leak2*.2);',
    '  col+=vec3(.022,.036,.07)*(f-.5);',
    '  col+=(h(gl_FragCoord.xy+fract(uT*13.7)*97.)-.5)*.07;',
    '  col+=(h(gl_FragCoord.xy*.71+3.1)-.5)*.02;',
    '  col*=1.-.45*dot(uv-.5,uv-.5);',
    '  gl_FragColor=vec4(col,1.);',
    '}'].join('\n');
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o);
    return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? o : null; };
  const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
  if(!vs || !fs) return;
  const pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
  if(!gl.getProgramParameter(pr, gl.LINK_STATUS)) return;
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'a');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = k => gl.getUniformLocation(pr, k);
  const uR = U('uR'), uT = U('uT'), uP = U('uP'), uBase = U('uBase'), uDeep = U('uDeep'), uLeakA = U('uLeakA'), uLeakB = U('uLeakB');
  const rgb = s => {
    s = (s||'').trim();
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if(m) return [0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)/255);
    m = /^#([0-9a-f]{3})$/i.exec(s);
    if(m) return [0,1,2].map(i=>parseInt(m[1][i]+m[1][i],16)/255);
    m = /rgba?\(([^)]+)\)/.exec(s);
    if(m) return m[1].split(',').slice(0,3).map(v=>parseFloat(v)/255);
    return [0.83,0.65,0.17];
  };
  const colours = () => {
    gl.uniform3fv(uBase, rgb('#031b36')); gl.uniform3fv(uDeep, rgb('#020f21'));
    gl.uniform3fv(uLeakA, rgb('#ddd3ff'));
    gl.uniform3fv(uLeakB, rgb(getComputedStyle(landing).getPropertyValue('--lp-accent')));
  };
  const SCALE = 0.55;
  const size = () => {
    const w = Math.max(2, Math.round(host.clientWidth*SCALE)), h = Math.max(2, Math.round(host.clientHeight*SCALE));
    if(cv.width !== w || cv.height !== h){ cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    gl.uniform2f(uR, w, h);
  };
  let raf = 0, last = 0, seen = true, t0 = performance.now();
  const draw = now => {
    gl.uniform1f(uT, (now - t0)/1000);
    gl.uniform1f(uP, typeof lpHeroP === 'number' ? lpHeroP : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const frame = now => {
    raf = 0;
    if(!seen || wayOpen || document.hidden) return;
    if(now - last >= 33){ last = now; draw(now); }
    raf = requestAnimationFrame(frame);
  };
  const wake = () => { if(!raf && !REDUCE) raf = requestAnimationFrame(frame); };
  size(); colours(); draw(performance.now());
  host.classList.add('lp-gl');
  if(REDUCE) { addEventListener('resize', ()=>{ size(); draw(performance.now()); }); paletteHooks.push(()=>{ colours(); draw(performance.now()); }); return; }
  addEventListener('resize', size);
  paletteHooks.push(colours);
  document.addEventListener('visibilitychange', wake);
  new IntersectionObserver(es=>{ seen = es[0].isIntersecting; wake(); }).observe(host.parentNode);
  // the atlas closing hands the page back; start drawing again
  setInterval(()=>{ if(seen && !wayOpen && !raf) wake(); }, 1000);
  wake();
})();

/* the stage plays once the data it describes is in place */
landing.classList.add('lp-go');
lpKick();
landRidgeStart();


//@endregion j32-L11801
//@region j34-L13383
/* ---------- v89: livelier landing ----------
   Everything here reads the same records the atlas does (PIS, INSTS, instAgg),
   so no number on the landing can disagree with the atlas. Charts group the
   five settings into three sides (wet + leans wet, hybrid, dry + leans dry)
   because the five shades are not separable for color-blind readers. */
(function v89Landing(){
  "use strict";
  const landing = document.getElementById('landing');
  if(!landing) return;
  const q = s => landing.querySelector(s);
  const SIDES = [
    {s:1, name:'Wet side',     c:'var(--v89-wet)'},
    {s:3, name:'Hybrid',       c:'var(--v89-hyb)'},
    {s:2, name:'Dry side',     c:'var(--v89-dry)'},
    {s:0, name:'Unclassified', c:'var(--v89-none)'}
  ];
  const SHORT = {SOM:'School of Medicine', CHOA:"Children's Healthcare", Winship:'Winship Cancer Institute',
    RSPH:'Rollins Public Health', Nursing:'School of Nursing', ECAS:'Emory College', EPC:'Primate Center',
    Vaccine:'Vaccine Center', ECCRI:'Cardiovascular Institute'};
  const pctOf = (a, b) => b ? Math.round(100*a/b) : 0;
  const sideCounts = l => {           // l: counts indexed by LAB k
    const o = {1:0, 2:0, 3:0, 0:0};
    l.forEach((n, k) => { o[labSide(k)] += n; });
    return o;
  };

  /* ---- 1. hero cards: real investigators instead of empty photo slots ---- */
  const pool = side => PIS.filter(p => labSide(p.l) === side && !p.status && p.c != null &&
    p.p && p.p.length && p.p[0][0] && p.p[0][0].length >= 30 && p.p[0][0].length <= 160 &&
    p.d && p.d.length && p.n.length <= 26);
  const pick = arr => arr[Math.floor(Math.random()*arr.length)];
  const sideVar = {1:'var(--v89-wet)', 2:'var(--v89-dry)', 3:'var(--v89-hyb)'};
  const sideWord = {1:'Wet side', 2:'Dry side', 3:'Hybrid'};
  const order = [1, 2, 3, Math.random() < .5 ? 1 : 2];
  const used = new Set();
  const labCard = side => {
    const cands = pool(side).filter(p => !used.has(p.id));
    if(!cands.length) return '';
    const p = pick(cands); used.add(p.id);
    const dept = cleanUnit(DEPTS[p.d[0]].n);
    const inst = INSTS[p.i && p.i.length ? p.i[0] : DEPTS[p.d[0]].i];
    const x = Math.max(4, Math.min(96, 100 - p.c));   // wet bench on the left
    const title = p.p[0][0].replace(/\.$/, '');
    return '<button type="button" class="v89-lab" data-pid="'+p.id+'" style="--s:'+sideVar[side]+'"'+
      ' aria-label="Open the profile of '+esc(p.n)+', '+esc(dept)+'">'+
      '<span class="v89-lab-top"><span class="v89-lab-side">'+sideWord[side]+'</span>'+
      '<span class="v89-lab-inst">'+esc(inst ? inst.k : '')+'</span></span>'+
      '<span class="v89-lab-name">'+esc(p.n)+'</span>'+
      '<span class="v89-lab-dept">'+esc(dept)+'</span>'+
      '<span class="v89-lab-paper">'+esc(title)+'</span>'+
      '<span class="v89-lab-axis" aria-hidden="true"><i style="left:'+x.toFixed(1)+'%"></i></span>'+
      '<span class="v89-lab-ends" aria-hidden="true"><span>Bench</span><span>Computer</span></span>'+
      '</button>';
  };
  const cardsHost = q('.lp-cards');
  if(cardsHost){
    cardsHost.removeAttribute('aria-hidden');
    cardsHost.setAttribute('aria-label', 'A few investigators in the atlas, picked at random');
    cardsHost.querySelectorAll('.lp-card-in').forEach((el, i) => {
      const h = labCard(order[i % order.length]);
      if(h) el.innerHTML = h;
    });
  }
  landing.addEventListener('click', e => {
    const b = e.target.closest('.v89-lab');
    if(!b) return;
    e.preventDefault();
    const id = +b.dataset.pid;
    openAtlas('directory', b);
    setTimeout(() => openProfile(id), REDUCE ? 30 : 1350);
  });

  /* ---- 2. note cards: drop the photo slot when no photograph is declared ---- */
  const photos = (typeof PHOTOS !== 'undefined' && PHOTOS.landing) || {};
  landing.querySelectorAll('.lp-mcard.has-media').forEach(card => {
    const ph = card.querySelector('.lp-ph[data-ph]');
    if(ph && !photos[ph.dataset.ph]){
      const media = card.querySelector('.lp-mmedia');
      if(media) media.remove();
      card.classList.remove('has-media');
    }
  });

  /* ---- 3. the field at a glance ---- */
  const svgNS = 'http://www.w3.org/2000/svg';
  // one ring of slices; slices are circles with a dash, so they can draw in
  function ring(svg, cx, r, sw, parts, total, label){
    const C = 2*Math.PI*r, gap = parts.filter(p=>p.n).length > 1 ? 2 : 0;
    let start = 0, html = '<circle cx="'+cx+'" cy="'+cx+'" r="'+r+'" fill="none" stroke="currentColor" '+
      'stroke-opacity=".08" stroke-width="'+sw+'"/>';
    parts.forEach((p, i) => {
      if(!p.n) return;
      const seg = C * p.n / total, len = Math.max(0, seg - gap);
      html += '<circle class="v89-sl" data-s="'+p.s+'" cx="'+cx+'" cy="'+cx+'" r="'+r+'" stroke="'+p.c+'"'+
        ' stroke-width="'+sw+'" style="--C:'+C.toFixed(2)+';--len:'+len.toFixed(2)+';--i:'+i+';--swh:'+(sw+6)+'"'+
        ' stroke-dashoffset="'+(-start).toFixed(2)+'" transform="rotate(-90 '+cx+' '+cx+')">'+
        '<title>'+esc(label)+': '+esc(p.name)+', '+fmtN(p.n)+' ('+pctOf(p.n,total)+'%)</title></circle>';
      start += seg;
    });
    svg.innerHTML = html;
  }

  const all = sideCounts(PIS.reduce((acc, p) => { acc[p.l]++; return acc; }, emptyLabCounts()));
  const TOT = PIS.length;
  const bigParts = SIDES.map(s => ({...s, n: all[s.s]}));
  const donut = q('#v89Donut');
  if(!donut) return;
  ring(donut, 120, 96, 30, bigParts, TOT, 'Every investigator');
  donut.setAttribute('aria-label', 'Lab setting of all '+fmtN(TOT)+' investigators: '+
    bigParts.map(p => p.name+' '+pctOf(p.n, TOT)+'%').join(', '));
  const bigN = q('#v89BigN'), bigL = q('#v89BigL');
  const setCenter = s => {
    if(s == null){ bigN.textContent = fmtN(TOT); bigL.textContent = 'investigators'; return; }
    const p = bigParts.find(x => x.s === s);
    bigN.textContent = pctOf(p.n, TOT)+'%'; bigL.textContent = p.name.toLowerCase();
  };
  setCenter(null);

  q('#v89Legend').innerHTML = bigParts.map(p =>
    '<li><button type="button" data-s="'+p.s+'" aria-pressed="false">'+
    '<i style="--c:'+p.c+'"></i><span>'+p.name+'</span><span class="n">'+fmtN(p.n)+'</span>'+
    '<span class="p">'+pctOf(p.n, TOT)+'%</span></button></li>').join('');

  // schools: share of each side among the investigators the model could place
  const schools = INSTS.map((x, i) => {
    const sc = sideCounts(instAgg[i].l), placed = sc[1]+sc[2]+sc[3];
    return {i, k:x.k, name: SHORT[x.k] || x.label, n: instAgg[i].n, placed, sc};
  }).filter(s => s.placed >= 20).sort((a, b) => b.n - a.n);
  const left = INSTS.length - schools.length;
  const placedParts = s => SIDES.filter(x => x.s).map(x => ({...x, n: s.sc[x.s]}));

  q('#v89SchoolsH').textContent = 'Each school, among the investigators the model could place. Center number: share on the wet side.';
  const grid = q('#v89Grid');
  // a banner on every tile once any school has a photograph, so rows stay even
  const unitPh = (typeof PHOTOS !== 'undefined' && PHOTOS.unit) || {};
  const anyPh = schools.some(s => unitPh[s.k]);
  const banner = s => !anyPh ? '' : '<span class="v89-ph" aria-hidden="true">'+
    (unitPh[s.k] ? '<img src="'+esc(unitPh[s.k])+'" alt="" loading="lazy" decoding="async" onerror="this.remove()">' : '')+
    '<span>'+esc(s.k)+'</span></span>';
  grid.innerHTML = schools.map((s, j) =>
    '<button type="button" class="v89-school" data-inst="'+s.i+'" style="--j:'+j+'"'+
    ' aria-label="'+esc(s.name)+': '+fmtN(s.n)+' investigators, '+
      placedParts(s).map(p => pctOf(p.n, s.placed)+'% '+p.name.toLowerCase()).join(', ')+'. Open its directory">'+
      banner(s)+
      '<span class="v89-mini"><svg viewBox="0 0 96 96" aria-hidden="true"></svg><b></b></span>'+
      '<span class="v89-school-t"><strong>'+esc(s.name)+'</strong>'+
      '<span>'+fmtN(s.n)+' investigators</span></span></button>').join('');
  // a tile opens the directory filtered to that school
  grid.addEventListener('click', e => {
    const b = e.target.closest('.v89-school');
    if(!b) return;
    openAtlas('directory', b);
    openDirectory({inst: +b.dataset.inst});
  });
  const minis = [...grid.querySelectorAll('.v89-school')];
  minis.forEach((el, j) => {
    const s = schools[j];
    ring(el.querySelector('svg'), 48, 36, 13, placedParts(s), s.placed, s.name);
  });
  const setMinis = side => minis.forEach((el, j) => {
    const s = schools[j];
    el.querySelector('b').textContent = pctOf(s.sc[side], s.placed)+'%';
  });
  setMinis(1);

  // the one sentence worth saying, read off the numbers
  const wetShare = s => s.sc[1]/s.placed, dryShare = s => s.sc[2]/s.placed;
  const wettest = schools.slice().sort((a, b) => wetShare(b) - wetShare(a))[0];
  const driest  = schools.slice().sort((a, b) => dryShare(b) - dryShare(a))[0];
  if(wettest && driest){
    q('#v89GlanceSub').innerHTML =
      'At <b>'+esc(wettest.name)+'</b>, '+pctOf(wettest.sc[1], wettest.placed)+'% of placed investigators work on the wet side. '+
      'At <b>'+esc(driest.name)+'</b>, '+pctOf(driest.sc[2], driest.placed)+'% are on the dry side. '+
      (matchMedia('(hover: none)').matches ? 'Tap a color to compare.' : 'Hover over a color to compare.');
  }
  q('#v89Foot').textContent = 'Settings are predicted from paper titles and profiles, so roughly one call in '+
    WD_ONE_IN+' is expected to be wrong.'+(left > 0 ? ' '+left+' smaller '+(left === 1 ? 'center has' : 'centers have')+
    ' fewer than 20 placed investigators and '+(left === 1 ? 'is' : 'are')+' left out of the small charts.' : '');

  q('#v89Table').innerHTML = '<table><thead><tr><th scope="col">School</th><th scope="col">Investigators</th>'+
    '<th scope="col">Placed</th><th scope="col">Wet side</th><th scope="col">Hybrid</th><th scope="col">Dry side</th></tr></thead><tbody>'+
    schools.map(s => '<tr><th scope="row">'+esc(s.name)+'</th><td>'+fmtN(s.n)+'</td><td>'+fmtN(s.placed)+'</td>'+
      '<td>'+pctOf(s.sc[1], s.placed)+'%</td><td>'+pctOf(s.sc[3], s.placed)+'%</td><td>'+pctOf(s.sc[2], s.placed)+'%</td></tr>').join('')+
    '<tr><th scope="row">All investigators</th><td>'+fmtN(TOT)+'</td><td>'+fmtN(TOT - all[0])+'</td>'+
      '<td>'+pctOf(all[1], TOT-all[0])+'%</td><td>'+pctOf(all[3], TOT-all[0])+'%</td><td>'+pctOf(all[2], TOT-all[0])+'%</td></tr>'+
    '</tbody></table>';

  // linked highlight: legend, big ring and the small rings answer to one side
  const sec = q('#lp-glance'), legendBtns = [...landing.querySelectorAll('#v89Legend button')];
  let pinned = null;
  const apply = s => {
    sec.toggleAttribute('data-hl', s != null);
    sec.querySelectorAll('.v89-sl').forEach(c => c.classList.toggle('on', s != null && +c.dataset.s === s));
    setCenter(s);
    setMinis(s ? s : 1);
  };
  legendBtns.forEach(b => {
    const s = +b.dataset.s;
    b.addEventListener('mouseenter', () => { if(pinned == null) apply(s); });
    b.addEventListener('mouseleave', () => { if(pinned == null) apply(null); });
    b.addEventListener('focus', () => { if(pinned == null) apply(s); });
    b.addEventListener('blur', () => { if(pinned == null) apply(null); });
    b.addEventListener('click', () => {
      pinned = pinned === s ? null : s;
      legendBtns.forEach(x => x.setAttribute('aria-pressed', String(+x.dataset.s === pinned)));
      apply(pinned);
    });
  });
  donut.querySelectorAll('.v89-sl').forEach(c => {
    const s = +c.dataset.s;
    c.addEventListener('mouseenter', () => { if(pinned == null) apply(s); });
    c.addEventListener('mouseleave', () => { if(pinned == null) apply(null); });
  });

  // draw the rings in once the section is on screen
  // tiles: one observer per tile, so each slides in as it scrolls into view
  if(REDUCE || !('IntersectionObserver' in window)){ minis.forEach(el => el.classList.add('v89-tin')); }
  else {
    const tio = new IntersectionObserver(es => {
      es.filter(e => e.isIntersecting).forEach((e, k) => {
        e.target.style.setProperty('--r', k);
        e.target.classList.add('v89-tin');
        tio.unobserve(e.target);
      });
    }, {threshold: .15, rootMargin: '0px 0px -6% 0px'});
    minis.forEach(el => tio.observe(el));
  }
  if(REDUCE || !('IntersectionObserver' in window)){ sec.classList.add('v89-in'); }
  else {
    const io = new IntersectionObserver(es => {
      if(es.some(e => e.isIntersecting)){ sec.classList.add('v89-in'); io.disconnect(); }
    }, {threshold: .2});
    io.observe(sec);
  }
})();

//@endregion j34-L13383
//@region j35-L13744
/* ---------- the landing's "bench or keyboard" section ----------
   Its rings draw and its school tiles slide in when each comes into view. A
   reader who jumps past (a link, the end key, a fast flick) never triggers
   those observers, and the tiles stayed invisible behind them; anything already
   on screen or scrolled past is shown on the next scroll instead. */
(function v89Sweep(){
  const sec = document.querySelector('#landing .v89-glance'); if(!sec) return;
  const sweep = () => {
    const vh = innerHeight;
    if(!sec.classList.contains('v89-in') && sec.getBoundingClientRect().top < vh*0.8) sec.classList.add('v89-in');
    sec.querySelectorAll('.v89-school:not(.v89-tin)').forEach(el=>{ if(el.getBoundingClientRect().top < vh) el.classList.add('v89-tin'); });
  };
  let q = 0;
  addEventListener('scroll', ()=>{ if(!q) q = requestAnimationFrame(()=>{ q = 0; sweep(); }); }, {passive:true});
  sweep();
})();

//@endregion j35-L13744
//@region j36-L13903
/* ---------- the hero's figures, kept to the live data ---------- */
(function heroFigures(){
  const host = $('#v94Split'); if(!host) return;
  const c = {0:0,1:0,2:0,3:0};
  PIS.forEach(p=>{ c[labSide(p.l||0)]++; });
  const T = PIS.length;
  host.querySelectorAll('.v94-bar').forEach(row=>{
    const n = c[+row.dataset.s] || 0;
    row.querySelector('.v94-bar-t b').style.width = Math.max(.6, 100*n/T).toFixed(1)+'%';
    row.querySelector('.v94-bar-n').innerHTML = '<b>'+fmtN(n)+'</b> '+Math.round(100*n/T)+'%';
  });
  const H = window.SURE_HIST;
  if(H && H.mentors){
    const set = (id, v) => { const e = document.getElementById(id); if(e) e.textContent = fmtN(v); };
    set('v94ProofM', H.mentors.length);
    set('v94ProofS', H.mentors.reduce((s,m)=>s+(m.n_students||0),0));
    set('v94ProofIn', Object.keys(H.pis||{}).length);
  }
})();

//@endregion j36-L13903
//@region j40-L14024
/* ================= v95: the atlas in three dimensions =================
   After ausdata.ai's sphere. A shell of fine dots marks the field. The nine
   schools and institutes glow on its surface, each joined to the center by a
   line of light; their departments sit inside, nearer the middle, and the
   investigators as a cloud around their departments, colored by setting.
   Co-authored papers and shared grants are threads between investigators.

   Plain canvas 2D with its own projection: no library, about 9,000 points,
   drawn at the screen's rate while it is on screen and still otherwise.
   Drag to turn it, scroll or pinch to zoom (in the Graph view), point at a
   school or department to name it, press a school to bring it forward, press
   an investigator to open their profile. */
function Atlas3D(cv, opt){
  opt = opt || {};
  const ctx = cv.getContext('2d');
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  const full = opt.mode === 'graph';
  const rnd = (s => () => (s = (s*16807) % 2147483647) / 2147483647)(1234567);
  const fib = (i, n) => { const y = 1 - 2*(i + .5)/n, r = Math.sqrt(1 - y*y), a = i*2.399963229728653; return [Math.cos(a)*r, y, Math.sin(a)*r]; };
  const norm = v => { const l = Math.hypot(v[0],v[1],v[2]) || 1; return [v[0]/l, v[1]/l, v[2]/l]; };
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  /* ---- the model ---- */
  const SHELL = full ? 2600 : 1700;
  const shell = Array.from({length: SHELL}, (_, i) => fib(i, SHELL));
  const schools = INSTS.map((x, i) => ({i, k: x.k, label: x.label, p: fib(i*3 + 1, INSTS.length*3), n: 0}));
  const depts = [], deptOf = new Map();
  DEPTS.forEach((d, di) => {
    const s = schools[d.i]; if(!s) return;
    const key = cleanUnit(d.n).toLowerCase() + '@' + d.i;
    if(deptOf.has(key)){ deptOf.set(di, deptOf.get(key)); return; }
    const j = [rnd()-.5, rnd()-.5, rnd()-.5];
    const dir = norm([s.p[0] + j[0]*.9, s.p[1] + j[1]*.9, s.p[2] + j[2]*.9]);
    const r = .48 + rnd()*.22;
    const node = {di, name: cleanUnit(d.n), s: d.i, p: [dir[0]*r, dir[1]*r, dir[2]*r], n: 0};
    depts.push(node); deptOf.set(key, node); deptOf.set(di, node);
  });
  const people = [];
  const pickEvery = 1;
  PIS.forEach((p, id) => {
    if(id % pickEvery) return;
    const d = deptOf.get((p.d||[])[0]); const s = schools[(p.i||[])[0]];
    if(!d && !s) return;
    if(d) d.n++; if(s) s.n++;
    const c = d ? d.p : [s.p[0]*.5, s.p[1]*.5, s.p[2]*.5];
    const sp = .07 + rnd()*.08;
    people.push({id, l: p.l||0, p: [c[0] + (rnd()-.5)*sp*2, c[1] + (rnd()-.5)*sp*2, c[2] + (rnd()-.5)*sp*2]});
  });
  const pAt = new Map(people.map(x => [x.id, x]));
  // threads: shared grants first (fewer, stronger), then papers, as many as the mode can carry
  const threads = [];
  const cap = full ? 2600 : 700;
  (D.grants||[]).forEach(([a,b]) => { if(threads.length < cap*.4 && pAt.has(a) && pAt.has(b)) threads.push([pAt.get(a), pAt.get(b), 1]); });
  for(const [a,b] of (D.pubs||[])){ if(threads.length >= cap) break; if(pAt.has(a) && pAt.has(b) && rnd() < (full ? .5 : .25)) threads.push([pAt.get(a), pAt.get(b), 0]); }

  /* ---- the view ---- */
  let W = 0, H = 0, yaw = .6, pitch = -.28, vy = 0, vp = 0, zoom = 1, drag = null, hover = null, focus = null, raf = 0, seen = true, t0 = performance.now();
  let auto = !full || true;
  let selP = null, selT = 0, fly = null, resumeAt = 0, lastT = 0;
  function size(){
    const r = cv.getBoundingClientRect(); W = Math.max(2, r.width); H = Math.max(2, r.height);
    cv.width = Math.round(W*DPR); cv.height = Math.round(H*DPR); wake();
  }
  function pal(){
    const dark = document.documentElement.getAttribute('data-theme') !== 'light';
    const inst = (css('--inst-colors') || '').split(',').map(s => s.trim()).filter(Boolean);
    return {dark, inst,
      shell: dark ? 'rgba(253,255,238,' : 'rgba(3,27,54,',
      line: dark ? 'rgba(212,167,44,' : 'rgba(0,121,168,',
      lab: {1: css('--wet') || '#e8553a', 4: css('--wet2') || '#c9866a', 3: css('--hyb') || '#b79cf0', 5: css('--dry2') || '#7ba5c2', 2: css('--dry') || '#6fa8d6', 0: dark ? 'rgba(253,255,238,.35)' : 'rgba(3,27,54,.35)'}};
  }
  let P = pal();
  function proj(v){
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x1 = v[0]*cy - v[2]*sy, z1 = v[0]*sy + v[2]*cy;
    const y2 = v[1]*cp - z1*sp, z2 = v[1]*sp + z1*cp;
    const R = Math.min(W, H) * (full ? .38 : .42) * zoom, f = 3.2, s = f/(f + z2);
    return [W/2 + x1*R*s, H/2 + y2*R*s, z2, s];
  }
  function draw(now){
    const c = ctx; c.setTransform(DPR,0,0,DPR,0,0); c.clearRect(0,0,W,H);
    const tt = (now - t0)/1000;
    // the shell
    for(let i = 0; i < shell.length; i++){
      const q = proj(shell[i]); const a = .12 + .38*(1 - (q[2]+1)/2);
      c.fillStyle = P.shell + a.toFixed(3) + ')'; const r = .55 + .6*q[3]; c.fillRect(q[0]-r/2, q[1]-r/2, r, r);
    }
    const core = proj([0,0,0]);
    // threads between investigators
    c.lineWidth = .6;
    for(const [a, b, g] of threads){
      if(focus != null && schools[focus] && !(PIS[a.id].i||[]).includes(focus) && !(PIS[b.id].i||[]).includes(focus)) continue;
      const qa = proj(a.p), qb = proj(b.p);
      c.strokeStyle = P.line + (g ? .22 : .09) + ')';
      c.beginPath(); c.moveTo(qa[0], qa[1]); c.lineTo(qb[0], qb[1]); c.stroke();
    }
    // investigators, colored by setting
    for(const x of people){
      const q = proj(x.p);
      const dim = focus != null && !(PIS[x.id].i||[]).includes(focus);
      c.globalAlpha = (dim ? .12 : .75) * (.45 + .55*(1 - (q[2]+1)/2)) * (selP && x !== selP && !(selP.dept && (PIS[x.id].d||[]).includes(selP.dept.di)) ? Math.max(.3, 1 - Math.min(1, (now - selT)/600)*.7) : 1);
      c.fillStyle = P.lab[x.l] || P.lab[0];
      const r = (full ? 1.3 : 1.15) * q[3] * (zoom > 1 ? Math.sqrt(zoom) : 1);
      c.fillRect(q[0]-r, q[1]-r, r*2, r*2);
    }
    c.globalAlpha = 1;
    if(!full){
      const hp = selP || (hover && hover.kind === 'p' ? hover.p : null);
      if(hp){
        const q = proj(hp.p), sel = !!selP, age = sel ? (now - selT)/1000 : 0, col = hp.col || P.lab[hp.l] || P.lab[0];
        c.save();
        if(sel){
          c.lineWidth = 1.1; c.strokeStyle = P.line + '.75)';
          for(const t of threads){
            if(t[0] !== hp && t[1] !== hp) continue;
            const qa = proj(t[0].p), qb = proj(t[1].p);
            c.beginPath(); c.moveTo(qa[0], qa[1]); c.lineTo(qb[0], qb[1]); c.stroke();
          }
        }
        c.fillStyle = col; c.globalAlpha = .18; c.beginPath(); c.arc(q[0], q[1], sel ? 17 : 10, 0, 6.2832); c.fill();
        c.globalAlpha = .38; c.beginPath(); c.arc(q[0], q[1], sel ? 9 : 6, 0, 6.2832); c.fill();
        c.globalAlpha = 1; c.fillStyle = '#fff'; c.beginPath(); c.arc(q[0], q[1], sel ? 3.4 : 2.6, 0, 6.2832); c.fill();
        if(sel && !REDUCE){
          c.lineWidth = 1.5;
          for(let k = 0; k < 3; k++){
            const ph = age*1.15 - k*.3; if(ph <= 0 || ph > 1) continue;
            c.globalAlpha = (1 - ph)*.75; c.strokeStyle = P.line + '1)';
            c.beginPath(); c.arc(q[0], q[1], 8 + ph*72, 0, 6.2832); c.stroke();
          }
        }
        c.restore();
      }
    }
    // rays from the center to each school, and a soft cone of light toward them
    schools.forEach((s, i) => {
      const q = proj(s.p), col = P.inst[i % P.inst.length] || '#fff';
      const g = c.createLinearGradient(core[0], core[1], q[0], q[1]);
      g.addColorStop(0, P.line + '.55)'); g.addColorStop(1, col);
      c.strokeStyle = g; c.globalAlpha = focus == null || focus === i ? .8 : .15; c.lineWidth = 1.1;
      c.beginPath(); c.moveTo(core[0], core[1]); c.lineTo(q[0], q[1]); c.stroke();
    });
    c.globalAlpha = 1;
    // departments
    for(const d of depts){
      const q = proj(d.p); const dim = focus != null && d.s !== focus;
      c.globalAlpha = dim ? .15 : .9;
      c.fillStyle = P.inst[d.s % P.inst.length] || '#fff';
      const r = (1.4 + Math.min(4, Math.sqrt(d.n)*.45)) * q[3];
      c.beginPath(); c.arc(q[0], q[1], r, 0, 6.2832); c.fill();
    }
    c.globalAlpha = 1;
    // the center
    const pulse = 1 + .08*Math.sin(tt*2);
    let g = c.createRadialGradient(core[0], core[1], 0, core[0], core[1], 26*pulse);
    g.addColorStop(0, P.line + '.9)'); g.addColorStop(.25, P.line + '.35)'); g.addColorStop(1, P.line + '0)');
    c.fillStyle = g; c.beginPath(); c.arc(core[0], core[1], 26*pulse, 0, 6.2832); c.fill();
    // schools: glowing nodes at the surface, nearest drawn last
    schools.map((s, i) => [proj(s.p), s, i]).sort((a, b) => b[0][2] - a[0][2]).forEach(([q, s, i]) => {
      const col = P.inst[i % P.inst.length] || '#fff', rr = (6 + Math.min(6, Math.sqrt(s.n)*.12)) * q[3];
      const on = hover && hover.kind === 's' && hover.i === i;
      g = c.createRadialGradient(q[0], q[1], 0, q[0], q[1], rr*3.2);
      g.addColorStop(0, col); g.addColorStop(.35, col + '55'); g.addColorStop(1, col + '00');
      c.globalAlpha = focus == null || focus === i ? 1 : .35;
      c.fillStyle = g; c.beginPath(); c.arc(q[0], q[1], rr*3.2, 0, 6.2832); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(q[0], q[1], rr*(on ? .55 : .4), 0, 6.2832); c.fill();
      if(full || on || focus === i){
        c.globalAlpha = (focus == null || focus === i) ? (q[2] < .3 ? 1 : .5) : .3;
        c.font = '500 12px "Atlas Text", sans-serif';
        c.fillStyle = P.dark ? 'rgba(253,255,238,.92)' : 'rgba(3,27,54,.9)';
        c.fillText(s.k, q[0] + rr + 6, q[1] + 4);
      }
      c.globalAlpha = 1;
    });
  }
  function frame(now){
    raf = 0;
    if(!seen || document.hidden) return;
    if(fly){
      const k = Math.min(1, (now - fly.t0)/fly.dur), e = 1 - Math.pow(1 - k, 3);
      yaw = fly.y0 + fly.dy*e; pitch = fly.p0 + (fly.p1 - fly.p0)*e; zoom = fly.z0 + (fly.z1 - fly.z0)*e; vy = 0; vp = 0;
      if(k >= 1){
        const cb = fly.cb; fly.cb = null;
        if(fly.back){ fly = null; selP = null; auto = true; } else { fly.dur = 1e9; fly.t0 = now; fly.y0 = yaw; fly.dy = 0; fly.p0 = pitch; fly.p1 = pitch; fly.z0 = zoom; fly.z1 = zoom; }
        if(cb) cb();
      }
    }
    const dtf = lastT ? Math.max(.5, Math.min(3, (now - lastT)/16.67)) : 1; lastT = now;
    if(!auto && !drag && !fly && !selP && !REDUCE && now > resumeAt) auto = true;
    if(!drag && !fly){ if(auto && !REDUCE) vy += (.0016*(hover && hover.kind === 'p' ? .3 : 1) - vy)*.02; yaw += vy*dtf; pitch += vp*dtf; vp *= .92; vy *= drag ? 1 : .985; pitch = Math.max(-1.2, Math.min(1.2, pitch)); }
    draw(now);
    if(!REDUCE || drag) raf = requestAnimationFrame(frame);
  }
  function wake(){ if(!raf) raf = requestAnimationFrame(frame); }
  // picking: the nearest school, department or investigator under the pointer
  function pick(x, y){
    let best = null, bd = 18*18;
    if(!full){ let pb = 6*6, ph = null; people.forEach(p => { const q = proj(p.p), dd = (q[0]-x)**2 + (q[1]-y)**2; if(dd < pb && q[2] < .35){ pb = dd; ph = {kind:'p', p, q}; } }); if(ph) return ph; }
    schools.forEach((s, i) => { const q = proj(s.p), d = (q[0]-x)**2 + (q[1]-y)**2; if(d < bd){ bd = d; best = {kind:'s', i, q}; } });
    if(best) return best;
    bd = 9*9;
    depts.forEach(d => { const q = proj(d.p), dd = (q[0]-x)**2 + (q[1]-y)**2; if(dd < bd){ bd = dd; best = {kind:'d', d, q}; } });
    if(best) return best;
    bd = (full ? 5 : 10)**2;   // people are pickable on the landing's sphere too
    people.forEach(p => { const q = proj(p.p), dd = (q[0]-x)**2 + (q[1]-y)**2; if(dd < bd){ bd = dd; best = {kind:'p', p, q}; } });
    return best;
  }
  const tip = opt.tip;
  function showTip(h){
    if(!tip) return;
    if(!h){ tip.classList.remove('on'); return; }
    let html = '';
    if(h.kind === 's') html = '<b>'+esc(schools[h.i].label)+'</b><span>'+fmtN(PIS.filter(p=>(p.i||[]).includes(h.i)).length)+' investigators'+(full ? ' · press to bring forward' : '')+'</span>';
    else if(h.kind === 'd') html = '<b>'+esc(h.d.name)+'</b><span>'+esc(INSTS[h.d.s].label)+'</span>';
    else { const p = PIS[h.p.id]; html = '<b>'+esc(p.n)+'</b><span>'+esc(p.l ? LAB[p.l].name : 'Unclassified')+' · click to open</span>'; }
    tip.innerHTML = html; tip.style.left = h.q[0] + 'px'; tip.style.top = h.q[1] + 'px'; tip.classList.add('on');
  }
  cv.addEventListener('pointerdown', e => { drag = {x: e.clientX, y: e.clientY, moved: 0}; cv.setPointerCapture(e.pointerId); auto = false; if(selP && !(fly && fly.back)){ fly = null; selP = null; zoom = 1; } });
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect();
    if(drag){
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      yaw += dx*.006; pitch += dy*.006; vy = dx*.0009; vp = dy*.0009; wake(); return;
    }
    hover = pick(e.clientX - r.left, e.clientY - r.top); cv.style.cursor = hover ? 'pointer' : 'grab'; showTip(hover); wake();
  });
  cv.addEventListener('pointerup', e => {
    const moved = drag ? drag.moved : 99; drag = null; resumeAt = performance.now() + 2200; wake();
    if(moved > 6) return;
    const r = cv.getBoundingClientRect(), h = pick(e.clientX - r.left, e.clientY - r.top);
    if(!h){ if(focus != null){ focus = null; wake(); opt.onFocus && opt.onFocus(null); } return; }
    if(opt.onPick && opt.onPick(h) === false) return;
    if(h.kind === 's'){ focus = focus === h.i ? null : h.i; opt.onFocus && opt.onFocus(focus); wake(); }
    else if(h.kind === 'p') openProfile(h.p.id);
    else if(h.kind === 'd' && full){ openDirectory && openDirectory({dept: h.d.di}); }
  });
  cv.addEventListener('pointerleave', () => { hover = null; showTip(null); });
  if(full) cv.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(.6, Math.min(3.2, zoom*Math.exp(-e.deltaY*.0012))); wake(); }, {passive:false});
  cv.addEventListener('keydown', e => {
    const k = e.key; if(!/Arrow|\+|-|=/.test(k)) return;
    if(k==='ArrowLeft') yaw -= .12; if(k==='ArrowRight') yaw += .12; if(k==='ArrowUp') pitch -= .1; if(k==='ArrowDown') pitch += .1;
    if(k==='+'||k==='=') zoom = Math.min(3.2, zoom*1.15); if(k==='-') zoom = Math.max(.6, zoom/1.15);
    auto = false; e.preventDefault(); wake();
  });
  cv.tabIndex = 0;
  if('IntersectionObserver' in window) new IntersectionObserver(es => { seen = es[0].isIntersecting; if(seen) wake(); }).observe(cv);
  addEventListener('resize', size);
  if(typeof paletteHooks !== 'undefined') paletteHooks.push(() => { P = pal(); wake(); });
  size();
  const angDiff = (a, b) => { let d = (b - a) % 6.2831853; if(d > 3.14159265) d -= 6.2831853; if(d < -3.14159265) d += 6.2831853; return d; };
  function flyTo(id, cb){
    const x = pAt.get(id); if(!x){ if(cb) cb(); return; }
    const v = x.p, r = Math.hypot(v[0], v[2]) || 1e-6;
    const y1 = Math.atan2(v[0], v[2]) + Math.PI, p1 = Math.max(-1.2, Math.min(1.2, Math.atan2(-v[1], r)));
    selP = x; selT = performance.now(); auto = false;
    fly = {t0: selT, dur: 780, y0: yaw, dy: angDiff(yaw, y1), p0: pitch, p1, z0: zoom, z1: 2.4, cb, back: false};
    wake();
  }
  function flyToDept(d, cb){
    if(!d || !d.p){ if(cb) cb(); return; }
    const v = d.p, r = Math.hypot(v[0], v[2]) || 1e-6;
    const y1 = Math.atan2(v[0], v[2]) + Math.PI, p1 = Math.max(-1.2, Math.min(1.2, Math.atan2(-v[1], r)));
    selP = {p: d.p, l: 0, dept: d, col: P.inst[d.s % P.inst.length]}; selT = performance.now(); auto = false;
    fly = {t0: selT, dur: 780, y0: yaw, dy: angDiff(yaw, y1), p0: pitch, p1, z0: zoom, z1: 2.1, cb, back: false};
    wake();
  }
  function reset(){
    if(!selP) return;
    fly = {t0: performance.now(), dur: 1000, y0: yaw, dy: 0, p0: pitch, p1: -.28, z0: zoom, z1: 1, cb: null, back: true};
    wake();
  }
  return {size, wake, flyTo, flyToDept, reset, focusSchool(i){ focus = i; wake(); }, stats: {shell: shell.length, people: people.length, depts: depts.length, threads: threads.length}};
}
window.Atlas3D = Atlas3D;

//@endregion j40-L14024
//@region j41-L14298

/* ================= v95 ================= */
(function v95(){
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const dark = () => document.documentElement.getAttribute('data-theme') !== 'light';
  const landing = document.getElementById('landing');

  /* ---------- the dot field (boonglobal.io) ----------
     A grid of dots whose size follows a slow flowing field. As the page
     scrolls through the first screens the field twists into a vortex around
     the middle, and the dots on its crest take the accent. 30 frames a second
     while on screen and the atlas is closed; one still frame with reduced motion. */
  (function field(){
    const cv = document.getElementById('v95Field'); if(!cv) return;
    const host = cv.parentElement, c = cv.getContext('2d'), DPR = Math.min(2, devicePixelRatio || 1);
    let W = 0, H = 0, raf = 0, last = 0, seen = true, prog = 0, t0 = performance.now();
    const STEP = 15;
    function size(){ W = innerWidth; H = innerHeight; cv.width = Math.round(W*DPR); cv.height = Math.round(H*DPR); cv.style.width = W+'px'; cv.style.height = H+'px'; draw(performance.now()); }
    let pts = null, ptsW = 0, ptsH = 0;
    function inkRgb(){
      const v = css('--ink3'); let m = /^#([0-9a-f]{6})$/i.exec(v);
      if(m){ const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
      m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
      if(m) return [parseInt(m[1]+m[1], 16), parseInt(m[2]+m[2], 16), parseInt(m[3]+m[3], 16)];
      m = /(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(v);
      return m ? [+m[1], +m[2], +m[3]] : [140, 156, 180];
    }
    function build(){
      // same scattered dots as the "what the atlas is made of" field below: grid-snapped spots, per-dot drift
      let s = 3; const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
      const G = 9, phone = W < 700, n = Math.min(4600, Math.round(W*H/267));
      pts = Array.from({length: n}, () => ({
        x: G/2 + Math.floor(rnd()*W/G)*G, y: G/2 + Math.floor(rnd()*H/G)*G,
        pa: rnd()*6.2832, pb: rnd()*6.2832, sa: .75 + rnd()*1.55, sb: 1.2 + rnd()*2.15,
        aa: (phone ? 4.8 : 6.2) + rnd()*(phone ? 4.8 : 7.2), ab: (phone ? 2.2 : 3.0) + rnd()*(phone ? 2.8 : 4.2)
      }));
      ptsW = W; ptsH = H;
    }
    function draw(now){
      if(!pts || ptsW !== W || ptsH !== H) build();
      const sec = now/1000, ink = inkRgb();
      c.setTransform(1,0,0,1,0,0); c.clearRect(0,0,cv.width,cv.height); c.setTransform(DPR,0,0,DPR,0,0);
      c.fillStyle = 'rgba('+ink[0]+','+ink[1]+','+ink[2]+',.35)';
      c.beginPath();
      for(let i = 0; i < pts.length; i++){
        const p = pts[i]; let x = p.x, y = p.y;
        if(!REDUCE){
          const sx = Math.sin(sec*p.sa + p.pa)*p.aa + Math.sin(sec*p.sb + p.pb)*.45*p.ab;
          const sy = Math.cos(sec*(p.sa*.92) + p.pb)*.82*p.aa + Math.sin(sec*(p.sb*1.08) + p.pa)*.55*p.ab;
          x += sx*1.38; y += sy*1.38;
        }
        if(y < 8 || y > H - 8) continue;   // no half dots at the seam
        c.moveTo(x + 2.27, y); c.arc(x, y, 2.27, 0, 6.2832);
      }
      c.fill();
    }
    function loop(now){
      raf = 0;
      if(!seen || (typeof wayOpen !== 'undefined' && wayOpen) || document.hidden) return;
      if(now - last >= 33){ last = now; draw(now); }
      raf = requestAnimationFrame(loop);
    }
    const wake = () => { if(!raf && !REDUCE) raf = requestAnimationFrame(loop); };
    addEventListener('scroll', () => {
      const r = host.getBoundingClientRect();
      prog = Math.max(0, Math.min(1, -r.top / Math.max(innerHeight*.6, r.height - innerHeight*.4)));   // the hero alone is about one screen
      if(REDUCE) draw(performance.now()); else wake();
    }, {passive:true});
    if('IntersectionObserver' in window) new IntersectionObserver(es => { seen = es[0].isIntersecting; if(seen) wake(); }).observe(host);
    addEventListener('resize', size);
    if(typeof paletteHooks !== 'undefined') paletteHooks.push(() => draw(performance.now()));
    size(); wake();
    // the atlas closing hands the frames back to the field
    const panel = document.getElementById('atlasPanel');
    if(panel) new MutationObserver(wake).observe(panel, {attributes:true, attributeFilter:['class']});
  })();

  /* ---------- the rotating phrase ---------- */
  (function rot(){
    const host = document.getElementById('v95Rot'); if(!host || REDUCE) return;
    const words = [...host.children]; let i = 0;
    setInterval(() => {
      if(document.hidden) return;
      words[i].classList.remove('on'); words[i].classList.add('out');
      const was = words[i]; setTimeout(() => was.classList.remove('out'), 700);
      i = (i + 1) % words.length; words[i].classList.add('on');
    }, 2600);
  })();

  /* ---------- a ring of dots behind the closing line ---------- */
  function ring(svg, n, rad, gap){
    if(!svg) return;
    let h = '';
    for(let k = 0; k < 3; k++){
      const R = rad - k*26, m = Math.round(n*(R/rad));
      for(let i = 0; i < m; i++){
        const a = i/m*Math.PI*2, wob = Math.sin(a*3 + k)*8;
        const x = 500 + Math.cos(a)*(R + wob), y = 500 + Math.sin(a)*(R + wob);
        const s = 3 + 5*Math.abs(Math.sin(a*2 + k*.7));
        if(gap && Math.sin(a) < -.2 && Math.abs(Math.cos(a)) < .75) continue;   // open at the top, as Boon's is
        h += '<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="'+(s/2).toFixed(2)+'" style="--d:'+(i/m).toFixed(3)+'"/>';
      }
    }
    svg.innerHTML = h;
  }
  ring(document.getElementById('v95Ring2'), 110, 440, false);
  if('IntersectionObserver' in window){
    const io = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } }), {threshold:.2});
    document.querySelectorAll('.v95-ring, .v95-card, .v95-panel, .v95-say-l, .v95-sphere').forEach(el => io.observe(el));
  } else document.querySelectorAll('.v95-ring, .v95-card, .v95-panel, .v95-say-l, .v95-sphere').forEach(el => el.classList.add('in'));
  // the cards' glow follows the pointer
  document.querySelectorAll('.v95-card').forEach(card => card.addEventListener('pointermove', e => {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', ((e.clientX - r.left)/r.width*100).toFixed(1)+'%');
    card.style.setProperty('--my', ((e.clientY - r.top)/r.height*100).toFixed(1)+'%');
  }));

  /* ---------- the photo strip ----------
     A native horizontal scroller, so trackpads, touch and the scrollbar keys all
     move it the way the browser normally scrolls. With a mouse it can also be
     dragged, and a flick keeps gliding and eases to a stop. The arrow buttons
     scroll by one card. Nothing here is tied to the page's vertical scroll. */
  (function strip(){
    const track = document.getElementById('v95Strip'); if(!track) return;
    const ph = (typeof PHOTOS !== 'undefined' && PHOTOS.unit) || {};
    const counts = INSTS.map((x, i) => PIS.filter(p => (p.i||[]).includes(i)).length);
    const bench = INSTS.map((x, i) => { let w = 0, pl = 0; PIS.forEach(p => { if((p.i||[]).includes(i) && p.l){ pl++; if(p.l===1||p.l===4) w++; } }); return pl ? Math.round(100*w/pl) : 0; });
    const items = INSTS.map((x, i) => ({x, i, n: counts[i]})).filter(o => ph[o.x.k]).sort((a, b) => b.n - a.n);
    track.innerHTML = '<div class="v95-strip-row">'+items.map(o =>
      '<figure class="v95-shot"><figcaption><span>'+esc(o.x.label)+'</span></figcaption>'+
      '<button type="button" class="v95-shot-img" data-inst="'+o.i+'" aria-label="'+esc(o.x.label)+': list its investigators">'+
      '<img src="'+ph[o.x.k]+'" alt="" decoding="async" draggable="false"></button>'+
      '<p>'+fmtN(o.n)+' investigators · '+bench[o.i]+'% of those placed work at the bench</p></figure>').join('')+'</div>';
    // endless: the cards are repeated three times and the scroll position wraps by one set, so the strip has no end
    const rowEl = track.querySelector('.v95-strip-row'), baseCards = [...rowEl.children];
    for(let k = 0; k < 2; k++) baseCards.forEach(f => { const c = f.cloneNode(true); c.setAttribute('aria-hidden', 'true'); c.querySelectorAll('button').forEach(b => { b.tabIndex = -1; }); rowEl.appendChild(c); });
    let endlessReady = false;
    function endlessW(){ const cs = rowEl.children; return baseCards.length && cs.length > baseCards.length ? cs[baseCards.length].offsetLeft - cs[0].offsetLeft : 0; }
    function endlessInit(){ if(endlessReady) return false; const W = endlessW(); if(W > 0){ endlessReady = true; track.scrollLeft = W; return true; } return false; }
    const cardW = () => { const c = track.querySelector('.v95-shot'); return c ? c.getBoundingClientRect().width : 300; };
    if(window.v113Marquee){ window.v113Marquee(track, rowEl, baseCards); return; }
    // the arrow buttons
    const head = track.parentElement.querySelector('.v95-strip-head');
    if(head && !head.querySelector('.v95-strip-nav')){
      head.insertAdjacentHTML('beforeend', '<div class="v95-strip-nav"><button type="button" data-dir="-1" aria-label="Previous school">←</button><button type="button" data-dir="1" aria-label="Next school">→</button></div>');
      head.querySelector('.v95-strip-nav').addEventListener('click', e => { const b = e.target.closest('[data-dir]'); if(!b) return;
        glide = 0; track.scrollBy({left: +b.dataset.dir*cardW(), behavior: REDUCE ? 'auto' : 'smooth'}); });
    }
    const navState = () => { const n = head && head.querySelector('.v95-strip-nav'); if(!n) return;
      n.children[0].disabled = track.scrollLeft < 4; n.children[1].disabled = track.scrollLeft > track.scrollWidth - track.clientWidth - 4; };
    track.addEventListener('scroll', navState, {passive: true}); navState();
    // mouse drag with momentum (touch and trackpads use the native scroll)
    let drag = null, glide = 0, v = 0;
    track.addEventListener('pointerdown', e => {
      if(e.pointerType !== 'mouse' || e.button !== 0) return;
      glide = 0; drag = {x: e.clientX, left: track.scrollLeft, moved: 0, t: performance.now(), lx: e.clientX};
      track.classList.add('dragging');
    });
    addEventListener('pointermove', e => {
      if(!drag) return;
      const dx = e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(dx));
      if(drag.moved > 4) track.setPointerCapture && !track.hasPointerCapture(e.pointerId) && track.setPointerCapture(e.pointerId);
      track.scrollLeft = drag.left - dx;
      const now = performance.now(), dt = Math.max(1, now - drag.t); v = (drag.lx - e.clientX)/dt; drag.t = now; drag.lx = e.clientX;
    });
    const end = e => {
      if(!drag) return; const moved = drag.moved; drag = null; track.classList.remove('dragging');
      if(moved > 4){
        track.dataset.justDragged = '1'; setTimeout(() => delete track.dataset.justDragged, 60);
        if(!REDUCE && Math.abs(v) > .05){ let last = performance.now(); glide = 1;
          const step = now => { if(!glide) return; const dt = now - last; last = now; track.scrollLeft += v*dt; v *= Math.pow(.94, dt/16);
            if(Math.abs(v) > .05) requestAnimationFrame(step); else { glide = 0; settle(); } };
          requestAnimationFrame(step); }
        else settle();
      }
    };
    // once a drag or a flick slows down, ease onto the nearest card so one always sits flush at the left
    function settle(){
      const cards = [...track.querySelectorAll('.v95-shot')], pad = parseFloat(getComputedStyle(track).paddingLeft) || 0;
      const best = cards.map(c => c.offsetLeft - pad).reduce((a, b) => Math.abs(b - track.scrollLeft) < Math.abs(a - track.scrollLeft) ? b : a, 0);
      track.scrollTo({left: Math.max(0, Math.min(best, track.scrollWidth - track.clientWidth)), behavior: REDUCE ? 'auto' : 'smooth'});
    }
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
    track.addEventListener('click', e => {
      if(track.dataset.justDragged){ e.preventDefault(); e.stopPropagation(); return; }
      const s = e.target.closest('.v95-shot-img'); if(!s) return;
      openAtlas('directory', s); openDirectory({inst: +s.dataset.inst});
    }, true);
    track.addEventListener('keydown', e => {
      if(e.key === 'ArrowRight' || e.key === 'ArrowLeft'){ e.preventDefault(); track.scrollBy({left: (e.key === 'ArrowRight' ? 1 : -1)*cardW(), behavior: REDUCE ? 'auto' : 'smooth'}); }
    });
    // a slow ambient drift so the strip scrolls on its own, starting at once; it yields to any touch, hover, key or drag,
    // then carries on. The cards repeat, so it never reaches an end.
    (function drift(){
      let pos = track.scrollLeft, set = pos, idle = performance.now() + 300, hover = false, on = false, last = 0, endAt = 0;
      const bump = ms => { idle = performance.now() + (ms || 3000); };
      let wrapT = 0;
      const keepMiddleSet = () => {
        const W = endlessW();
        if(!W) return;
        const x = track.scrollLeft;
        if(x >= 2*W || x < W){
          const nx = x >= 2*W ? x - W : x + W;
          pos = set = nx;
          track.scrollLeft = nx;
        }
      };
      track.addEventListener('scroll', () => { clearTimeout(wrapT); wrapT = setTimeout(() => { if(drag || glide) return; keepMiddleSet(); }, 160); }, {passive: true});
      window.addEventListener('resize', () => {
        const oldW = endlessW();
        if(!oldW) return;
        const offset = ((track.scrollLeft % oldW) + oldW) % oldW;
        endlessReady = false;
        setTimeout(() => {
          const W = endlessW();
          if(!W) return;
          pos = set = W + Math.min(offset, W - 1);
          track.scrollLeft = pos;
        }, 0);
      });
      endlessInit();
      if(REDUCE || (window.matchMedia && matchMedia('(pointer:coarse)').matches)) return;
      track.addEventListener('pointerenter', () => { hover = true; });
      track.addEventListener('pointerleave', () => { hover = false; bump(); });
      ['pointerdown', 'wheel', 'touchstart', 'keydown', 'focusin'].forEach(n => track.addEventListener(n, () => bump(4000), {passive: true}));
      if(head) head.addEventListener('click', () => bump(4000));
      track.addEventListener('scroll', () => { if(Math.abs(track.scrollLeft - set) > 2){ pos = track.scrollLeft; set = pos; bump(); } }, {passive: true});
      const tick = now => {
        if(!on) return;
        const dt = Math.min(64, now - last); last = now;
        const max = track.scrollWidth - track.clientWidth;
        if(endlessInit()){ pos = set = track.scrollLeft; }
        if(!document.hidden && !hover && !drag && !glide && now >= idle && max > 4){
          const W = endlessW();
          pos = Math.min(max, pos + dt*.032);
          if(W && pos >= 2*W) pos -= W;
          set = pos; track.scrollLeft = pos;
        }
        requestAnimationFrame(tick);
      };
      if('IntersectionObserver' in window) new IntersectionObserver(es => {
        const vis = es[0].isIntersecting;
        if(vis && !on){ on = true; pos = set = track.scrollLeft; last = performance.now(); requestAnimationFrame(tick); } else if(!vis) on = false;
      }).observe(track);
    })();
  })();

  /* ---------- the fourth panel's photograph ---------- */
  document.querySelectorAll('.v95-p-photo[data-photo]').forEach(f => {
    const src = PHOTOS.unit && PHOTOS.unit[f.dataset.photo];
    if(src) f.innerHTML = '<img src="'+src+'" alt="" loading="lazy" decoding="async">';
  });

  /* ---------- the sphere on the landing ---------- */
  (function sphere(){
    const cv = document.getElementById('v95Sphere'); if(!cv || !window.Atlas3D) return;
    let made = null;
    const make = () => { if(made) return; made = Atlas3D(cv, {mode:'landing', tip: document.getElementById('v95SphereTip'),
      onPick: h => {
        // the sphere stays on the landing: a dot opens that person, a department its directory
        if(h.kind === 'p'){
          const go = () => { openAtlas('directory', cv); setTimeout(() => openProfile(h.p.id), REDUCE ? 50 : 650); if(made && made.reset) setTimeout(() => made.reset(), REDUCE ? 0 : 1500); };
          if(REDUCE || !made || !made.flyTo) go(); else made.flyTo(h.p.id, go);
          return false;
        }
        if(h.kind === 'd'){
          const go = () => { openAtlas('directory', cv); openDirectory({dept: h.d.di}); if(made && made.reset) setTimeout(() => made.reset(), REDUCE ? 0 : 1500); };
          if(REDUCE || !made || !made.flyToDept) go(); else made.flyToDept(h.d, go);
          return false;
        }
      }}); };
    if('IntersectionObserver' in window) new IntersectionObserver((es, o) => { if(es[0].isIntersecting){ make(); o.disconnect(); } }, {rootMargin:'200px'}).observe(cv);
    else make();
  })();
})();

//@endregion j41-L14298
//@region j42-L14574
/* ================= v98 =================
   Everything the landing draws is read from the atlas's own records: one dot per
   investigator, a real search, a real profile, a real co-author path and a real
   mentoring record. Nothing moves unless the reader moves it. */
(function v98(){
  const $1 = s => document.querySelector(s);
  const col = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888';
  const LABN = {1:'Wet (bench)', 4:'Leans wet', 3:'Hybrid', 5:'Leans dry', 2:'Dry (computer)', 0:'Too little on record'};
  const labCol = l => col((LAB.find(x => x.k === l) || LAB[0]).v);
  const unitOf = p => (p.units && p.units[0]) ? cleanUnit(p.units[0].n) : (INSTS[(p.i||[])[0]] || {}).label || '';
  const placed = PIS.reduce((k, p) => k + (p.l ? 1 : 0), 0);
  const openPerson = (id, from) => { openAtlas('directory', from || null); setTimeout(() => openProfile(id), REDUCE ? 50 : 700); };

  /* ---------- the hero says the total once ---------- */
  const lede = $1('#landLede');
  if(lede) lede.textContent = fmtN(TOTAL)+' investigators across '+fmtN(INSTS.length)+' Emory schools and institutes, read from their public papers, grants and profiles. Free for Emory students.';
  const H = window.SURE_HIST;
  if(H && H.mentors){
    const set = (id, v) => { const e = document.getElementById(id); if(e) e.textContent = fmtN(v); };
    set('v94ProofM', H.mentors.length);
    set('v94ProofS', H.mentors.reduce((s, m) => s + (m.n_students||0), 0));
    set('v94ProofIn', Object.keys(H.pis||{}).length);
  }

  /* ---------- the dots take shape as you scroll ----------
     One set of dots, pinned to the screen while the section scrolls past. They
     gather into the atlas's mark (bench, hybrid, computer), then the word Emory, then
     a microscope, then a branching tree of connections. Each shape has a caption
     that says what it stands for, with figures read from the data. The dots move
     only when the page scrolls, apart from a slight drift once a shape has settled. */
  (function morph(){
    const sec = $1('#l8Morph'); if(!sec) return;
    const cv = $1('#l8MorphCv'), c = cv.getContext('2d');
    const caps = [...sec.querySelectorAll('.l8-cap')], S = caps.length;
    const dark = () => document.documentElement.getAttribute('data-theme') !== 'light';
    const hex = s => { s = String(s).trim(); if(s[0] === '#'){ if(s.length === 4) s = '#'+s[1]+s[1]+s[2]+s[2]+s[3]+s[3]; return [1,3,5].map(i => parseInt(s.slice(i, i+2), 16)); }
      const m = s.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : [128,128,128]; };
    let W = 0, H = 0, DPR = 1, G = 9, size = 0, cx = 0, cy = 0, phone = false;
    let shapes = [], scatter = [], N = 0, delay = null, nodes = null, raf = 0, seen = false, t0 = performance.now(), lastFrame = 0;
    let phaseA = null, phaseB = null, speedA = null, speedB = null, ampA = null, ampB = null;
    const rng = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    let net = null;
    const TREE_K = () => innerWidth < 760 ? 18 : 30, TREE_OUT = () => innerWidth < 760 ? 2 : 3;
    const EGO = () => {
      if(EGO.v !== undefined) return EGO.v;
      let best = null, bs = -1;
      pubAdj.forEach((nb, id) => {
        const p = PIS[id]; if(!p || !p.l || nb.length < 12) return;
        const top = nb.filter(([o]) => PIS[o]).sort((x, y) => y[1] - x[1]).slice(0, 32);
        const depts = new Set(top.map(([o]) => (PIS[o].d||[])[0])).size;
        const s = depts*3 + Math.min(40, nb.length)*.5 + top.reduce((s, [, w]) => s + Math.min(w, 6), 0)*.2;
        if(s > bs){ bs = s; best = {hub: id, ring: top.map(([o]) => o), partners: nb.length}; }
      });
      return EGO.v = best;
    };

    /* ---- the figures the captions quote ---- */
    (function captions(){
      let wet = 0, dry = 0; PIS.forEach(p => { const s = labSide(p.l||0); if(s === 1) wet++; else if(s === 2) dry++; });
      const ties = (D.pubs||[]).length + (D.grants||[]).length;
      const counts = INSTS.map((x, i) => ({x, n: PIS.filter(p => (p.i||[]).includes(i)).length})).sort((a, b) => b.n - a.n);
      const named = counts.slice(0, 4).map(o => o.x.label);
      const set = (id, h) => { const e = document.getElementById(id); if(e) e.innerHTML = h; };
      set('l8Cap1', esc(named.join(', '))+' and '+fmtN(counts.length - 4)+' more, searched together instead of one directory at a time.');
      set('l8Cap2', fmtN(wet)+' investigators read as bench work and '+fmtN(dry)+' as computer work, from their paper titles and grants. About 1 call in '+WD_ONE_IN+' is wrong, so every profile shows the titles behind it.');
      const E = EGO();
      set('l8Cap3', E ? esc(PIS[E.hub].n)+' ('+esc(unitOf(PIS[E.hub]))+') has written papers with '+fmtN(E.partners)+' Emory colleagues. The tree carries the closest '+fmtN(Math.min(TREE_K(), E.ring.length))+' and the people they write with; every line is a paper or grant two of them share. Across the atlas, '+fmtN(ties)+' pairs are linked this way.'
        : fmtN(ties)+' pairs of investigators share a paper or a grant.');
    })();

    /* ---- the four shapes, drawn on a scratch canvas in a 100 x 100 box ---- */
    function inBox(o){ o.setTransform(size/100, 0, 0, size/100, cx - size/2, cy - size/2); }
    const drawLogo = o => {
      inBox(o);
      o.strokeStyle = dark() ? 'rgba(253,255,238,.6)' : 'rgba(3,27,54,.6)'; o.lineWidth = 3; o.lineCap = 'round';
      o.beginPath(); o.moveTo(6, 50); o.lineTo(94, 50); o.stroke();
      [[20, labCol(1)], [50, labCol(3)], [80, labCol(2)]].forEach(([x, col]) => { o.fillStyle = col; o.beginPath(); o.arc(x, 50, 14, 0, 6.2832); o.fill(); });
    };
    /* Emory's crest (the shield with the crossed trumpet and torch), redrawn in dots:
       the shield in Emory blue, the trumpet, torch and border in gold */
    const crest = new Image(); crest.src = '';      // the crest artwork is not published here
    const drawCrest = o => {
      inBox(o);
      if(!crest.complete || !crest.naturalWidth) return;
      const h = 86, w = h*crest.naturalWidth/crest.naturalHeight;
      o.imageSmoothingQuality = 'high'; o.drawImage(crest, 50 - w/2, 7, w, h);
    };
    const crestColor = (r, g, b) => (r + g + b)/3 > 150
      ? (dark() ? [242,193,78] : [176,128,18])          // trumpet, torch and border
      : (dark() ? [74,124,214] : [12,35,64]);           // the shield
    const drawScope = o => {
      inBox(o);
      const main = dark() ? '#fdffee' : '#031b36', lens = labCol(2);
      o.fillStyle = main; o.strokeStyle = main; o.lineCap = 'round';
      o.beginPath(); o.roundRect ? o.roundRect(16, 86, 66, 9, 3) : o.rect(16, 86, 66, 9); o.fill();          // base
      o.lineWidth = 9; o.beginPath(); o.moveTo(66, 87); o.quadraticCurveTo(88, 60, 56, 40); o.stroke();      // arm
      o.fillRect(26, 63, 46, 5);                                                                             // stage
      o.save(); o.translate(42, 36); o.rotate(0.7);
      o.fillRect(-24, -6.5, 46, 13);                                                                         // body tube
      o.fillRect(-33, -5, 10, 10);                                                                           // eyepiece
      o.fillStyle = lens; o.fillRect(22, -4.5, 9, 9);                                                        // objective
      o.restore();
      o.fillStyle = lens; o.beginPath(); o.arc(49, 77, 4.5, 0, 6.2832); o.fill();                            // light
      o.fillStyle = main; o.beginPath(); o.arc(70, 55, 4.5, 0, 6.2832); o.fill();                            // focus knob
    };
    const drawTree = o => {
      inBox(o);
      const r = rng(7), minW = 1.05 * G * 100 / size;
      const pal = dark() ? [[242,193,78],[232,116,44],[199,54,43]] : [[201,150,28],[200,90,28],[165,42,34]];
      const colAt = d => { const t = 1 - d/8, a = t < .5 ? pal[0] : pal[1], b = t < .5 ? pal[1] : pal[2], k = t < .5 ? t*2 : (t - .5)*2;
        return 'rgb('+a.map((v, i) => Math.round(v + (b[i] - v)*k)).join(',')+')'; };
      const tips = [];
      (function branch(x, y, ang, len, w, d){
        const x2 = x + Math.cos(ang)*len, y2 = y + Math.sin(ang)*len;
        o.strokeStyle = colAt(d); o.lineWidth = Math.max(minW, w); o.lineCap = 'square';
        o.beginPath(); o.moveTo(x, y); o.lineTo(x2, y2); o.stroke();
        if(d <= 0){ tips.push([x2, y2]); o.fillStyle = colAt(0);
          for(let i = 0; i < 2; i++) o.fillRect(x2 + (r() - .5)*9, y2 + (r() - .5)*9, minW, minW); return; }
        const kids = d > 5 ? 2 : (r() < .78 ? 2 : 3);
        for(let i = 0; i < kids; i++){
          const spread = (i - (kids - 1)/2) * (d > 5 ? .5 : .58);
          branch(x2, y2, ang + spread + (r() - .5)*.35, len*(.7 + r()*.12), w*.66, d - 1);
        }
      })(50, 99, -Math.PI/2, 22, 7, 8);
      return tips;
    };

    /* ---- sampling: every grid point a shape covers becomes a target, in its color ---- */
    function sample(draw, recolor){
      const off = document.createElement('canvas'); off.width = W; off.height = H;
      const o = off.getContext('2d', {willReadFrequently: true});
      draw(o);
      const d = o.getImageData(0, 0, W, H).data, pts = [];
      for(let y = G/2; y < H; y += G) for(let x = G/2; x < W; x += G){
        const i = (Math.floor(y)*W + Math.floor(x))*4;
        if(d[i+3] <= 100) continue;
        if(!recolor){ pts.push([x, y, d[i], d[i+1], d[i+2]]); continue; }
        let br = 0;
        for(let yy = Math.max(0, Math.floor(y - G/2)); yy < Math.min(H, y + G/2); yy += 2)
          for(let xx = Math.max(0, Math.floor(x - G/2)); xx < Math.min(W, x + G/2); xx += 2){ const k = (yy*W + xx)*4; if(d[k+3] > 100) br = Math.max(br, (d[k] + d[k+1] + d[k+2])/3); }
        pts.push([x, y, ...recolor(br, br, br)]);
      }
      // ordered by angle around the shape's center, so each dot moves to the matching part of the next shape
      let mx = 0, my = 0; pts.forEach(p => { mx += p[0]; my += p[1]; }); mx /= pts.length || 1; my /= pts.length || 1;
      pts.sort((a, b) => Math.atan2(a[1] - my, a[0] - mx) - Math.atan2(b[1] - my, b[0] - mx));
      return pts;
    }
    function build(){
      const r = sec.querySelector('.l8-morph-stage').getBoundingClientRect();
      W = Math.max(2, Math.round(r.width)); H = Math.max(2, Math.round(r.height));
      DPR = Math.min(2, devicePixelRatio || 1); phone = W < 760;
      G = phone ? 6 : 8;
      size = phone ? Math.min(W*.74, H*.46) : Math.min(W*.48, H*.74);
      cx = phone ? W/2 : W*.66; cy = phone ? H*.66 : H*.52;
      cv.width = Math.round(W*DPR); cv.height = Math.round(H*DPR);
      let tips = [];
      const box = [size, cx, cy];
      const shared = [sample(drawLogo), sample(drawCrest, crestColor), sample(drawScope)];
      size = phone ? Math.min(W*.98, H*.6) : Math.min(W*.62, H*.9);
      cx = phone ? W/2 : W*.69; cy = phone ? H*.67 : H*.51;
      shapes = [...shared, sample(o => { tips = drawTree(o); })];
      N = Math.min(4600, Math.max(...shapes.map(s => s.length)));
      const r2 = rng(3); delay = new Float32Array(N).map(() => r2());
      phaseA = new Float32Array(N); phaseB = new Float32Array(N);
      speedA = new Float32Array(N); speedB = new Float32Array(N);
      ampA = new Float32Array(N); ampB = new Float32Array(N);
      for(let i = 0; i < N; i++){
        phaseA[i] = r2()*6.2832; phaseB[i] = r2()*6.2832;
        speedA[i] = (.75 + r2()*1.55)*.5; speedB[i] = (1.2 + r2()*2.15)*.5;      // v115: half the speed
        ampA[i] = ((phone ? 4.8 : 6.2) + r2()*(phone ? 4.8 : 7.2))*.55;           // and about half the reach
        ampB[i] = ((phone ? 2.2 : 3.0) + r2()*(phone ? 2.8 : 4.2))*.55;
      }
      const ink = hex(getComputedStyle(document.documentElement).getPropertyValue('--ink3'));
      scatter = Array.from({length: N}, () => [G/2 + Math.floor(r2()*W/G)*G, G/2 + Math.floor(r2()*H/G)*G, ...ink]);
      // the tree carries a real piece of the map: one investigator at the fork, the colleagues they
      // write with most out on the branch tips, and each of those colleagues' own co-authors beside them
      const toScr = ([x, y]) => [cx - size/2 + x*size/100, cy - size/2 + y*size/100];
      const K = TREE_K(), E = EGO();
      if(E && tips.length){
        const order = tips.slice().sort((p, q) => Math.atan2(p[1] - 99, p[0] - 50) - Math.atan2(q[1] - 99, q[0] - 50));
        const near = (pt, n) => order.slice().sort((p, q) => Math.hypot(p[0]-pt[0], p[1]-pt[1]) - Math.hypot(q[0]-pt[0], q[1]-pt[1])).slice(1, n + 1);
        const ring = E.ring.slice(0, K), spot = new Map([[E.hub, toScr([50, 77])]]);
        ring.forEach((id, i) => spot.set(id, toScr(order[Math.round((i + .5)*order.length/ring.length - .5)])));
        const outer = [];
        ring.forEach(id => {
          const home = [...spot.get(id)], tipU = [(home[0] - cx + size/2)*100/size, (home[1] - cy + size/2)*100/size];
          const theirs = (pubAdj.get(id) || []).filter(([o]) => !spot.has(o) && PIS[o]).sort((x, y) => y[1] - x[1]).slice(0, TREE_OUT());
          near(tipU, theirs.length).forEach((pt, k) => { const o = theirs[k][0]; if(!spot.has(o)){ spot.set(o, toScr(pt)); outer.push([o, id]); } });
        });
        const ids = [...spot.keys()], edges = [];
        for(let i = 0; i < ids.length; i++) for(let k = i + 1; k < ids.length; k++){
          const key = pkey(ids[i], ids[k]), np = (pubPair.get(key) || []).length, ng = (grantPair.get(key) || []).length;
          if(np || ng) edges.push([ids[i], ids[k], np + ng, ng && !np]);
        }
        nodes = {spot, edges, hub: E.hub, ring, outer, label: new Set([E.hub, ...ring.slice(0, phone ? 3 : 7)])};
        net = E;
      } else nodes = null;
      [size, cx, cy] = box;
      draw();
    }

    /* ---- where the page is: which shape, and how far into forming it ---- */
    function where(){
      const r = sec.getBoundingClientRect(), span = Math.max(1, sec.offsetHeight - innerHeight);
      const q = Math.max(0, Math.min(S - 1e-4, -r.top/span*S));
      const k = Math.floor(q), raw = Math.min(1, (q - k)/.5);
      return {k, t: raw};
    }
    const ease = x => x < .5 ? 4*x*x*x : 1 - Math.pow(-2*x + 2, 3)/2;
    function draw(stamp){
      if(!N) return;
      const {k, t} = where(), now = ((stamp || performance.now()) - t0)/1000;
      const from = k === 0 ? scatter : shapes[k-1], to = shapes[k];
      c.setTransform(DPR, 0, 0, DPR, 0, 0); c.clearRect(0, 0, W, H);
      const nf = from.length, nt = to.length, rad = G*.36;
      for(let i = 0; i < N; i++){
        const a = from === scatter ? from[i] : from[Math.floor(i*nf/N)], b = to[Math.floor(i*nt/N)];
        const raw = Math.max(0, Math.min(1, t*1.35 - delay[i]*.35));
        const ti = ease(raw);
        let x = a[0] + (b[0] - a[0])*ti, y = a[1] + (b[1] - a[1])*ti;
        if(!REDUCE){
          if(raw >= 1){
            /* settled: the dot sits exactly on its spot, so a finished shape holds perfectly still */
          }else{
            const sx = Math.sin(now*speedA[i] + phaseA[i])*ampA[i] + Math.sin(now*speedB[i] + phaseB[i])*.45*ampB[i];
            const sy = Math.cos(now*(speedA[i]*.92) + phaseB[i])*.82*ampA[i] + Math.sin(now*(speedB[i]*1.08) + phaseA[i])*.55*ampB[i];
            const wander = from === scatter ? (1 - ti) : 0;
            const gather = 1 - ti;
            const spring = gather*Math.sin((raw*4.6 + delay[i])*6.2832)*(phone ? 2.1 : 3.0);
            x += sx*wander + sx*.38*gather + spring;
            y += sy*wander + sy*.38*gather - spring*.55;
          }
        }
        const twinkle = REDUCE ? 0 : Math.sin(now*1.8 + phaseA[i])*.025*(from === scatter ? (1 - ti) : 0);
        const al = from === scatter ? Math.max(.24, Math.min(1, .35 + twinkle + .65*ti)) : 1;
        c.fillStyle = 'rgba('+Math.round(a[2] + (b[2] - a[2])*ti)+','+Math.round(a[3] + (b[3] - a[3])*ti)+','+Math.round(a[4] + (b[4] - a[4])*ti)+','+al.toFixed(3)+')';
        if(k === 3 && ti > .6) c.fillRect(x - rad, y - rad, rad*2, rad*2);
        else { c.beginPath(); c.arc(x, y, rad*(from === scatter ? .7 + .3*ti : 1), 0, 6.2832); c.fill(); }
      }
      // the real web on the tree, once the tree has formed: every line is a paper or grant two people share
      if(k === 3 && nodes){
        const al = Math.max(0, (t - .6)/.4); if(al > 0){
          const ink = dark() ? '253,255,238' : '3,27,54', P = id => nodes.spot.get(id);
          c.save(); c.globalAlpha = al;
          nodes.edges.forEach(([x, y, w, grantOnly]) => { const a = P(x), b = P(y);
            c.setLineDash(grantOnly ? [2, 4] : [5, 4]); c.lineWidth = Math.min(2.2, .6 + Math.log2(1 + w)*.35);
            const outerEdge = !nodes.ring.includes(x) && x !== nodes.hub || !nodes.ring.includes(y) && y !== nodes.hub;
            c.strokeStyle = 'rgba('+ink+','+(x === nodes.hub || y === nodes.hub ? .75 : outerEdge ? .28 : .45)+')';
            c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); });
          c.setLineDash([]);
          nodes.spot.forEach((p, id) => {
            const s = id === nodes.hub ? (phone ? 14 : 20) : nodes.ring.includes(id) ? (phone ? 8 : 11) : (phone ? 5 : 6);
            c.fillStyle = 'rgb('+ink+')'; c.fillRect(p[0] - s/2 - 1.5, p[1] - s/2 - 1.5, s + 3, s + 3);
            c.fillStyle = PIS[id].l ? labCol(PIS[id].l) : 'rgb('+ink+')'; c.fillRect(p[0] - s/2, p[1] - s/2, s, s);
          });
          c.font = (phone ? 12.5 : 15)+'px "Atlas Text", sans-serif'; c.textBaseline = 'middle';
          nodes.label.forEach(id => { const p = P(id), name = PIS[id].n, s = id === nodes.hub ? 20 : 11, tw = c.measureText(name).width, fs = phone ? 12.5 : 15;
            let left = p[0] < cx; if(left && p[0] - s - tw < 6) left = false; if(!left && p[0] + s + tw > W - 6) left = true;
            const lx = p[0] + (left ? -s - tw - 4 : s);
            c.fillStyle = dark() ? 'rgba(3,27,54,.88)' : 'rgba(251,252,244,.92)'; c.fillRect(lx - 3, p[1] - fs*.75, tw + 10, fs*1.5);
            c.fillStyle = 'rgb('+ink+')'; c.textAlign = 'left'; c.fillText(name, lx + 2, p[1]); });
          c.restore();
        }
      }
      caps.forEach((e, i) => e.classList.toggle('on', i === k && t > .72));
    }
    function loop(now){
      raf = 0; if(!seen || document.hidden || (typeof wayOpen !== 'undefined' && wayOpen)) return;
      /* once every dot has landed on the current shape, draw it one last time and stop until the page scrolls again */
      const settled = where().t >= 1;
      if(settled || now - lastFrame >= 22){ lastFrame = now; draw(now); }
      if(!REDUCE && !settled) raf = requestAnimationFrame(loop);
    }
    const wake = () => { if(!raf) raf = requestAnimationFrame(loop); };
    addEventListener('scroll', () => { if(seen){ if(REDUCE) draw(performance.now()); else wake(); } }, {passive: true});
    let rs = 0; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(build, 150); });
    /* one fixed canvas sits behind the whole top of the landing, so the opening screen and the shapes share the same dots (no seam) */
    let inView = true;
    /* the canvas lives directly under #landing (not inside the sticky stage, which would stack it above the hero's search box) */
    const landEl = document.getElementById('landing');
    if(landEl && cv.parentNode !== landEl) landEl.insertBefore(cv, landEl.firstChild);
    const track = () => {
      const r = sec.getBoundingClientRect(), on = inView && r.bottom > 0;
      cv.style.visibility = on ? 'visible' : 'hidden';
      cv.style.transform = 'translateY(' + Math.min(0, r.bottom - innerHeight) + 'px)';
      if(on && !seen){ seen = true; wake(); } else if(!on) seen = false;
    };
    addEventListener('scroll', track, {passive: true}); addEventListener('resize', track);
    if('IntersectionObserver' in window) new IntersectionObserver(es => { inView = es[0].isIntersecting; track(); }).observe(document.getElementById('landing') || sec);
    else track();
    if(typeof paletteHooks !== 'undefined') paletteHooks.push(() => build());
    const go = () => { build(); wake(); };
    crest.addEventListener('load', () => { if(N) go(); });
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(go, go);
    window.v98Morph = {build, where, shapes: () => shapes.map(s => s.length), N: () => N};
  })();

  /* ---------- what it looks like inside: real records ---------- */
  const dot = l => '<i class="l8-ex-dot" style="background:'+(l ? labCol(l) : 'transparent')+(l ? '' : ';border:1.5px solid '+labCol(0))+'"></i>';
  const personRow = (id, meta) => { const p = PIS[id];
    return '<button type="button" class="l8-ex-row" data-pid="'+id+'">'+dot(p.l||0)+'<span class="l8-ex-name">'+esc(p.n)+'</span>'+
      '<span class="l8-ex-set">'+esc(LABN[p.l||0])+(p.cf != null ? ' · '+p.cf+'%' : '')+'</span>'+
      '<span class="l8-ex-meta">'+meta+'</span></button>'; };
  document.addEventListener('click', e => { const r = e.target.closest && e.target.closest('#landing [data-pid]'); if(r) openPerson(+r.dataset.pid, r); });

  function exFind(){
    const host = $1('#l8ExFind'); if(!host) return;
    const ask = 'hands-on bench work in vaccine immunology';
    buildIndex();
    const it = readIntent(ask), q = parseQuery(it.text), side = it.side ? INTENT_SIDES[it.side] : null;
    const all = searchAll(q, null), concepts = all._concepts;
    const res = all.filter(r => !side || side.has(PIS[r.id].l));
    if(!res.length){ host.closest('.l8-way').hidden = true; return; }
    const mx = res[0].sc, strong = res.filter(r => r.sc >= 0.42*mx).length;
    const words = r => surfaceWords(r, concepts).slice(0, 3).join(', ');
    host.innerHTML = '<p class="l8-ex-q">Searching <q>'+esc(ask)+'</q> keeps only bench and hybrid labs: <b>'+fmtN(strong)+'</b> strong matches. The first three:</p>'+
      res.slice(0, 3).map(r => personRow(r.id, esc(unitOf(PIS[r.id]))+' · matched on '+esc(words(r)))).join('');
    host.querySelectorAll('.l8-ex-row').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); $('#fTopics').value = ask; openAtlas('find', b); setTimeout(() => { try{ runFind(); }catch(e){} }, REDUCE ? 30 : 700); }, true));
  }
  function exProfile(){
    const host = $1('#l8ExProfile'); if(!host) return;
    let best = -1, bs = -1;
    PIS.forEach((p, i) => { const ev = p.ev || {};
      if(p.l !== 1 || p.cf == null || !ev.most_wet || !(p.d||[]).length) return;
      const s = (p.cf >= 85 ? 1000 : 0) + Math.min(30, ev.n_titles||0) + (sureHist(p) ? 50 : 0);
      if(s > bs){ bs = s; best = i; } });
    if(best < 0){ host.closest('.l8-way').hidden = true; return; }
    const p = PIS[best], ev = p.ev;
    host.innerHTML = personRow(best, esc(unitOf(p))+' · read from '+fmtN(ev.n_titles||0)+' paper titles'+(sureHist(p) ? ' · has mentored undergraduates' : ''))+
      '<p class="l8-ex-title">Its most bench-like title: &ldquo;'+esc(ev.most_wet[0])+'&rdquo;</p>';
  }
  function exPath(){
    const host = $1('#l8ExPath'); if(!host) return;
    const side = l => (l===1||l===4) ? 'w' : (l===2||l===5) ? 'd' : '';
    let best = null, bs = -1;
    pubAdj.forEach((nb, b) => {
      if(!PIS[b] || nb.length < 2) return;
      const wet = nb.filter(([a]) => side(PIS[a].l) === 'w'), dry = nb.filter(([a]) => side(PIS[a].l) === 'd');
      wet.forEach(([a, wa]) => dry.forEach(([cc, wc]) => {
        if(a === cc || (PIS[a].d||[])[0] === (PIS[cc].d||[])[0]) return;
        const s = Math.min(wa, wc)*10 + wa + wc + (sureHist(PIS[b]) ? 3 : 0);
        if(s > bs){ bs = s; best = [a, b, cc]; }
      }));
    });
    if(!best){ host.closest('.l8-way').hidden = true; return; }
    const [a, b, cc] = best;
    const link = (x, y) => { const ps = pubPair.get(pkey(x, y)) || [];
      return '<li class="link">'+fmtN(ps.length)+' paper'+(ps.length === 1 ? '' : 's')+' together, such as <i>&ldquo;'+esc(PNAMES[ps[0]] || '')+'&rdquo;</i></li>'; };
    const node = id => { const p = PIS[id];
      return '<li style="--c:'+(p.l ? labCol(p.l) : 'var(--ink3)')+'"><button type="button" class="l8-link" data-pid="'+id+'">'+esc(p.n)+'</button>'+
        '<div class="l8-ex-meta">'+esc(unitOf(p))+' · '+esc(LABN[p.l||0])+'</div></li>'; };
    host.innerHTML = '<ul class="l8-ex-path">'+node(a)+link(a, b)+node(b)+link(b, cc)+node(cc)+'</ul>'+
      '<p class="l8-ex-more">A bench lab and a computer lab, two steps apart.</p>';
  }
  function exMentor(){
    const host = $1('#l8ExMentor'); if(!host || !H || !H.pis) return;
    let best = null, bs = -1;
    Object.keys(H.pis).forEach(k => { const h = H.pis[k], p = PIS[+k]; if(!p) return;
      const s = (h.y||[]).length*10 + (h.n||0); if(s > bs){ bs = s; best = +k; } });
    if(best == null){ host.closest('.l8-way').hidden = true; return; }
    const h = H.pis[best], ys = h.y || [], recs = h.records || [];
    const progs = [...new Set(recs.map(r => r.program).filter(Boolean))];
    const last = recs.slice().sort((x, y) => y.y - x.y)[0];
    host.innerHTML = personRow(best, esc(unitOf(PIS[best])))+
      '<p class="l8-ex-more">'+fmtN(h.n||recs.length)+' undergraduate projects in '+fmtN(ys.length)+' different years, '+ys[0]+' to '+ys[ys.length-1]+
      (progs.length ? ', through '+progs.map(esc).join(' and ') : '')+'.</p>'+
      (last ? '<p class="l8-ex-title">'+last.y+': &ldquo;'+esc(String(last.title||'').toLowerCase().replace(/^./, m => m.toUpperCase()))+'&rdquo;</p>' : '');
  }
  const ways = $1('#lp-views');
  let made = false;
  const make = () => { if(made) return; made = true; [exProfile, exPath, exMentor, exFind].forEach(f => { try{ f(); }catch(e){ console.error(e); } }); };
  if(ways && 'IntersectionObserver' in window) new IntersectionObserver((es, o) => { if(es[0].isIntersecting){ o.disconnect(); setTimeout(make, 30); } }, {rootMargin:'600px'}).observe(ways);
  else make();
  window.v98MakeExamples = make;

  /* ---------- "Matched on" names whole words the record actually contains ---------- */
  function surfaceWords(r, cs){
    const p = PIS[r.id], s = p._s || '', out = [];
    (cs || []).forEach((cpt, ci) => {
      if(ci >= 32 || !(r.bits & (1 << ci))) return;
      const stemW = String(cpt.base || cpt.word).replace(/[^a-z0-9]/g, '');
      const m = stemW.length >= 3 ? new RegExp('\\b('+stemW+'[a-z]*)', 'i').exec(s) : null;
      out.push(m && m[1].length >= cpt.word.length - 1 ? m[1].toLowerCase() : cpt.word);
    });
    return out;
  }
  window.v98SurfaceWords = surfaceWords;
  if(typeof whyTags === 'function'){
    const _why = whyTags;
    whyTags = function(r){
      let h = _why(r);
      const cs = (findState.res && findState.res._concepts) || [];
      if(!h || !cs.length) return h;
      const words = surfaceWords(r, cs); let n = 0;
      return h.replace(/(<span class="why-tag[^"]*">)([^<&]*)(<\/span>)/g, (m, a, w, b) => (n < words.length && !/^&/.test(w)) ? a + esc(words[n++]) + b : m);
    };
  }

  /* ---------- "Know this lab?" on records too thin to place ---------- */
  const TIPS = 'emory-atlas-lab-tips';
  const readTips = () => { try{ return JSON.parse(localStorage.getItem(TIPS) || '{}'); }catch(e){ return {}; } };
  const ANSWERS = {bench:'Mostly at the bench', both:'Both bench and computer', computer:'Mostly at a computer', clinic:'With patients, in a clinic'};
  function tellHTML(p){
    const mine = readTips()[p.id];
    return '<div class="l8-tell" data-tell-for="'+p.id+'"><b>Know this lab?</b>'+
      '<p>There is too little on record to say whether the work is at the bench or at a computer. If you have worked or interviewed here, say which.</p>'+
      '<div class="l8-tell-btns">'+Object.keys(ANSWERS).map(k => '<button type="button" data-tell="'+k+'" aria-pressed="'+(mine && mine.v === k)+'">'+ANSWERS[k]+'</button>').join('')+'</div>'+
      '<p class="l8-tell-msg" role="status">'+(mine ? 'You said: '+esc(ANSWERS[mine.v] || '')+'.' : '')+'</p>'+
      (p.e ? '<p>Not sure? Ask the lab directly: <a href="mailto:'+esc(p.e)+'">'+esc(p.e)+'</a></p>' : '')+'</div>';
  }
  if(typeof openProfile === 'function'){
    const _open = openProfile;
    openProfile = function(id){
      _open(id);
      const p = PIS[id], sheet = $1('#sheet');
      if(!p || p.l || !sheet || sheet.querySelector('.l8-tell')) return;
      const card = sheet.querySelector('.wdcard, .wd-card, .labtag');
      const html = tellHTML(p);
      if(card) card.insertAdjacentHTML('afterend', html);
      else { const h2 = sheet.querySelector('h2'); if(h2) h2.insertAdjacentHTML('afterend', html); }
    };
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-tell]'); if(!b) return;
    const box = b.closest('[data-tell-for]'), id = +box.dataset.tellFor, p = PIS[id], v = b.dataset.tell;
    const tips = readTips(); tips[id] = {v, at: new Date().toISOString()};
    try{ localStorage.setItem(TIPS, JSON.stringify(tips)); }catch(err){}
    box.querySelectorAll('[data-tell]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    const msg = box.querySelector('.l8-tell-msg');
    if(SITE.contactEmail){
      location.href = 'mailto:'+SITE.contactEmail+'?subject='+encodeURIComponent('Lab Atlas: '+p.n)+
        '&body='+encodeURIComponent('Record '+id+', '+p.n+' ('+unitOf(p)+'): '+ANSWERS[v]+'.\n\nAnything else about the lab:\n');
      msg.textContent = 'Thank you for your response, your email app opened with the answer filled in. Send it and we will update the record.';
    } else msg.textContent = 'Thank you. Saved in this browser: '+ANSWERS[v]+'.';
    try{ track('lab_tip', {v}); }catch(err){}
  });
  if(typeof rowHTML === 'function'){
    const _row = rowHTML;
    rowHTML = function(p, right, why){
      const h = _row(p, right, why);
      if(p.l || why) return h;
      return h.replace(/<\/div>$/, '<div class="why-row l8-tellrow">Too little on record to place. <b>Know this lab?</b> Open it to say.</div></div>');
    };
  }
})();

//@endregion j42-L14574
//@region j43-L20164
/* ================= v113 ================= */
(function v113(){
  const REDUCE = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---- the Directory: one bar on top with search, department, degree and sort ---- */
  (function dirBar(){
    const host = document.getElementById('v-directory'), tb = document.getElementById('dR25Toolbar');
    if(!host || !tb) return;
    const sum = document.getElementById('dR25Summary');
    [document.getElementById('dQWrap'), document.getElementById('dUnitWrap'), host.querySelector('.ddeg'), document.getElementById('dSortWrap')]
      .forEach(el => { if(el) tb.insertBefore(el, sum); });
    const aside = document.getElementById('dR25Filters'); if(aside) aside.hidden = true;
    host.classList.add('v113-dir');
    const lede = document.getElementById('dirLede');
    if(lede) lede.textContent = 'Look someone up by name, or narrow the list by department and degree. To search by research topic, use Find a lab.';
  })();

  /* ---- no clinical view: switch it off for good ---- */
  ['fPhys', 'dPhys'].forEach(id => { const c = document.getElementById(id); if(c && c.checked){ c.checked = false; c.dispatchEvent(new Event('change', {bubbles: true})); } });

  /* ---- profiles: anyone with a confirmed clinical record keeps the clinician box ---- */
  if(typeof openProfile === 'function' && typeof physEntry === 'function' && typeof v103R12ClinicalCard === 'function'){
    const base = openProfile;
    openProfile = function(id){
      const r = base.apply(this, arguments);
      try{
        const p = PIS[id], e = physEntry(id), sheet = document.getElementById('sheet');
        if(p && e && e.c === 'P' && sheet && !sheet.querySelector('.clinical-card')){
          const at = sheet.querySelector('.labtag, .wdcard') || sheet.querySelector('.degs') || sheet.querySelector('h2');
          if(at) at.insertAdjacentHTML(at.matches('.labtag, .wdcard') ? 'beforebegin' : 'afterend', v103R12ClinicalCard(p, e));
        }
      }catch(err){}
      return r;
    };
  }

  /* ---- the landing's backdrop: a slow field of points, linked when near, drifting with the scroll ---- */
  (function backdrop(){
    const land = document.getElementById('landing'); if(!land) return;
    const cv = document.createElement('canvas'); cv.id = 'v113Amb'; cv.setAttribute('aria-hidden', 'true');
    land.insertBefore(cv, land.firstChild);
    const c = cv.getContext('2d');
    let W = 0, H = 0, dpr = 1, pts = [], raf = 0, pal = null;
    const css = n => getComputedStyle(land).getPropertyValue(n).trim();
    const rgb = h => { h = (h || '').replace('#', ''); if(h.length === 3) h = h.split('').map(x => x + x).join(''); const n = parseInt(h, 16); return isNaN(n) ? [120, 130, 150] : [n >> 16 & 255, n >> 8 & 255, n & 255]; };
    function palette(){
      const dark = document.documentElement.dataset.theme === 'dark';
      return {dark, cols: [css('--v89-wet'), css('--v89-hyb'), css('--v89-dry')].map(rgb), ink: dark ? [200, 214, 235] : [3, 27, 54]};
    }
    function size(){
      dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
      cv.width = Math.round(W*dpr); cv.height = Math.round(H*dpr);
      const n = Math.round(Math.min(220, W*H/6000));
      pts = Array.from({length: n}, (_, i) => ({
        x: Math.random()*W, y: Math.random()*H*3, z: .45 + Math.random()*.55,      // z: depth, nearer points move more
        vx: (Math.random() - .5)*.005, vy: (Math.random() - .5)*.0035,           // v115: slower drift
        k: Math.random() < .5 ? -1 : (i % 3), r: 1 + Math.random()*1.8, ph: Math.random()*6.28
      }));
    }
    function draw(now){
      raf = 0;
      const shown = land.getClientRects().length && getComputedStyle(land).display !== 'none' && !document.hidden;
      if(!shown){ raf = requestAnimationFrame(draw); return; }
      if(!pal) pal = palette();
      const sy = scrollY || 0;
      c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
      const span = H*3, P = pts.map(p => {
        if(!REDUCE){ p.x += p.vx*16; p.y += p.vy*16; if(p.x < -20) p.x = W + 20; if(p.x > W + 20) p.x = -20; }
        let y = (p.y - sy*p.z*.22) % span; if(y < 0) y += span;
        return {p, x: p.x, y: y - H*.9};
      }).filter(q => q.y > -40 && q.y < H + 40);
      // threads between near points
      c.lineWidth = .8;
      for(let i = 0; i < P.length; i++) for(let j = i + 1; j < P.length; j++){
        const a = P[i], b = P[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx*dx + dy*dy;
        if(d2 > 140*140) continue;
        const al = (1 - Math.sqrt(d2)/140) * (pal.dark ? .22 : .17) * Math.min(a.p.z, b.p.z);
        c.strokeStyle = 'rgba(' + pal.ink.join(',') + ',' + al.toFixed(3) + ')';
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      }
      const t = now/1000;
      for(const q of P){
        const col = q.p.k < 0 ? pal.ink : pal.cols[q.p.k], tw = REDUCE ? 1 : .75 + .25*Math.sin(t*.9 + q.p.ph);
        const al = (q.p.k < 0 ? (pal.dark ? .42 : .34) : (pal.dark ? .8 : .7)) * q.p.z * tw;
        c.fillStyle = 'rgba(' + col.join(',') + ',' + al.toFixed(3) + ')';
        c.beginPath(); c.arc(q.x, q.y, q.p.r*q.p.z*(q.p.k < 0 ? 1 : 1.35), 0, 6.2832); c.fill();
      }
      if(!REDUCE) raf = requestAnimationFrame(draw);
    }
    size(); addEventListener('resize', () => { size(); pal = null; });
    new MutationObserver(() => { pal = null; }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
    if(REDUCE) addEventListener('scroll', () => { if(!raf) raf = requestAnimationFrame(draw); }, {passive: true});
    raf = requestAnimationFrame(draw);
  })();
})();

//@endregion j43-L20164
//@region j44-L20261
/* ================= v115 ================= */
(function v115(){
  "use strict";
  const REDUCE_ = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---- landing: calmer dots ---- */
  // (the morph field's drift is scaled down where its amplitudes are set; the linked backdrop is slowed here)
  const amb = document.getElementById('v113Amb');
  if(amb) amb.dataset.v115 = 'calm';

  /* ---- landing: decoration in the hero ---- */
  (function deco(){
    const feat = document.querySelector('#landing .lp-feature'); if(!feat || feat.querySelector('.v115-deco')) return;
    const nInst = typeof INSTS !== 'undefined' ? INSTS.length : 0;
    // two slow orbits around the headline, with a bench, a hybrid and a computer bead travelling on them
    const E1 = 'M 160 430 a 560 250 0 1 0 1120 0 a 560 250 0 1 0 -1120 0', E2 = 'M 90 430 a 630 300 0 1 0 1260 0 a 630 300 0 1 0 -1260 0';
    const bead = (path, col, dur, begin, r) => '<circle class="bead" r="'+r+'" fill="'+col+'"><animateMotion dur="'+dur+'s" begin="'+begin+'s" repeatCount="indefinite" path="'+path+'"/></circle>';
    const cross = (x, y) => '<path class="mark" d="M'+(x-7)+' '+y+'h14M'+x+' '+(y-7)+'v14"/>';
    const wrap = document.createElement('div');
    wrap.className = 'v115-deco'; wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML =
      '<svg viewBox="0 0 1440 860" preserveAspectRatio="xMidYMid slice">'+
        '<g class="spin"><ellipse class="orb" cx="720" cy="430" rx="560" ry="250"/></g>'+
        '<g class="spin r"><ellipse class="orb d" cx="720" cy="430" rx="630" ry="300"/></g>'+
        bead(E1, 'var(--wet,#b8233f)', 70, 0, 4.2)+bead(E1, 'var(--dry,#2f6fae)', 70, -35, 3.6)+bead(E2, 'var(--hyb,#6b47a8)', 96, -20, 3.8)+
        cross(30, 84)+cross(1410, 84)+cross(30, 830)+cross(1410, 830)+
      '</svg>'+
      '<div class="lab tl">Emory Lab Atlas<br><b>33.79&deg; N &middot; 84.32&deg; W</b></div>'+
      '<div class="lab tr">Druid Hills &middot; Atlanta<br><b>'+(nInst ? nInst+' schools &amp; institutes' : 'Emory University')+'</b></div>'+
      '<div class="lab bl">The axis<i style="background:var(--wet,#b8233f)"></i>bench<i style="background:var(--hyb,#6b47a8)"></i>hybrid<i style="background:var(--dry,#2f6fae)"></i>computer</div>'+
      '<div class="lab br">Scroll to see how it is made</div>'+
      '<div class="ruler"><span style="top:0">bench</span><span style="top:50%">hybrid</span><span style="top:100%">computer</span></div>'+
      '<div class="v115-cue"></div>';
    const hero = feat.querySelector('.l8-hero');
    feat.insertBefore(wrap, hero || feat.firstChild);
    if(REDUCE_){ const sv = wrap.querySelector('svg'); if(sv && sv.pauseAnimations) sv.pauseAnimations(); }
  })();

  /* ---- Graph: previous / next page for a unit larger than the cap ---- */
  if(typeof renderCrumbs === 'function' && typeof buildPeople === 'function'){
    const baseCrumbs = renderCrumbs;
    renderCrumbs = function(){
      baseCrumbs.apply(this, arguments);
      try{
        if(typeof physMode !== 'undefined' && physMode) return;
        if(gMode !== 'units' || mapPath.length !== 2 || gPageTotal <= PEOPLE_CAP || gPageDi == null) return;
        const el = document.getElementById('gCrumb'); if(!el || el.querySelector('.v115-page')) return;
        const pages = Math.ceil(gPageTotal/PEOPLE_CAP);
        const nav = document.createElement('span'); nav.className = 'v115-page';
        nav.innerHTML = '<button type="button" data-d="-1"'+(gPage <= 0 ? ' disabled' : '')+' aria-label="Previous '+PEOPLE_CAP+' people">← Previous</button>'+
                        '<button type="button" data-d="1"'+(gPage >= pages - 1 ? ' disabled' : '')+' aria-label="Next people in this unit">Next'+(gPage < pages - 1 ? ' '+Math.min(PEOPLE_CAP, gPageTotal - (gPage + 1)*PEOPLE_CAP) : '')+' →</button>';
        nav.addEventListener('click', e => {
          const b = e.target.closest('button[data-d]'); if(!b || b.disabled) return;
          gPage += +b.dataset.d;
          buildPeople(gPageDi);
          if(typeof arriveAtLevel === 'function') arriveAtLevel(); else { renderCrumbs(); draw(); }
        });
        el.appendChild(nav);
      }catch(err){}
    };
  }
})();

//@endregion j44-L20261
//@region j45-L20325
/* ================= v116 ================= */

//@endregion j45-L20325
//@region j45-L20349
(function v116(){
  "use strict";
  /* View all / show fewer */
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-v116-pubs]'); if(!b) return;
    const p = PIS[+b.dataset.v116Pubs]; if(!p) return;
    const rest = b.previousElementSibling; if(!rest || !rest.classList.contains('v116-pubrest')) return;
    const open = b.getAttribute('aria-expanded') !== 'true';
    if(open && !rest.childElementCount) rest.innerHTML = v116PubsSorted(p).slice(5).map(v116PubRow).join('');
    rest.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    b.textContent = open ? 'Show the 5 most recent' : 'View all '+fmtN((p.p || []).length)+' publications';
    if(!open){ const head = b.parentElement && b.parentElement.querySelector('.v116-publist'); if(head) head.scrollIntoView({block:'nearest'}); }
  });

  /* a profile always opens at its top; refreshing the same open profile keeps its place */
  let lastId = null;
  const baseOpen = openProfile;
  openProfile = function(id){
    const sh = document.getElementById('sheet');
    const same = sh && sh.classList.contains('on') && lastId === id;
    const keep = same ? sh.scrollTop : 0;
    const r = baseOpen.apply(this, arguments);
    lastId = id;
    if(sh) sh.scrollTop = keep;
    return r;
  };

  /* Find a lab: graduate-students filter off for good */
  try{ if(typeof gdFilter !== 'undefined' && gdFilter){ gdFilter = ''; if(typeof updateFilters === 'function') updateFilters(); } }catch(err){}

  /* Find a lab: what the page shows before a search */
  const view = document.getElementById('v-find'); if(!view) return;
  const AREAS = [
    ['Cancer biology', 'cancer biology', /cancer|tumou?r|oncolog|carcinom|leukemi|lymphom|metasta/],
    ['Neuroscience', 'neuroscience', /neuro|brain|synap|cortex|cortical|neuron|cognit/],
    ['Immunology and vaccines', 'immunology and vaccines', /immun|vaccin|t[- ]cell|antibod|lymphocyt/],
    ['Infectious disease', 'infectious disease', /infect|viral|virus|\bhiv\b|bacteri|malaria|tubercul|pathogen/],
    ['Heart and blood vessels', 'cardiovascular disease', /cardiac|cardio|heart|vascular|hypertens|atheroscl|myocard/],
    ['Genetics and genomics', 'genetics and genomics', /genom|genetic|sequencing|epigen|gene expression/],
    ['Mental health', 'mental health', /depress|anxiety|psychiatr|ptsd|schizophren|mental health|suicid/],
    ['Data science and AI', 'machine learning', /machine learning|deep learning|artificial intelligence|computational|bioinformatic|algorithm/],
    ["Children's health", 'pediatrics', /pediatric|\bchild|infant|neonat|adolescen/],
    ['Chemistry and drug discovery', 'drug discovery', /chemistry|chemical biology|synthesis|synthetic route|drug discover|drug design|catalys|small[- ]molecule|medicinal chem|natural product/],
    ['Global and public health', 'global health', /global health|public health|epidemiolog|low- and middle-income|community health/],
    ['Environment and exposure', 'environmental health', /environmental|exposure|air pollution|pollut|climate|pesticide|heat-related/],
    ['Aging and dementia', 'aging and dementia', /\baging\b|\bageing\b|alzheimer|dementia|older adults|neurodegenerat/],
    ['Health equity and policy', 'health disparities', /disparit|equity|policy|health services|outcomes research|social determinants/]
  ];
  const LABCOL = {1:'var(--wet)', 4:'var(--wet2,var(--wet))', 3:'var(--hyb)', 5:'var(--dry2,var(--dry))', 2:'var(--dry)'};
  let areaStats = null;
  function computeAreas(){
    if(areaStats) return areaStats;
    const text = PIS.map(p => ([].concat(p.k || [], p.t || []).join(' ')+' '+(p.p || []).slice(0, 25).map(e => e[0]).join(' ')).toLowerCase());
    areaStats = AREAS.map(([name, q, re]) => {
      const mix = {1:0, 4:0, 3:0, 5:0, 2:0}; let n = 0;
      text.forEach((t, i) => { if(re.test(t)){ n++; const l = PIS[i].l || 0; if(mix[l] !== undefined) mix[l]++; } });
      return {name, q, n, mix};
    });
    return areaStats;
  }
  function mixBar(mix){
    const tot = Object.values(mix).reduce((a, b) => a + b, 0) || 1;
    return '<span class="v116-mix" aria-hidden="true">'+[1, 4, 3, 5, 2].map(l => mix[l] ? '<i style="width:'+(100*mix[l]/tot).toFixed(1)+'%;background:'+LABCOL[l]+'"></i>' : '').join('')+'</span>';
  }
  function round(n){ return n >= 1000 ? fmtN(Math.round(n/50)*50) : n >= 100 ? fmtN(Math.round(n/10)*10) : fmtN(n); }
  function recentMentors(){
    const H = window.SURE_HIST || {}; const ids = Object.keys(H.pis || {}).filter(k => H.pis[k].tier === 'RECENT' && PIS[+k]);
    for(let i = ids.length - 1; i > 0; i--){ const j = Math.floor(Math.random()*(i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    return ids.slice(0, 6).map(k => {
      const p = PIS[+k], h = H.pis[k], last = Math.max(...(h.y || [0]));
      const unit = (p.d || []).map(d => DEPTS[d] && DEPTS[d].n).filter(Boolean)[0] || '';
      return '<button type="button" class="v116-person" data-v116-pi="'+k+'">'+glyph(p.l || 0, 16)+'<b>'+esc(p.n)+'</b><span>'+esc(unit)+(last ? ' &middot; '+last : '')+'</span></button>';
    }).join('');
  }
  const home = document.createElement('section');
  home.id = 'v116FindHome'; home.setAttribute('aria-label', 'Browse before searching');
  function fill(){
    const st = computeAreas();
    home.innerHTML =
      '<div><h3>Browse by research area<small>Open one to search it</small></h3>'+
      '<div class="v116-key"><span><i style="background:var(--wet)"></i>bench</span><span><i style="background:var(--hyb)"></i>hybrid</span><span><i style="background:var(--dry)"></i>computer</span></div>'+
      '<div class="v116-areas">'+st.map(a => '<button type="button" class="v116-area" data-v116-q="'+esc(a.q)+'"><b>'+esc(a.name)+'</b><span>about '+round(a.n)+' investigators</span>'+mixBar(a.mix)+'</button>').join('')+'</div></div>'+
      '<div><h3>Took undergraduates recently<small>Symposium projects and honors theses, last three years</small></h3><div class="v116-people">'+recentMentors()+'</div></div>';
  }
  const anchor = document.getElementById('fOut') || view.lastElementChild;
  anchor.parentElement.insertBefore(home, anchor);
  let filled = false;
  function sync(){
    const q = (document.getElementById('fTopics') || {}).value || '';
    const hasRows = !!(document.getElementById('fOut') && document.getElementById('fOut').querySelector('.row'));
    home.hidden = !!q.trim() || hasRows;
    if(!home.hidden && !filled && view.offsetParent){ filled = true; fill(); }
  }
  home.addEventListener('click', e => {
    const a = e.target.closest('[data-v116-q]');
    if(a){ const t = document.getElementById('fTopics'); t.value = a.dataset.v116Q; t.dispatchEvent(new Event('input', {bubbles:true})); home.hidden = true; try{ runFind(); }catch(err){} t.scrollIntoView({block:'nearest'}); return; }
    const pp = e.target.closest('[data-v116-pi]');
    if(pp) openProfile(+pp.dataset.v116Pi);
  });
  const out = document.getElementById('fOut');
  if(out) new MutationObserver(sync).observe(out, {childList:true, subtree:true});
  const topics = document.getElementById('fTopics'); if(topics) topics.addEventListener('input', sync);
  const baseGo = go;
  go = function(v){ const r = baseGo.apply(this, arguments); if(v === 'find') setTimeout(sync, 0); return r; };
  setTimeout(sync, 0);
})();

//@endregion j45-L20349
//@region landing-tail

//@endregion landing-tail
