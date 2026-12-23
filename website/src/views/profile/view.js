//@region j32-L6972
/* the source never filled a keyword column, so the three strongest terms of a
   record's own topic vector stand in for one */
function topicLine(p){
  if(p._tl != null) return p._tl;
  const w = p.w||[], out = [];
  for(let i=0;i<w.length && out.length<3;i+=2){
    const t = VOCAB[w[i]];
    if(t && t.length>2) out.push(t);
  }
  p._tl = out.join(' · ');
  return p._tl;
}
document.addEventListener('click', e=>{
  const r = e.target.closest('.row[data-p]');
  if(r) openProfile(+r.dataset.p);
});
document.addEventListener('keydown', e=>{
  const r=e.target.closest&&e.target.closest('.row[data-p]');
  if(!r || (e.key!=='Enter' && e.key!==' ')) return;
  e.preventDefault(); openProfile(+r.dataset.p);
});


//@endregion j32-L6972
//@region j32-L9440
/* ---------- a person's grants ----------
   With the verified layer each award links to its own RePORTER page, where the
   figure can be checked, and says what it is: the fiscal year the amount is
   from, whether this person leads the whole award or one component of it, and
   how many PIs share it. Without it there are only titles, and the old scrape
   cut those at 110 characters, which is said with an ellipsis rather than left
   to read as a complete title. */
/* a title with no verified record still links to its RePORTER page when the sidecar (atlasgrantfix) found the award */
const GRANT_FIX = (() => { try{ return JSON.parse(document.getElementById('atlasgrantfix').textContent || '{}'); }catch(e){ return {}; } })();
function grantTitleRow(p, t){
  const f = (GRANT_FIX[String(p.id)] || {})[t];
  if(f && f[0]) return '<div class="pub grant-row"><a href="https://reporter.nih.gov/project-details/'+encodeURIComponent(f[0])+'" target="_blank" rel="noopener">'+esc(t)+'<span class="grant-link" aria-hidden="true">↗</span></a></div>';
  return '<div class="pub grant-row">'+esc(t)+'</div>';
}
function grantsHTML(p){
  const nih = p.nih || [];
  if(nih.length){
    const old = new Set(nih.map(g=>g[0]));
    const rows = nih.map(g=>{
      const d = g[3] ? new Date(g[3]+'T00:00:00') : null;
      const end = d && !isNaN(d) ? d.toLocaleDateString(undefined,{month:'short',year:'numeric'}) : (g[3]||'');
      const bits = [g[5]||'', g[4]||'', end ? 'ends '+end : ''].filter(Boolean);
      return '<div class="pub grant-row"><a href="https://reporter.nih.gov/project-details/'+encodeURIComponent(g[1])+'" target="_blank" rel="noopener">'+esc(g[0])+'<span class="grant-link" aria-hidden="true">↗</span></a><span class="grant-meta">'+esc(bits.join(' · '))+(g[7]==='recent_ended'?'<span class="grant-ended">ended recently</span>':'')+'</span></div>';
    });
    (p.gn||[]).forEach(t=>{ if(!old.has(t)) rows.push(grantTitleRow(p, t)); });
    return rows.join('');
  }
  return (p.gn||[]).map(t=>grantTitleRow(p, t)).join('');
}

/* What the model read, in words a reader can check against the record: how many
   of the paper titles it took for bench work, the words that pulled hardest each
   way, and the single title that read most like a bench lab. */
/* ---------- the wet/dry card on a profile ----------
   Answers four questions in order: what is the call, how sure is it, where does
   the record sit between wet and dry, and what on the record produced it. The
   confidence says how calls at its level did on the test set, so it can be
   checked rather than taken on trust. */
/* What each setting means, in words: the setting is the mix of the work, and
   the confidence says how sure the call is. */
