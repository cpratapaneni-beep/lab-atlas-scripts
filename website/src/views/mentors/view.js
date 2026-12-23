//@region j29-atlas-sure-bootstrap-L5713

var SURE_HIST_BOOT=(function(){var n=document.getElementById('surehist');try{return n?JSON.parse(n.textContent||'{}'):{pis:{}}}catch(e){return {pis:{}}}})();
function sureHist(p){return SURE_HIST_BOOT.pis&&p?SURE_HIST_BOOT.pis[String(p.id)]||null:null}
function sureMultiplier(p){var h=sureHist(p);if(!h)return 1;var b=h.tier==='RECENT'?.25:.10,e=h.sure?1:.8,y=Math.max(1,(h.y||[]).length);return (1+b*e)*(1+.03*Math.min(y-1,4))}
function sureProfileHTML(p){return window.sureProfileHTML&&window.sureProfileHTML!==sureProfileHTML?window.sureProfileHTML(p):''}
window.SURE_HIST=SURE_HIST_BOOT; window.sureHist=sureHist; window.sureMultiplier=sureMultiplier; window.sureProfileHTML=sureProfileHTML;

//@endregion j29-atlas-sure-bootstrap-L5713
//@region j35-L13620
/* ---------- v90: symposium mentoring history ---------- */
(function(){
  "use strict";
  const node=document.getElementById('surehist'); const H=node?JSON.parse(node.textContent||'{}'):{pis:{}}; window.SURE_HIST=H;
  function hist(p){return H.pis&&H.pis[String(p.id)]||null} function years(h){return (h.y||[]).slice().sort((a,b)=>b-a).slice(0,3).sort().join(', ')}
  function label(h){if(!h)return ''; const rs=h.records||[], hon=rs.some(r=>r.program==='Honors'), sym=rs.some(r=>r.program!=='Honors'); if(hon&&!sym)return 'Advised an Emory College honors thesis in '+years(h); if(hon)return 'Mentored undergraduates in '+years(h)+' (symposium projects'+(h.sure?', SURE included,':'')+' and honors theses)'; return 'Mentored an undergraduate symposium project in '+years(h)+(h.sure?' (SURE)':' (spring/fall)')}
  window.sureHist=hist; window.sureMultiplier=function(p){const h=hist(p); if(!h)return 1; const b=h.tier==='RECENT'?.25:.10, e=(h.sure||h.honors)?1:.8, y=Math.max(1,(h.y||[]).length); return (1+b*e)*(1+.03*Math.min(y-1,4))};
  window.sureBadge=function(p){const h=hist(p); if(!h)return ''; const last=Math.max(...(h.y||[0])); return '<span class="sure-badge '+(h.tier==='RECENT'?'recent':'past')+'" title="'+esc(label(h)+'. From the symposium abstract books'+(h.honors?' and Emory\'s theses repository':'')+'.')+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/></svg>Mentored undergrads'+(last?' · '+last:'')+'</span>'};
  const oldPass=window.ugPass||function(){return true}; window.ugPass=function(p,mode){return mode==='sure'?!!hist(p):oldPass(p,mode)};
  const oldStats=window.ugStats||function(){return {yes:0,recent:0,many:0}}; window.ugStats=function(){const o=oldStats(); o.sure=0; (typeof PIS!=='undefined'?PIS:(window.PIS||[])).forEach(p=>{if(hist(p))o.sure++}); return o};
  const oldBadge=window.ugBadge||function(){return ''}; window.ugBadge=function(p){return oldBadge(p)+window.sureBadge(p)};
  const oldFilt=window.updateFilters; window.updateFilters=function(){ if(oldFilt)oldFilt(); const d=$('#dUg'); if(false)d.insertAdjacentHTML('beforeend','<option value="sure">Took an undergrad (symposium record)</option>'); const f=$('#fUg'); if(false)f.insertAdjacentHTML('beforeend','<button data-ug="sure" aria-pressed="false">Took an undergrad (symposium record)</button>'); const c=$('#fUgCount'),n=window.ugStats(); if(c&&n.sure)c.textContent+=' '+String(n.sure).replace(/\B(?=(\d{3})+(?!\d))/g,',')+' have undergraduate mentor records.' };
  window.sureProfileHTML=function(p){const h=hist(p); if(!h)return ''; const rows=(h.records||[]).slice(0,8).map(r=>'<div class="sure-item"><strong>'+esc(r.y+' '+r.term)+'</strong> '+esc(r.program==='Honors'?'Honors thesis':(r.ns||1)+((r.ns||1)===1?' student':' students'))+(r.title?'<em>'+esc(r.title)+'</em>':'')+'</div>').join(''); return '<div class="sec">Undergraduate mentoring</div><div class="sure-sec"><b>'+esc(label(h))+'</b><div class="sure-list">'+rows+'</div><p class="sure-caveat">'+esc(H.source_caveat||'Mentors matched by name.')+'</p></div>'};
  const state={q:'',prog:'',recent:false,sort:'students'};
  function mentorRows(){const ref=H.ref_year||2026; return (H.mentors||[]).filter(m=>{const q=state.q.toLowerCase(); if(state.prog&&!m.programs.includes(state.prog))return false; if(state.recent&&!(m.years||[]).some(y=>+y>=ref-3))return false; if(!q)return true; const blob=[m.name,(m.records||[]).map(r=>[r.title,r.program,r.y,r.term].join(' ')).join(' ')].join(' ').toLowerCase(); return blob.includes(q);});}
  function mentorRender(){
    const host=$('#mentorRows'); if(!host)return;
    let rows=mentorRows();
    rows.sort((a,b)=>state.sort==='name'?a.name.localeCompare(b.name):state.sort==='recent'?(Math.max(...(b.years||[0]))-Math.max(...(a.years||[0]))||a.name.localeCompare(b.name)):(b.n_students-a.n_students||a.name.localeCompare(b.name)));
    const pl=(n,w)=>fmtN(n)+' '+w+(n===1?'':'s');
    const prog=p=>p==='URP'?'Spring/Fall':p==='Honors'?'Honors thesis':p;
    const cap=s=>s?s[0].toUpperCase()+s.slice(1):'';
    const students=rows.reduce((s,m)=>s+(m.n_students||0),0);
    $('#mentorCounts').textContent=pl(rows.length,'mentor')+' · '+pl(students,'student');
    host.innerHTML=rows.length?rows.map(m=>{
      const yrs=m.years||[];
      const span=!yrs.length?'Year not given':yrs.length===1?String(yrs[0]):yrs[0]+'–'+yrs[yrs.length-1]+' · '+yrs.length+' years';
      const badges=(m.programs||[]).map(p=>'<span>'+esc(prog(p))+'</span>').join('')+(m.pi_id!=null?'<span class="in-atlas">In atlas</span>':'');
      const recs=(m.records||[]).map(r=>{
        const src=esc(r.source||'Symposium book')+(r.page?', p. '+esc(r.page):'');
        const href=r.url?r.url+(r.page&&/\.pdf$/i.test(r.url)?'#page='+r.page:''):'';
        return '<div class="mentor-rec">'+
          '<b>'+(r.program==='Honors'?'Honors thesis':pl(r.ns||1,'student'))+'</b>'+
          '<span class="mentor-when">'+esc(cap(r.term)+' '+r.y+(r.program==='URP'||r.program==='Honors'?'':' · '+r.program))+'</span>'+
          (r.title?'<em>'+esc(r.title)+'</em>':'<em class="mentor-anon">Listed as a mentor, this program gives no project title</em>')+
          '<small>'+(href?'<a href="'+esc(href)+'" target="_blank" rel="noopener">'+src+'</a>':src)+'</small></div>';
      }).join('');
      return '<div class="mentor-row" data-mentor-row><button class="mentor-top" data-mentor-toggle aria-expanded="false"><span class="mentor-who"><span class="mentor-name">'+esc(m.name)+'</span><span class="mentor-meta">'+esc(span)+' · '+pl(m.n_students||0,'student')+'</span></span><span class="mentor-badges">'+badges+'</span></button><div class="mentor-detail">'+(m.pi_id!=null?'<div class="mentor-profile"><button data-mentor-profile="'+m.pi_id+'">Open profile</button></div>':'<div class="mentor-na">Not in the atlas</div>')+recs+'</div></div>';
    }).join(''):'<div class="empty"><b>No mentors match that</b>Try a shorter search or clear filters.</div>';
  }
  window.renderMentors=mentorRender;
  ['mentorQ','mentorProg','mentorSort'].forEach(id=>{const el=$('#'+id); if(el)el.addEventListener(id==='mentorQ'?'input':'change',()=>{state.q=$('#mentorQ').value;state.prog=$('#mentorProg').value;state.sort=$('#mentorSort').value;mentorRender();});});
  const mr=$('#mentorRecent'); if(mr)mr.addEventListener('click',e=>{const b=e.target.closest('button'); if(!b)return; state.recent=!!b.dataset.recent; mr.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b))); mentorRender();});
  const mh=$('#mentorRows'); if(mh)mh.addEventListener('click',e=>{const prof=e.target.closest('[data-mentor-profile]'); if(prof){openProfile(+prof.dataset.mentorProfile);return;} const b=e.target.closest('[data-mentor-toggle]'); if(!b)return; const row=b.closest('[data-mentor-row]'); const on=!row.classList.contains('open'); row.classList.toggle('open',on); b.setAttribute('aria-expanded',String(on));});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&currentView==='mentors')go('atlas');});
  mentorRender();
  window.updateFilters();
})();

/* ================= v91 =================
   Wiring that has to run once everything else exists: the Saved entry in the
   rail and the graph's saved list, and the experience form's lab card. */
(function v91(){
  const $1 = s => document.querySelector(s);


//@endregion j35-L13620
//@region mentors-tail

//@endregion mentors-tail
