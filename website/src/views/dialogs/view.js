//@region j32-L11578
/* ---------- disclaimers ----------
   Shown once on arrival, because the two figures they qualify are on screen
   immediately and both read as harder facts than they are. Afterwards they stay
   one click away from the figures themselves rather than being buried in Notes. */
$('#discGlyph').innerHTML = glyph(3, 16, 1);
(function discModel(){
  const el = $('#discModel');
  if(!el || !WDT) return;
  const row = (k, name) => '<tr><td>'+name+'</td><td>'+pct(WDT[k]['v3.1'])+'</td><td><b>'+pct(WDT[k].new)+'</b></td><td>'+
    pct(WDT[k].new_lo)+'-'+pct(WDT[k].new_hi)+'</td></tr>';
  el.innerHTML = '<div class="fh">Wet/dry model '+esc(WD.model)+': measured on a held-out test set</div>'+
    '<table class="wd-t"><thead><tr><td></td><td>before (v3.1)</td><td>now</td><td>95% interval</td></tr></thead><tbody>'+
    row('accuracy_all','Right side of the axis')+row('coverage','Given a setting at all')+
    row('f1_W','Wet labs found (F1)')+row('f1_D','Dry labs found (F1)')+row('f1_H','Hybrids found (F1)')+
    '</tbody></table>'+
    '<p class="fn">An initial sample of 400 investigators was drawn at random and labeled by reading their records before any model output was seen. The model was trained on a separate random 400, plus '+(DEPT_WD && DEPT_WD.targeted ? fmtN(DEPT_WD.targeted)+' more investigators where it was low confidence, ' : '')+'then reclassified all of them for this page. '+
    'The \u201cP(wet)\u201d percentage decides the classification. The wet side is from '+BAND.leanWet.toFixed(0)+'% onwards, the dry side at '+BAND.leanDry.toFixed(0)+'% or below, hybrid between. '+
    'The mix of a PI\u2019s associated data decides where on its side it sits. On the wet side, a PI whose papers/grants are '+pct(WD_MIX.hybrid_dry_share)+' or more computational, omics, modeling, cohort or trial work is hybrid, and one with '+pct(WD_MIX.lean_share)+' or more leans wet. On the dry side, one with '+pct(WD_MIX.lean_share)+' or more bench titles leans dry. '+
    'The confidence level then conveys how sure the model is in its call. '+
    'Some of the keywords that count most for the wet side are <i>cells, mice, rats, macaques, mouse, assay</i>. For the dry side, some of the major keywords include <i>care, cohort, outcomes, case study and meta-analysis</i>.</p>'+
    (WDC && WDC.test ? '<p class="fn">Each record also shows a <b>confidence</b>: the chance its call is right. On the same sample, the confidence was checked against what happened. Calls rated high (from '+pct(CONF_LV.high)+') were '+confTested('high')+', moderate '+confTested('moderate')+', low '+confTested('low')+'.</p>' : '');
})();
/* true when this page is a panel inside the landing rather than the whole tab */
const EMBEDDED = (() => { try { return window.self !== window.top; } catch(e){ return true; } })();
function openDisc(which){
  const m = $('#disc');
  /* Every opening starts at the top of the note, at the first line of it.
     Two things used to push it to the bottom instead: focusing the footer
     button scrolls the dialog far enough to reveal it, and a dialog that was
     scrolled on a previous opening keeps that offset when it is shown again.
     So the offset is set explicitly, before paint and again after it, and the
     focus is told not to scroll at all. */
  m.scrollTop = 0;
  m.classList.add('on'); m.setAttribute('aria-hidden','false');
  $('#scrim').classList.add('on');
  // opened from a particular figure, the note still opens at the top and then
  // travels to that card, so the reader sees which of the two they are reading
  const card = which==='money' ? m.querySelectorAll('.dcard')[1] : null;
  requestAnimationFrame(()=>{
    m.scrollTop = card ? Math.max(0, card.offsetTop - 14) : 0;
    const ok = $('#discOk');
    if(ok) ok.focus({preventScroll:true});
  });
}
function closeDisc(){
  $('#disc').classList.remove('on'); $('#disc').setAttribute('aria-hidden','true');
  if(!$('#sheet').classList.contains('on')) $('#scrim').classList.remove('on');
}
$('#discOk').addEventListener('click', closeDisc);
// the scrim and Escape already close the profile sheet; they should close this too
const _closeSheet = closeSheet;
$('#scrim').onclick = ()=>{ closeDisc(); closeJump(); _closeSheet(); };
/* Escape is handled once, in overlay priority order. */
document.addEventListener('click', e=>{
  const b = e.target.closest('.why'); if(!b) return;
  e.preventDefault(); e.stopPropagation();
  openDisc(b.dataset.why);
});
// the arrival note waits out the transition that brought the reader in, so the
// two do not play over each other
// the arrival note waits for the panel, and is shown by openAtlas's caller
let discShown = false;
// v94: entering the atlas no longer opens the note; see the one-line notice below
function showDiscOnce(){ if(discShown) return; discShown = true; openDisc(); }