function wdPlain(p){
  const e = p.ev || {}, m = e.mix, n = e.n_titles || 0, lv = confLevel(p.cf);
  // a correction supersedes the titles, so its wording does not cite them
  const of = (k)=> m && n && !p.fx ? ' ('+fmtN(k)+' of '+plural(n,'title')+')' : '';
  const sure = p.fx ? '' : lv==='high' ? '' : lv==='moderate' ? ' The call itself is only moderately sure.' : ' The call itself is unsure.';
  if(p.l===1) return (p.fx || lv!=='low' ? 'Bench work: the record reads as a wet lab throughout.' : 'Probably bench work, but the evidence is thin.');
  if(p.l===4) return 'Mostly bench work, with a real share of computational, clinical or other non-bench work'+(m ? of(m[1]) : '')+'.'+sure;
  if(p.l===3) return (m && p.c >= BAND.leanWet
      ? 'Bench work alongside a large share of computational, omics, modeling or clinical-study work'+of(m[1])+'.'
      : 'The record mixes bench and non-bench work.')+(p.fx ? '' : ' Hybrid is the least reliable call the model makes.');
  if(p.l===5) return 'Mostly non-bench work (clinical, computational or population research), with some bench work of its own'+(m ? of(m[2]) : '')+'.'+sure;
  if(p.l===2) return (p.fx || lv!=='low' ? 'No bench lab: clinical, computational or population research.' : 'Probably no bench lab, but the evidence is thin.');
  return '';
}
// "based on 1 paper title", "based on 2 paper titles and a grant"
function wdBasis(p){
  const e = p.ev || {}, n = e.n_titles || 0, g = e.n_grants || 0;
  const parts = [];
  if(n) parts.push(plural(n,'paper title'));
  if(g) parts.push(plural(g,'grant'));
  return parts.length ? 'based on '+parts.join(' and ') : 'based on profile text only';
}
// "Low confidence. Of 14 test calls at this level, 6 were right (43%). Treat it as a guess..."
function wdCheck(p){
  if(p.cap) return 'Held to '+p.cf+'% because the call rests on only '+wdBasis(p).replace('based on ','')+
    '. The model alone said '+p.cf0+'%, but its test-set figures come from records with more to read. Check the lab\u2019s own page.';
  const lv = confLevel(p.cf), t = WDC && WDC.test && WDC.test.levels[lv];
  if(!t || !t.n) return '';
  return lv.charAt(0).toUpperCase()+lv.slice(1)+' confidence. Of '+fmtN(t.n)+' test calls at this level, '+
    fmtN(t.right)+' were right ('+pct(t.right/t.n)+').'+
    (lv==='high' ? '' : lv==='moderate' ? ' Worth a look at the lab’s own page.'
                                        : ' Treat it as a guess and check the lab’s own page.');
}
// the axis strip: wet at the left and dry at the right, as on the Atlas view's ridge
function wdAxis(p){
  const seg = [[100, BAND.leanWet, 1], [BAND.leanWet, BAND.leanDry, 3], [BAND.leanDry, 0, 2]];
  const bars = seg.map(([a,b,l])=>'<i style="left:'+(100-a)+'%;width:'+(a-b)+'%;background:'+labVar(l)+'"></i>').join('');
  const mid = 100 - (BAND.leanWet + BAND.leanDry)/2;
  return '<div class="wd-axis" role="img" aria-label="P(wet) '+(p.c/100).toFixed(2)+', on a scale from wet to dry">'+
    '<div class="wd-track">'+bars+'<b style="left:'+(100 - p.c)+'%"></b></div>'+
    '<div class="wd-ends"><span style="left:0">wet</span><span style="left:'+mid+'%;transform:translateX(-50%)">hybrid</span>'+
    '<span style="right:0">dry</span></div></div>';
}
function wdWhy(p){
  const e = p.ev || {}, li = [], s = labSide(p.l);
  if(e.n_titles) li.push('<b>'+fmtN(e.wet_titles||0)+' of '+plural(e.n_titles,'paper title')+'</b> read as bench work');
  else li.push(e.n_grants ? 'No paper titles on the record, so it was read from '+plural(e.n_grants,'grant title')+' and the profile'
                          : 'No paper titles on the record, so it was read from the profile text alone');
  if(e.mix && e.n_titles && e.mix[1]) li.push('<b>'+fmtN(e.mix[1])+' of '+plural(e.n_titles,'title')+'</b> use a non-bench method (computation, omics analysis, modeling, a cohort or a trial)'+
    (e.dry_method_title ? ', such as <q>'+esc(e.dry_method_title)+'</q>' : ''));
  if(e.wet_terms && e.wet_terms.length) li.push('Words pulling toward wet: <i>'+esc(e.wet_terms.slice(0,3).join(', '))+'</i>');
  if(e.dry_terms && e.dry_terms.length) li.push('Words pulling toward dry: <i>'+esc(e.dry_terms.slice(0,3).join(', '))+'</i>');
  if(e.most_wet && e.most_wet[1] >= 0.5 && s!==2) li.push('Most bench-like title: <q>'+esc(e.most_wet[0])+'</q>');
  if(e.most_dry && e.most_dry[1] < 0.5 && s!==1) li.push('Least bench-like title: <q>'+esc(e.most_dry[0])+'</q>');
  // a dry call with a strongly bench-like title is exactly what a reader should be shown
  if(s===2 && e.most_wet && e.most_wet[1] >= 0.7) li.push('Against the call: <q>'+esc(e.most_wet[0])+'</q> reads as bench work');
  if(e.nudge && e.P - e.nudge.from >= 0.03) li.push((e.nudge.unit && e.nudge.r01 ? 'Its basic-science department and an R01 grant with a bench-work title' : e.nudge.unit ? 'Its basic-science department' : 'An R01 grant with a bench-work title')+' raised its bench score from '+e.nudge.from.toFixed(2)+' to '+e.P.toFixed(2));
  if(p.l0 && LAB[p.l0] && labSide(p.l)!==labSide(p.l0))
    li.push('The keyword classifier that came with the source data had said '+LAB[p.l0].name.toLowerCase()+
      (p.c0!=null ? ' (its score: '+p.c0+')' : '')+'; it was right for '+(WDT ? pct(WDT.accuracy_all['v3.1']) : 'few')+' of the test set');
  return '<ul class="wd-why">'+li.map(x=>'<li>'+x+'</li>').join('')+'</ul>';
}
function wdFix(p){
  const f = p.fx, was = LAB[f.ml] ? LAB[f.ml].name : 'unclassified';
  return '<p class="wd-check wd-fixnote"><b>Corrected by someone who knows the lab.</b> '+esc(f.why)+
    ' <span>('+esc(f.by)+(f.on ? ', '+esc(f.on) : '')+')</span><br>The model alone said '+was.toLowerCase()+
    (f.mcf!=null ? ', '+f.mcf+'% confidence' : '')+'; its reading is kept below.</p>';
}
// when the setting comes from the mix of work rather than from P(wet) alone, say so
function wdSideNote(p){
  const side = stateAt(p.c), ls = labSide(p.l);
  if(p.l===1 || p.l===2 || (p.l===3 && side===3)) return '';
  const where = side===1 ? 'the wet side' : side===2 ? 'the dry side' : 'the middle';
  const what = p.l===3 ? 'hybrid' : p.l===4 ? 'leans wet' : 'leans dry';
  return '<p class="wd-sidenote">The bench score puts it on '+where+'; '+(p.fx ? 'the correction' : 'the mix of its titles')+' makes it '+what+'.</p>';
}
function wdCard(p){
  const eye = '<div class="wd-eye">Lab setting<span>'+(p.fx ? 'corrected by someone who knows the lab' : 'predicted, not recorded')+'</span></div>';
  if(!p.l){
    const why = (p.ev && p.ev.why_unclassified) || 'too little on the record to read';
    return '<div class="labtag wdcard" style="--lab:'+labVar(0)+'">'+eye+
      '<div class="wd-top">'+pglyph(p,26)+'<div class="wd-v"><div class="wd-name">Unclassified</div>'+
      '<div class="wd-plain">Not enough public data available to build a prediction.'+
      (p.lp ? ' On its own, the profile text reads as '+(labSide(p.lp)===1 ? 'bench work' : labSide(p.lp)===2 ? 'non-bench work (clinical, computational or population research)' : 'a mix')+'.' : '')+
      '</div></div></div></div>';
  }
  const lv = confLevel(p.cf);
  return '<div class="labtag wdcard" style="--lab:'+labVar(p.l)+'">'+eye+
    '<div class="wd-top">'+pglyph(p,26)+
      '<div class="wd-v"><div class="wd-name">'+LAB[p.l].name+'</div><div class="wd-plain">'+wdPlain(p)+'</div></div>'+
      (p.cf!=null ? '<div class="wd-conf cf-'+lv+'"><b>'+p.cf+'%</b><span>'+lv+' confidence</span><small class="wd-basis">'+wdBasis(p)+'</small></div>'
                  : p.fx ? '<div class="wd-conf cf-fix"><b>\u2713</b><span>corrected</span></div>' : '')+
    '</div>'+
    (p.cf!=null ? '<div class="cmeter wd-meter cf-'+lv+'" aria-hidden="true"><i style="width:'+p.cf+'%"></i></div>'+
                  '<p class="wd-check">'+wdCheck(p)+'</p>' : p.fx ? wdFix(p) : '')+
    '<div class="wd-sec">Which side it reads as<span>bench score '+(p.c/100).toFixed(2)+'</span></div>'+wdAxis(p)+wdSideNote(p)+
    '<div class="wd-sec">Why</div>'+wdWhy(p)+
    '<p class="wd-foot">Read by a model from this record’s titles, profile and grants, and measured against labels '+
      'another model assigned by reading records; no person has checked those labels yet. '+
      '<button class="why wd-how" data-why="lab">How this works</button></p>'+
  '</div>';
}

/* ---------- PROFILE SHEET ---------- */
let profileReturnFocus = null;
function openProfile(id){
  if(!$('#sheet').classList.contains('on')) profileReturnFocus = document.activeElement;
  const p = PIS[id];
  const units = (p.d||[]).map(k=>{ const u = DEPTS[k], ty = deptType(k);
    return esc(u.n)+' <span style="color:var(--ink4)">'+esc(INSTS[u.i].k)+(ty ? ' \u00b7 '+esc(ty.toLowerCase()) : '')+'</span>'; }).join('<br>') || 'No unit listed';
  let h = '<button class="x" id="sheetX" aria-label="Close">✕</button>'+
    '<div class="eyebrow">'+esc(p.instKeys.join(' · '))+'</div>'+
    '<h2>'+esc(p.n)+'</h2>'+starBtn(p,true)+facultyStatusBadge(p)+ugBadge(p)+
    (p.g?'<div class="degs">'+esc(p.g)+'</div>':'')+
    wdCard(p);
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
        return '<li>'+esc(k)+' \u00b7 '+esc(gdName(k))+
          (m ? '<span class="gd-m'+(m==='full'?' full':'')+'">'+esc(m)+' member</span>' : '')+'</li>';
      }).join('')+'</ul>' : '')+
      (full ? '<p class="gd-note">Full members are the ones who may act as dissertation advisors. '+
        'That is not the same as recruiting this year \u2014 ask before relying on it.</p>' : '')+
      '<span class="gd-src">read from the program faculty directory'+
      (GD && GD.generated ? ' \u00b7 '+esc(GD.generated) : '')+
      (p.gdBy==='email' ? ' \u00b7 matched on email' : '')+'</span></div>';
  }
  if(facultyDesc(p)) h += '<div class="sec">Lab description</div>'+bioHTML(p,'body');
  h += sureProfileHTML(p);
  h += '<div class="sec">Appointments</div><dl class="kvs">'+
    '<dt>Unit</dt><dd>'+units+'</dd>'+
    (p.e?'<dt>Email</dt><dd><a href="mailto:'+esc(p.e)+'">'+esc(p.e)+'</a></dd>':'')+
    profileLinkHTML(p)+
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
}
function closeSheet(){
  const wasOpen=$('#sheet').classList.contains('on');
  $('#sheet').classList.remove('on','status-profile'); $('#sheet').setAttribute('aria-hidden','true'); $('#scrim').classList.remove('on');
  if(wasOpen && profileReturnFocus && profileReturnFocus.isConnected) profileReturnFocus.focus({preventScroll:true});
  profileReturnFocus=null;
}
$('#scrim').onclick = closeSheet;
document.addEventListener('keydown', e=>{
  if(e.key!=='Escape') return;
  if($('#disc').classList.contains('on')) closeDisc();
  else if($('#sheet').classList.contains('on')) closeSheet();
  else if($('#jump').classList.contains('on')) closeJump();
  else if($('#gSuggest').classList.contains('on')) $('#gSuggest').classList.remove('on');
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
});