//@endregion j32-L11578
//@region j36-L13826
/* ---------- about, privacy, contact ---------- */
const DOCS = {
  about: () => '<h2 id="v94DocH">About Lab Atlas</h2>'+
    '<p>Lab Atlas helps students find a research lab at Emory and see, before they write, whether the work is at a bench or at a computer. '+
    'It reads every investigator&rsquo;s public record: directory profile, paper titles and grants.</p>'+
    '<p><b>It is an independent student project.</b> It is not an official Emory University service, and Emory has not reviewed or endorsed it.</p>'+
    '<h3>How much to trust it</h3><p>A lab&rsquo;s setting is predicted by a model and shouldn&rsquo;t be taken as fact. About 1 call in '+(typeof WD_ONE_IN!=='undefined' ? WD_ONE_IN : 11)+' is wrong, and a call that rests on one or two titles says so. '+
    '<button class="v94-inline" data-doc-open="notes">Read how the settings are made</button>.</p>'+
    '<h3>Where the data comes from</h3><ul><li>Emory faculty directory profiles</li><li>PubMed paper titles and NIH RePORTER grants</li>'+
    '<li>Emory undergraduate research symposium abstract books, for who has mentored undergraduates (mentor, year, program and project only)</li>'+
    '<li>Emory&rsquo;s theses and dissertations repository, for advisors of Emory College honors theses (advisor, year, department and thesis title only)</li></ul>'+
    (SITE.contactEmail ? '<p>Something wrong about your lab? <a href="mailto:'+esc(SITE.contactEmail)+'?subject='+encodeURIComponent('Lab Atlas correction')+'">Tell us</a> and we&rsquo;ll fix it.</p>' : ''),
  privacy: () => '<h2 id="v94DocH">Privacy</h2>'+
    '<p>Plain version: what you do here stays in your browser unless you choose to sign in.</p>'+
    '<h3>Kept in your browser only</h3><ul><li>The investigators you save, and a copy of that list so it survives a refresh or a cleared store</li>'+
    '<li>Your light or dark choice</li><li>Anything you enter in My experience, and your outreach tracker</li></ul>'+
    '<p>None of this is sent anywhere. Clearing this site&rsquo;s data in your browser removes it.</p>'+
    '<h3>If you sign in</h3><p>When the atlas is opened through its own server and you sign in with Emory, your experiences and outreach marks are saved to your account so they follow you. '+
    'You can export or delete them from My experience. Shared numbers about a professor appear only once at least three different students have reported, and never with names.</p>'+
    '<h3>Usage counts</h3><p>'+(SITE.analytics.endpoint || SITE.analytics.kind==='atlas'
      ? 'We count how often people search, open a profile, click an email link, save someone, or record an experience, so we can tell whether the atlas helps. '+
        'The counts carry no names, no search text and no cookies, and nothing is counted if your browser sends Do Not Track or Global Privacy Control.'
      : 'This copy of the atlas counts nothing.')+'</p>'+
    '<h3>People in the atlas</h3><p>Investigators are listed from public records. Students&rsquo; names from the symposium books and the theses repository are not published here. Each project shows only how many students presented it.</p>'+
    (SITE.contactEmail ? '<p>Questions, or want a record changed or removed? <a href="mailto:'+esc(SITE.contactEmail)+'">'+esc(SITE.contactEmail)+'</a></p>' : ''),
  contact: () => '<h2 id="v94DocH">Contact</h2>'+
    (SITE.contactEmail
      ? '<p>Write to <a href="mailto:'+esc(SITE.contactEmail)+'">'+esc(SITE.contactEmail)+'</a> with corrections, questions or feedback. If you&rsquo;re from a university and want the atlas for your campus, the <button class="v94-inline" data-doc-open="campus">request form</button> is quickest.</p>'
      : '<p>We are not taking messages through the site yet.</p>')
};
function openDoc(k){
  const d = $('#v94Doc'), body = $('#v94DocBody'); if(!d || !body || !DOCS[k]) return;
  body.innerHTML = DOCS[k]();
  if(typeof d.showModal==='function'){ if(!d.open) d.showModal(); } else d.setAttribute('open','');
  d.scrollTop = 0;
}
window.openDoc = openDoc;
document.addEventListener('click', e=>{
  const t = e.target.closest && e.target.closest('[data-doc],[data-doc-open]'); if(!t) return;
  e.preventDefault();
  const k = t.dataset.doc || t.dataset.docOpen;
  if(k==='notes'){ $('#v94Doc').close && $('#v94Doc').close(); openAtlas('notes', t); return; }
  if(k==='campus'){ $('#v94Doc').close && $('#v94Doc').close(); if(wayOpen) closeAtlas();
    setTimeout(()=>{ const f = $('#for-universities'); if(f) f.scrollIntoView({behavior:REDUCE?'auto':'smooth'}); }, 700); return; }
  openDoc(k);
});
(function docLinks(){
  if(!SITE.contactEmail) document.querySelectorAll('[data-doc="contact"]').forEach(b=>b.hidden = true);
  const d = $('#v94Doc');
  if(d) d.addEventListener('click', e=>{ if(e.target===d) d.close(); });   // a click on the backdrop closes it
  // the atlas rail carries the same two links
  const foot = document.querySelector('.rail-foot');
  if(foot && !document.getElementById('v94RailDocs')){
    foot.insertAdjacentHTML('afterend', '<div class="v94-rail-docs" id="v94RailDocs"><button type="button" data-doc="about">About</button>'+
      '<button type="button" data-doc="privacy">Privacy</button>'+(SITE.contactEmail ? '<button type="button" data-doc="contact">Contact</button>' : '')+'</div>');
  }
})();

/* ---------- for universities ---------- */
(function campusForm(){
  const f = $('#v94CampusForm'), msg = $('#v94CampusMsg'); if(!f) return;
  // no address to send requests to: the block stays out of the page until one is set
  if(!SITE.contactEmail){
    const blk = $('#for-universities'); if(blk) blk.hidden = true;
    document.querySelectorAll('.v94-foot-links a[href="#for-universities"]').forEach(x=>x.hidden = true);
    return;
  }
  f.addEventListener('submit', e=>{
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f).entries());
    const body = 'Name: '+v.name+'\nEmail: '+v.email+'\nUniversity: '+v.org+'\nRole: '+v.role+(v.note ? '\n\n'+v.note : '');
    track('Campus preview requested');
    location.href = 'mailto:'+SITE.contactEmail+'?subject='+encodeURIComponent('Lab Atlas preview for '+v.org)+'&body='+encodeURIComponent(body);
    msg.innerHTML = 'Your email app should open with the request filled in. If it didn&rsquo;t, write to <a href="mailto:'+esc(SITE.contactEmail)+'">'+esc(SITE.contactEmail)+'</a>.';
  });
})();


//@endregion j36-L13826
//@region dialogs-tail

//@endregion dialogs-tail