//@endregion j32-L9440
//@region j45-L20326
/* publications: newest first, five shown, the rest on request */
function v116PubYear(m){ const y = /(\d{4})\s*$/.exec(m || ''); return y ? +y[1] : 0; }
function v116PubRow(e){
  const t = e[0], m = e[1], pm = e[2], y = v116PubYear(m);
  const src = (m || '').replace(/,\s*\d{4}\s*$/, '').split(' / ')[0];   // the readable source name, not its match code
  const href = pm ? 'https://pubmed.ncbi.nlm.nih.gov/'+encodeURIComponent(pm)+'/'
                  : 'https://scholar.google.com/scholar?q='+encodeURIComponent('"'+(t || '')+'"');
  return '<div class="pub"><a href="'+esc(href)+'" target="_blank" rel="noopener"'+(pm ? '' : ' title="No PubMed record: opens a search for this exact title"')+'>'+esc(t)+'</a>'+
    '<em>'+(y ? '<span class="v116-pubyear">'+y+'</span>' : '')+esc(src)+(pm ? ' <span class="v118-via">PubMed</span>' : ' <span class="v118-via">title search</span>')+'</em></div>';
}
const V117_SUPP = /^(supplementary|supplemental|additional file|supporting information|data from|figure s?\d|table s?\d)/i;
function v116PubsSorted(p){
  return (p.p || []).map((e, i) => [e, i, V117_SUPP.test(e[0] || '') ? 1 : 0]).sort((a, b) => (a[2] - b[2]) || (v116PubYear(b[0][1]) - v116PubYear(a[0][1])) || (a[1] - b[1])).map(x => x[0]);
}
function v116PubsHTML(p){
  const all = v116PubsSorted(p);
  if(!all.length) return '';
  const shown = all.slice(0, 5);
  return '<div class="sec">Publications</div>'+
    (all.length > 5 ? '<p class="v116-pubhead">The '+shown.length+' most recent of '+fmtN(all.length)+'</p>' : '')+
    '<div class="v116-publist">'+shown.map(v116PubRow).join('')+'</div>'+
    (all.length > 5 ? '<div class="v116-pubrest" hidden></div><button type="button" class="v116-pubmore" data-v116-pubs="'+PIS.indexOf(p)+'" aria-expanded="false">View all '+fmtN(all.length)+' publications</button>' : '');
}

//@endregion j45-L20326
//@region profile-tail

//@endregion profile-tail
